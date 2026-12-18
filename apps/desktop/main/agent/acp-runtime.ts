import { spawn, execFile, type ChildProcess } from 'node:child_process';
import path, { delimiter as pathDelimiter } from 'node:path';
import { bundledNodeExecutable } from '../app/bundled-node';
import { cliNetworkEnvironment, localCliEnvironment, readEnvPath, withCanonicalPath } from '../app/discover-executable';
import { antigravityAcpArgs, antigravityEnvironment, antigravityHome } from './antigravity-executable';
import { bundledSkillFiles, syncSkills } from './skill-install';
import { Readable, Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { client, ndJsonStream, methods, RequestError } from '@agentclientprotocol/sdk';
import type {
  AgentElicitation,
  AgentMessage,
  AgentPart,
  AgentSessionConfig,
  AgentSessionModes,
  AgentUserReference,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import type {
  ActiveSession,
  ActiveSessionMessage,
  ClientConnection,
  CreateElicitationRequest,
  InitializeResponse,
  LoadSessionResponse,
  NewSessionRequest,
  NewSessionResponse,
  RequestPermissionRequest,
  SessionUpdate,
  ToolCall,
} from '@agentclientprotocol/sdk';
import { ApprovalCancelled } from './approval-bridge';
import { claudeLaunchEnvironment } from './claude-launch';
import { prepareCodexHome } from './codex-home';
import { stageRoot } from '../canvas/canvas-stage-assets';
import type { AcpKind, ChatStore } from './chat-store';
import { messageAttachments, promptImages, promptText } from './prompt-content';
import { agentEnv, type AgentRuntime, type RuntimeContext } from './runtime';
import { watchTurnStall } from './turn-stall';
import { openkinoSubagents } from './subagents';
import { openkinoAgentPrompt, openkinoAntigravityPrompt, openkinoCodexPrompt } from './system-prompt';
import type { PiAgentConfig, PiAgentModel } from './pi-agent';

/** OpenKino Cloud endpoint, fd-3 session token and gateway models for Pi. */
export interface PiCloud {
  baseUrl: string;
  authToken: string;
  models: PiAgentModel[];
}
/** openkino_desktop tools the cloud Agent sees on every request; tool_search finds the rest. canvas_update_node and edit_item
 *  stay deferred: their schemas are ~90K characters, more than everything else in the first request together. */
const PI_DIRECT_TOOLS = [
  'load_skill',
  'canvas_get_context',
  'canvas_query',
  'canvas_read_nodes',
  'canvas_batch_edit',
  'canvas_manage_nodes',
  'read_edit',
];
const AUTH_REQUIRED = RequestError.authRequired().code;
/** The Antigravity mode menu's entry for `agy --dangerously-skip-permissions`. */
export const SKIP_PERMISSIONS = 'openkino-skip-permissions';

interface AcpConfigOption {
  id: string;
  name: string;
  category?: string | null;
  currentValue: string;
  options: { value: string; name: string; description?: string | null }[];
}

interface ClaudeUpdateMeta {
  parentToolUseId?: string;
  toolName?: string;
  mcpServer?: { name?: string } | null;
}

function claudeMeta(meta: { [key: string]: unknown } | null | undefined): ClaudeUpdateMeta | undefined {
  const value = meta?.claudeCode;
  return value !== null && typeof value === 'object' ? value : undefined;
}

export class AcpRuntime implements AgentRuntime {
  readonly source;

  private child?: ChildProcess;

  private connection?: ClientConnection;

  private session?: ActiveSession;

  public modelUsed?: string;

  public config?: AgentSessionConfig;

  private startupCancelled = false;

  private sending = false;

  private steerable = false;

  private openSteer?: (text: string, references?: AgentUserReference[], context?: RuntimeContext) => Promise<void>;

  private claimInterjection?: () => boolean;

  private childFailure?: Promise<never>;

  private intentionalExit = false;

  private askUser?: RuntimeContext['requestPermission'];

  private askForm?: RuntimeContext['requestElicitation'];

  private readonly toolCalls = new Map<
    string,
    { seen: Promise<ToolCall>; value?: ToolCall; resolve(item: ToolCall): void }
  >();

  public modes?: AgentSessionModes;

  private chatId?: string;

  private requestedMode?: string;

  private modesApplied = false;

  private startup?: Promise<void>;

  /** MCP servers whose tools OpenKino gates itself: openkino_desktop and this session's connectors. */
  private hostGated = ['openkino_desktop'];

  private stall?: ReturnType<typeof watchTurnStall>;

  // One reader drains the session's updates for its whole life. A turn takes them from `inbox`; between turns Claude Code still
  // works on its own (a finished background subagent's task-notification continues the answer, as in its terminal), and those
  // updates go to an assistant message of their own (`idle`) instead of waiting for, and landing in, the next turn.
  private reader?: ActiveSession;

  private turnActive = false;

  private inbox: ({ update: ActiveSessionMessage } | { error: unknown })[] = [];

  private waiting?: { resolve(update: ActiveSessionMessage): void; reject(error: unknown): void };

  private idle?: { writer: ReturnType<AcpRuntime['updateWriter']> };

  private idleChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: ChatStore,
    private readonly projectId: string,
    private readonly model: string,
    private readonly kind: AcpKind,
    private readonly stallThresholdMs = 180_000,
    private readonly cliExecutable?: () => Promise<string>,
    private readonly cloud?: () => Promise<PiCloud>,
  ) {
    this.source = kind === 'pi' ? ('cloud' as const) : (`${kind}-local` as const);
  }

  private async wait<T>(operation: Promise<T>): Promise<T> {
    const child = this.child;
    try {
      return await Promise.race([operation, this.childFailure as Promise<never>]);
    } catch (error) {
      await new Promise(resolve => setTimeout(resolve, 10));
      if (this.child !== child) throw error;
      if (this.child?.exitCode !== null || this.child?.signalCode || this.child?.stdout?.destroyed) {
        const failure = this.childFailure;
        this.session = undefined;
        this.connection = undefined;
        this.child = undefined;
        this.childFailure = undefined;
        await failure;
      }
      throw error;
    }
  }

  // Codex sends the tool_call before its MCP approval, but the stream loop may still be writing earlier updates.
  private toolCall(id: string) {
    let entry = this.toolCalls.get(id);
    if (!entry) {
      let done!: (item: ToolCall) => void;
      const seen = new Promise<ToolCall>(resolve => {
        done = resolve;
      });
      entry = {
        seen,
        resolve(item: ToolCall) {
          entry!.value = item;
          done(item);
        },
      };
      this.toolCalls.set(id, entry);
    }
    return entry;
  }

  private async answerPermission(params: RequestPermissionRequest) {
    const ask = this.askUser;
    const select = (kind: 'allow_once' | 'allow_always' | 'reject_once') => {
      const option = params.options.find(item => item.kind === kind);
      if (!option) throw new Error(`ACP permission request has no ${kind} option: ${JSON.stringify(params.options)}`);
      return { outcome: { outcome: 'selected' as const, optionId: option.optionId } };
    };
    // A Codex MCP approval linked to a started call carries only the call id; its server and title are on that tool_call.
    const correlated =
      params._meta?.is_mcp_tool_approval === true && params.toolCall.title === undefined
        ? await this.toolCall(params.toolCall.toolCallId).seen
        : this.toolCalls.get(params.toolCall.toolCallId)?.value;
    const title: string = params.toolCall.title ?? correlated!.title;
    // openkino_desktop tools and the connector proxy ask through OpenKino's own approval path, so a card here would make a second one.
    // Newer Antigravity sends title "MCP Tool <tool>" with rawInput.ServerName; older builds sent "Run mcp_<server>_<tool>".
    const rawInput = params.toolCall.rawInput as
      { serverName?: string; ServerName?: string; command?: unknown } | null | undefined;
    const correlatedInput = correlated?.rawInput as typeof rawInput;
    const serverName =
      claudeMeta(params.toolCall._meta)?.mcpServer?.name ??
      rawInput?.serverName ??
      rawInput?.ServerName ??
      correlatedInput?.serverName ??
      correlatedInput?.ServerName;
    const hostTool = this.hostGated.some(
      name => serverName === name || correlated?.title?.startsWith(`mcp.${name}.`) || title.includes(`mcp_${name}_`),
    );
    if (hostTool) return select('allow_once');
    const command = rawInput?.command;
    const target = typeof command === 'string' ? command : params.toolCall.locations?.[0]?.path;
    const allowAlways = params.options.some(item => item.kind === 'allow_always');
    try {
      if (!ask || ask !== this.askUser) throw new ApprovalCancelled('Adapter session ended');
      const decision = await ask({
        toolName: title,
        title,
        ...(target ? { target } : {}),
        ...(allowAlways ? { allowAlways } : {}),
      });
      return select(decision === 'always' ? 'allow_always' : decision === true ? 'allow_once' : 'reject_once');
    } catch (error) {
      if (error instanceof ApprovalCancelled) return { outcome: { outcome: 'cancelled' as const } };
      throw error;
    }
  }

  // Claude Code sends AskUserQuestion as a form; only form mode is advertised, so any other mode is a protocol bug.
  private async answerElicitation(params: CreateElicitationRequest) {
    if (params.mode !== 'form') throw new Error(`ACP elicitation mode ${params.mode} is not supported`);
    return this.askForm!({
      message: params.message,
      requestedSchema: params.requestedSchema as AgentElicitation['requestedSchema'],
    });
  }

  private trackPlan(update: SessionUpdate) {
    if (update.sessionUpdate !== 'plan' || !this.chatId) return;
    this.store.publishPlan(this.projectId, this.chatId, {
      entries: update.entries.map(entry => ({
        content: entry.content,
        priority: entry.priority,
        status: entry.status,
      })),
    });
  }

  /** agy's own modes plus SKIP_PERMISSIONS, current while this process runs with the flag. */
  private agyModes(modes: AgentSessionModes | null | undefined): AgentSessionModes | undefined {
    if (!modes) return undefined;
    if (this.kind !== 'antigravity') return modes;
    return {
      ...modes,
      availableModes: [
        ...modes.availableModes,
        {
          id: SKIP_PERMISSIONS,
          name: 'Skip permissions',
          description:
            'agy --dangerously-skip-permissions: tools run without asking. Paid generation still asks in OpenKino.',
        },
      ],
      currentModeId: this.flagged ? SKIP_PERMISSIONS : modes.currentModeId,
    };
  }

  private publishModes() {
    this.store.publishModes(this.projectId, this.chatId!, this.modes!);
  }

  private publishConfig() {
    this.store.publishConfig(this.projectId, this.chatId!, this.config!);
  }

  private trackConfig(response: { configOptions?: unknown[] | null }) {
    this.config = {
      options: ((response.configOptions ?? []) as AcpConfigOption[]).map(option => ({
        id: option.id,
        name: option.name,
        ...(option.category ? { category: option.category } : {}),
        currentValue: option.currentValue,
        values: option.options.map(value => ({
          value: value.value,
          name: value.name,
          ...(value.description ? { description: value.description } : {}),
        })),
      })),
    };
    this.publishConfig();
  }

  private trackMode(update: SessionUpdate) {
    // A session load replays history before its response, when no modes are known yet.
    if (update.sessionUpdate !== 'current_mode_update' || !this.modes || this.flagged) return;
    this.modes = { ...this.modes, currentModeId: update.currentModeId };
    if (this.modesApplied) this.publishModes();
  }

  private async applyMode(modeId: string) {
    if (modeId === SKIP_PERMISSIONS) return;
    const before = this.modes!;
    await this.wait(
      this.connection!.agent.request(methods.agent.session.setMode, { sessionId: this.session!.sessionId, modeId }),
    );
    // The adapter pushes current_mode_update before it answers only when it substitutes another mode; that one stands.
    if (this.modes === before) this.modes = { ...before, currentModeId: modeId };
  }

  // A new chat starts in the mode the user chose last for this agent, never in the one the adapter read from the user's private settings.
  // Before any choice a Claude chat starts in auto. The catalog depends on the model, so an unavailable choice falls back like auto does.
  /** This agy process runs with --dangerously-skip-permissions. */
  private flagged = false;

  private async settleMode(created: boolean) {
    if (!this.modes) return;
    const offered = (id: string | undefined) =>
      id !== undefined && this.modes!.availableModes.some(mode => mode.id === id);
    const preferred = created ? await this.store.preferredMode(this.kind) : undefined;
    // Codex sets its mode through INITIAL_AGENT_MODE; Claude and Antigravity both start in auto, as their own CLIs do.
    const builtIn = created && this.kind !== 'codex' ? (offered('auto') ? 'auto' : 'default') : undefined;
    const requested = this.requestedMode;
    const target = requested ?? (offered(preferred) ? preferred : builtIn);
    this.requestedMode = undefined;
    if (target) await this.applyMode(target);
    // A user's choice becomes the preference only once the adapter accepted it; the mode it substituted is the one that stands.
    if (requested) await this.store.setPreferredMode(this.kind, this.modes.currentModeId);
    this.modesApplied = true;
    this.publishModes();
  }

  async setMode(modeId: string) {
    if (this.kind === 'antigravity' && (modeId === SKIP_PERMISSIONS || this.flagged)) {
      if (this.stall && (modeId === SKIP_PERMISSIONS) !== this.flagged)
        throw new Error('agy 正在回答，先停止这一回合再切换「Skip permissions」。');
      await this.store.setPreferredMode(this.kind, modeId);
      // Crossing the launch flag restarts agy with or without it; the next turn loads the same session.
      if (this.child && (modeId === SKIP_PERMISSIONS) !== this.flagged) await this.dispose();
      if (modeId !== SKIP_PERMISSIONS) this.requestedMode = modeId;
      if (this.modes) {
        this.modes = { ...this.modes, currentModeId: modeId };
        this.publishModes();
      }
      return;
    }
    if (!this.session || !this.modesApplied) {
      this.requestedMode = modeId;
      // Known modes only after an adapter crash; the session that replaces it applies this choice.
      if (this.modes) {
        this.modes = { ...this.modes, currentModeId: modeId };
        this.publishModes();
      }
      return;
    }
    await this.applyMode(modeId);
    await this.store.setPreferredMode(this.kind, this.modes!.currentModeId);
    this.publishModes();
  }

  private async applyConfig(id: string, value: string) {
    await this.wait(
      this.connection!.agent.request(methods.agent.session.setConfigOption, {
        sessionId: this.session!.sessionId,
        configId: id,
        value,
      }),
    );
    this.config = {
      options: this.config!.options.map(item => (item.id === id ? { ...item, currentValue: value } : item)),
    };
    this.publishConfig();
  }

  async setConfigOption(id: string, value: string) {
    await this.applyConfig(id, value);
    await this.store.setPreferredConfig(this.kind, id, value);
  }

  async startTurn(chatId: string, text: string, context: RuntimeContext = {}) {
    this.sending = true;
    try {
      await this.promptTurn(chatId, text, context);
    } finally {
      this.sending = false;
    }
  }

  private async promptTurn(chatId: string, text: string, context: RuntimeContext) {
    this.startupCancelled = false;
    // MCP credentials are fixed by ACP at session setup. Resume the native
    // transcript with the new turn endpoint, never a previous or warm token.
    if (context.mcpToken) {
      if (this.startup) await this.startup;
      if (this.startupCancelled) return;
      context.assertTurn?.();
      if (this.session && this.sessionToken !== context.mcpToken) await this.dispose();
      context.assertTurn?.();
    }
    this.askUser = context.requestPermission;
    this.askForm = context.requestElicitation;
    // The turn enters the transcript only once its session runs, as for every agent: a startup failure (a missing Codex
    // component, a sign-in) hands the send back to the renderer, whose resend is then the one user message.
    if (!this.session)
      await this.ensureSession(chatId, context).catch(error => {
        if (!this.startupCancelled) throw error;
      });
    // A cancel during startup ends the turn without an answer; any other startup failure propagates.
    if (this.startupCancelled) return;
    context.assertTurn?.();
    await this.idleChain;
    await this.closeIdle(chatId);
    // Taken before this turn's own messages: what other agents or models answered since this session last ran.
    const handoff = await this.store.handoff(this.projectId, chatId, this.source);
    context.assertTurn?.();
    const user: AgentMessage = {
      id: randomUUID(),
      role: 'user',
      createdAt: Date.now(),
      parts: [{ type: 'text', text }],
      ...(context.references?.length ? { references: context.references } : {}),
      ...messageAttachments(context),
      turnId: context.turnId,
      clientRequestId: context.clientRequestId,
      document: context.document,
    };
    await this.store.appendMessage(this.projectId, chatId, user);
    let assistant: AgentMessage = {
      turnId: context.turnId,
      clientRequestId: context.clientRequestId,
      id: randomUUID(),
      role: 'assistant',
      createdAt: Date.now(),
      parts: [],
    };
    await this.store.appendMessage(this.projectId, chatId, assistant);
    // Tools can finish after their prompt ends. Recover their owners from the transcript before consuming the next turn's updates.
    const writer = this.updateWriter(chatId, await this.toolOwners(chatId), () => assistant);
    try {
      context.assertTurn?.();
      context.beforePrompt?.();
    } catch (error) {
      await this.store.retractTurn(this.projectId, chatId, [user.id, assistant.id]);
      throw error;
    }
    this.turnActive = true;
    this.stall = watchTurnStall(this.store, this.projectId, chatId, this.stallThresholdMs);
    const responsePromise = this.wait(
      this.session!.prompt([
        { type: 'text', text: promptText(text, context, handoff) },
        ...promptImages(context).map(({ mimeType, data }) => ({ type: 'image' as const, mimeType, data })),
      ]),
    );
    // After the prompt: it clears a failed read's error from the session, so a reader restarted here reads this turn.
    this.read();
    // agy has no steering request: a prompt sent mid-turn ends the running prompt and continues the same work with the new message,
    // as its terminal does. The superseded prompts' stops are skipped; the turn ends with the last prompt's.
    let stopped = false,
      superseded = 0;
    this.claimInterjection = () => {
      if (stopped) return false;
      superseded++;
      return true;
    };
    const stream = (async () => {
      for (;;) {
        const update = await this.take();
        if (update.kind !== 'session_update') {
          if (superseded) {
            superseded--;
            continue;
          }
          stopped = true;
          break;
        }
        await writer.write(update.update);
      }
    })();
    // A steer is the user speaking mid-turn, so what the agent says next belongs below it.
    this.openSteer = async (steerText, references, submission) => {
      await writer.close();
      const clientRequestId = submission?.clientRequestId ?? randomUUID();
      await this.store.appendMessage(this.projectId, chatId, {
        id: randomUUID(),
        role: 'user',
        createdAt: Date.now(),
        parts: [{ type: 'text', text: steerText }],
        turnId: context.turnId,
        clientRequestId,
        document: submission?.document,
        ...(references?.length ? { references } : {}),
      });
      assistant = {
        turnId: context.turnId,
        clientRequestId,
        id: randomUUID(),
        role: 'assistant',
        createdAt: Date.now(),
        parts: [],
      };
      await this.store.appendMessage(this.projectId, chatId, assistant);
    };
    const opened = assistant;
    let retracted = false;
    try {
      await Promise.all([stream, responsePromise]);
    } catch (error) {
      // An agent that refuses the prompt for a sign-in before any output never took the turn: like a startup failure it leaves
      // no trace, and the renderer's composer copy, resent after the login, is the one user message.
      if (
        error instanceof RequestError &&
        error.code === AUTH_REQUIRED &&
        assistant === opened &&
        !assistant.parts.length
      ) {
        retracted = true;
        await this.store.retractTurn(this.projectId, chatId, [user.id, assistant.id]);
      }
      throw error;
    } finally {
      this.turnActive = false;
      this.inbox = [];
      this.waiting = undefined;
      this.openSteer = undefined;
      this.claimInterjection = undefined;
      this.stall.stop();
      this.stall = undefined;
      if (!retracted) {
        await writer.close();
        await this.store.markNativeSeen(this.projectId, chatId, this.source);
      }
    }
    // agy reports a turn it could not finish (quota reached, model errors) as a closing "⚠ …" reply and ends it normally, also after
    // tool calls. Claude Code streams such a banner too but fails the turn; failing it here as well gives the error card its ways on.
    const last = this.kind === 'antigravity' ? assistant.parts.at(-1) : undefined;
    if (last?.type === 'text' && last.text.trim().startsWith('⚠')) throw new Error(last.text.trim());
  }

  // Tools can finish after their prompt ends. Recover their owners from the transcript before consuming the next updates.
  private async toolOwners(chatId: string) {
    return new Map(
      (await this.store.state(this.projectId, chatId)).messages.flatMap(message =>
        message.parts.flatMap(part => (part.type === 'tool' ? [[part.id, message] as const] : [])),
      ),
    );
  }

  /** Writes session updates into the chat: text and thinking into `target()` (a steer opens a new message), tool updates into the message holding the call. */
  private updateWriter(chatId: string, toolOwners: Map<string, AgentMessage>, target: () => AgentMessage) {
    // appendMessage keeps the message reference, so appendPart adds the part to it.
    const patchIn = async (message: AgentMessage, partId: string, update: Partial<AgentPart>) => {
      const index = message.parts.findIndex(part => 'id' in part && part.id === partId);
      message.parts[index] = { ...message.parts[index], ...update } as AgentPart;
      await this.store.updatePart(this.projectId, chatId, message.id, partId, update);
    };
    const patch = (partId: string, update: Partial<AgentPart>) => patchIn(target(), partId, update);
    const toolState = (status: string | null | undefined) =>
      status === 'completed'
        ? { status: 'done' as const, endedAt: Date.now() }
        : status === 'failed'
          ? { status: 'error' as const, endedAt: Date.now() }
          : undefined;
    // Text after a tool call, or from another agent message (the adapters' messageId: a reply re-triggered by a late subagent result), starts a new part.
    type ActiveText = {
      id: string;
      text: string;
      type: 'text' | 'thinking';
      messageId?: string;
      ended?: boolean;
      flushedLen: number;
      lastFlushAt: number;
      timer?: ReturnType<typeof setTimeout>;
    };
    const active = new Map<string, ActiveText>();
    const flushText = async (entry: ActiveText | undefined) => {
      if (!entry) return;
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = undefined;
      }
      if (entry.text.length === entry.flushedLen) return;
      entry.flushedLen = entry.text.length;
      entry.lastFlushAt = Date.now();
      await patch(entry.id, { text: entry.text });
    };
    const end = async (entry: ActiveText | undefined) => {
      if (!entry || entry.ended) return;
      await flushText(entry);
      entry.ended = true;
      await patch(entry.id, { endedAt: Date.now() });
    };
    const write = async (item: SessionUpdate) => {
      // A subagent's own chunks and calls carry the Agent call's id (Claude); its parts keep it, so the panel shows them under that call.
      const parent = this.kind === 'claude' ? claudeMeta(item._meta)?.parentToolUseId : undefined,
        lane = parent ?? 'main',
        parentId = parent ? { parentId: parent } : {};
      if (
        (item.sessionUpdate === 'agent_message_chunk' || item.sessionUpdate === 'agent_thought_chunk') &&
        item.content.type === 'text'
      ) {
        const key = `${lane}:${item.sessionUpdate}`;
        await end(
          active.get(
            `${lane}:${item.sessionUpdate === 'agent_message_chunk' ? 'agent_thought_chunk' : 'agent_message_chunk'}`,
          ),
        );
        if (item.messageId && active.get(key)?.messageId !== item.messageId) {
          await end(active.get(key));
          active.delete(key);
        }
        const current: ActiveText = active.get(key) ?? {
          id: randomUUID(),
          text: '',
          type: item.sessionUpdate === 'agent_message_chunk' ? ('text' as const) : ('thinking' as const),
          messageId: item.messageId as string | undefined,
          flushedLen: 0,
          lastFlushAt: 0,
        };
        if (!active.has(key)) {
          active.set(key, current);
          const part: AgentPart = { type: current.type, id: current.id, text: '', startedAt: Date.now(), ...parentId };
          await this.store.appendPart(this.projectId, chatId, target().id, part);
        }
        current.text += item.content.text;
        // Coalesce high-frequency token chunks into ~40ms frames (first chunk flushes immediately for 0ms TTFT).
        const elapsed = Date.now() - current.lastFlushAt;
        if (current.flushedLen === 0 || elapsed >= 40) {
          await flushText(current);
        } else if (!current.timer) {
          current.timer = setTimeout(() => {
            current.timer = undefined;
            void flushText(current).catch(() => {});
          }, 40 - elapsed);
        }
      } else if (item.sessionUpdate === 'tool_call') {
        this.toolCall(item.toolCallId).resolve(item);
        for (const [key, entry] of active)
          if (key.startsWith(`${lane}:`)) {
            await end(entry);
            active.delete(key);
          }
        const startedAt = Date.now(); // Claude titles a call for display ("Read File", "Terminal"); its tool name rides in _meta. Compaction carries no tool name.
        const part: AgentPart = {
          type: 'tool',
          id: item.toolCallId,
          name: this.kind === 'claude' ? (claudeMeta(item._meta)?.toolName ?? item.title) : item.title,
          input: item.rawInput,
          status: 'running',
          startedAt,
          ...toolState(item.status),
          ...(item.rawOutput === undefined ? {} : { output: item.rawOutput }),
          ...parentId,
        };
        toolOwners.set(item.toolCallId, target());
        await this.store.appendPart(this.projectId, chatId, target().id, part);
      }
      // Claude streams a call with rawInput {} first; the complete input (a Read's file_path) arrives in an update.
      else if (item.sessionUpdate === 'tool_call_update') {
        const terminal = toolState(item.status) ?? {};
        const output = item.rawOutput === undefined ? {} : { output: item.rawOutput };
        const input = item.rawInput === undefined ? {} : { input: item.rawInput };
        if (Object.keys(terminal).length || Object.keys(output).length || Object.keys(input).length)
          await patchIn(toolOwners.get(item.toolCallId)!, item.toolCallId, { ...terminal, ...output, ...input });
      }
    };
    const close = async () => {
      for (const entry of active.values()) await end(entry);
      active.clear();
    };
    return { write, close };
  }

  private take(): Promise<ActiveSessionMessage> {
    const next = this.inbox.shift();
    if (next) return 'error' in next ? Promise.reject(next.error) : Promise.resolve(next.update);
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
    });
  }

  private deliver(entry: { update: ActiveSessionMessage } | { error: unknown }) {
    const waiting = this.waiting;
    this.waiting = undefined;
    if (!waiting) {
      this.inbox.push(entry);
      return;
    }
    if ('error' in entry) waiting.reject(entry.error);
    else waiting.resolve(entry.update);
  }

  // A failed read (the prompt failed, the adapter exited) goes to the running turn and ends the reader; the next turn starts a new one.
  private read() {
    const session = this.session;
    if (!session || this.reader === session) return;
    this.reader = session;
    void (async () => {
      for (;;) {
        let update: ActiveSessionMessage;
        try {
          update = await this.wait(session.nextUpdate());
        } catch (error) {
          if (this.reader !== session) return;
          this.reader = undefined;
          if (this.turnActive) this.deliver({ error });
          return;
        }
        if (this.reader !== session) return;
        if (this.turnActive) this.deliver({ update });
        else if (update.kind === 'session_update') {
          const chatId = this.chatId!;
          this.idleChain = this.idleChain.then(() => this.idleWrite(chatId, update.update));
          await this.idleChain;
        }
      }
    })();
  }

  private async idleWrite(chatId: string, item: SessionUpdate) {
    if (!this.idle) {
      const message: AgentMessage = { id: randomUUID(), role: 'assistant', createdAt: Date.now(), parts: [] };
      await this.store.appendMessage(this.projectId, chatId, message);
      this.idle = { writer: this.updateWriter(chatId, await this.toolOwners(chatId), () => message) };
    }
    await this.idle.writer.write(item);
  }

  // The session wrote the idle message itself, so it has seen it: no handoff of it back to the same agent.
  private async closeIdle(chatId: string) {
    if (!this.idle) return;
    await this.idle.writer.close();
    this.idle = undefined;
    await this.store.markNativeSeen(this.projectId, chatId, this.source);
  }

  // A warm session has no authority. A turn always needs its own MCP bearer.
  private sessionToken?: string;

  private ensureSession(chatId: string, context: RuntimeContext) {
    return (this.startup ??= this.startSession(chatId, context).finally(() => {
      this.startup = undefined;
    }));
  }

  async prepare(chatId: string, context: RuntimeContext = {}) {
    if (this.sending) return;
    this.chatId = chatId;
    if (!this.session)
      await this.ensureSession(chatId, context).catch(async error => {
        await this.dispose();
        throw error;
      });
  }

  async steer(text: string, references?: AgentUserReference[], context?: RuntimeContext) {
    const append = this.openSteer;
    if (!append || context?.attachments?.length || (references?.length && !context?.turnContext)) return false;
    if (this.kind === 'antigravity') {
      // This adapter supersedes the active prompt on interjection.
      if (references?.length || !this.claimInterjection!()) return false;
      await append(text, references, context);
      context?.beforePrompt?.();
      this.session!.prompt([{ type: 'text', text }]).catch(() => {});
      return true;
    }
    if (!this.steerable) return false;
    const prompt = references?.length ? promptText(text, context!) : text;
    context?.beforePrompt?.();
    const result = await this.wait(
      this.connection!.agent.request<{ outcome?: string }>('_session/steering', {
        sessionId: this.session!.sessionId,
        prompt: [{ type: 'text', text: prompt }],
        _meta: { steering: { idleBehavior: 'promptRequired' } },
      }),
    );
    if (result.outcome === 'promptRequired') return false;
    await append(text, references, context);
    return true;
  }

  private async startSession(chatId: string, context: RuntimeContext) {
    this.chatId = chatId;
    this.sessionToken = context.mcpToken;
    this.modesApplied = false;
    // agy's skip-permissions is a launch flag, not an ACP mode: the chat's mode menu offers it as one more mode (SKIP_PERMISSIONS).
    this.flagged = this.kind === 'antigravity' && (await this.store.preferredMode(this.kind)) === SKIP_PERMISSIONS;
    const initialAgentEnv = agentEnv(context);
    let env: NodeJS.ProcessEnv = withCanonicalPath(
      { ...process.env, ...(await cliNetworkEnvironment()), CLAUDE_AGENT_ACP_PROTOCOL: 'v1', ...initialAgentEnv },
      initialAgentEnv.PATH || readEnvPath(process.env),
    );
    for (const key of Object.keys(env)) if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_')) delete env[key];
    // Generation waits silently on the payment card; Claude Code's 300 s MCP idle limit cut it off. Codex gets tool_timeout_sec below.
    env.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT = '1800000';
    // Plans reach the panel only from the agents' own plan tools; Codex ships update_plan disabled.
    // Subagents keep image viewing and long research out of the chat's context; the user's config must not switch them off.
    // The adapter supplies the MCP table itself; a dotted override keeps its URL/token while allowing time for human payment confirmation.
    if (this.kind === 'claude') {
      const local = await claudeLaunchEnvironment(await this.cliExecutable!());
      const merged = agentEnv(context, readEnvPath(local));
      env = withCanonicalPath({ ...env, ...local, ...merged }, merged.PATH || readEnvPath(local) || readEnvPath(env));
    } else if (this.kind === 'codex') {
      // Chat and login share the host's local CLI / installed component selection.
      env.CODEX_PATH = await this.cliExecutable!();
      env = withCanonicalPath(
        env,
        [...(context.binDirectories ?? []), (await localCliEnvironment(env.CODEX_PATH)).PATH ?? '']
          .filter(Boolean)
          .join(pathDelimiter),
      );
      env.CODEX_HOME = await prepareCodexHome(context.codexHome!);
      env.CODEX_CONFIG = JSON.stringify({
        'tools.update_plan.enabled': true,
        'features.multi_agent': true,
        ...(context.mcpUrl ? { 'mcp_servers.openkino_desktop.tool_timeout_sec': 1800 } : {}),
      });
      // As in the user's terminal Codex, a OpenKino chat acts without a reviewer model pausing every tool call; the mode menu can tighten it.
      env.INITIAL_AGENT_MODE = 'agent-full-access';
    }
    // Antigravity CLI serves ACP itself, signed in through OpenKino's own Gemini directory.
    const agy = this.kind === 'antigravity' ? await this.cliExecutable!() : undefined;
    if (agy) {
      const own = await antigravityEnvironment(agy);
      const merged = agentEnv(context, readEnvPath(own));
      env = withCanonicalPath({ ...env, ...own, ...merged }, merged.PATH || readEnvPath(own) || readEnvPath(env));
    }
    // Keep the built-in Agent's PATH free of external desktop-control launchers so it only uses its project-scoped MCP bridge.
    env = withCanonicalPath(env, readEnvPath(env));
    // The built-in agents read OpenKino's skills from their own isolated places, never the user's skill directories
    // (where other apps install theirs): agy its own Gemini directory, Codex its private CODEX_HOME, Claude Code the project workspace (settingSources project).
    // pi reads Skills through openkino_desktop's load_skill.
    if (this.kind !== 'pi') {
      const skillRoot =
        this.kind === 'antigravity'
          ? path.join(antigravityHome(), '.gemini', 'config', 'skills')
          : this.kind === 'codex'
            ? path.join(env.CODEX_HOME!, 'skills')
            : path.join(context.cwd!, '.claude', 'skills');
      await syncSkills(skillRoot, await bundledSkillFiles());
    }
    const cloud = this.kind === 'pi' ? await this.cloud!() : undefined;
    if (cloud) {
      // Claude models come first when present; if the requested model is not in the active provider's catalog, fall back to the first model.
      const models = [
        ...cloud.models.filter(model => model.id.includes('claude')),
        ...cloud.models.filter(model => !model.id.includes('claude')),
      ];
      const initialModel =
        this.model !== 'default' && models.some(model => model.id === this.model) ? this.model : models[0].id;
      // No pi network activity of its own (model catalog refresh, version check, telemetry): only the chosen endpoint is contacted.
      Object.assign(env, {
        PI_OFFLINE: '1',
        PI_SKIP_VERSION_CHECK: '1',
        PI_TELEMETRY: '0',
        OPENKINO_PI: JSON.stringify({
          agentDir: path.join(context.dataRoot!, 'pi-agent'),
          baseUrl: cloud.baseUrl,
          models,
          model: initialModel,
          systemPrompt: openkinoCodexPrompt,
          readDirectories: context.readDirectories ?? [],
          directTools: PI_DIRECT_TOOLS,
        } satisfies PiAgentConfig),
      });
    }
    const script =
      this.kind === 'pi'
        ? 'dist-electron/pi-agent.mjs'
        : `node_modules/${this.kind === 'claude' ? '@agentclientprotocol/claude-agent-acp/dist/index.js' : '@agentclientprotocol/codex-acp/dist/index.js'}`;
    const [command, args] = agy
      ? [agy, [...antigravityAcpArgs(), ...(this.flagged ? ['--dangerously-skip-permissions'] : [])]]
      : [
          bundledNodeExecutable(),
          [path.join(context.appRoot!, script).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2')],
        ];
    // pi takes the platform token on fd 3, out of the environment its shell commands inherit.
    this.child = spawn(command, args, {
      cwd: context.cwd ?? process.cwd(),
      env,
      stdio: cloud ? ['pipe', 'pipe', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    if (cloud) (this.child.stdio[3] as Writable).end(cloud.authToken);
    this.intentionalExit = false;
    // Always drain stderr for every ACP child (local CLIs included): an unread pipe deadlocks past 64 KB.
    let stderrTail = '';
    this.child.stderr?.on('data', chunk => {
      stderrTail = (stderrTail + chunk).slice(-4000);
    });
    const child = this.child;
    this.childFailure = new Promise<never>((_, reject) => {
      this.child!.once('error', reject);
      this.child!.once('exit', (code, signal) => {
        if (this.intentionalExit || this.child !== child) return;
        reject(
          new Error(
            `ACP adapter exited with code ${code}${signal ? ` (${signal})` : ''}${stderrTail ? `\n${stderrTail}` : ''}`,
          ),
        );
      });
    });
    const stream = ndJsonStream(
      Writable.toWeb(this.child.stdin!) as WritableStream<Uint8Array>,
      Readable.toWeb(this.child.stdout!) as unknown as ReadableStream<Uint8Array>,
    );
    const app = client({ name: 'openkino-agent' });
    const checkSession = () => {
      if (this.child !== child) throw new Error('Adapter session ended');
      context.assertTurn?.();
    };
    app.onRequest(methods.client.session.requestPermission, ({ params }) => {
      checkSession();
      return this.answerPermission(params);
    });
    app.onRequest(methods.client.fs.readTextFile, async () => ({ content: '' }));
    app.onRequest(methods.client.fs.writeTextFile, async () => ({}));
    app.onRequest(methods.client.elicitation.create, ({ params }) => {
      checkSession();
      return this.answerElicitation(params);
    });
    app.onNotification(methods.client.session.update, ({ params }) => {
      this.stall?.update();
      this.trackMode(params.update);
      this.trackPlan(params.update);
    });
    this.connection = app.connect(stream);
    const initialized: InitializeResponse = await this.wait(
      this.connection.agent.request(methods.agent.initialize, {
        protocolVersion: 1,
        clientCapabilities: { elicitation: { form: {} } },
        clientInfo: { name: 'openkino-agent', version: '1.0.0' },
      }),
    );
    const steering = initialized._meta?.steering as { supported?: boolean } | undefined;
    this.steerable = steering?.supported === true;
    this.hostGated = ['openkino_desktop', ...(context.mcpServers ?? []).map(server => server.name)];
    const request: NewSessionRequest = {
      cwd: context.cwd ?? process.cwd(),
      mcpServers: [
        ...(context.mcpUrl
          ? [
              {
                type: 'http' as const,
                name: 'openkino_desktop',
                url: context.mcpUrl,
                headers: [
                  { name: 'Authorization', value: `Bearer ${context.mcpToken}` },
                  ...(this.kind === 'antigravity' ? [{ name: 'X-OpenKino-MCP-Catalog', value: 'antigravity' }] : []),
                ],
              },
            ]
          : []),
        ...(context.mcpServers ?? []).map(server => ({
          type: 'http' as const,
          name: server.name,
          url: server.url,
          headers: Object.entries(server.headers ?? {}).map(([name, value]) => ({ name, value })),
        })),
      ],
      // Claude Code sessions ignore the user's own settings, CLAUDE.md, memory and MCP servers; only openkino_desktop and the
      // user's connected creative services (OpenKino's connector proxy, which asks before paid calls) are attached.
      // Auto mode's classifier denied openkino_desktop calls (canvas_generate_media) before answerPermission; those tools gate paid work with their own confirmation.
      // Subagent reports return as the Agent tool's result: a hand-back arrives as an English-framed message from "another
      // Claude session" (a resumed one after the turn ended), and the replies that followed it switched to English.
      // agy asks before reading outside its workspace; staged canvas inputs (read-only copies) are part of the session's scope.
      ...(this.kind === 'antigravity'
        ? {
            additionalDirectories: [stageRoot],
            _meta: { antigravity: { systemPrompt: { append: openkinoAntigravityPrompt } } },
          }
        : {}),
      ...(this.kind === 'claude'
        ? {
            _meta: {
              systemPrompt: { append: openkinoAgentPrompt },
              claudeCode: {
                options: {
                  settingSources: ['project'],
                  strictMcpConfig: true,
                  allowedTools: this.hostGated.map(name => `mcp__${name}`),
                  agents: openkinoSubagents,
                  env: {
                    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
                    CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
                    CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK: '1',
                  },
                },
              },
            },
          }
        : {}),
    };
    // Prewarming allocates an ID but writes no provider transcript. Only a chat that entered a turn can be loaded after restart.
    if (this.kind === 'antigravity') await fs.mkdir(stageRoot, { recursive: true, mode: 0o700 });
    const native = await this.store.nativeSession(this.projectId, chatId, this.source);
    const providerSessionId = native?.through ? native.id : undefined;
    if (providerSessionId) {
      const loaded: LoadSessionResponse = await this.wait(
        this.connection.agent.request(methods.agent.session.load, { ...request, sessionId: providerSessionId }),
      );
      // attachSession is exposed at runtime but marked private in the SDK typings.
      this.session = (
        this.connection.agent as unknown as { attachSession(response: NewSessionResponse): ActiveSession }
      ).attachSession({ ...loaded, sessionId: providerSessionId });
      this.modes = this.agyModes(loaded.modes);
      this.trackConfig(loaded);
    } else {
      this.session = await this.wait(this.connection.agent.buildSession(request).start());
      await this.store.setNativeSession(this.projectId, chatId, this.source, this.session.sessionId);
      this.modes = this.agyModes(this.session.newSessionResponse.modes);
      this.trackConfig(this.session.newSessionResponse);
    }
    const model = this.model;
    // A new chat starts with the model, effort and speed the user chose last for this agent (in a chat or on Home); a chat's own model wins.
    const preferred = providerSessionId ? {} : await this.store.preferredConfig(this.kind);
    if (model !== 'acp-auto') preferred.model = model;
    for (const [id, value] of Object.entries(preferred)) {
      const option = this.config!.options.find(item => item.id === id);
      if (option && option.currentValue !== value && option.values.some(item => item.value === value))
        await this.applyConfig(id, value);
    }
    this.modelUsed = this.config!.options.find(item => item.id === 'model')!.currentValue;
    // After the model: a model switch can change the mode the adapter allows.
    await this.settleMode(!providerSessionId);
    if (!providerSessionId)
      await this.store.setCatalog(this.kind, { config: this.config!, ...(this.modes ? { modes: this.modes } : {}) });
  }

  async cancel() {
    if (!this.session) {
      this.startupCancelled = true;
      await this.dispose();
      return;
    }
    await this.connection!.agent.notify(methods.agent.session.cancel, { sessionId: this.session.sessionId });
  }

  async dispose() {
    this.intentionalExit = true;
    this.sessionToken = undefined;
    this.reader = undefined;
    this.askUser = undefined;
    this.askForm = undefined;
    this.toolCalls.clear();
    this.session?.dispose();
    const child = this.child;
    if (child?.pid && process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      child?.kill();
    }
    this.session = undefined;
    this.connection = undefined;
    this.child = undefined;
    this.childFailure = undefined;
  }
}
