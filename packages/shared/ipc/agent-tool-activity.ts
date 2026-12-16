// Agent tool activity reads structured results without changing the recorded calls.
import { formatInvalidInput } from './agent-tool-errors';
import type { AgentPart } from './agent-chat-contract';
import { desktopMessage } from '../i18n/desktop-i18n';
import type { DesktopLocale } from './desktop-language';
import type { AgentActivityMessageId } from '../i18n/locales/agent-activity.en';

type Rec = Record<string, unknown>;

/** The common display shape built from Agent transcript tool parts. */
export interface ToolActivity {
  name: string;
  args: unknown;
  result: unknown;
  status: 'calling' | 'completed' | 'error';
}

const MEDIA_FILE = /\.(?:mp4|mov|m4v|mkv|webm|avi|mp3|wav|aac|m4a|flac|ogg|png|jpe?g|gif|webp|bmp|svg|heic|avif)$/i;

function toRecord(value: unknown): Rec | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Rec) : undefined;
}

function safeParseJson(value: unknown): unknown {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * Strips the transport prefix: `mcp__server__tool` (Claude Code), `mcp.server.tool` (Codex) and `openkino.tool`.
 * Codex also reports non-MCP work by display text: `View Image <path>`, `Editing files`, or the shell command itself.
 */
export function canonicalToolName(name: string): string {
  const claude = /^mcp__.+?__(.+)$/.exec(name);
  if (claude) return claude[1];
  const codex = /^mcp\.[^.]+\.(.+)$/.exec(name);
  if (codex) return codex[1];
  const dotted = /^(?:openkino|openkino_desktop)\.(.+)$/.exec(name);
  if (dotted) return dotted[1];
  if (name === 'View Image' || name.startsWith('View Image ')) return 'View Image';
  if (name === 'Editing files') return 'Edit';
  if (!/^[A-Za-z][\w-]*$/.test(name)) return 'Bash';
  return name;
}

// ---------------------------------------------------------------------------------------------
// Steps: every tool the Agent can call maps to one user-facing step. A step message selects on
// `state`: running ("Reading the canvas"), done ("Read the canvas") and other, the bare action
// shown on failed rows and permission cards ("Read the canvas" + a Failed badge).
// ---------------------------------------------------------------------------------------------

type StepId = AgentActivityMessageId extends infer Id
  ? Id extends `agentActivity.step.${infer Key}`
    ? Key
    : never
  : never;
type StepState = 'running' | 'done' | 'other';
export type ToolIconKind = 'generate' | 'command' | 'web' | 'search' | 'edit' | 'read' | 'skill' | 'other';
interface Step {
  id: StepId;
  icon: ToolIconKind;
}

const step = (id: StepId, icon: ToolIconKind): Step => ({ id, icon });
const each = <T>(names: string[], value: T): Record<string, T> => Object.fromEntries(names.map(name => [name, value]));

const COMMAND_TOOLS = new Set(['Bash', 'bash']);
const READ_FILE = step('agent.readFile', 'read');
const VIEW_MEDIA = step('agent.viewMedia', 'read');

/** Steps that depend only on the tool name; argument-dependent tools are resolved in resolveStep. */
const TOOL_STEPS: Readonly<Record<string, Step>> = {
  // Built-in tools of the agent runtimes (pi, Claude Code, Codex).
  ...each(['Bash', 'bash'], step('agent.runCommand', 'command')),
  ...each(['View Image'], VIEW_MEDIA),
  ...each(['Edit', 'edit', 'MultiEdit', 'NotebookEdit'], step('agent.editFile', 'edit')),
  ...each(['Write', 'write'], step('agent.writeFile', 'edit')),
  ...each(['Grep', 'grep', 'Glob', 'find', 'ls'], step('agent.searchFiles', 'search')),
  WebSearch: step('agent.searchWeb', 'web'),
  WebFetch: step('agent.fetchPage', 'web'),
  ...each(['Skill', 'load_skill'], step('agent.loadSkill', 'skill')),
  ...each(['ToolSearch', 'tool_search'], step('agent.findTools', 'search')),
  ...each(['Task', 'Agent'], step('agent.delegate', 'skill')),
  ...each(['TaskOutput', 'BashOutput'], step('agent.checkBackground', 'read')),
  ...each(['TaskStop', 'KillShell'], step('agent.stopBackground', 'other')),
  ...each(['AskUserQuestion', 'canvas_request_form'], step('agent.askUser', 'other')),
  TodoWrite: step('agent.updateTodos', 'edit'),
  // Project binding and desktop control.
  target_project: step('project.connect', 'read'),
  ...each(['list_projects', 'get_active_project'], step('project.list', 'read')),
  create_project: step('project.create', 'edit'),
  desktop_release: step('project.release', 'other'),
  desktop_open_view: step('project.openView', 'other'),
  desktop_confirm: step('project.confirm', 'other'),
  canvas_rename_project: step('project.renameCanvas', 'edit'),
  ...each(['agent_chat_list', 'agent_chat_read'], step('chat.read', 'read')),
  agent_chat_send: step('chat.send', 'other'),
  agent_chat_wait: step('chat.wait', 'other'),
  agent_chat_cancel: step('chat.stop', 'other'),
  agent_chat_pending_approvals: step('chat.approvals', 'read'),
  agent_chat_respond_approval: step('chat.respondApproval', 'other'),
  // Canvas.
  canvas_get_context: step('canvas.overview', 'read'),
  canvas_query: step('canvas.search', 'search'),
  canvas_read_nodes: step('canvas.readNodes', 'read'),
  canvas_view: step('canvas.view', 'other'),
  canvas_create_node: step('canvas.createNode', 'edit'),
  canvas_update_node: step('canvas.updateNode', 'edit'),
  canvas_batch_edit: step('canvas.batchEdit', 'edit'),
  canvas_manage_nodes: step('canvas.arrange', 'edit'),
  canvas_set_references: step('canvas.references', 'edit'),
  canvas_adopt_media_version: step('canvas.adoptVersion', 'edit'),
  canvas_production_plan: step('canvas.plan', 'edit'),
  canvas_record_review: step('canvas.review', 'edit'),
  // Media in and out.
  canvas_import_files: step('media.import', 'edit'),
  add_canvas_media: step('media.addToEdit', 'edit'),
  canvas_download_url: step('media.download', 'web'),
  canvas_stage_assets: step('media.stage', 'read'),
  canvas_inspect_media: step('media.inspect', 'read'),
  canvas_video_overview: step('media.skimVideo', 'read'),
  canvas_video_inspect: step('media.studyVideo', 'read'),
  canvas_edit_media: step('media.process', 'edit'),
  canvas_run_steps: step('media.runSteps', 'edit'),
  canvas_transcription: step('media.transcribe', 'read'),
  ...each(['canvas_capture_webpage', 'capture_webpage_still'], step('media.captureWebpage', 'edit')),
  render_webpage_video: step('media.renderWebpage', 'edit'),
  canvas_share_webpage: step('media.shareWebpage', 'web'),
  list_connectors: step('connector.list', 'read'),
  manage_connectors: step('connector.manage', 'web'),
  google_drive_list_files: step('connector.driveList', 'read'),
  google_drive_import_file: step('connector.driveImport', 'web'),
  google_drive_upload_file: step('connector.driveUpload', 'web'),
  canvas_browser: step('media.browser', 'web'),
  canvas_fonts: step('media.fonts', 'other'),
  multicam_sync: step('media.multicam', 'edit'),
  // Generation.
  canvas_preview_generation: step('generate.previewPrompt', 'read'),
  canvas_platform: step('generate.platform', 'read'),
  // Video editor.
  create_from_nodes: step('editor.create', 'edit'),
  list_edits: step('editor.list', 'read'),
  list_edit_library: step('editor.list', 'read'),
  add_edit_library_item: step('editor.timeline', 'edit'),
  open_edit: step('editor.open', 'other'),
  read_edit: step('editor.read', 'read'),
  apply_edit: step('editor.timeline', 'edit'),
  export_edit: step('editor.export', 'edit'),
};

const GENERATE_STEPS: Readonly<Record<string, Step>> = {
  image: step('generate.image', 'generate'),
  video: step('generate.video', 'generate'),
  audio: step('generate.audio', 'generate'),
  text: step('generate.text', 'generate'),
};

function resolveStep(tool: ToolActivity): Step | undefined {
  const args = toRecord(tool.args) ?? {};
  const action = getStringArg(args, 'action');
  switch (tool.name) {
    case 'Read':
    case 'read':
    case 'read_file':
      return MEDIA_FILE.test(getFilePathArg(args)) ? VIEW_MEDIA : READ_FILE;
    case 'canvas_edit_history':
      return action === 'undo'
        ? step('history.undo', 'edit')
        : action === 'redo'
          ? step('history.redo', 'edit')
          : step('history.read', 'read');
    case 'desktop_language':
      return action === 'set' ? step('project.setLanguage', 'other') : step('project.readLanguage', 'read');
    // Claude Code first streams a call with empty input, so kind can still be missing while it runs.
    case 'canvas_generate_media':
      return GENERATE_STEPS[getStringArg(args, 'kind')] ?? step('generate.media', 'generate');
    case 'track_progress':
      if (action === 'cancel') return step('task.cancel', 'other');
      return action === 'wait' || 'afterSeq' in args || 'types' in args
        ? step('task.wait', 'read')
        : step('task.check', 'read');
  }
  return TOOL_STEPS[tool.name];
}

/** Changes an apply_edit call sends to Studio: each props edit counts, every other op is one change. */
function timelineChanges(tool: ToolActivity): number {
  const ops = (toRecord(tool.args) ?? {}).ops;
  return Array.isArray(ops)
    ? ops.reduce(
        (sum: number, op) => sum + (Array.isArray(toRecord(op)?.edits) ? (toRecord(op)!.edits as unknown[]).length : 1),
        0,
      )
    : 0;
}

/** An unlisted tool keeps its own name, made readable: `some_new_tool` → "Some new tool". */
function readableToolName(name: string): string {
  if (!/^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(name)) return name;
  const words = name.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function stepMessage(tools: ToolActivity[], state: StepState, locale: DesktopLocale): string {
  const first = tools[0];
  const resolved = resolveStep(first);
  if (!resolved)
    return desktopMessage(locale, 'agentActivity.step.unknown', { state, name: readableToolName(first.name) });
  const count =
    resolved.id === 'editor.timeline' ? { count: tools.reduce((sum, tool) => sum + timelineChanges(tool), 0) } : {};
  return desktopMessage(locale, `agentActivity.step.${resolved.id}`, { state, ...count });
}

function toolLabel(tool: ToolActivity, state: StepState, locale: DesktopLocale): string {
  // Claude Code asks the model to describe each shell command; that sentence says more than "Ran a command".
  const description = COMMAND_TOOLS.has(tool.name)
    ? getStringArg(toRecord(tool.args) ?? {}, 'description')
        .replaceAll(/\s+/g, ' ')
        .trim()
    : '';
  return description || stepMessage([tool], state, locale);
}

const SUMMARY_CLAUSES = 3;

function groupSummary(tools: ToolActivity[], locale: DesktopLocale): string {
  const finished = tools.filter(tool => settledStatus(tool) === 'completed');
  if (finished.length === 0) return desktopMessage(locale, 'agentActivity.summary.none');
  if (finished.length === 1) return toolLabel(finished[0], 'done', locale);
  const groups = new Map<string, ToolActivity[]>();
  for (const tool of finished) {
    const key = resolveStep(tool)?.id ?? `tool:${tool.name}`;
    groups.set(key, [...(groups.get(key) ?? []), tool]);
  }
  const clauses = [...groups.values()].map(calls => {
    const label = stepMessage(calls, 'done', locale);
    return calls.length > 1 && resolveStep(calls[0])?.id !== 'editor.timeline'
      ? desktopMessage(locale, 'agentActivity.summary.repeat', { label, count: calls.length })
      : label;
  });
  const shown = clauses.slice(0, SUMMARY_CLAUSES);
  if (clauses.length > SUMMARY_CLAUSES)
    shown.push(desktopMessage(locale, 'agentActivity.summary.more', { count: clauses.length - SUMMARY_CLAUSES }));
  return shown.join(desktopMessage(locale, 'agentActivity.summary.separator'));
}

/** A batch import that reports only failures (succeeded 0, failed > 0) did not complete, whatever the transport said. */
function settledStatus(tool: ToolActivity): ToolActivity['status'] {
  if (tool.status !== 'completed') return tool.status;
  const body = resultBody(tool.result);
  return body?.succeeded === 0 && typeof body.failed === 'number' && body.failed > 0 ? 'error' : 'completed';
}

/** The JSON object a tool returned, directly or as the text of its first content block. */
function resultBody(result: unknown): Rec | undefined {
  const value = readSerializedResult(result);
  const record = toRecord(value);
  const content = Array.isArray(value) ? value : record?.content;
  if (Array.isArray(content)) {
    const block = toRecord(content[0]);
    return block?.type === 'text' ? toRecord(safeParseJson(block.text)) : undefined;
  }
  return record;
}

// ---------------------------------------------------------------------------------------------
// Arguments and results
// ---------------------------------------------------------------------------------------------

function getStringArg(args: Rec, key: string): string {
  const value = args[key];
  return typeof value === 'string' ? value : '';
}

function getFilePathArg(args: Rec): string {
  return getStringArg(args, 'file_path') || getStringArg(args, 'path') || getStringArg(args, 'notebook_path');
}

function formatBashArgs(args: Rec): string {
  const command = getStringArg(args, 'command');
  const description = getStringArg(args, 'description');
  if (command && description) return `$ ${command}\n\ndescription: ${description}`;
  if (command) return `$ ${command}`;
  return description ? `$ ${description}` : '';
}

function formatSearchArgs(args: Rec): string {
  const pattern = getStringArg(args, 'pattern');
  const path = getStringArg(args, 'path');
  if (!pattern) return path;
  return path ? `"${pattern}" in ${path}` : `"${pattern}"`;
}

const TOOL_ARG_FORMATTERS: Readonly<Record<string, (args: Rec) => string>> = {
  ...each(['Bash', 'bash'], formatBashArgs),
  ...each(
    ['Read', 'read', 'read_file', 'Edit', 'edit', 'MultiEdit', 'NotebookEdit', 'Write', 'write', 'View Image'],
    getFilePathArg,
  ),
  ...each(['Grep', 'grep', 'Glob', 'find', 'ls'], formatSearchArgs),
};

function formatGenericArgs(args: Rec): string {
  return Object.entries(args)
    .map(
      ([key, value]) =>
        `${key}: ${typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? String(value))}`,
    )
    .join('\n');
}

export function formatToolArgs(toolName: string, args: unknown): string {
  if (args == null) return '';
  const toolArgs = toRecord(args) ?? {};
  const formatter = TOOL_ARG_FORMATTERS[toolName];
  return formatter ? formatter(toolArgs) : formatGenericArgs(toolArgs);
}

/** One line under the row phrase: the arguments that identify the call. */
export function summarizeToolArgs(toolName: string, args: unknown): string {
  const record = toRecord(args);
  if (!record) return '';
  const identifying = COMMAND_TOOLS.has(toolName) ? getStringArg(record, 'command') : formatToolArgs(toolName, args);
  const oneLine = identifying.replace(/^\$ /, '').split('\n')[0];
  if (TOOL_ARG_FORMATTERS[toolName]) return truncate(oneLine, 120);
  return truncate(
    Object.entries(record)
      .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
      .join(', '),
    120,
  );
}

type ToolPart = Extract<AgentPart, { type: 'tool' }>;
type ToolPartInput = Pick<ToolPart, 'name' | 'input' | 'output' | 'status'>;

function truncate(text: string, max: number): string {
  const characters = Array.from(text);
  return characters.length > max ? `${characters.slice(0, max).join('')}…` : text;
}

const MD_DETECT_RE = /^#{1,6}\s|^\s*[-*+]\s|^\s*\d+\.\s|```|^\s*>/m;

export type FormattedResult = { content: string; type: 'empty' | 'text' | 'markdown' | 'json' };

function isEmptyResult(result: unknown): boolean {
  if (result == null) return true;
  if (typeof result === 'string' && result.trim() === '') return true;
  return typeof result === 'object' && Object.keys(result).length === 0;
}

function readSerializedResult(result: unknown): unknown {
  if (typeof result !== 'string' || !/^[\s]*[[{]/.test(result)) return result;
  const parsed = safeParseJson(result);
  return typeof parsed === 'object' && parsed !== null ? parsed : result;
}

function unwrapResultString(result: unknown): string | null {
  if (typeof result === 'string') return result;
  const record = toRecord(result);
  if (!record) return null;
  return (
    [record.output, record.content, record.text].find((value): value is string => typeof value === 'string') ?? null
  );
}

function formatTextResult(text: string, detectMarkdown: boolean): FormattedResult {
  if (!text.trim()) return { content: '', type: 'empty' };
  if (typeof readSerializedResult(text) !== 'string') return { content: text, type: 'json' };
  return {
    content: text,
    type: text.includes('](') || (detectMarkdown && MD_DETECT_RE.test(text.slice(0, 500))) ? 'markdown' : 'text',
  };
}

export function formatToolResult(result: unknown): FormattedResult {
  if (isEmptyResult(result)) return { content: '', type: 'empty' };
  let value = readSerializedResult(result);
  const envelope = toRecord(toRecord(value)?.content);
  if (Array.isArray(envelope?.content)) value = envelope;
  const content = Array.isArray(value) ? value : toRecord(value)?.content;
  if (Array.isArray(content)) {
    const textBlocks = content.filter(
      (block): block is { type: 'text'; text: string } =>
        toRecord(block)?.type === 'text' && typeof toRecord(block)?.text === 'string',
    );
    if (textBlocks.length > 0) return formatTextResult(textBlocks.map(block => block.text).join('\n'), false);
  }
  const text = unwrapResultString(value);
  if (text !== null) return formatTextResult(text, true);
  return { content: JSON.stringify(value, null, 2), type: 'json' };
}

/** The failure reason a tool reported: its error/message/stderr, a shell exit code, or the JSON text block carrying one. */
export function formatToolErrorDetail(result: unknown, openkinoLocale?: DesktopLocale): string | null {
  const value = readSerializedResult(result);
  if (typeof value === 'string') return value;
  const record = toRecord(value);
  if (!record) return null;
  if (
    openkinoLocale &&
    record.code === 'INVALID_INPUT' &&
    record.committed === false &&
    record.retrySafe === false &&
    Array.isArray(record.issues)
  ) {
    const issues = safeParseJson(record.detail);
    if (
      Array.isArray(issues) &&
      issues.every(issue => typeof toRecord(issue)?.code === 'string' && Array.isArray(toRecord(issue)?.path))
    ) {
      return formatInvalidInput(issues, openkinoLocale).message;
    }
  }
  const direct = [record.error, record.message, record.stderr].find(
    (detail): detail is string => typeof detail === 'string',
  );
  if (direct) return direct;
  if (typeof record.exit_code === 'number' && record.exit_code !== 0) return `exit code ${record.exit_code}`;
  const blocks = Array.isArray(record.content) ? record.content : [];
  const text = blocks
    .flatMap(block => (toRecord(block)?.type === 'text' ? [String(toRecord(block)!.text)] : []))
    .join('\n');
  if (!text) return null;
  const body = toRecord(safeParseJson(text));
  return body ? (formatToolErrorDetail(body, openkinoLocale) ?? text) : text;
}

/**
 * Normalises a OpenKino tool part to the shape the label logic reads: canonical name, Codex's
 * `{server, tool, arguments}` envelope and `{result, error}` output envelope unwrapped, and the
 * command / image path that Codex only put in the display name restored as arguments.
 */
export function adaptToolPart(part: ToolPartInput): ToolActivity {
  const name = canonicalToolName(part.name);
  const input = toRecord(part.input);
  let args: unknown = typeof input?.tool === 'string' && toRecord(input.arguments) ? input.arguments : part.input;
  if (name === 'Bash' && !toRecord(args)?.command) args = { ...toRecord(args), command: part.name };
  if (name === 'View Image' && !toRecord(args)?.path)
    args = { ...toRecord(args), path: part.name.slice('View Image '.length) };
  const output = toRecord(part.output);
  const result = output && 'result' in output && 'error' in output ? (output.error ?? output.result) : part.output;
  return {
    name,
    args,
    result,
    status: part.status === 'running' ? 'calling' : part.status === 'done' ? 'completed' : 'error',
  };
}

export function runningToolLabel(part: ToolPartInput, locale: DesktopLocale): string {
  return toolLabel(adaptToolPart(part), 'running', locale);
}

export function settledToolLabel(part: ToolPartInput, locale: DesktopLocale): string {
  const tool = adaptToolPart(part);
  const status = settledStatus(tool);
  return toolLabel(tool, status === 'completed' ? 'done' : status === 'error' ? 'other' : 'running', locale);
}

export function settledToolStatus(part: ToolPartInput): ToolActivity['status'] {
  return settledStatus(adaptToolPart(part));
}

export function toolGroupSummary(parts: ToolPartInput[], locale: DesktopLocale): string {
  return groupSummary(parts.map(adaptToolPart), locale);
}

export function toolIconKind(part: ToolPartInput): ToolIconKind {
  return resolveStep(adaptToolPart(part))?.icon ?? 'other';
}

/** Label for a standalone tool name (permission cards), before any arguments exist. */
export function toolNameLabel(name: string, locale: DesktopLocale): string {
  return toolLabel(
    { name: canonicalToolName(name), args: undefined, result: undefined, status: 'completed' },
    'other',
    locale,
  );
}

// collectTurnFileReferences: files a finished turn produced, from answer links/inline paths and export results.
const TURN_MEDIA_FILE = /\.(mp4|mov|m4v|webm|mkv|mp3|wav|m4a|aac|flac|png|jpe?g|webp|gif)$/i;
const NON_FILE_LINK = /^(https?:|mailto:|openkino(-[a-z0-9]{1,40})?:\/\/|#)/i;

function readResultField(result: unknown, key: string): string | undefined {
  const pending = [result];
  for (let step = 0; step < 12 && pending.length > 0; step += 1) {
    const value = pending.shift();
    if (typeof value === 'string') {
      try {
        pending.push(JSON.parse(value));
      } catch {
        /* plain text */
      }
      continue;
    }
    if (Array.isArray(value)) {
      pending.push(...value);
      continue;
    }
    const record = toRecord(value);
    if (!record) continue;
    if (typeof record[key] === 'string') return record[key];
    pending.push(
      ...[record.structuredContent, record.content, record.text, record.result].filter(entry => entry !== undefined),
    );
  }
  return undefined;
}

function answerFileReferences(text: string) {
  const found: string[] = [];
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g))
    if (!NON_FILE_LINK.test(match[1]) && TURN_MEDIA_FILE.test(match[1])) found.push(match[1]);
  for (const match of text.matchAll(/`([^`\n]{1,1024})`/g))
    if (TURN_MEDIA_FILE.test(match[1].trim()) && !/\s/.test(match[1].trim())) found.push(match[1].trim());
  return found;
}

// The reply's own file links name the deliverable; re-exports and the export that was copied there are intermediate,
// so the last export only shows when the reply names no file.
export function collectTurnFileReferences(answerTexts: string[], tools: ToolPartInput[]): string[] {
  const answer = [...new Set(answerTexts.flatMap(answerFileReferences))];
  if (answer.length) return answer;
  const exported = tools.flatMap(part => {
    const name = canonicalToolName(part.name);
    const activity = adaptToolPart(part);
    if (
      (name !== 'export' && !(name === 'track_progress' && toRecord(activity.args)?.target === 'export')) ||
      settledToolStatus(part) !== 'completed'
    )
      return [];
    const path = readResultField(activity.result, 'outputPath') ?? readResultField(activity.result, 'path');
    return path && TURN_MEDIA_FILE.test(path) ? [path] : [];
  });
  return exported.slice(-1);
}

export function isLocalFileLink(href: string) {
  return !NON_FILE_LINK.test(href);
}
