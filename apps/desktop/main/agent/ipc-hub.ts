import { AgentSubmissions, type Delivery, type SubmissionAccess } from './submissions';
import type { SubmissionRequest, SubmissionResult } from '../../../../packages/shared/ipc/agent-submission';
import { buildTurnContext } from './turn-context';
import type { PaymentCheck } from '../../../../packages/shared/domain/canvas-tool-runtime';
import { createHash, randomUUID } from 'node:crypto';
import type { ActivityTurn, ActivityAction } from '../../../../packages/shared/ipc/project-activity';
import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { AGENT_SOURCE_OPTIONS } from '../../../../packages/shared/ipc/agent-source-options';
import { notCommitted } from '../../../../packages/shared/ipc/agent-tool-errors';
import type {
  AgentApprovalDecider,
  AgentAttachment,
  AgentChatState,
  AgentElicitation,
  AgentElicitationAnswer,
  AgentPart,
  AgentSource,
  AgentUserReference,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import { TurnReceipts } from './turn-receipts';
import type { ProjectTurn, TurnIdentity } from './project-turn';
import { ApprovalBridge, ApprovalCancelled } from './approval-bridge';
import { acpKind, type AgentCatalog, type ChatStore } from './chat-store';
import type { AgentRuntime, RuntimeContext } from './runtime';
import type { AgentReplyForms } from './reply-forms';
import type { AgentReplyFormRequest, AgentReplyFormResult } from '../../../../packages/shared/ipc/agent-reply-form';
import type { AgentFormOption } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { AgentTurnEvent } from './turn-webhook';
import {
  DEFAULT_EXTERNAL_APPROVAL_POLICY,
  externalApprovalRefusal,
  summarizeApproval,
  summarizeForm,
  type PendingCard,
} from './external-approvals';
import type { ExternalApprovalPolicy } from '../../../../packages/shared/ipc/external-approvals';

export type AgentStalledEvent = {
  type: 'stalled';
  stalled: import('../../../../packages/shared/ipc/agent-chat-contract').AgentStalled | undefined;
};
export type AgentIpcEvent = Record<string, unknown> | (AgentStalledEvent & Record<string, unknown>);

export type SequencedAgentIpcEvent<Event extends AgentIpcEvent = AgentIpcEvent> = Event & {
  seq: number;
};

export interface AgentIpcHandlers {
  submission?(request: SubmissionRequest): Promise<SubmissionResult>;
  send(
    chatId: string,
    text: string,
    attachments?: AgentAttachment[],
    references?: AgentUserReference[],
  ): void | Promise<void>;
  cancel(chatId: string): void | Promise<void>;
  steer(chatId: string, text: string, references?: AgentUserReference[]): boolean | Promise<boolean>;
  resolveApproval(
    chatId: string,
    id: string,
    approved: boolean,
    always?: boolean,
    feedback?: string,
  ): void | Promise<void>;
  respondToElicitation?(chatId: string, id: string, answer: AgentElicitationAnswer): void | Promise<void>;
  pickElicitationFiles?(
    chatId: string,
    id: string,
    field: string,
    uploadedPaths?: string[],
  ): Promise<AgentFormOption[]>;
  selectSource(chatId: string, source: AgentSource, model: string): AgentChatState | Promise<AgentChatState>;
  createChat(source: AgentSource, model: string): AgentChatState | Promise<AgentChatState>;
  setMode(chatId: string, modeId: string): void | Promise<void>;
  setConfigOption?(chatId: string, id: string, value: string): void | Promise<void>;
  renameChat?(chatId: string, title: string): AgentChatState | Promise<AgentChatState>;
  deleteChat?(chatId: string): void | Promise<void>;
  prepareChat?(chatId: string): void | Promise<void>;
  /** switchAccount signs the agent out first, so its login can pick another account. */
  signIn?(chatId: string, switchAccount?: boolean): void | Promise<void>;
  listChats(): unknown[] | Promise<unknown[]>;
  listChatSummaries?(): unknown[] | Promise<unknown[]>;
  /** What a new chat of this source starts with (Home picks these before any chat exists). */
  agentDefaults?(source: AgentSource, cachedOnly?: boolean): Partial<AgentCatalog> | Promise<Partial<AgentCatalog>>;
  setDefaultMode?(source: AgentSource, modeId: string): void | Promise<void>;
  setDefaultConfig?(source: AgentSource, id: string, value: string): void | Promise<void>;
}

export type AgentIpcRequest = import('../../../../packages/shared/ipc/agent-ipc').AgentIpcRequest;
export type AgentIpcMethod = AgentIpcRequest['method'];

type Stream = {
  seq: number;
  events: SequencedAgentIpcEvent[];
};

export class AgentIpcHub {
  private readonly streams = new Map<string, Stream>();

  constructor(private readonly handlers: AgentIpcHandlers) {}

  emit<Event extends AgentIpcEvent>(chatId: string, event: Event): SequencedAgentIpcEvent<Event> {
    const stream = this.streams.get(chatId) ?? { seq: 0, events: [] };
    const sequenced = {
      ...event,
      ...(event.turnId ? { chatId, eventId: event.eventId ?? randomUUID() } : {}),
      seq: ++stream.seq,
    } as SequencedAgentIpcEvent<Event>;
    stream.events.push(sequenced);
    if (stream.events.length > 64) stream.events.splice(0, stream.events.length - 64);
    this.streams.set(chatId, stream);
    return sequenced;
  }

  clearStream(chatId: string): void {
    this.streams.delete(chatId);
  }

  replay(chatId: string, afterSeq = 0): SequencedAgentIpcEvent[] {
    const stream = this.streams.get(chatId);
    if (!stream) return [];
    return stream.events.filter(event => event.seq > afterSeq);
  }

  invoke(request: AgentIpcRequest): ReturnType<NonNullable<AgentIpcHandlers[AgentIpcMethod]>>;
  invoke(
    chatId: string,
    method: 'send',
    text: string,
    attachments?: AgentAttachment[],
    references?: AgentUserReference[],
  ): ReturnType<AgentIpcHandlers['send']>;
  invoke(chatId: string, method: 'cancel'): ReturnType<AgentIpcHandlers['cancel']>;
  invoke(
    chatId: string,
    method: 'steer',
    text: string,
    references?: AgentUserReference[],
  ): ReturnType<AgentIpcHandlers['steer']>;
  invoke(
    chatId: string,
    method: 'resolveApproval',
    id: string,
    approved: boolean,
    always?: boolean,
    feedback?: string,
  ): ReturnType<AgentIpcHandlers['resolveApproval']>;
  invoke(
    chatId: string,
    method: 'respondToElicitation',
    id: string,
    answer: AgentElicitationAnswer,
  ): ReturnType<NonNullable<AgentIpcHandlers['respondToElicitation']>>;
  invoke(chatId: string, method: 'pickElicitationFiles', id: string, field: string): Promise<AgentFormOption[]>;
  invoke(
    chatId: string,
    method: 'selectSource',
    source: AgentSource,
    model: string,
  ): ReturnType<AgentIpcHandlers['selectSource']>;
  invoke(chatId: string, method: 'setMode', modeId: string): ReturnType<AgentIpcHandlers['setMode']>;
  invoke(
    chatId: string,
    method: 'setConfigOption',
    id: string,
    value: string,
  ): ReturnType<NonNullable<AgentIpcHandlers['setConfigOption']>>;
  invoke(chatId: string, method: 'renameChat', title: string): ReturnType<NonNullable<AgentIpcHandlers['renameChat']>>;
  invoke(chatId: string, method: 'deleteChat'): ReturnType<NonNullable<AgentIpcHandlers['deleteChat']>>;
  invoke(chatId: string, method: 'prepareChat'): ReturnType<NonNullable<AgentIpcHandlers['prepareChat']>>;
  invoke(chatId: string, method: 'signIn'): ReturnType<NonNullable<AgentIpcHandlers['signIn']>>;
  invoke(method: 'listChats'): ReturnType<AgentIpcHandlers['listChats']>;
  invoke(
    requestOrChatId: AgentIpcRequest | string,
    method?: AgentIpcMethod,
    ...args: unknown[]
  ): ReturnType<NonNullable<AgentIpcHandlers[AgentIpcMethod]>> {
    if (typeof requestOrChatId === 'string') {
      if (requestOrChatId === 'listChats' && method === undefined) return this.handlers.listChats();
      if (method === 'listChats') return this.handlers.listChats();
      const chatId = requestOrChatId;
      switch (method) {
        case 'submission':
          throw Error('A scoped submission request is required');
        case 'pickElicitationFiles':
          return this.handlers.pickElicitationFiles!(chatId, args[0] as string, args[1] as string);
        case 'send':
          return this.handlers.send(
            chatId,
            args[0] as string,
            args[1] as AgentAttachment[] | undefined,
            args[2] as AgentUserReference[] | undefined,
          );
        case 'cancel':
          return this.handlers.cancel(chatId);
        case 'steer':
          return this.handlers.steer(chatId, args[0] as string, args[1] as AgentUserReference[] | undefined);
        case 'resolveApproval':
          return this.handlers.resolveApproval(
            chatId,
            args[0] as string,
            args[1] as boolean,
            args[2] as boolean | undefined,
            args[3] as string | undefined,
          );
        case 'respondToElicitation':
          return this.handlers.respondToElicitation!(chatId, args[0] as string, args[1] as AgentElicitationAnswer);
        case 'selectSource':
          return this.handlers.selectSource(chatId, args[0] as AgentSource, args[1] as string);
        case 'setMode':
          return this.handlers.setMode(chatId, args[0] as string);
        case 'setConfigOption':
          return this.handlers.setConfigOption!(chatId, args[0] as string, args[1] as string);
        case 'renameChat':
          return this.handlers.renameChat!(chatId, args[0] as string);
        case 'deleteChat':
          return this.handlers.deleteChat!(chatId);
        case 'prepareChat':
          return this.handlers.prepareChat!(chatId);
        case 'signIn':
          return this.handlers.signIn!(chatId);
        // These methods need the request-shaped overload; reject them when
        // called with only a chat id.
        case 'createChat':
        case 'listChatSummaries':
        case 'agentDefaults':
        case 'setDefaultMode':
        case 'setDefaultConfig':
        case undefined:
        default:
          throw new Error(`Unknown agent IPC method: ${String(method)}`);
      }
    }

    switch (requestOrChatId.method) {
      case 'submission':
        return this.handlers.submission!(requestOrChatId);
      case 'pickElicitationFiles':
        return this.handlers.pickElicitationFiles!(
          requestOrChatId.chatId,
          requestOrChatId.id,
          requestOrChatId.field,
          requestOrChatId.uploadedPaths,
        );
      case 'send':
        return this.handlers.send(
          requestOrChatId.chatId,
          requestOrChatId.text,
          requestOrChatId.attachments,
          requestOrChatId.references,
        );
      case 'cancel':
        return this.handlers.cancel(requestOrChatId.chatId);
      case 'steer':
        return this.handlers.steer(requestOrChatId.chatId, requestOrChatId.text, requestOrChatId.references);
      case 'resolveApproval':
        return this.handlers.resolveApproval(
          requestOrChatId.chatId,
          requestOrChatId.id,
          requestOrChatId.approved,
          requestOrChatId.always,
          requestOrChatId.feedback,
        );
      case 'respondToElicitation':
        return this.handlers.respondToElicitation!(requestOrChatId.chatId, requestOrChatId.id, requestOrChatId.answer);
      case 'selectSource':
        return this.handlers.selectSource(requestOrChatId.chatId, requestOrChatId.source, requestOrChatId.model);
      case 'setMode':
        return this.handlers.setMode(requestOrChatId.chatId, requestOrChatId.modeId);
      case 'setConfigOption':
        return this.handlers.setConfigOption!(requestOrChatId.chatId, requestOrChatId.id, requestOrChatId.value);
      case 'renameChat':
        return this.handlers.renameChat!(requestOrChatId.chatId, requestOrChatId.title);
      case 'deleteChat':
        return this.handlers.deleteChat!(requestOrChatId.chatId);
      case 'prepareChat':
        return this.handlers.prepareChat!(requestOrChatId.chatId);
      case 'signIn':
        return this.handlers.signIn!(requestOrChatId.chatId, requestOrChatId.switchAccount);
      case 'createChat':
        return this.handlers.createChat(requestOrChatId.source, requestOrChatId.model);
      case 'listChats':
        return this.handlers.listChats();
      case 'listChatSummaries':
        return this.handlers.listChatSummaries ? this.handlers.listChatSummaries() : this.handlers.listChats();
      case 'agentDefaults':
        return this.handlers.agentDefaults!(requestOrChatId.source, requestOrChatId.cachedOnly);
      case 'setDefaultMode':
        return this.handlers.setDefaultMode!(requestOrChatId.source, requestOrChatId.modeId);
      case 'setDefaultConfig':
        return this.handlers.setDefaultConfig!(requestOrChatId.source, requestOrChatId.id, requestOrChatId.value);
      default:
        throw new Error('Unknown agent IPC method');
    }
  }
}

type ApprovalPart = Extract<AgentPart, { type: 'approval' }>;

export interface AgentChatServiceOptions extends SubmissionAccess {
  onTurnAccessRevoked?(identity: TurnIdentity, access: 'read' | 'none'): void;
  chats: ChatStore;
  currentProjectId(): string;
  createRuntime(projectId: string, source: AgentSource, model: string): AgentRuntime;
  receiptDirectory?: string;
  openProjectTurn?(identity: TurnIdentity): ProjectTurn;
  turnContext(
    projectId: string,
    references: readonly AgentUserReference[],
    chatId: string,
    grant?: ProjectTurn,
  ): Promise<RuntimeContext>;
  /** Runs the local agent's own login; the chat's next send starts a fresh adapter that reads it. */
  signIn?(source: Exclude<AgentSource, 'cloud'>, switchAccount?: boolean): Promise<void>;
  readCodexVersion?(): Promise<string>;
  prewarmLocalSessions?: boolean;
  replyForms?: AgentReplyForms;
  /** Open a chat that something other than the panel started (an external form or task) in the project's window. */
  onShowChat?(projectId: string, chat: AgentChatState): void;
  /** The number of approval cards and forms that turns are blocked on changed; chatId is the chat whose card or form changed it. */
  onUserWaiting?(count: number, chatId: string, projectId: string): void;
  /** A chat's turn started with a user prompt; lets the host auto-name an untitled project and record telemetry. */
  onTurnStarted?(projectId: string, text: string, meta?: { runtime: AgentSource; model: string }): void;
  /** Default Agent source and model configured in Settings → Model management. */
  defaultAgent?(): { source: AgentSource; model: string };
  /** A chat's turn settled; a long production finishes while the user is elsewhere. */
  onTurnEnded?(outcome: 'done' | 'failed' | 'stopped', chatId: string, projectId: string): void;
  /**
   * For observers outside the app (the turn webhook): fires once when a turn's record settles and once when a
   * running turn starts a new stretch of cards/forms waiting on the user. Errors are swallowed; it never delays a turn.
   */
  onTurnEvent?(event: AgentTurnEvent): void;
  onActivity?(event: TurnActivity): Pick<AgentTurnEvent, 'activity' | 'current'> | undefined;
  /** What outside Agents may answer for the user (Settings → Agent); everything is refused when absent. */
  externalApprovalPolicy?(): ExternalApprovalPolicy;
}

export type TurnActivity = TurnIdentity & {
  status: ActivityTurn['status'] | 'revoked' | 'restricted';
  startedAt: number;
  first?: boolean;
  newWait?: boolean;
};
export type AgentTurnStatus = 'running' | 'done' | 'failed' | 'stopped';
type TurnRecord = {
  clientRequestId: string;
  turnId: string;
  status: AgentTurnStatus;
  failure?: unknown;
  startedAt: number;
  endedAt?: number;
  settled: Promise<void>;
};
export type ExternalSendInput = {
  clientId?: string;
  chatId?: string;
  text: string;
  source?: AgentSource;
  model?: string;
  clientRequestId: string;
  clientName?: string;
};
export type ExternalSendResult = { chatId: string; turnId: string; status: 'running' | 'steered' };
export type ExternalTurnState = {
  chatId: string;
  status: AgentTurnStatus | 'waiting_user' | 'idle';
  turnId?: string;
  error?: string;
  startedAt?: number;
  endedAt?: number;
  reply: string;
  replyTruncated?: boolean;
};
const REPLY_LIMIT = 16_000;
const textOf = (message: AgentChatState['messages'][number]) =>
  message.parts.flatMap(part => (part.type === 'text' ? [part.text] : [])).join('\n');

export function createAgentChatService({
  project,
  account,
  accountId,
  canRead,
  chats,
  currentProjectId,
  createRuntime,
  turnContext,
  openProjectTurn,
  receiptDirectory,
  signIn,
  readCodexVersion,
  prewarmLocalSessions = false,
  replyForms,
  onShowChat,
  onUserWaiting,
  onTurnStarted,
  onTurnEnded,
  onTurnEvent,
  onActivity,
  onTurnAccessRevoked,
  externalApprovalPolicy = () => DEFAULT_EXTERNAL_APPROVAL_POLICY,
  defaultAgent,
}: AgentChatServiceOptions) {
  // The last turn of each chat, memory only like the turn itself; external callers wait on it.
  const turns = new Map<string, TurnRecord>();
  // Fires a chat's id when its turn ends or a card/form starts or stops waiting on the user; the version lets a
  // waiter that read the state before an event notice it missed the event.
  const changes = new EventEmitter();
  changes.setMaxListeners(0);
  const versions = new Map<string, number>();
  const changed = (chatId: string) => {
    versions.set(chatId, (versions.get(chatId) ?? 0) + 1);
    changes.emit(chatId);
  };
  const runtimes = new Map<string, AgentRuntime>();
  const chatProjects = new Map<string, string>();
  // Reads the reply after the event and hands it on; nothing here may throw into or wait inside a turn.
  const emitActivity = (event: TurnActivity) => {
    try {
      return onActivity?.(event);
    } catch {
      return undefined;
    }
  };
  const reportTurnEvent = (record: TurnRecord, chatId: string, projectId: string, status: AgentTurnEvent['status']) => {
    const notice = emitActivity({
      projectId,
      chatId,
      turnId: record.turnId,
      status,
      startedAt: record.startedAt,
      newWait: status === 'waiting_user',
    });
    if (!onTurnEvent || (onActivity && !notice)) return;
    // Read synchronously: by the time the transcript loads, a card may already be answered.
    const cards = status === 'waiting_user' ? pendingCards(chatId) : [];
    void (async () => {
      const chat = await chats.state(projectId, chatId);
      const lastUser = chat.messages.map(message => message.role).lastIndexOf('user');
      const reply =
        chat.messages
          .slice(lastUser + 1)
          .filter(message => message.role === 'assistant')
          .map(textOf)
          .filter(Boolean)
          .at(-1) ?? '';
      if (notice?.current && !notice.current()) return;
      onTurnEvent({
        ...notice,
        event: status === 'waiting_user' ? 'waiting_user' : 'turn_finished',
        status,
        projectId,
        chatId,
        turnId: record.turnId,
        source: chat.source,
        model: chat.model,
        startedAt: record.startedAt,
        ...(record.endedAt ? { endedAt: record.endedAt } : {}),
        reply,
        ...(status === 'waiting_user' ? { cards } : {}),
      });
    })().catch(() => {});
  };
  // Each turn gets a fresh object; async tool work retains it even after the chat starts another turn.
  type ActiveTurn = TurnIdentity & { grant?: ProjectTurn };
  const activeTurns = new Map<string, ActiveTurn>();
  // Stop, close and replacement must also invalidate a turn during the first
  // asynchronous chat lookup, before a runtime or a running record exists.
  const admitting = new Map<string, ActiveTurn>();
  const invocationTurn = new AsyncLocalStorage<ActiveTurn>();
  const runWithChatTurn = <T>(projectId: string, chatId: string, action: () => T, expected?: ProjectTurn): T => {
    const turn = activeTurns.get(chatId);
    if (!turn || turn.projectId !== projectId || (expected && turn.grant !== expected))
      throw new Error(`No running Agent turn for chat ${chatId}`);
    turn.grant?.assert();
    return invocationTurn.run(turn, action);
  };
  // Approval cards and forms both stop a turn until someone answers.
  let approvalsWaiting = 0;
  // One episode per stretch in which a chat has cards/forms waiting, so an external wait reports each stretch once.
  const waitingEpisodes = new Map<string, number>();
  let episodeSeq = 0;
  const pendingCards = (chatId: string): PendingCard[] => [
    ...approvals.pendingIn(chatId).map(summarizeApproval),
    ...[...elicitations].flatMap(([id, pending]) =>
      pending.chatId === chatId ? [summarizeForm(id, pending.request)] : [],
    ),
  ];
  const waitingIn = (chatId: string) =>
    approvals.waitingFor(chatId) + [...elicitations.values()].filter(pending => pending.chatId === chatId).length;
  const notifyWaiting = (chatId: string) => {
    const waiting = waitingIn(chatId) > 0;
    const first = waiting && !waitingEpisodes.has(chatId);
    if (!waiting) waitingEpisodes.delete(chatId);
    else if (first) waitingEpisodes.set(chatId, ++episodeSeq);
    const record = turns.get(chatId);
    const turn = activeTurns.get(chatId);
    if (record?.status === 'running' && turn && !turn.grant?.signal.aborted) {
      if (first) reportTurnEvent(record, chatId, turn.projectId, 'waiting_user');
      else
        emitActivity({
          projectId: turn.projectId,
          chatId,
          turnId: record.turnId,
          status: waiting ? 'waiting_user' : 'running',
          startedAt: record.startedAt,
        });
    }
    onUserWaiting?.(approvalsWaiting + elicitations.size, chatId, chatProjects.get(chatId)!);
    changed(chatId);
  };
  const approvals = new ApprovalBridge({
    // A card belongs with the tool call that asked for it, in the reply the running turn streams (the store and the runtime share that
    // message, so a later rewrite keeps it); only a card raised before the turn opened a reply gets its own message.
    appendPart: async (chatId, part) => {
      const projectId = chatProjects.get(chatId)!;
      const last = (await chats.state(projectId, chatId)).messages.at(-1);
      return last?.role === 'assistant' && !!last.turnId && last.turnId === activeTurns.get(chatId)?.turnId
        ? chats.appendPart(projectId, chatId, last.id, part)
        : chats.appendMessage(projectId, chatId, {
            id: randomUUID(),
            role: 'assistant',
            createdAt: Date.now(),
            parts: [part],
          });
    },
    updatePart: async (chatId, partId, update) => {
      const projectId = chatProjects.get(chatId)!;
      const message = (await chats.state(projectId, chatId)).messages.find(item =>
        item.parts.some(part => 'id' in part && part.id === partId),
      );
      if (!message) throw new Error(`approval part not found: ${partId}`);
      await chats.updatePart(projectId, chatId, message.id, partId, update);
    },
    onWaiting: (count, chatId) => {
      approvalsWaiting = count;
      notifyWaiting(chatId);
    },
  });
  const requestCard = async (
    chatId: string,
    kind: ApprovalPart['kind'],
    payload: ApprovalPart['payload'],
    owner = activeTurns.get(chatId),
    payment?: PaymentCheck,
  ) => {
    if (!openProjectTurn) return approvals.request(chatId, kind, payload);
    if (!owner?.grant || owner !== activeTurns.get(chatId)) throw new ApprovalCancelled('No authorized turn');
    const lease = await owner.grant.holdApproval();
    try {
      owner.grant.assert(true);
      if (kind === 'payment' && 'projectId' in payload && payload.projectId !== owner.projectId)
        throw new Error('Approval belongs to another project');
      const decision = await approvals.request(chatId, kind, payload, {
        turnId: owner.turnId,
        validate: () => {
          if (activeTurns.get(chatId) !== owner) throw new ApprovalCancelled('Turn expired');
          owner.grant!.assert(true);
        },
        payment,
      });
      owner.grant.assert(true);
      return decision;
    } finally {
      lease.release();
    }
  };
  // An adapter asks one question at a time and blocks its turn until the answer comes back.
  type PendingElicitation = {
    chatId: string;
    request?: Omit<AgentElicitation, 'id'>;
    validate?(answer: AgentElicitationAnswer): Promise<void>;
    resolve(answer: AgentElicitationAnswer): void;
  };
  const elicitations = new (class extends Map<string, PendingElicitation> {
    override set(id: string, pending: PendingElicitation) {
      super.set(id, pending);
      notifyWaiting(pending.chatId);
      return this;
    }

    override delete(id: string) {
      const pending = this.get(id);
      const deleted = super.delete(id);
      if (pending) notifyWaiting(pending.chatId);
      return deleted;
    }
  })();
  const requestElicitation = (
    projectId: string,
    chatId: string,
    request: Omit<AgentElicitation, 'id'> | undefined,
    id: string = randomUUID(),
    validate?: (answer: AgentElicitationAnswer) => Promise<void>,
  ) =>
    new Promise<AgentElicitationAnswer>((resolve, reject) => {
      if ([...elicitations.values()].some(p => p.chatId === chatId)) {
        reject(new Error(`Agent chat ${chatId} already has a pending form`));
        return;
      }
      elicitations.set(id, { chatId, request, resolve, validate });
      if (request) chats.publishElicitation(projectId, chatId, { id, ...request });
    });
  const settleElicitations = (chatId: string, answer: AgentElicitationAnswer) => {
    for (const [id, pending] of elicitations)
      if (pending.chatId === chatId) {
        elicitations.delete(id);
        pending.resolve(answer);
        chats.publishElicitation(chatProjects.get(chatId)!, chatId, undefined);
      }
  };
  const running = new Set<string>();
  const runtimeProjects = new Map<string, string>();
  const runtimeCalls = new Map<string, number>();
  const pendingDisposals = new Set<string>();
  const runtimeFor = async (projectId: string, chatId: string) => {
    const chat = await chats.state(projectId, chatId);
    if (runtimeProjects.has(chatId) && runtimeProjects.get(chatId) !== projectId)
      throw Error('This chat belongs to another project.');
    // A chat back in use must not lose its adapter when an earlier call finishes.
    pendingDisposals.delete(chatId);
    let runtime = runtimes.get(chatId);
    if (!runtime) {
      runtime = createRuntime(projectId, chat.source, chat.model);
      runtimes.set(chatId, runtime);
      runtimeProjects.set(chatId, projectId);
    }
    return runtime;
  };
  const disposeRuntime = async (chatId: string) => {
    const runtime = runtimes.get(chatId);
    runtimes.delete(chatId);
    runtimeProjects.delete(chatId);
    await runtime?.dispose();
  };
  const disposeWhenIdle = async (chatId: string) => {
    if ((runtimeCalls.get(chatId) ?? 0) > 0) {
      pendingDisposals.add(chatId);
      return;
    }
    await disposeRuntime(chatId);
  };
  const trackRuntimeCall = async <Result>(chatId: string, operation: (runtime: AgentRuntime) => Promise<Result>) => {
    const runtime = runtimes.get(chatId)!;
    runtimeCalls.set(chatId, (runtimeCalls.get(chatId) ?? 0) + 1);
    try {
      return await operation(runtime);
    } finally {
      const calls = runtimeCalls.get(chatId)! - 1;
      if (calls === 0) {
        runtimeCalls.delete(chatId);
        if (pendingDisposals.delete(chatId)) await disposeRuntime(chatId);
      } else runtimeCalls.set(chatId, calls);
    }
  };
  const prepare = async (projectId: string, chatId: string, runtime: AgentRuntime, contextProjectId = projectId) => {
    if (!runtime.prepare) return;
    const context = await turnContext(contextProjectId, [], chatId);
    // A chat deleted or left while its context loaded must not start an adapter nobody will dispose.
    if (runtimes.get(chatId) !== runtime) return;
    await trackRuntimeCall(chatId, current => current.prepare!(chatId, context));
  };
  let refreshedCodexVersion: string | undefined;
  // Refresh the catalog on a throwaway chat (a session, no prompt,
  // so no model call) to record what a new chat offers, then remove that chat.
  // Keep probe chats in a dedicated internal slot rather than the active project's chats/ directory so concurrent
  // listChats() calls never see phantom probe chats or hit ENOENT when the probe deletes its throwaway folder.
  const CATALOG_PROBE_PROJECT = '__catalog-probe__';
  const probes = new Map<string, Promise<void>>();
  // Opening a chat releases the project's other idle adapters; a probe's throwaway chat is not one of them.
  const probeChats = new Set<string>();
  const probeCatalog = (source: AgentSource, kind: string) => {
    let probe = probes.get(kind);
    if (!probe)
      probes.set(
        kind,
        (probe = (async () => {
          const contextProjectId = currentProjectId();
          const { sessionId } = await chats.createChat(CATALOG_PROBE_PROJECT, source, 'acp-auto');
          probeChats.add(sessionId);
          runtimes.set(sessionId, createRuntime(CATALOG_PROBE_PROJECT, source, 'acp-auto'));
          runtimeProjects.set(sessionId, CATALOG_PROBE_PROJECT);
          try {
            await prepare(CATALOG_PROBE_PROJECT, sessionId, runtimes.get(sessionId)!, contextProjectId);
          } finally {
            await disposeRuntime(sessionId);
            await chats.delete(CATALOG_PROBE_PROJECT, sessionId);
            probeChats.delete(sessionId);
            probes.delete(kind);
          }
        })()),
      );
    return probe;
  };
  const stopRequested = new Set<string>();
  const runTurn = async (
    record: TurnRecord,
    chatId: string,
    projectId: string,
    text: string,
    references: AgentUserReference[],
    attachments: AgentAttachment[],
    delivery?: Delivery,
  ) => {
    const turn = activeTurns.get(chatId)!;
    const grant = turn.grant;
    grant?.signal.addEventListener(
      'abort',
      () => {
        if (activeTurns.get(chatId) === turn) {
          approvals.cancelChat(chatId);
          settleElicitations(chatId, { action: 'cancel' });
        }
      },
      { once: true },
    );
    let outcome: AgentTurnStatus = 'failed';
    try {
      if (grant) await grant.ready();
      const runtime = await runtimeFor(projectId, chatId);
      chatProjects.set(chatId, projectId);
      await runWithChatTurn(projectId, chatId, async () => {
        const context = grant
          ? await turnContext(projectId, references, chatId, grant)
          : await turnContext(projectId, references, chatId);
        grant?.assert();
        const saved = delivery?.attachments ?? (await chats.saveAttachments(projectId, chatId, attachments));
        delivery?.assertSnapshot();
        grant?.assert();
        if (stopRequested.has(chatId)) throw new ApprovalCancelled('Turn stopped during startup');
        return runtime.startTurn(chatId, text, {
          ...context,
          references,
          attachments: saved,
          turnId: record.turnId,
          clientRequestId: record.clientRequestId,
          ...(delivery ? { document: delivery.draft, beforePrompt: delivery.beforePrompt } : {}),
          ...(grant ? { assertTurn: () => grant.assert() } : {}),
          requestPermission: payload => requestCard(chatId, 'permission', payload, turn),
          requestElicitation: request => {
            grant?.assert();
            return requestElicitation(projectId, chatId, request);
          },
        });
      });
      outcome = 'done';
    } catch (error) {
      record.failure = error;
    } finally {
      grant?.revoke();
      approvals.cancelChat(chatId, new ApprovalCancelled('Agent turn ended'));
      settleElicitations(chatId, { action: 'cancel' });
      if (chats.live(chatId).plan) chats.publishPlan(projectId, chatId, undefined);
      activeTurns.delete(chatId);
      if (stopRequested.delete(chatId)) {
        outcome = 'stopped';
        await chats.markStopped(projectId, chatId, Date.now(), record.turnId);
      }
      onTurnEnded?.(outcome, chatId, projectId);
    }
    return outcome;
  };
  /** The one way a turn starts, from the panel or from outside; `settled` never rejects, the record carries the failure. */
  const beginTurn = async (
    projectId: string,
    chatId: string,
    text: string,
    attachments: AgentAttachment[],
    references: AgentUserReference[],
    validate?: () => void,
    delivery?: Delivery,
  ) => {
    if (running.has(chatId) || admitting.has(chatId))
      throw new Error(`Agent chat ${chatId} already has a running turn`);
    const identity = { projectId, chatId, turnId: randomUUID() };
    const grant = openProjectTurn?.(identity);
    const turn = { ...identity, grant };
    admitting.set(chatId, turn);
    let chat;
    try {
      chat = await chats.state(projectId, chatId);
      validate?.();
      grant?.assert();
      if (chat.model === 'external-form') throw new Error('Continue this form in the external Agent that requested it');
    } catch (error) {
      grant?.revoke();
      throw error;
    } finally {
      admitting.delete(chatId);
    }
    activeTurns.set(chatId, turn);
    stopRequested.delete(chatId);
    running.add(chatId);
    const owner = { turnId: identity.turnId, clientRequestId: delivery?.id ?? randomUUID() };
    chats.publishRunning(projectId, chatId, true, owner);
    onTurnStarted?.(projectId, text, { runtime: chat.source, model: chat.model });
    const record: TurnRecord = {
      turnId: identity.turnId,
      clientRequestId: owner.clientRequestId,
      status: 'running',
      startedAt: Date.now(),
      settled: Promise.resolve(),
    };
    turns.set(chatId, record);
    emitActivity({ ...identity, status: 'running', first: true, startedAt: record.startedAt });
    record.settled = runTurn(record, chatId, projectId, text, references, attachments, delivery)
      .then(outcome => {
        record.status = outcome;
        record.endedAt = Date.now();
        reportTurnEvent(record, chatId, projectId, outcome);
      })
      .finally(() => {
        running.delete(chatId);
        chats.publishRunning(projectId, chatId, false, owner);
        changed(chatId);
      });
    return record;
  };
  const signingIn = new Map<Exclude<AgentSource, 'cloud'>, Promise<void>>();
  const signInSource = (source: Exclude<AgentSource, 'cloud'>, switchAccount?: boolean) => {
    const pending = signingIn.get(source);
    if (pending) return pending;
    // Stop the source's adapters after their existing turns finish so they reload the authorized account.
    const attempt = Promise.all(
      [...runtimes].filter(([, runtime]) => runtime.source === source).map(([id]) => disposeWhenIdle(id)),
    )
      .then(() => signIn!(source, switchAccount))
      .finally(() => signingIn.delete(source));
    signingIn.set(source, attempt);
    return attempt;
  };
  const submissions = new AgentSubmissions(chats, { project, account, accountId, canRead }, receiptDirectory);
  const handlers: AgentIpcHandlers = {
    submission: async request => {
      const { projectId, chatId, intent } = request;
      if (currentProjectId() !== projectId) throw Error('This draft belongs to another project.');
      return submissions.invoke(request, async delivery => {
        const { references, text, draft, id } = delivery;
        if (intent === 'steer') {
          const active = activeTurns.get(chatId);
          if (!active || active.projectId !== projectId || delivery.attachments.length) return false;
          active.grant?.assert(true);
          const turnContext = references.length
            ? buildTurnContext({ project: project!(projectId), selection: { nodeIds: [] }, references })
            : undefined;
          const accepted = await runtimes.get(chatId)?.steer?.(text, references, {
            turnContext,
            clientRequestId: id,
            document: draft,
            beforePrompt: () => {
              if (activeTurns.get(chatId) !== active) throw Error('This turn has ended.');
              active.grant?.assert(true);
              delivery.beforePrompt();
            },
          });
          return accepted ? { chatId, turnId: active.turnId, status: 'steered' } : false;
        }
        const record = await beginTurn(projectId, chatId, text, [], references, delivery.assertSnapshot, delivery);
        await record.settled;
        if ('failure' in record) throw record.failure;
        return { chatId, turnId: record.turnId, status: 'running' };
      });
    },
    // The queue lives in the renderer, which only sends once the previous turn has settled.
    send: async (chatId, text, attachments = [], references = []) => {
      const record = await beginTurn(currentProjectId(), chatId, text, attachments, references);
      await record.settled;
      // As before the ledger: the panel's send rejects with the runtime's own error, even when Stop ended the turn.
      if ('failure' in record) throw record.failure;
    },
    cancel: async chatId => {
      admitting.get(chatId)?.grant?.revoke();
      if (running.has(chatId)) {
        stopRequested.add(chatId);
        const turn = activeTurns.get(chatId);
        if (turn)
          emitActivity({
            projectId: turn.projectId,
            chatId,
            turnId: turn.turnId,
            status: 'stopping',
            startedAt: turns.get(chatId)!.startedAt,
          });
      }
      activeTurns.get(chatId)?.grant?.revoke();
      approvals.cancelChat(chatId);
      settleElicitations(chatId, { action: 'cancel' });
      // No runtime yet when Stop lands while send is still loading the chat.
      await runtimes.get(chatId)?.cancel();
    },
    steer: async (chatId, text, references) => {
      activeTurns.get(chatId)?.grant?.assert(true);
      return running.has(chatId) && (await runtimes.get(chatId)?.steer?.(text, references)) === true;
    },
    resolveApproval: async (chatId, id, approved, always, feedback) => {
      await approvals.decide(chatId, id, approved, { always, feedback });
    },
    respondToElicitation: async (chatId, id, answer) => {
      const pending = elicitations.get(id);
      if (!pending || pending.chatId !== chatId || chatProjects.get(chatId) !== currentProjectId())
        throw new Error(`Elicitation ${id} is not pending in this chat`);
      await pending.validate?.(answer);
      if (elicitations.get(id) !== pending) throw new Error(`Elicitation ${id} is no longer pending`);
      elicitations.delete(id);
      chats.publishElicitation(chatProjects.get(chatId)!, chatId, undefined);
      pending.resolve(answer);
    },
    pickElicitationFiles: async (chatId, id, field, uploadedPaths) => {
      if (chatProjects.get(chatId) !== currentProjectId() || elicitations.get(id)?.chatId !== chatId)
        throw new Error(`Elicitation ${id} is not pending in this chat`);
      return replyForms!.pick(chatId, id, field, uploadedPaths);
    },
    createChat: async (source, model) => chats.createChat(currentProjectId(), source, model),
    // The chat stays one conversation across agents and models: the next agent's first send carries the messages its session
    // has not seen (ChatStore.handoff), and an agent switched back to resumes its own session. Its adapter goes, the next one starts on demand.
    selectSource: async (chatId, source, model) => {
      if (running.has(chatId)) throw new Error('请先停止正在运行的回合，再切换 Agent 或模型');
      // A chat that never sent a message has no runtime to dispose.
      await disposeWhenIdle(chatId);
      approvals.cancelChat(chatId, new ApprovalCancelled('Agent chat source changed'));
      return chats.publicState(currentProjectId(), await chats.selectSource(currentProjectId(), chatId, source, model));
    },
    // Only the open chat warms up, and modes/config reach the panel as events, so nothing waits on the adapter.
    prepareChat: async chatId => {
      const projectId = currentProjectId();
      // The renderer can issue a warm-up for the old panel while a project
      // switch is in flight. A known mismatch can only veto the warm-up.
      const owner = chats.loadedProject(chatId);
      if (owner !== undefined && owner !== projectId) return;
      if ((await chats.state(projectId, chatId)).model === 'external-form') return;
      // Opening a chat releases the adapters of the project's other idle chats; a running turn keeps its own.
      await Promise.all(
        [...runtimeProjects]
          .filter(([id, project]) => id !== chatId && project === projectId && !running.has(id) && !probeChats.has(id))
          .map(([id]) => disposeWhenIdle(id)),
      );
      if (!prewarmLocalSessions) return;
      await prepare(projectId, chatId, await runtimeFor(projectId, chatId));
    },
    signIn: async (chatId, switchAccount) => {
      const { source } = await chats.state(currentProjectId(), chatId);
      if (source === 'cloud') throw new Error('OpenKino 云端不需要本机登录');
      await signInSource(source, switchAccount);
    },
    setMode: async (chatId, modeId) => {
      await runtimeFor(currentProjectId(), chatId);
      await trackRuntimeCall(chatId, runtime => runtime.setMode!(modeId));
    },
    setConfigOption: async (chatId, id, value) => {
      await runtimeFor(currentProjectId(), chatId);
      await trackRuntimeCall(chatId, runtime => runtime.setConfigOption!(id, value));
    },
    renameChat: async (chatId, title) => {
      const chat = await chats.rename(currentProjectId(), chatId, title);
      return {
        ...chats.publicState(currentProjectId(), chat),
        running: running.has(chatId),
        modes: runtimes.get(chatId)?.modes,
        config: runtimes.get(chatId)?.config,
      };
    },
    deleteChat: async chatId => {
      if (running.has(chatId)) throw new Error(`Cannot delete running Agent chat ${chatId}`);
      await disposeWhenIdle(chatId);
      approvals.cancelChat(chatId, new ApprovalCancelled('Agent chat deleted'));
      await chats.delete(currentProjectId(), chatId);
    },
    agentDefaults: async (source, cachedOnly) => {
      const kind = acpKind(source);
      if (!kind) return {};
      const cached = await chats.defaults(kind);
      if (cachedOnly) return cached;
      const version = kind === 'codex' ? await readCodexVersion?.() : undefined;
      if (Object.keys(cached).length && (kind !== 'codex' || version === refreshedCodexVersion)) return cached;
      await probeCatalog(source, kind);
      if (kind === 'codex') refreshedCodexVersion = version;
      return chats.defaults(kind);
    },
    setDefaultMode: (source, modeId) => chats.setPreferredMode(acpKind(source)!, modeId),
    setDefaultConfig: (source, id, value) => chats.setPreferredConfig(acpKind(source)!, id, value),
    // Modes live in the running session, so a reopened chat reads them from there.
    listChats: async () => {
      const chatsList = await chats.listChats(currentProjectId());
      return chatsList.map(chat => ({
        ...chats.publicState(currentProjectId(), chat),
        running: running.has(chat.sessionId),
        modes: runtimes.get(chat.sessionId)?.modes,
        config: runtimes.get(chat.sessionId)?.config,
      }));
    },
    listChatSummaries: () => chats.listChatSummaries(currentProjectId()),
  };

  /**
   * Chats driven by an Agent outside OpenKino (desktop-control MCP). Every call names its project, never the focused
   * window's, and a chat is only reachable through the project that holds it.
   */
  function createExternalChats() {
    // clientRequestId → the turn it started, so a resend after a lost reply does not start a second turn.
    const requests = new TurnReceipts(receiptDirectory);
    const reportedEpisodes = new Map<string, number>();
    const chatIn = async (projectId: string, chatId: string) => {
      const chat = (await chats.listChats(projectId)).find(item => item.sessionId === chatId);
      if (!chat) throw notCommitted(new Error(`对话 ${chatId} 不在此项目中；先用 agent_chat_list 查看本项目的对话`));
      return chat;
    };
    const stateOf = async (projectId: string, chatId: string): Promise<ExternalTurnState> => {
      const record = turns.get(chatId);
      const messages = (await chats.state(projectId, chatId)).messages;
      const lastUser = messages.map(message => message.role).lastIndexOf('user');
      const full = messages
        .slice(lastUser + 1)
        .filter(message => message.role === 'assistant')
        .map(textOf)
        .filter(Boolean)
        .join('\n\n');
      const reply =
        full.length > REPLY_LIMIT ? { reply: full.slice(-REPLY_LIMIT), replyTruncated: true } : { reply: full };
      if (!record) return { chatId, status: running.has(chatId) ? 'running' : 'idle', ...reply };
      const waiting = waitingIn(chatId);
      const failure =
        record.failure instanceof Error
          ? record.failure.message
          : record.failure === undefined
            ? undefined
            : String(record.failure);
      return {
        chatId,
        turnId: record.turnId,
        status: record.status === 'running' && waiting ? 'waiting_user' : record.status,
        startedAt: record.startedAt,
        ...(record.endedAt ? { endedAt: record.endedAt } : {}),
        ...(failure ? { error: failure } : {}),
        ...reply,
      };
    };
    const nextChange = (chatId: string, seen: number, until: number, signal?: AbortSignal) =>
      new Promise<void>(resolve => {
        if ((versions.get(chatId) ?? 0) !== seen) {
          resolve();
          return;
        }
        const done = () => {
          clearTimeout(timer);
          changes.off(chatId, done);
          signal?.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, Math.max(0, until - Date.now()));
        changes.on(chatId, done);
        signal?.addEventListener('abort', done, { once: true });
      });
    return {
      sources: () =>
        AGENT_SOURCE_OPTIONS.map(option => ({
          source: option.source,
          label: option.label,
          models: option.models.map(model => model.id),
        })),
      async list(projectId: string) {
        return (await chats.listChats(projectId)).map(chat => ({
          chatId: chat.sessionId,
          ...(chat.title ? { title: chat.title } : {}),
          source: chat.source,
          model: chat.model,
          running: running.has(chat.sessionId),
          createdAt: chat.createdAt,
          lastActivityAt: chat.messages.at(-1)?.createdAt ?? chat.createdAt,
          messageCount: chat.messages.length,
        }));
      },
      async send(projectId: string, input: ExternalSendInput, validate?: () => void): Promise<ExternalSendResult> {
        return requests.send(
          projectId,
          input,
          async () => {
            validate?.();
            if (input.chatId) {
              await chatIn(projectId, input.chatId);
              validate?.();
              if (running.has(input.chatId)) {
                const original = turns.get(input.chatId);
                if (!original) throw notCommitted(new Error('No steerable turn'));
                activeTurns.get(input.chatId)?.grant?.assert(true);
                // A busy chat takes the text as a mid-turn steer where the agent supports it; nothing queues outside the panel.
                if (!(await handlers.steer(input.chatId, input.text)))
                  throw notCommitted(
                    new Error(
                      '这个对话正在运行，且当前 Agent 不支持运行中追加消息；用 agent_chat_wait 等它结束后再发送',
                    ),
                  );
                return { chatId: input.chatId, turnId: original.turnId, status: 'steered' };
              }
              const record = await beginTurn(projectId, input.chatId, input.text, [], [], validate);
              return { chatId: input.chatId, turnId: record.turnId, status: 'running' };
            }
            const fallback = defaultAgent?.() ?? {
              source: 'cloud' as const,
              model: AGENT_SOURCE_OPTIONS[0].models[0].id,
            };
            const option =
              AGENT_SOURCE_OPTIONS.find(item => item.source === (input.source ?? fallback.source)) ??
              AGENT_SOURCE_OPTIONS[0];
            const defaultModel = input.source ? (option.models[0]?.id ?? 'acp-auto') : fallback.model;
            const created = await chats.createChat(projectId, option.source, input.model ?? defaultModel);
            const chat = await chats.rename(
              projectId,
              created.sessionId,
              `外部 Agent · ${input.clientName ?? '未命名'}`,
            );
            validate?.();
            const record = await beginTurn(projectId, chat.sessionId, input.text, [], [], validate);
            return { chatId: chat.sessionId, turnId: record.turnId, status: 'running' };
          },
          async chatId => {
            if (!input.chatId && onShowChat)
              onShowChat(projectId, { ...(await chats.state(projectId, chatId)), running: running.has(chatId) });
          },
        );
      },
      /** Returns once the turn ends, starts waiting on the user, or the timeout passes. */
      async wait(projectId: string, chatId: string, timeoutMs: number, signal?: AbortSignal, observeOnly = false) {
        signal?.throwIfAborted();
        await chatIn(projectId, chatId);
        signal?.throwIfAborted();
        const until = Date.now() + timeoutMs;
        let seen = versions.get(chatId) ?? 0;
        let state = await stateOf(projectId, chatId);
        while (true) {
          if (state.status === 'waiting_user') {
            if (observeOnly) break;
            // Each waiting stretch is reported once; a later wait blocks until the user answers.
            const episode = waitingEpisodes.get(chatId)!;
            if (reportedEpisodes.get(chatId) !== episode) {
              reportedEpisodes.set(chatId, episode);
              break;
            }
          } else if (state.status !== 'running') break;
          if (Date.now() >= until || signal?.aborted) break;
          await nextChange(chatId, seen, until, signal);
          signal?.throwIfAborted();
          seen = versions.get(chatId) ?? 0;
          state = await stateOf(projectId, chatId);
        }
        return state;
      },
      async read(projectId: string, chatId: string, before: number | undefined, limit: number) {
        await chatIn(projectId, chatId);
        const messages = (await chats.state(projectId, chatId)).messages;
        const end = Math.min(before ?? messages.length, messages.length),
          start = Math.max(0, end - limit);
        return {
          chatId,
          total: messages.length,
          running: running.has(chatId),
          ...(start > 0 ? { nextBefore: start } : {}),
          messages: messages.slice(start, end).map((message, offset) => ({
            index: start + offset,
            role: message.role,
            createdAt: message.createdAt,
            text: textOf(message),
            ...(message.stoppedAt ? { stoppedAt: message.stoppedAt } : {}),
            tools: message.parts.flatMap((part): { name: string; status: string }[] =>
              part.type === 'tool'
                ? [{ name: part.name, status: part.status }]
                : part.type === 'approval'
                  ? [{ name: `approval:${part.kind}`, status: part.state }]
                  : [],
            ),
          })),
        };
      },
      async cancel(projectId: string, chatId: string) {
        await chatIn(projectId, chatId);
        await handlers.cancel(chatId);
        return { chatId, stopRequested: running.has(chatId) };
      },
      /** The cards and forms the chat's turn is blocked on, with what the user lets outside Agents answer. */
      async pendingApprovals(projectId: string, chatId: string) {
        await chatIn(projectId, chatId);
        const policy = externalApprovalPolicy();
        return {
          chatId,
          ...(activeTurns.has(chatId) ? { turnId: activeTurns.get(chatId)!.turnId } : {}),
          cards: pendingCards(chatId).map(card => ({
            ...card,
            ...(externalApprovalRefusal(card, true, policy) === undefined
              ? { approvable: true }
              : { approvable: false }),
          })),
          policy,
        };
      },
      /** Answers a card as the user's click would, if the user's policy allows it; the card records who answered. */
      async respondApproval(
        projectId: string,
        chatId: string,
        input: { approvalId: string; approved: boolean; feedback?: string; turnId?: string },
        decidedBy: AgentApprovalDecider,
        validateActor?: () => void,
      ) {
        await chatIn(projectId, chatId);
        const card = pendingCards(chatId).find(item => item.id === input.approvalId);
        if (!card)
          throw notCommitted(
            new Error(
              `卡片 ${input.approvalId} 不在此对话的待处理列表中（可能已被回答或已取消）；用 agent_chat_pending_approvals 重新读取`,
            ),
          );
        const refusal = externalApprovalRefusal(card, input.approved, externalApprovalPolicy());
        if (refusal) throw notCommitted(new Error(refusal));
        if (input.feedback !== undefined && input.approved)
          throw notCommitted(new Error('feedback is only sent with a refusal (approved: false)'));
        try {
          await approvals.decide(chatId, input.approvalId, input.approved, {
            feedback: input.feedback,
            decidedBy,
            turnId: input.turnId,
            validate: () => {
              validateActor?.();
              const denial = externalApprovalRefusal(card, input.approved, externalApprovalPolicy());
              if (denial) throw new Error(denial);
            },
          });
        } catch (error) {
          throw notCommitted(error instanceof Error ? error : new Error(String(error)));
        }
        return {
          chatId,
          approvalId: input.approvalId,
          state: input.approved ? 'approved' : 'denied',
          kind: card.kind,
          paid: card.paid,
          ...(card.credits !== undefined ? { credits: card.credits } : {}),
          decidedBy,
        };
      },
    };
  }

  return {
    handlers,
    runWithChatTurn,
    async requestReplyForm(
      projectId: string,
      request: AgentReplyFormRequest,
      signal: AbortSignal,
      internal: boolean,
    ): Promise<AgentReplyFormResult> {
      signal.throwIfAborted();
      const turn = invocationTurn.getStore();
      if (internal && (!turn || turn.projectId !== projectId || activeTurns.get(turn.chatId) !== turn))
        throw new Error(`No running Agent turn for project ${projectId}`);
      const chatId = internal ? turn!.chatId : (await chats.createChat(projectId, 'cloud', 'external-form')).sessionId;
      if (!internal) await chats.rename(projectId, chatId, '外部 Agent 表单');
      chatProjects.set(chatId, projectId);
      const formId = randomUUID();
      let result: AgentReplyFormResult;
      const toolId = randomUUID();
      const messageId = randomUUID();
      if (!internal) {
        running.add(chatId);
        await chats.appendMessage(projectId, chatId, {
          id: messageId,
          role: 'assistant',
          createdAt: Date.now(),
          parts: [{ type: 'tool', id: toolId, name: 'canvas_request_form', input: request, status: 'running' }],
        });
        chats.publishRunning(projectId, chatId, true);
      }
      // Register before thumbnail preparation so Stop settles this request with its turn.
      const pending = requestElicitation(projectId, chatId, undefined, formId, async answer => {
        result = await replyForms!.answer(chatId, formId, answer);
      });
      const cancel = () => {
        const entry = elicitations.get(formId);
        if (entry) {
          elicitations.delete(formId);
          entry.resolve({ action: 'cancel' });
          chats.publishElicitation(projectId, chatId, undefined);
        }
      };
      const timer =
        request.timeoutSeconds === undefined ? undefined : setTimeout(cancel, request.timeoutSeconds * 1000);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      try {
        const form = await replyForms!.prepare(projectId, chatId, request, formId);
        if (elicitations.has(formId)) {
          chats.publishElicitation(projectId, chatId, form);
          if (!internal)
            onShowChat?.(projectId, { ...(await chats.state(projectId, chatId)), running: true, elicitation: form });
        }
        const answer = await pending;
        const outcome = answer.action === 'accept' ? result! : answer;
        if (!internal)
          await chats.updatePart(projectId, chatId, messageId, toolId, { status: 'done', output: outcome });
        return outcome;
      } finally {
        cancel();
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        replyForms!.release(formId);
        if (!internal) {
          running.delete(chatId);
          chats.publishRunning(projectId, chatId, false);
        }
      }
    },
    /** A permission card in this chat for a call OpenKino gates outside its own tools (the connector proxy); the raw decision comes back. */
    requestChatPermission(chatId: string, payload: Extract<ApprovalPart, { kind: 'permission' }>['payload']) {
      return requestCard(chatId, 'permission', payload);
    },
    /** Signs in or switches the active account for a local built-in Agent across all open sessions. */
    signInSource,
    /** An adapter keeps the MCP servers it started with; after a connector change every adapter goes (a running turn finishes
     * first) and the next turn starts one with the current servers, resuming the same native session. */
    async restartSessions() {
      await Promise.all([...runtimes.keys()].map(disposeWhenIdle));
    },
    requestApproval(
      projectId: string,
      kind: ApprovalPart['kind'],
      payload: ApprovalPart['payload'],
      payment?: PaymentCheck,
    ) {
      const turn = invocationTurn.getStore();
      if (!turn || turn.projectId !== projectId || activeTurns.get(turn.chatId) !== turn)
        throw new Error(`No running Agent turn for project ${projectId}`);
      return requestCard(turn.chatId, kind, payload, turn, payment).then(decision => {
        turn.grant?.assert(true);
        // The tool call fails with the user's words, so the agent changes the request instead of retrying it as is.
        if (typeof decision === 'object')
          throw new Error(`用户没有批准，要求先调整：${decision.adjust}（未提交、未扣费，请按此调整后重新发起）`);
        return decision !== false;
      });
    },
    // The native task center uses the same one-shot approval claim as the
    // chat panel. Only the active turn can authorize a card or a stop.
    activityState(identity: TurnIdentity) {
      const turn = activeTurns.get(identity.chatId);
      if (
        !turn?.grant ||
        turn.turnId !== identity.turnId ||
        turn.projectId !== identity.projectId ||
        turn.grant.signal.aborted
      )
        return;
      const write = turn.grant.access() === 'edit';
      const cards = write
        ? pendingCards(turn.chatId).map(card => {
            const original = approvals.pendingIn(turn.chatId).find(c => c.id === card.id);
            if (!original) return card;
            const fingerprint = createHash('sha256')
              .update(JSON.stringify([turn.turnId, original]))
              .digest('hex');
            return { ...card, fingerprint };
          })
        : [];
      return { write, cards };
    },
    async actOnTurn(request: Exclude<ActivityAction, { action: 'cancel' }>, validate: () => void) {
      const { chatId, turnId, projectId } = request;
      const turn = activeTurns.get(chatId);
      if (!turn?.grant || turn.turnId !== turnId || turn.projectId !== projectId) throw Error('Turn unavailable');
      const check = () => {
        validate();
        if (activeTurns.get(chatId) !== turn) throw Error('Turn expired');
        turn.grant!.assert(true);
      };
      check();
      if (request.action === 'stop') return handlers.cancel(chatId);
      const card = approvals.pendingIn(chatId).find(c => c.id === request.approvalId);
      if (
        !card ||
        createHash('sha256')
          .update(JSON.stringify([turnId, card]))
          .digest('hex') !== request.fingerprint
      )
        throw Error('Approval unavailable');
      await approvals.decide(chatId, card.id, request.action === 'approve', { turnId, validate: check });
    },
    external: createExternalChats(),
    isRunning: (chatId: string) => running.has(chatId),
    get hasRunningTurns() {
      return running.size > 0;
    },
    ownsActiveTurn(projectId: string, chatId: string) {
      const turn = activeTurns.get(chatId);
      return turn?.projectId === projectId && !turn.grant?.signal.aborted;
    },
    activeIn(projectId: string) {
      return [...admitting.values(), ...activeTurns.values()].some(
        turn => turn.projectId === projectId && !turn.grant?.signal.aborted,
      );
    },
    pauseBackgroundWrites() {
      for (const turn of [...admitting.values(), ...activeTurns.values()]) {
        turn.grant?.restrictToRead();
        approvals.cancelForAccess(turn.chatId, turn.turnId);
        const record = turns.get(turn.chatId);
        if (record?.turnId === turn.turnId && activeTurns.has(turn.chatId))
          emitActivity({
            projectId: turn.projectId,
            chatId: turn.chatId,
            turnId: turn.turnId,
            status: 'restricted',
            startedAt: record.startedAt,
          });
      }
    },
    revokeAccountTurns() {
      for (const turn of [...admitting.values(), ...activeTurns.values()]) {
        approvals.cancelForAccess(turn.chatId, turn.turnId);
        turn.grant?.revoke();
      }
    },
    revokeProject(projectId: string) {
      for (const turn of [...admitting.values(), ...activeTurns.values()])
        if (turn.projectId === projectId) turn.grant?.revoke();
    },
    setTurnAccess(identity: TurnIdentity, access: 'read' | 'none') {
      const turn = activeTurns.get(identity.chatId) ?? admitting.get(identity.chatId);
      if (!turn?.grant || turn.projectId !== identity.projectId || turn.turnId !== identity.turnId)
        throw new Error('Turn not active');
      onTurnAccessRevoked?.(identity, access);
      if (activeTurns.has(identity.chatId))
        emitActivity({
          ...identity,
          status: access === 'none' ? 'revoked' : 'restricted',
          startedAt: turns.get(identity.chatId)!.startedAt,
        });
      // All turn-owned cards require edit access. Invalidate them before a
      // quote refresh can claim a decision or the generic abort handler runs.
      if (access === 'read') turn.grant.restrictToRead();
      approvals.cancelForAccess(identity.chatId, identity.turnId);
      if (access === 'none') turn.grant.revoke();
    },
    disposeAll: () => {
      for (const turn of [...admitting.values(), ...activeTurns.values()]) turn.grant?.revoke();
      return Promise.all([...runtimes.values()].map(runtime => runtime.dispose()));
    },
  };
}
