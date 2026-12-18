import { open, appendFile, realpath, mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type {
  AgentAttachment,
  AgentChatState,
  AgentMessage,
  AgentPart,
  AgentSessionConfig,
  AgentSessionModes,
  AgentSource,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import type { AgentIpcEvent } from './ipc-hub';
import { formatHandoff } from './handoff';
/** "pi" is the cloud Agent: OpenKino's own pi process over ACP. */
export type AcpKind = 'claude' | 'codex' | 'antigravity' | 'pi';
/** The ACP agent behind a local source; the cloud has none. */
export const acpKind = (source: AgentSource): AcpKind | undefined =>
  source === 'claude-local'
    ? 'claude'
    : source === 'codex-local'
      ? 'codex'
      : source === 'antigravity-local'
        ? 'antigravity'
        : undefined;
export type AgentCatalog = { config?: AgentSessionConfig; modes?: AgentSessionModes };
type AgentPreferences = {
  modes?: Partial<Record<AcpKind, string>>;
  config?: Partial<Record<AcpKind, Record<string, string>>>;
  catalog?: Partial<Record<AcpKind, AgentCatalog>>;
};

type PartRecord = { messageId: string; index: number; part: AgentPart };
/** Takes back the messages of a turn the agent never accepted. */
type RetractRecord = { retracted: string[] };
/**
 * One chat can move between agents and models; each agent keeps its own native session. `through` counts the transcript
 * messages that session has seen: the ones after it were answered by another agent and are handed over on its next send.
 */
type NativeSession = { id: string; through: number };
type ChatMeta = Pick<AgentChatState, 'sessionId' | 'source' | 'model'> & {
  title?: string;
  providerSessions?: Partial<Record<AgentSource, NativeSession>>;
  createdAt: number;
  archived: boolean;
};
const STREAM_SNAPSHOT_INTERVAL = 32;
// A streamed delta carries the whole text (or raw tool input) so far; append a bounded batch while it streams and flush the latest value on its next non-delta update.
const isStreamDelta = (patch: Partial<AgentPart>) => {
  const keys = Object.keys(patch);
  return (
    keys.length === 1 &&
    (keys[0] === 'text' || (keys[0] === 'input' && typeof (patch as { input?: unknown }).input === 'string'))
  );
};

/**
 * transcript.jsonl is an append-only log: a line is either a whole message or `{messageId,index,part}` for one changed part; on load
 * the last record wins, in first-seen order; `{retracted}` removes a turn the agent refused before answering. A part update appends only that part, never the whole message: one assistant turn can
 * hold hundreds of tool parts, and re-appending the message on each update grew the file quadratically (333 MB for one 2 MB message).
 * Messages live in memory once loaded, so deltas use bounded append snapshots instead of rewriting the transcript. A crash loses
 * only the deltas after the last completed batch, plus a torn final line, which loading drops.
 */
function ownerOf(message: AgentMessage) {
  const { turnId, clientRequestId } = message;
  return turnId && clientRequestId ? { turnId, clientRequestId } : undefined;
}

export class ChatStore {
  private readonly loaded = new Map<string, { projectId: string; messages: Promise<AgentMessage[]> }>();

  private readonly listeners = new Set<(event: { chatId: string; messageId: string; part: AgentPart }) => void>();

  private readonly writeQueues = new Map<string, Promise<unknown>>();

  private readonly streamDeltaCounts = new Map<string, number>();

  private readonly liveStates = new Map<
    string,
    {
      activeTurn?: AgentChatState['activeTurn'];
      stalled?: import('../../../../packages/shared/ipc/agent-chat-contract').AgentStalled;
      plan?: import('../../../../packages/shared/ipc/agent-chat-contract').AgentPlan;
      elicitation?: import('../../../../packages/shared/ipc/agent-chat-contract').AgentElicitation;
    }
  >();

  constructor(
    private readonly dataRoot: string,
    private readonly notify?: (projectId: string, chatId: string, event: AgentIpcEvent) => void,
  ) {}

  private serial<T>(chatId: string, operation: () => Promise<T>): Promise<T> {
    const run = (this.writeQueues.get(chatId) ?? Promise.resolve()).then(operation, operation);
    this.writeQueues.set(chatId, run);
    return run;
  }

  publishModes(projectId: string, chatId: string, modes: AgentSessionModes) {
    this.notify?.(projectId, chatId, { type: 'modes', modes });
  }

  /** The main process alone knows whether a chat's turn runs; a reopened panel learns it from these events. */
  publishRunning(projectId: string, chatId: string, running: boolean, owner?: AgentChatState['activeTurn']) {
    this.live(chatId).activeTurn = running ? owner : undefined;
    this.notify?.(projectId, chatId, { type: 'running', running, ...owner });
  }

  publishStalled(
    projectId: string,
    chatId: string,
    stalled: import('../../../../packages/shared/ipc/agent-chat-contract').AgentStalled | undefined,
  ) {
    this.live(chatId).stalled = stalled;
    this.notify?.(projectId, chatId, { type: 'stalled', stalled, ...this.live(chatId).activeTurn });
  }

  publishConfig(
    projectId: string,
    chatId: string,
    config: import('../../../../packages/shared/ipc/agent-chat-contract').AgentSessionConfig,
  ) {
    this.notify?.(projectId, chatId, { type: 'config', config });
  }

  /** `undefined` once the turn ends; the adapter sends a fresh plan in the next turn. */
  publishPlan(
    projectId: string,
    chatId: string,
    plan: import('../../../../packages/shared/ipc/agent-chat-contract').AgentPlan | undefined,
  ) {
    this.live(chatId).plan = plan;
    this.notify?.(projectId, chatId, { type: 'plan', plan, ...this.live(chatId).activeTurn });
  }

  /** `undefined` once the question is answered or abandoned. */
  publishElicitation(
    projectId: string,
    chatId: string,
    elicitation: import('../../../../packages/shared/ipc/agent-chat-contract').AgentElicitation | undefined,
  ) {
    this.live(chatId).elicitation = elicitation;
    this.notify?.(projectId, chatId, { type: 'elicitation', elicitation, ...this.live(chatId).activeTurn });
  }

  /** The plan and open question of a running turn, for a panel that subscribes mid-turn. Memory only, like the turn itself. */
  live(chatId: string) {
    let state = this.liveStates.get(chatId);
    if (!state) {
      state = {};
      this.liveStates.set(chatId, state);
    }
    return state;
  }

  onChange(listener: (event: { chatId: string; messageId: string; part: AgentPart }) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(chatId: string, messageId: string, parts: AgentPart[]) {
    for (const part of parts) for (const listener of this.listeners) listener({ chatId, messageId, part });
  }

  private safeId(label: string, value: string) {
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(value)) throw new Error(`Invalid ${label}: ${value}`);
    return value;
  }

  private dir(projectId: string, chatId: string) {
    return join(
      this.dataRoot,
      'agent',
      'projects',
      this.safeId('projectId', projectId),
      'chats',
      this.safeId('chatId', chatId),
    );
  }

  material?: import('./chat-material').ChatMaterial;

  async attachmentRoot(pid: string, cid: string) {
    this.dir(pid, cid);
    return join(await realpath(this.dataRoot), 'agent', 'projects', pid, 'chats', cid, 'attachments');
  }

  publicState(pid: string, state: AgentChatState) {
    const activeTurn = this.liveStates.get(state.sessionId)?.activeTurn;
    if (activeTurn) state = { ...state, activeTurn };
    const material = this.material;
    return material
      ? {
          ...state,
          chatScope: material.scope(pid, state.sessionId),
          messages: state.messages.map(m => material.publicMessage(pid, state.sessionId, m)),
        }
      : state;
  }

  /** Keeps each file beside the chat, where the agent can read it by path. */
  async saveAttachments(projectId: string, chatId: string, attachments: AgentAttachment[]) {
    if (!attachments.length) return [];
    const chat = this.dir(projectId, chatId);
    const dir = join(chat, 'attachments');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const canonical = join(
      await realpath(this.dataRoot),
      'agent',
      'projects',
      projectId,
      'chats',
      chatId,
      'attachments',
    );
    if ((await realpath(dir)) !== canonical) throw Error('Unavailable chat attachments');
    const saved: (AgentAttachment & { path: string })[] = [];
    const created: { fileDir: string; path: string }[] = [];
    try {
      for (const attachment of attachments) {
        const fileDir = join(canonical, randomUUID());
        await mkdir(fileDir, { mode: 0o700 });
        const path = join(fileDir, basename(attachment.name));
        const entry = { fileDir, path: '' };
        created.push(entry);
        if ((await realpath(fileDir)) !== fileDir) throw Error('Unavailable chat attachments');
        const handle = await open(path, 'wx', 0o600);
        entry.path = path;
        try {
          await handle.writeFile(Buffer.from(attachment.data, 'base64'));
        } finally {
          await handle.close();
        }
        saved.push({ ...attachment, path });
      }
      return saved;
    } catch (error) {
      for (const { fileDir, path } of created) {
        if ((await realpath(fileDir).catch(() => undefined)) !== fileDir) continue;
        if (path) await rm(path, { force: true }).catch(() => undefined);
        await rmdir(fileDir).catch(() => undefined);
      }
      throw error;
    }
  }

  private metaPath(projectId: string, chatId: string) {
    return join(this.dir(projectId, chatId), 'chat.json');
  }

  private transcriptPath(projectId: string, chatId: string) {
    return join(this.dir(projectId, chatId), 'transcript.jsonl');
  }

  /** Agent identity only (no messages), for analytics. */
  async agentOf(projectId: string, chatId: string) {
    const meta = await this.readMeta(projectId, chatId);
    return { source: meta.source, model: meta.model };
  }

  private async readMeta(projectId: string, chatId: string): Promise<ChatMeta> {
    return JSON.parse(await readFile(this.metaPath(projectId, chatId), 'utf8'));
  }

  loadedProject(chatId: string) {
    return this.loaded.get(chatId)?.projectId;
  }

  // Every writer loads through here first, and concurrent loads share one promise, so all of them mutate one array.
  private messages(projectId: string, chatId: string): Promise<AgentMessage[]> {
    let loading = this.loaded.get(chatId);
    if (!loading) {
      loading = { projectId, messages: this.load(projectId, chatId) };
      this.loaded.set(chatId, loading);
    }
    return loading.messages;
  }

  private async load(projectId: string, chatId: string) {
    const text = await readFile(this.transcriptPath(projectId, chatId), 'utf8');
    // A line without its newline was cut off by a crash mid-append.
    const lines = text.split('\n').slice(0, -1).filter(Boolean);
    const byId = new Map<string, AgentMessage>();
    for (const line of lines) {
      const record: AgentMessage | PartRecord | RetractRecord = JSON.parse(line);
      if ('retracted' in record) for (const id of record.retracted) byId.delete(id);
      else if ('part' in record) byId.get(record.messageId)!.parts[record.index] = record.part;
      else byId.set(record.id, record);
    }
    const messages = [...byId.values()];
    // Compact once per load, so snapshots from earlier runs and a torn line do not pile up.
    if (lines.length !== messages.length || (!text.endsWith('\n') && text.length))
      await this.writeTranscript(projectId, chatId, messages);
    return messages;
  }

  private async writeMeta(projectId: string, chatId: string, meta: ChatMeta) {
    const dir = this.dir(projectId, chatId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const metaTemp = `${this.metaPath(projectId, chatId)}.${randomUUID()}.tmp`;
    await writeFile(metaTemp, JSON.stringify(meta) + '\n', { mode: 0o600 });
    await rename(metaTemp, this.metaPath(projectId, chatId));
  }

  private async writeTranscript(projectId: string, chatId: string, messages: AgentMessage[]) {
    const temp = `${this.transcriptPath(projectId, chatId)}.${randomUUID()}.tmp`;
    await writeFile(temp, messages.map(message => JSON.stringify(message) + '\n').join(''), { mode: 0o600 });
    await rename(temp, this.transcriptPath(projectId, chatId));
  }

  private appendRecord(projectId: string, chatId: string, record: AgentMessage | PartRecord | RetractRecord) {
    return appendFile(this.transcriptPath(projectId, chatId), JSON.stringify(record) + '\n', { mode: 0o600 });
  }

  private streamKey(chatId: string, messageId: string, partId: string) {
    return `${chatId}:${messageId}:${partId}`;
  }

  async createChat(projectId: string, source: AgentSource, model: string) {
    const sessionId = randomUUID();
    const meta: ChatMeta = { sessionId, source, model, createdAt: Date.now(), archived: false };
    await this.writeMeta(projectId, sessionId, meta);
    await this.writeTranscript(projectId, sessionId, []);
    return this.state(projectId, sessionId);
  }

  async appendMessage(projectId: string, chatId: string, message: AgentMessage) {
    if (this.material && message.role === 'user' && message.clientRequestId)
      message = { ...message, owner: this.material.owner() };
    const messages = await this.messages(projectId, chatId);
    return this.serial(chatId, async () => {
      await this.appendRecord(projectId, chatId, message);
      messages.push(message);
      this.changed(chatId, message.id, message.parts);
      this.notify?.(projectId, chatId, {
        type: 'message',
        ...ownerOf(message),
        message: this.material?.publicMessage(projectId, chatId, message) ?? message,
      });
      return message;
    });
  }

  async replaceMessage(projectId: string, chatId: string, message: AgentMessage) {
    const messages = await this.messages(projectId, chatId);
    return this.serial(chatId, async () => {
      const index = messages.findIndex(item => item.id === message.id);
      if (index < 0) throw new Error(`message not found: ${message.id}`);
      messages[index] = message;
      await this.appendRecord(projectId, chatId, message);
      this.changed(chatId, message.id, message.parts);
      this.notify?.(projectId, chatId, {
        type: 'message',
        ...ownerOf(message),
        message: this.material?.publicMessage(projectId, chatId, message) ?? message,
      });
      return message;
    });
  }

  /** Removes a turn the agent refused before any output (a sign-in): one record, so the turn leaves the transcript whole. */
  async retractTurn(projectId: string, chatId: string, messageIds: string[]) {
    const messages = await this.messages(projectId, chatId);
    return this.serial(chatId, async () => {
      await this.appendRecord(projectId, chatId, { retracted: messageIds });
      messages.splice(0, messages.length, ...messages.filter(message => !messageIds.includes(message.id)));
      this.notify?.(projectId, chatId, { type: 'retracted', messageIds, ...this.live(chatId).activeTurn });
    });
  }

  /** Marks the last assistant message of the running turn as ended by the user's Stop; a turn that produced nothing has no message to mark. */
  async markStopped(projectId: string, chatId: string, stoppedAt: number, turnId?: string) {
    const messages = await this.messages(projectId, chatId);
    return this.serial(chatId, async () => {
      const lastUser = messages.map(message => message.role).lastIndexOf('user');
      const message = messages
        .slice(lastUser + 1)
        .reverse()
        .find(item => item.role === 'assistant' && item.parts.some(part => part.type !== 'approval'));
      if (!message || (turnId && message.turnId !== turnId)) return;
      message.stoppedAt = stoppedAt;
      await this.appendRecord(projectId, chatId, message);
      this.notify?.(projectId, chatId, {
        type: 'message',
        ...ownerOf(message),
        message: this.material?.publicMessage(projectId, chatId, message) ?? message,
      });
    });
  }

  /** A tool result can carry base64 images (a Read of a photo, a contact sheet); each is kept as a file beside the chat and the transcript holds its URL, not megabytes of base64. */
  private async storeToolImages(projectId: string, chatId: string, value: unknown): Promise<unknown> {
    if (Array.isArray(value)) return Promise.all(value.map(item => this.storeToolImages(projectId, chatId, item)));
    if (!value || typeof value !== 'object') return value;
    const block = value as {
      type?: unknown;
      data?: unknown;
      mimeType?: string;
      source?: { data?: unknown; media_type?: string };
    };
    const data = block.type === 'image' ? (block.data ?? block.source?.data) : undefined;
    if (typeof data === 'string') {
      const mimeType = block.mimeType ?? block.source!.media_type!;
      const dir = join(this.dir(projectId, chatId), 'tool-images');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const rawExt = (mimeType.split('/')[1] ?? 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
      const ext = ['png', 'jpeg', 'jpg', 'webp', 'gif'].includes(rawExt) ? rawExt : 'png';
      const path = join(dir, `${createHash('sha256').update(data).digest('hex').slice(0, 32)}.${ext}`);
      await writeFile(path, Buffer.from(data, 'base64'), { mode: 0o600 });
      return { type: 'image', mimeType, url: `studio-media://agent-file/?path=${encodeURIComponent(path)}` };
    }
    return Object.fromEntries(
      await Promise.all(
        Object.entries(value).map(async ([key, item]) => [key, await this.storeToolImages(projectId, chatId, item)]),
      ),
    );
  }

  /** A new part of a streaming message: logs and broadcasts only that part, since the message itself can run to megabytes of tool output. */
  async appendPart(projectId: string, chatId: string, messageId: string, part: AgentPart) {
    const messages = await this.messages(projectId, chatId);
    return this.serial(chatId, async () => {
      if ('output' in part) part = { ...part, output: await this.storeToolImages(projectId, chatId, part.output) };
      const message = messages.find(item => item.id === messageId);
      if (!message) throw new Error(`message not found: ${messageId}`);
      const index = message.parts.length;
      await this.appendRecord(projectId, chatId, { messageId, index, part });
      message.parts.push(part);
      this.changed(chatId, messageId, [part]);
      this.notify?.(projectId, chatId, { type: 'part', ...ownerOf(message), messageId, part });
      return part;
    });
  }

  async updatePart(projectId: string, chatId: string, messageId: string, partId: string, patch: Partial<AgentPart>) {
    const messages = await this.messages(projectId, chatId);
    return this.serial(chatId, async () => {
      if ('output' in patch) patch = { ...patch, output: await this.storeToolImages(projectId, chatId, patch.output) };
      const message = messages.find(item => item.id === messageId);
      if (!message) throw new Error(`message not found: ${messageId}`);
      const index = message.parts.findIndex(part => 'id' in part && part.id === partId);
      if (index < 0) throw new Error(`part not found: ${partId}`);
      const part = { ...message.parts[index], ...patch } as AgentPart;
      const streamKey = this.streamKey(chatId, messageId, partId);
      if (isStreamDelta(patch)) {
        const count = (this.streamDeltaCounts.get(streamKey) ?? 0) + 1;
        if (count === STREAM_SNAPSHOT_INTERVAL) {
          await this.appendRecord(projectId, chatId, { messageId, index, part });
          this.streamDeltaCounts.delete(streamKey);
        } else this.streamDeltaCounts.set(streamKey, count);
      } else {
        this.streamDeltaCounts.delete(streamKey);
        await this.appendRecord(projectId, chatId, { messageId, index, part });
      }
      message.parts[index] = part;
      this.changed(chatId, messageId, [message.parts[index]]);
      this.notify?.(projectId, chatId, { type: 'part', ...ownerOf(message), messageId, part: message.parts[index] });
      return message.parts[index];
    });
  }

  private preferencesPath() {
    return join(this.dataRoot, 'agent', 'preferences.json');
  }

  private async readPreferences(): Promise<AgentPreferences> {
    try {
      return JSON.parse(await readFile(this.preferencesPath(), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
  }

  private updatePreferences(change: (preferences: AgentPreferences) => void) {
    return this.serial('preferences', async () => {
      const preferences = await this.readPreferences();
      change(preferences);
      await mkdir(join(this.dataRoot, 'agent'), { recursive: true, mode: 0o700 });
      const temp = `${this.preferencesPath()}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(preferences) + '\n', { mode: 0o600 });
      await rename(temp, this.preferencesPath());
    });
  }

  /** The permission mode the user chose last for this agent; a new chat starts in it. */
  async preferredMode(kind: AcpKind) {
    return (await this.readPreferences()).modes?.[kind];
  }

  setPreferredMode(kind: AcpKind, modeId: string) {
    return this.updatePreferences(preferences => {
      preferences.modes = { ...preferences.modes, [kind]: modeId };
    });
  }

  /** The model, effort and speed values the user chose last for this agent, by config option id; a new chat starts with them. */
  async preferredConfig(kind: AcpKind) {
    return (await this.readPreferences()).config?.[kind] ?? {};
  }

  setPreferredConfig(kind: AcpKind, id: string, value: string) {
    return this.updatePreferences(preferences => {
      preferences.config = { ...preferences.config, [kind]: { ...preferences.config?.[kind], [id]: value } };
    });
  }

  /** What a new chat of this agent started with last: its options, for choosing them before any chat exists (Home). */
  setCatalog(kind: AcpKind, catalog: AgentCatalog) {
    return this.updatePreferences(preferences => {
      preferences.catalog = { ...preferences.catalog, [kind]: catalog };
    });
  }

  /** The options a new chat of this agent will start with: the last catalog with the user's choices on top. */
  async defaults(kind: AcpKind): Promise<Partial<AgentCatalog>> {
    const preferences = await this.readPreferences(),
      catalog = preferences.catalog?.[kind];
    if (!catalog) return {};
    const chosen = preferences.config?.[kind] ?? {},
      mode = preferences.modes?.[kind];
    return {
      ...(catalog.config
        ? {
            config: {
              options: catalog.config.options.map(option =>
                chosen[option.id] !== undefined && option.values.some(item => item.value === chosen[option.id])
                  ? { ...option, currentValue: chosen[option.id] }
                  : option,
              ),
            },
          }
        : {}),
      ...(catalog.modes
        ? {
            modes:
              mode !== undefined && catalog.modes.availableModes.some(item => item.id === mode)
                ? { ...catalog.modes, currentModeId: mode }
                : catalog.modes,
          }
        : {}),
    };
  }

  async nativeSession(projectId: string, chatId: string, source: AgentSource) {
    return (await this.readMeta(projectId, chatId)).providerSessions?.[source];
  }

  /** A session that replaces the agent's earlier one has seen none of the chat. */
  setNativeSession(projectId: string, chatId: string, source: AgentSource, id: string) {
    return this.serial(chatId, async () => {
      const meta = await this.readMeta(projectId, chatId);
      const current = meta.providerSessions?.[source];
      meta.providerSessions = {
        ...meta.providerSessions,
        [source]: { id, through: current?.id === id ? current.through : 0 },
      };
      await this.writeMeta(projectId, chatId, meta);
    });
  }

  /** After a turn reached the agent's session: everything in the transcript so far, steers included, went through it. */
  async markNativeSeen(projectId: string, chatId: string, source: AgentSource) {
    const messages = await this.messages(projectId, chatId);
    return this.serial(chatId, async () => {
      const meta = await this.readMeta(projectId, chatId);
      meta.providerSessions![source]!.through = messages.length;
      await this.writeMeta(projectId, chatId, meta);
    });
  }

  /** The messages this agent's session has not seen, for the prompt of its next turn; undefined when it has seen them all. */
  async handoff(projectId: string, chatId: string, source: AgentSource) {
    const messages = await this.messages(projectId, chatId);
    const through = (await this.nativeSession(projectId, chatId, source))?.through ?? 0;
    return formatHandoff(messages.slice(through), this.transcriptPath(projectId, chatId));
  }

  selectSource(projectId: string, chatId: string, source: AgentSource, model: string) {
    return this.serial(chatId, async () => {
      const meta = await this.readMeta(projectId, chatId);
      meta.source = source;
      meta.model = model;
      await this.writeMeta(projectId, chatId, meta);
      return this.state(projectId, chatId);
    });
  }

  rename(projectId: string, chatId: string, title: string) {
    return this.serial(chatId, async () => {
      const meta = await this.readMeta(projectId, chatId);
      const trimmed = title.trim();
      if (trimmed) meta.title = trimmed;
      else delete meta.title;
      await this.writeMeta(projectId, chatId, meta);
      return this.state(projectId, chatId);
    });
  }

  delete(projectId: string, chatId: string) {
    return this.serial(chatId, async () => {
      this.loaded.delete(chatId);
      this.liveStates.delete(chatId);
      await rm(this.dir(projectId, chatId), { recursive: true, force: true });
    }).finally(() => {
      this.writeQueues.delete(chatId);
    });
  }

  async listChats(projectId: string) {
    const { readdir } = await import('node:fs/promises');
    const root = join(this.dataRoot, 'agent', 'projects', projectId, 'chats');
    let names: string[];
    try {
      names = await readdir(root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const entries = await Promise.all(
      names.map(async name => {
        try {
          return await this.state(projectId, name);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw error;
        }
      }),
    );
    return entries.filter((entry): entry is AgentChatState => entry !== undefined);
  }

  /** Lightweight metadata list (reads only chat.json, skipping full transcript.jsonl parsing). */
  async listChatSummaries(projectId: string) {
    const { readdir } = await import('node:fs/promises');
    const root = join(this.dataRoot, 'agent', 'projects', projectId, 'chats');
    let names: string[];
    try {
      names = await readdir(root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const metas = await Promise.all(names.map(name => this.readMeta(projectId, name).catch(() => undefined)));
    return metas
      .filter((meta): meta is NonNullable<typeof meta> => Boolean(meta))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(meta => ({
        sessionId: meta.sessionId,
        source: meta.source,
        model: meta.model,
        ...(meta.title ? { title: meta.title } : {}),
        createdAt: meta.createdAt,
      }));
  }

  archive(projectId: string, chatId: string) {
    return this.serial(chatId, async () => {
      const meta = await this.readMeta(projectId, chatId);
      meta.archived = true;
      await this.writeMeta(projectId, chatId, meta);
      return this.state(projectId, chatId);
    });
  }

  async state(projectId: string, chatId: string): Promise<AgentChatState> {
    const meta = await this.readMeta(projectId, chatId);
    return {
      sessionId: meta.sessionId,
      source: meta.source,
      model: meta.model,
      ...(meta.title ? { title: meta.title } : {}),
      createdAt: meta.createdAt,
      messages: structuredClone(await this.messages(projectId, chatId)),
      running: false,
    };
  }
}
