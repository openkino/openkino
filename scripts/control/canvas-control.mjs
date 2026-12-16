#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ElicitRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ControlError, controlProfile, manageClients, pruneClients, selectedClients } from './canvas-control-setup.mjs';

import { summarizeTools, discoverTools } from './canvas-tool-discovery.mjs';
import { actionHelp, compactToolResult } from './canvas-action-help.mjs';
import { createImageOutput } from './canvas-image-output.mjs';
import { agentClientId, hostAgentProcess, knownAgentName } from './canvas-agent-identity.mjs';
import { externalServerInstructions } from '../../packages/shared/ipc/browser-view-guidance.ts';
import { formatExternalAgentInstructions } from '../../packages/shared/ipc/external-agent-instructions.mjs';
import brand from '../../packages/shared/brand.json' with { type: 'json' };

const args = process.argv.slice(2);
let currentRoot;
let currentCommand;
const take = name => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  if (!args[index + 1] || args[index + 1].startsWith('--'))
    throw new ControlError('INVALID_ARGUMENTS', `Missing ${name} value`, 'Run --help for syntax.');
  return args.splice(index, 2)[1];
};

const terminalTaskStatuses = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);
const taskIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;

// Claude hooks wrap responses differently across SDK/MCP versions. Only collect
// named task handles. Node IDs, operation IDs and arbitrary strings are not task handles.
export function parseWaitHook(input) {
  const hook = typeof input === 'string' ? JSON.parse(input) : input;
  const taskIds = new Set(),
    projectIds = new Set();
  const visit = (value, depth = 0) => {
    if (depth > 24 || value == null) return;
    if (typeof value === 'string') {
      if (/^\s*[[{]/.test(value)) {
        try {
          visit(JSON.parse(value), depth + 1);
        } catch {}
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (typeof value !== 'object') return;
    if (typeof value.taskId === 'string') taskIds.add(value.taskId);
    if (Array.isArray(value.taskIds)) for (const id of value.taskIds) if (typeof id === 'string') taskIds.add(id);
    // Serialized task records (canvas_generate_media returns { task: { id, taskVersion, ... } }).
    if (typeof value.id === 'string' && typeof value.taskVersion === 'string') taskIds.add(value.id);
    if (typeof value.projectId === 'string') projectIds.add(value.projectId);
    for (const child of Object.values(value)) visit(child, depth + 1);
  };
  visit(hook?.tool_response);
  return {
    taskIds: [...taskIds],
    bindingId: hook?.tool_input?.bindingId,
    projectId: projectIds.size === 1 ? [...projectIds][0] : undefined,
  };
}

function waitData(result) {
  if (result?.isError)
    throw new ControlError(
      'WAIT_TOOL_FAILED',
      'OpenKino task wait was rejected.',
      result.content
        ?.filter(item => item.type === 'text')
        .map(item => item.text)
        .join('\n') || 'Check the original task and project binding; do not resubmit generation.',
    );
  const text = result?.content?.find(item => item.type === 'text')?.text;
  if (text !== undefined) return JSON.parse(text);
  return result?.data ?? result;
}

// Dependency injection keeps timeout/race coverage independent of generation,
// while the production path uses only the public authenticated MCP bridge.
export async function waitForTasks(
  { taskIds, bindingId, projectId, timeout = 14400, rewake = false },
  call,
  now = Date.now,
) {
  if (!taskIds.length) return { exitCode: 0, summary: '', tasks: [] };
  if (
    taskIds.length > 50 ||
    taskIds.some(id => !taskIdPattern.test(id)) ||
    new Set(taskIds).size !== taskIds.length ||
    !Number.isFinite(timeout) ||
    timeout <= 0 ||
    timeout > 2147483
  )
    throw new ControlError(
      'INVALID_ARGUMENTS',
      'Wait requires 1–50 unique task IDs and timeout >0 and <=2147483 seconds.',
      'Use wait --task ID[,ID] [--binding-id ID] [--timeout 14400] [--rewake].',
    );
  const deadline = now() + timeout * 1000;
  const invoke = async (name, input) => {
    const remaining = deadline - now();
    if (remaining <= 0)
      throw new ControlError(
        'WAIT_TIMEOUT',
        'Timed out waiting for tasks.',
        'Query the same task IDs; no generation was resubmitted.',
      );
    let timer;
    try {
      return waitData(
        await Promise.race([
          call(name, input, remaining),
          new Promise((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new ControlError(
                    'WAIT_TIMEOUT',
                    'Timed out waiting for tasks.',
                    'Query the same task IDs; no generation was resubmitted.',
                  ),
                ),
              remaining,
            );
          }),
        ]),
      );
    } finally {
      clearTimeout(timer);
    }
  };
  let ownsBinding = false;
  if (!bindingId) {
    const available = (await invoke('list_projects', {})).windows;
    if (!projectId) {
      // A bare task handle can be resolved by public, read-only queries. Probe
      // every distinct open project and require one exact, complete match.
      const candidates = [],
        matches = [];
      let retained;
      try {
        const projects = new Map(
          available.filter(window => typeof window.projectId === 'string').map(window => [window.projectId, window]),
        );
        for (const window of projects.values()) {
          const candidate = await invoke('target_project', {
            windowId: window.windowId,
            projectId: window.projectId,
            access: 'read',
            clientId: randomUUID(),
            clientName: 'OpenKino task discovery',
          });
          if (typeof candidate.bindingId !== 'string') throw new Error('Missing discovery binding');
          candidates.push(candidate.bindingId);
          try {
            const data = await invoke('track_progress', { bindingId: candidate.bindingId, taskIds });
            if (Array.isArray(data.tasks) && taskIds.every(id => data.tasks.some(task => task.id === id)))
              matches.push({ bindingId: candidate.bindingId, projectId: window.projectId });
          } catch (error) {
            if (!(error instanceof ControlError) || error.code !== 'WAIT_TOOL_FAILED') throw error;
          }
        }
        if (matches.length !== 1)
          throw new ControlError(
            matches.length ? 'WAIT_TASK_AMBIGUOUS' : 'WAIT_TASK_NOT_FOUND',
            matches.length
              ? 'The task IDs match more than one open project.'
              : 'No open project contains every requested task ID.',
            'Pass the original --binding-id or --project-id, or open the original project. Do not resubmit generation.',
          );
        retained = matches[0].bindingId;
        bindingId = retained;
        projectId = matches[0].projectId;
        ownsBinding = true;
      } finally {
        await Promise.allSettled(
          candidates.filter(id => id !== retained).map(id => call('target_project', { bindingId: id }, 3000)),
        );
      }
    } else {
      const windows = available.filter(window => window.projectId === projectId);
      if (windows.length !== 1)
        throw new ControlError(
          'WAIT_PROJECT_AMBIGUOUS',
          "The task's project is not uniquely open.",
          'Open exactly one window for the original project, or pass its existing --binding-id.',
        );
      bindingId = (
        await invoke('target_project', {
          windowId: windows[0].windowId,
          projectId,
          access: 'read',
          clientId: randomUUID(),
          clientName: 'OpenKino task wait',
        })
      ).bindingId;
      if (typeof bindingId !== 'string') throw new Error('Missing wait binding');
      ownsBinding = true;
    }
  }
  const tasks = new Map(),
    nodes = new Map();
  const snapshot = async () => {
    const data = await invoke('track_progress', { bindingId, action: 'get', taskIds, waitMs: 0 });
    projectId ??= data.projectId;
    for (const task of data.tasks ?? [])
      if (taskIds.includes(task.id)) tasks.set(task.id, { ...tasks.get(task.id), ...task });
    if (tasks.size !== taskIds.length)
      throw new ControlError(
        'WAIT_TASK_MISSING',
        'The original task could not be read.',
        'Check track_progress with the same IDs and project. Do not resubmit generation.',
      );
  };
  try {
    // Capture the cursor BEFORE the snapshot so a completion between the initial
    // read and subscription is retained by the event stream.
    // `types` selects the event stream; taskIds alone would read task snapshots, which carry no cursor.
    let batch = await invoke('track_progress', {
      bindingId,
      taskIds,
      types: ['task.succeeded', 'task.failed', 'task.cancelled', 'task.interrupted'],
      waitMs: 0,
    });
    let cursor = batch.lastSeq,
      streamId = batch.streamId;
    projectId ??= batch.projectId;
    await snapshot();
    while (taskIds.some(id => !terminalTaskStatuses.has(tasks.get(id)?.status))) {
      batch = await invoke('track_progress', {
        bindingId,
        taskIds,
        afterSeq: cursor,
        waitMs: Math.max(0, Math.min(30000, Math.floor(deadline - now()))),
      });
      const reset = streamId !== batch.streamId;
      cursor = batch.lastSeq;
      streamId = batch.streamId;
      for (const event of batch.events ?? []) {
        if (!taskIds.includes(event.taskId)) continue;
        tasks.set(event.taskId, { ...tasks.get(event.taskId), ...event, id: event.taskId });
      }
      // Reconcile real events or stream gaps, preserving saved task receipts.
      // Empty long-poll timeouts do not trigger task-status polling.
      if (batch.historyLost || reset || batch.events?.length) await snapshot();
    }
    const nodeIds = [...new Set([...tasks.values()].map(task => task.nodeId).filter(Boolean))];
    for (let offset = 0; offset < nodeIds.length; offset += 8) {
      const data = await invoke('canvas_read_nodes', {
        bindingId,
        nodeIds: nodeIds.slice(offset, offset + 8),
        fields: ['title'],
      });
      for (const node of data.nodes ?? []) nodes.set(node.id ?? node.nodeId, node);
    }
    const results = taskIds.map(taskId => {
      const task = tasks.get(taskId),
        node = nodes.get(task.nodeId);
      return {
        taskId,
        status: task.status,
        nodeId: task.nodeId,
        nodeTitle: node?.title ?? task.nodeTitle ?? task.nodeId,
        deepLink: node?.deepLink ?? task.deepLink,
        resultAssetIds: task.resultAssetIds ?? [],
        ...(task.error === undefined ? {} : { error: task.error }),
      };
    });
    const summary = results
      .map(
        task =>
          `${task.status === 'succeeded' ? 'SUCCESS' : 'FAILED'} ${String(task.nodeTitle).replace(/[\r\n]/g, ' ')} (${task.taskId}; ${task.status})${task.deepLink ? ` ${task.deepLink}` : ''}${task.error === undefined ? '' : ` error=${JSON.stringify(task.error)}`}`,
      )
      .join('\n');
    return { exitCode: rewake ? 2 : 0, summary, tasks: results };
  } finally {
    if (ownsBinding) await call('target_project', { bindingId }, 3000).catch(() => {});
  }
}

const reconnectableWaitErrors = new Set(['CONNECTION_FAILED', 'DESCRIPTOR_UNAVAILABLE', 'INVALID_DESCRIPTOR']);
/** App restarts rotate the endpoint and drop bindings; rediscover the project until the deadline. */
export async function waitWithReconnect(
  options,
  attempt,
  {
    now = Date.now,
    sleep = ms => new Promise(done => setTimeout(done, ms)),
    retryMs = 10_000,
    maxOutageMs = 600_000,
  } = {},
) {
  // Manual waits fail fast; only a hook waiter outlives an App restart.
  if (!options.rewake) return attempt(options);
  const deadline = now() + options.timeout * 1000;
  let current = options,
    reconnecting = false,
    outageSince;
  for (;;) {
    const started = now();
    try {
      return await attempt(current);
    } catch (error) {
      const remaining = deadline - now();
      // A long-lived attempt means the reconnect worked; a later crash starts a new outage.
      if (now() - started > 30_000) outageSince = undefined;
      // After a restart the project window may still be opening.
      // A quitting or restarting App aborts in-flight waits and refuses its closing windows
      // before the socket drops (reasons from electron/main.ts connect/invalidReason). An
      // explicit disconnect ("连接已结束") is honoured, not retried.
      const aborted =
        error instanceof ControlError &&
        error.code === 'WAIT_TOOL_FAILED' &&
        /\baborted\b|指定画布窗口不可用|应用正在退出|原窗口已关闭/i.test(error.nextAction ?? '');
      const retryable =
        error instanceof ControlError &&
        (reconnectableWaitErrors.has(error.code) ||
          aborted ||
          (reconnecting && ['WAIT_TASK_NOT_FOUND', 'WAIT_PROJECT_AMBIGUOUS'].includes(error.code)));
      outageSince ??= now();
      if (!retryable || remaining <= retryMs || now() - outageSince >= maxOutageMs) throw error;
      reconnecting = true;
      await sleep(retryMs);
      // The old binding died with the old process; resolve by project or task IDs instead.
      current = { ...options, bindingId: undefined, timeout: (deadline - now()) / 1000 };
    }
  }
}

async function main() {
  const activeClients = new Set();
  const defaultDataDir =
    process.platform === 'win32'
      ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), brand.appName || 'OpenKino')
      : join(homedir(), 'Library', 'Application Support', brand.appName || 'OpenKino');
  const root = (currentRoot = resolve(take('--data-dir') ?? process.env.STUDIO_DATA_DIR ?? defaultDataDir));
  const command = (currentCommand = args.shift() ?? 'help');
  if (['guide', 'skills', 'skill'].includes(command)) {
    const skillsRoot =
      typeof __dirname === 'string'
        ? join(__dirname, 'skills')
        : fileURLToPath(new URL('../../skills', import.meta.url));
    const { skills } = JSON.parse(await readFile(join(skillsRoot, 'registry.json'), 'utf8'));
    if (command === 'skill') {
      if (args.length !== 1 || !skills.some(skill => skill.id === args[0]))
        throw new ControlError(
          'INVALID_ARGUMENTS',
          'Unknown Skill id or invalid arguments.',
          'Run skills for available ids.',
        );
      console.log(await readFile(join(skillsRoot, args[0], 'SKILL.md'), 'utf8'));
    } else {
      if (args.length)
        throw new ControlError('INVALID_ARGUMENTS', 'Unexpected arguments.', 'Run guide or skills without arguments.');
      if (command === 'guide')
        console.log(
          formatExternalAgentInstructions(
            controlProfile(root).launcher,
            root,
            undefined,
            typeof __OPENKINO_DISTRIBUTION__ !== 'undefined' &&
              __OPENKINO_DISTRIBUTION__ &&
              brand.protocolScheme === 'openkino',
          ),
        );
      console.log(skills.map(skill => `${skill.id}\t${skill.description}`).join('\n'));
    }
    return;
  }
  const clientId =
    take('--client-id') ?? process.env.STUDIO_AGENT_CLIENT_ID ?? (command === 'mcp' ? randomUUID() : undefined);
  const toolName = command === 'tools' ? take('--name') : undefined;
  const toolSearch = command === 'tools' ? take('--search') : undefined;
  const toolWorkflow = command === 'tools' ? take('--workflow') : undefined;
  const toolAction = command === 'tools' ? take('--action') : undefined;
  const compactIndex = ['call', 'windows'].includes(command) ? args.indexOf('--compact') : -1;
  const compact = compactIndex >= 0;
  if (compact) args.splice(compactIndex, 1);
  const imagesDirectory = command === 'call' ? take('--images-dir') : undefined;
  let waitOptions;
  if (command === 'wait') {
    const rawTasks = take('--task'),
      bindingId = take('--binding-id'),
      projectId = take('--project-id'),
      rawTimeout = take('--timeout');
    const fromHook = args.includes('--from-hook'),
      rewake = args.includes('--rewake');
    for (const flag of ['--from-hook', '--rewake']) {
      const index = args.indexOf(flag);
      if (index >= 0) args.splice(index, 1);
    }
    let hook = {};
    if (fromHook) {
      let input = '';
      for await (const chunk of process.stdin) {
        input += chunk;
        if (Buffer.byteLength(input) > 4 * 1024 * 1024)
          throw new ControlError(
            'INVALID_ARGUMENTS',
            'Hook payload exceeds 4 MiB.',
            'Supply only the original tool response.',
          );
      }
      try {
        hook = parseWaitHook(input);
      } catch {
        throw new ControlError(
          'INVALID_ARGUMENTS',
          'Hook input must be JSON.',
          'Pipe the original PostToolUse hook payload to wait --from-hook.',
        );
      }
    }
    const taskIds = rawTasks === undefined ? (hook.taskIds ?? []) : rawTasks.split(',');
    if (args.length)
      throw new ControlError('INVALID_ARGUMENTS', 'Unexpected wait arguments.', 'Run --help for syntax.');
    if (!taskIds.length && fromHook) return;
    if (!taskIds.length) throw new ControlError('INVALID_ARGUMENTS', 'Missing task IDs.', 'Use wait --task ID[,ID].');
    waitOptions = {
      taskIds,
      bindingId: bindingId ?? hook.bindingId,
      projectId: projectId ?? hook.projectId,
      // A hook waiter must finish before the hook's own 14400s kill so its last report survives.
      timeout: rawTimeout === undefined ? (fromHook ? 14340 : 14400) : Number(rawTimeout),
      rewake,
    };
  }
  if (toolAction !== undefined && !toolName)
    throw new ControlError(
      'INVALID_ARGUMENTS',
      '--action requires --name TOOL.',
      'Search capability summaries first; request action parameters only when executing.',
    );
  if (toolSearch !== undefined && (!toolSearch.trim() || toolSearch.length > 200))
    throw new ControlError(
      'INVALID_ARGUMENTS',
      'Search needs 1–200 characters.',
      'Use tools --search with short Chinese/English keywords.',
    );
  const summaryIndex = command === 'tools' ? args.indexOf('--summary') : -1;
  const toolSummary = summaryIndex >= 0;
  if (toolSummary) args.splice(summaryIndex, 1);
  if (toolName && (toolSummary || toolSearch !== undefined || toolWorkflow !== undefined))
    throw new ControlError(
      'INVALID_ARGUMENTS',
      'Use tools --name TOOL alone, or tools --summary/--search KEYWORDS/--workflow WORKFLOW.',
      'List the compact catalog, then request one exact schema.',
    );
  if (['help', '--help', '-h'].includes(command)) {
    console.log(`OpenKino CLI — run this executable directly, do not cd into it:
  ${controlProfile(root).launcher}

Fast path (CLI needs no setup or MCP registration):
  1. windows --compact
  2. call target_project --compact '{"windowId":1,"projectId":"EXACT_ID_FROM_WINDOWS","access":"read"}'
     BOTH IDs required. Use access=edit only for user-requested edits.
     Reuse returned bindingId/clientId.
  3. tools --search "整理"    Find tools by Chinese/English keywords
     Capability question only? Answer from this summary; stop here.
     tools --name TOOL --action VALUE   Help for an action/operation/kind value
     tools --name TOOL       Full reference, or when action is unknown
  4. call TOOL --compact --input arguments.json
     For images: add --images-dir ./previews, then open returned image_file.path
     with an image-capable tool (Claude Code: Read). Never cat/base64 the files.

Other commands:
  guide                      App instructions and Skill index (offline)
  skills                     Bundled Skill index (offline)
  skill ID                   Print a bundled SKILL.md (offline)
  tools --summary            Compact categorized directory
  tools --workflow image     Task directory: core/image/video/media-post/organize/generate/drawing/recover/all
  tools                      Full schemas (usually unnecessary)
  doctor [--client auto]      Diagnose connection and local client registrations
  wait --task ID[,ID] [--binding-id ID] [--timeout 14400] [--rewake]
                             Wait for every task's saved terminal result
                             Bare task IDs must match exactly one open project
  wait --from-hook           Read taskId/taskIds from PostToolUse stdin JSON
                             --project-id ID opens an exact read-only binding
                             Exit 0: all terminal; --rewake: exit 2 + stderr summary
                             Exit 1: timeout/connection/error; default timeout 14400s
  setup [--client claude|codex|agy|grok|auto]  Register local MCP clients
  remove [--client claude|codex|agy|grok|auto] Remove only matching entries and their hook
  doctor --prune [--apply]   List OpenKino entries and hooks whose launcher is gone; --apply removes them
  mcp                        stdio bridge for MCP clients

Prefer presets, then batch edits; audio sequences use canvas_run_steps.
Source checkout: node scripts/canvas-control.mjs (Node 22+).
setup/doctor: --desktop-number NUMBER adds the desktop number to the registration name; binding still requires exact window/project IDs.
setup/doctor/remove: --name NAME selects an explicit MCP registration name.
Options: --data-dir PATH, --client-id UUID (or STUDIO_AGENT_CLIENT_ID).
Each Agent keeps its clientId for reconnecting and receipt recovery.
Standalone receipts: call track_progress with bindingId and the original
operationId, using the same clientId/project/access as the original operation.
For canvas_run_steps step operationIds, call canvas_run_steps with bindingId,
action="get" and the ORIGINAL runId; inspect items[].steps[] status/outputs/error.
not_found from track_progress does not prove that a step did not commit.
Never restart a run or resubmit a paid request merely because a receipt is missing.
Use the intended running OpenKino profile. No manual token copying.
External control must be enabled; project authorization is separate.
JSON goes to stdout; errors exit nonzero; no automatic write retries.
--compact returns {data:...} for single JSON text results, preserving metadata
and isError; otherwise the original envelope. Default format is unchanged.
--images-dir DIR saves image blocks in a unique private subdirectory and returns
image_file blocks (path, mimeType, bytes, sha256). Text/metadata/errors stay intact.
Example content: [{"type":"text","text":"..."},{"type":"image_file","path":"/absolute/1.jpg",...}]
The directory is created for you. Read this short JSON directly, then open path;
no base64 decoding or jq structure discovery is needed. path is on the block.
Files persist until you remove them; reuse for follow-up questions. Limit: 32
images / 32 MiB per result. This option is CLI-only; MCP returns native images.
Reuse returned IDs/versions. Read only missing fields; verify edited results.
MCP stdout is reserved exclusively for protocol messages.`);
    return;
  }
  if (!['mcp', 'windows', 'tools', 'call', 'setup', 'doctor', 'wait', 'remove'].includes(command))
    throw new ControlError(
      'INVALID_ARGUMENTS',
      'Unknown command.',
      'Use tools --summary, tools --search KEYWORDS, tools --name TOOL, windows, or call TOOL --input FILE.json. Run --help for connection syntax.',
    );
  const registrationCommand = ['setup', 'doctor', 'remove'].includes(command);
  const flag = name => {
    const index = args.indexOf(name);
    if (index < 0) return false;
    args.splice(index, 1);
    return true;
  };
  const pruneRequested = command === 'doctor' && flag('--prune');
  const pruneApply = pruneRequested && flag('--apply');
  const desktopNumberArg = registrationCommand ? take('--desktop-number') : undefined;
  if (desktopNumberArg !== undefined && !/^[1-9][0-9]*$/.test(desktopNumberArg))
    throw new ControlError(
      'INVALID_ARGUMENTS',
      'Invalid desktop number.',
      'Use --desktop-number with a positive integer.',
    );
  const desktopNumber = desktopNumberArg === undefined ? undefined : Number(desktopNumberArg);
  const registrationClient = registrationCommand
    ? (take('--client') ?? (command === 'doctor' ? 'auto' : 'claude'))
    : undefined;
  const registrationName = registrationCommand ? take('--name') : undefined;
  if (registrationCommand) selectedClients(registrationClient);
  if (command !== 'call' && args.length)
    throw new ControlError('INVALID_ARGUMENTS', 'Unexpected arguments.', 'Run --help for syntax.');
  // Read a fresh descriptor for each request. App restart rotates the endpoint
  // and token; reconnecting transport must never replay an uncertain write.
  const readDescriptor = async () => {
    let descriptor;
    try {
      descriptor = JSON.parse(await readFile(join(resolve(root), 'desktop-control', 'connection.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    }
    if (
      descriptor.version !== 1 ||
      !/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(descriptor.url) ||
      !/^[a-f0-9]{64}$/.test(descriptor.token)
    )
      throw new ControlError(
        'INVALID_DESCRIPTOR',
        'Invalid local desktop connection descriptor.',
        'Restart the intended OpenKino profile to refresh its local descriptor. No remote endpoint was contacted.',
      );
    return descriptor;
  };
  const liveDescriptor = async () => {
    const descriptor = await readDescriptor();
    if (!descriptor || descriptor.pid === undefined) return descriptor;
    try {
      process.kill(descriptor.pid, 0);
      return descriptor;
    } catch (error) {
      if (error.code === 'ESRCH') return undefined;
      throw error;
    }
  };
  let starting;
  const ensureDescriptor = async () => {
    const descriptor = await liveDescriptor();
    if (descriptor) return descriptor;
    starting ??= (async () => {
      let launch;
      try {
        launch = JSON.parse(await readFile(join(root, 'desktop-control', 'launch.json'), 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        throw new ControlError(
          'DESCRIPTOR_UNAVAILABLE',
          'Desktop control descriptor is unavailable.',
          'Start the intended OpenKino profile once to install its launcher.',
        );
      }
      const env = { ...process.env, STUDIO_DATA_DIR: root };
      delete env.ELECTRON_RUN_AS_NODE;
      const appBundle =
        process.platform === 'darwin'
          ? launch.executable.match(/^(.*?\.app)(?:\/Contents\/MacOS\/[^/]+)?$/)?.[1]
          : undefined;
      const envArgs = Object.entries(env)
        .filter(([k, v]) => /^(?:STUDIO_|OPENKINO_|TEST_)/.test(k) && typeof v === 'string')
        .flatMap(([k, v]) => ['--env', `${k}=${v}`]);
      const child = appBundle
        ? spawn(
            'open',
            [
              '-g',
              '-j',
              '-n',
              '-a',
              appBundle,
              ...envArgs,
              '--args',
              ...(launch.appPath ? [launch.appPath] : []),
              '--headless',
            ],
            { env, detached: true, stdio: 'ignore' },
          )
        : spawn(launch.executable, [...(launch.appPath ? [launch.appPath] : []), '--headless'], {
            env,
            detached: true,
            stdio: 'ignore',
          });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const ready = await liveDescriptor();
        if (ready) return ready;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new ControlError(
        'START_TIMEOUT',
        'OpenKino did not publish its connection descriptor in time.',
        'Check the intended profile and its startup logs. No tool call was sent.',
      );
    })();
    try {
      return await starting;
    } finally {
      starting = undefined;
    }
  };
  const withClient = async action => {
    const descriptor = await ensureDescriptor();
    const client = new Client({ name: 'openkino-control', version: '1.0.0' });
    activeClients.add(client);
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(descriptor.url), {
          requestInit: {
            headers: { Authorization: `Bearer ${descriptor.token}`, 'X-OpenKino-Client-Session': randomUUID() },
            ...(command === 'wait' ? {} : { signal: AbortSignal.timeout(600_000) }),
          },
        }),
        { timeout: 10_000 },
      );
      return await action(client);
    } catch (error) {
      if (error instanceof ControlError) throw error;
      // The cause, with the bearer token taken out (a transport error can quote the request).
      const cause = String(error?.message ?? error).replaceAll(descriptor.token, '<token>');
      throw new ControlError(
        'CONNECTION_FAILED',
        `The local OpenKino request could not be completed: ${cause}`,
        'Check doctor and the intended running profile. For uncertain writes, query track_progress with the original operationId; do not replay writes automatically.',
      );
    } finally {
      activeClients.delete(client);
      await client.close();
    }
  };
  const notRunning = `OpenKino 未运行（数据目录 ${resolve(root)}），本次未执行。请打开 OpenKino 后重试同一调用；之前的绑定需要重新 target_project。`;
  const appRunning = async () => {
    try {
      process.kill(
        JSON.parse(await readFile(join(resolve(root), 'desktop-control', 'connection.json'), 'utf8')).pid,
        0,
      );
      return true;
    } catch {
      return false;
    }
  };
  const unavailable =
    'OpenKino connection unavailable. Open OpenKino and check its external Agent diagnostics. No write was retried. If a prior write is uncertain, reconnect to the same project and query track_progress with the original operationId.';
  if (command === 'wait') {
    const result = await waitWithReconnect(waitOptions, options =>
      withClient(client =>
        waitForTasks(options, (name, input, remaining) =>
          client.callTool({ name, arguments: input }, undefined, {
            timeout: Math.max(1, Math.min(35000, remaining + 1000)),
          }),
        ),
      ),
    ).catch(error => {
      // A rewake waiter must always close the loop: an unconfirmed outcome is still an event.
      if (!waitOptions.rewake) throw error;
      const safe =
        error instanceof ControlError
          ? error
          : new ControlError(
              'CLI_FAILED',
              'Task wait failed.',
              'Query track_progress with the same task IDs. Do not resubmit generation.',
            );
      return {
        exitCode: 2,
        summary: `UNCONFIRMED ${waitOptions.taskIds.join(',')}: ${safe.code} ${safe.message} ${safe.nextAction}\nThe final status was not observed. Query track_progress with these task IDs before reporting; do not resubmit generation.`,
      };
    });
    if (result.summary) (result.exitCode === 2 ? console.error : console.log)(result.summary);
    process.exitCode = result.exitCode;
    return;
  }
  if (pruneRequested) {
    console.log(JSON.stringify(await pruneClients(root, { apply: pruneApply }), null, 2));
    return;
  }
  if (registrationCommand) {
    const probe = () =>
      withClient(async client => {
        const result = await client.callTool({ name: 'list_projects', arguments: {} }, undefined, { timeout: 10_000 });
        if (result.isError)
          throw new ControlError(
            'SERVICE_CHECK_FAILED',
            'Desktop window discovery failed.',
            'Check the intended OpenKino profile. No project was bound.',
          );
        const windows = JSON.parse(result.content.find(c => c.type === 'text').text).windows;
        const tools = await client.listTools({}, { timeout: 10_000 });
        return { windows, toolCount: tools.tools.length };
      });
    const result = await manageClients(root, probe, {
      action: command,
      client: registrationClient,
      desktopNumber,
      name: registrationName,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === 'mcp') {
    // Keep one session per descriptor instead of a full handshake per
    // request. The descriptor is still read every time: an app restart
    // rotates url/token and replaces the session. A failed request drops the
    // session; only tools/list is retried, a tool call is never replayed.
    // No client-wide abort signal: it would expire a long-lived session.
    let session;
    const connect = async descriptor => {
      // OpenKino asks the Agent's own client to confirm when it has no window to show.
      const elicit = server.getClientCapabilities()?.elicitation?.form !== undefined;
      const client = new Client(
        { name: 'canvas-control', version: '1.0.0' },
        elicit ? { capabilities: { elicitation: { form: {} } } } : undefined,
      );
      if (elicit) client.setRequestHandler(ElicitRequestSchema, request => server.elicitInput(request.params));
      activeClients.add(client);
      try {
        await client.connect(
          new StreamableHTTPClientTransport(new URL(descriptor.url), {
            requestInit: {
              headers: {
                Authorization: `Bearer ${descriptor.token}`,
                'X-OpenKino-Client-Session': randomUUID(),
                ...(elicit ? { 'X-OpenKino-Elicitation': 'form' } : {}),
              },
            },
          }),
          { timeout: 10_000 },
        );
        return client;
      } catch (error) {
        activeClients.delete(client);
        await client.close().catch(() => {});
        throw error;
      }
    };
    const drop = async stale => {
      if (session === stale) session = undefined;
      const client = await stale.ready.catch(() => undefined);
      if (client) {
        activeClients.delete(client);
        await client.close().catch(() => {});
      }
    };
    const withSession = async (action, retryStale = false) => {
      const descriptor = await ensureDescriptor(),
        key = `${descriptor.url} ${descriptor.token}`;
      if (session && session.key !== key) await drop(session);
      const reused = Boolean(session);
      session ??= { key, ready: connect(descriptor) };
      const current = session;
      try {
        return await action(await current.ready);
      } catch (error) {
        await drop(current);
        if (retryStale && reused) return withSession(action);
        throw error;
      }
    };
    const server = new Server(
      { name: 'openkino-desktop', version: '1.0.0' },
      { capabilities: { tools: { listChanged: true } }, instructions: externalServerInstructions },
    );
    // OpenKino closed: list the tools from the build-time snapshot without starting the app,
    // then tell the client to list again once it is reachable.
    const readToolsSnapshot = async () => {
      for (const candidate of [
        join(resolve(root), 'desktop-control', 'tools.json'),
        join(dirname(resolve(process.argv[1] ?? '.')), 'tools.json'),
        resolve('dist-electron', 'tools.json'),
      ]) {
        try {
          return JSON.parse(await readFile(candidate, 'utf8')).tools;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      throw new ControlError(
        'TOOLS_SNAPSHOT_UNAVAILABLE',
        'Tool catalog snapshot is unavailable.',
        'Run npm run build to generate the tool catalog snapshot.',
      );
    };
    let watcher;
    const awaitApp = () => {
      if (watcher) return;
      try {
        watcher = watch(join(resolve(root), 'desktop-control'), (_event, file) => {
          if (file !== 'connection.json') return;
          void liveDescriptor()
            .then(live => (live ? withSession(client => client.listTools()) : Promise.reject()))
            .then(
              async () => {
                watcher?.close();
                watcher = undefined;
                await server.sendToolListChanged();
              },
              () => {},
            );
        });
      } catch {}
    };
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      if (await liveDescriptor()) {
        try {
          return await withSession(client => client.listTools(), true);
        } catch {}
      }
      const tools = await readToolsSnapshot();
      awaitApp();
      return { tools };
    });
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const reported = server.getClientVersion()?.name,
        clientName = request.params.arguments?.clientName ?? knownAgentName(reported) ?? reported;
      const params =
        request.params.name === 'target_project'
          ? {
              ...request.params,
              arguments: {
                ...request.params.arguments,
                clientId: request.params.arguments?.clientId ?? clientId,
                ...(clientName ? { clientName: String(clientName).slice(0, 120) } : {}),
              },
            }
          : request.params;
      try {
        const result = await withSession(client =>
          client.callTool(params, undefined, { timeout: 600_000, signal: extra.signal }),
        );
        // Remember what this session bound so it can unbind when the Agent exits.
        if (request.params.name === 'target_project' && !result.isError) {
          try {
            const id = JSON.parse(result.content.find(c => c.type === 'text').text).bindingId;
            if (typeof id === 'string') opened.add(id);
          } catch {}
        }
        if (request.params.name === 'desktop_release') {
          opened.delete(request.params.arguments?.bindingId);
        }
        return result;
      } catch (error) {
        if (error instanceof ControlError && error.code === 'DESCRIPTOR_UNAVAILABLE' && !(await appRunning()))
          return { isError: true, content: [{ type: 'text', text: notRunning }] };
        return {
          isError: true,
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
        };
      }
    });
    const transport = new StdioServerTransport();
    const opened = new Set();
    let stopping;
    // The Agent's MCP session ended: release its bindings so OpenKino stops
    // showing it as connected. Bounded, best effort; OpenKino may be gone.
    const shutdown = () =>
      (stopping ??= (async () => {
        const release =
          opened.size && (await liveDescriptor())
            ? Promise.allSettled(
                [...opened].map(bindingId =>
                  withSession(client =>
                    client.callTool({ name: 'desktop_release', arguments: { bindingId } }, undefined, {
                      timeout: 3000,
                    }),
                  ),
                ),
              )
            : Promise.resolve();
        await Promise.race([release, new Promise(resolve => setTimeout(resolve, 4000).unref())]);
        watcher?.close();
        await server.close();
        await Promise.allSettled([...activeClients].map(client => client.close()));
      })());
    process.once('SIGINT', () => {
      void shutdown();
    });
    process.once('SIGTERM', () => {
      void shutdown();
    });
    process.stdin.once('end', () => {
      void shutdown();
    });
    await server.connect(transport);
    return;
  }
  let result;
  if (command === 'tools') {
    const catalog = await withClient(client => client.listTools());
    if (toolName) {
      const tool = catalog.tools.find(t => t.name === toolName);
      if (!tool)
        throw new ControlError(
          'UNKNOWN_TOOL',
          'The requested tool does not exist in this runtime.',
          'Run tools --summary and use an exact tool name; no operation was executed.',
        );
      result = toolAction === undefined ? { tools: [tool] } : actionHelp(tool, toolAction);
      if (result.error)
        throw new ControlError(
          'UNKNOWN_ACTION',
          `Unknown action for this tool. Available actions: ${result.availableActions.join(', ') || 'none'}.`,
          'Use tools --name TOOL for the current full reference. No operation was executed.',
        );
    } else if (toolWorkflow !== undefined) {
      result = discoverTools(catalog.tools, {
        action: toolSearch === undefined ? 'list' : 'search',
        workflow: toolWorkflow,
        query: toolSearch,
        limit: 100,
      });
      if (result.error)
        throw new ControlError(
          'INVALID_ARGUMENTS',
          'Unknown workflow.',
          'Use core/image/video/media-post/organize/generate/drawing/recover/all. No operation executed.',
        );
    } else if (toolSummary || toolSearch !== undefined) result = summarizeTools(catalog.tools, toolSearch);
    else result = catalog;
  } else {
    const name = command === 'windows' ? 'list_projects' : args.shift();
    if (!name) throw new ControlError('INVALID_ARGUMENTS', 'Missing tool name.', 'Run --help for syntax.');
    const file = take('--input');
    let input;
    if (file && !/^[\s]*[[{]/.test(file)) {
      try {
        input = await readFile(resolve(file), 'utf8');
      } catch {
        throw new ControlError(
          'INPUT_FILE_UNREADABLE',
          'Could not read the argument JSON file; no tool was called.',
          'Use call TOOL \'{"key":"value"}\', --input \'{"key":"value"}\', or --input /path/to/arguments.json. Do not reconnect for this error.',
        );
      }
    } else input = file ?? args.shift() ?? '{}';
    if (args.length) throw new ControlError('INVALID_ARGUMENTS', 'Unexpected arguments.', 'Run --help for syntax.');
    let parsed;
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new ControlError(
        'INVALID_ARGUMENTS',
        'Tool arguments must be valid JSON.',
        'Use call TOOL --input FILE.json, with a JSON object.',
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new ControlError(
        'INVALID_ARGUMENTS',
        'Tool arguments must be a JSON object.',
        'Use call TOOL --input FILE.json.',
      );
    // Name the host Agent and give it one stable identity per session, so repeated
    // `call target_project` from the same Agent reuse its binding.
    const host = name === 'target_project' ? hostAgentProcess() : undefined;
    const toolArgs =
      name === 'target_project'
        ? {
            ...parsed,
            clientId: parsed.clientId ?? clientId ?? agentClientId(host) ?? randomUUID(),
            ...(!parsed.clientName && host ? { clientName: host.name } : {}),
          }
        : parsed;
    const imageOutput = imagesDirectory === undefined ? undefined : await createImageOutput(imagesDirectory);
    try {
      const params = { name, arguments: toolArgs };
      result = await withClient(client => client.callTool(params, undefined, { timeout: 600_000 }));
      if (imageOutput) result = await imageOutput.save(result);
    } finally {
      await imageOutput?.close();
    }
    if (result.isError) process.exitCode = 1;
    if (compact) result = compactToolResult(result);
  }
  console.log(JSON.stringify(result, null, compact ? undefined : 2));
}

if (
  (typeof require === 'function' && typeof module !== 'undefined' && require.main === module) ||
  (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
)
  main().catch(error => {
    // Transport exceptions can contain request headers; never print bearer credentials.
    const safe =
      error instanceof ControlError
        ? error
        : new ControlError(
            'CLI_FAILED',
            'Canvas control failed.',
            'Check command arguments and --data-dir. No operation was retried. For uncertain writes, query track_progress with the original operationId.',
          );
    const result = {
      status: 'error',
      code: safe.code,
      message: safe.message,
      nextAction: safe.nextAction,
      retrySafe: false,
      ...(Array.isArray(safe.attempts) ? { attempts: safe.attempts } : {}),
      ...(currentRoot ? controlProfile(currentRoot) : {}),
    };
    // Never contaminate stdio MCP stdout with diagnostics.
    if (currentCommand === 'mcp') console.error(JSON.stringify(result));
    else console.log(JSON.stringify(result, null, 2));
    process.exitCode = 1;
  });
