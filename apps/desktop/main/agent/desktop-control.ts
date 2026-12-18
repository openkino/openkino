import { withToolDirectory } from '../../../../packages/shared/ipc/agent-tool-directory';
import { desktopLanguageCommand, type DesktopLanguage } from '../../../../packages/shared/ipc/desktop-language';
import { modelObjectSchema } from '../../../../packages/shared/ipc/mcp-object-schema';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AGENT_SOURCE_OPTIONS } from '../../../../packages/shared/ipc/agent-source-options';
import type { AgentSource } from '../../../../packages/shared/ipc/agent-chat-contract';
import {
  publicCanvasToolCatalog,
  canvasAgentInstructions,
  callPublicCanvasTool,
  type CanvasAgentTools,
} from './canvas-agent-tools';
import type { LocalMcpService } from './canvas-agent-mcp';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ExternalAgentBinding } from '../../../../packages/shared/ipc/external-agent';
import type { ExternalAgentActivityEvent } from '../../../../packages/shared/ipc/types';
import { ToolRecoveryError, notCommitted, toolFailure } from '../../../../packages/shared/ipc/agent-tool-errors';
import { browserViewGuidance } from '../../../../packages/shared/ipc/browser-view-guidance';
import type { createAgentChatService } from './ipc-hub';

export interface ControlWindow {
  windowId: number;
  projectId: string;
  name: string;
  desktopId?: string;
  desktopNumber?: number;
  desktopName?: string;
  desktopColor?: string;
}
export interface ControlBinding {
  bound: ReturnType<CanvasAgentTools['bind']>;
  valid(): boolean;
  /** Why valid() is false, for the Agent that still holds the bindingId. */
  invalidReason?(): string | undefined;
  run<T>(action: () => T): T;
  dispose(): void;
}
const target = z
  .object({
    windowId: z.number().int().positive().optional(),
    projectId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/),
    access: z.enum(['read', 'edit']).default('read'),
    clientId: z
      .string()
      .uuid()
      .optional()
      .describe('Stable UUID for this Agent. Reuse across reconnects; different Agents must use different UUIDs.'),
  })
  .strict();
const namedTarget = target.extend({
  clientName: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Human-readable Agent/client name, e.g. Claude Code · storyboard. Self-reported, not verified identity.'),
  clientVersion: z.string().trim().min(1).max(80).optional(),
});
const targetInput = namedTarget.extend({
  navigation: z
    .enum(['none', 'show', 'focus'])
    .optional()
    .describe('Default none. Only show or focus when explicitly requested.'),
  bindingId: z
    .string()
    .uuid()
    .optional()
    .describe('Reuse an existing binding to query its saved project summary without reopening a window. Read only.'),
});
const binding = z.object({ bindingId: z.string().uuid() }).strict();
const openViewInput = binding;
const agentChat = binding.extend({ chatId: z.string().uuid() }).strict();
const agentChatInputs = {
  agent_chat_list: binding,
  agent_chat_send: binding
    .extend({
      chatId: z.string().uuid().optional().describe('Continue this chat; omit to start a new chat.'),
      text: z.string().trim().min(1).max(100_000),
      source: z
        .enum(AGENT_SOURCE_OPTIONS.map(option => option.source) as [AgentSource, ...AgentSource[]])
        .optional()
        .describe('New chats only: which agent runs it (see agent_chat_list sources). Default claude-local.'),
      model: z
        .string()
        .min(1)
        .max(120)
        .optional()
        .describe('New chats only: a model id of that source from agent_chat_list. Default its first model.'),
      clientRequestId: z
        .string()
        .uuid()
        .describe(
          'Fresh UUID per message; resend the same one after a lost reply to get the same turn instead of a second one.',
        ),
    })
    .strict(),
  agent_chat_wait: agentChat.extend({ timeoutSeconds: z.number().int().min(1).max(600).default(120) }).strict(),
  agent_chat_read: agentChat
    .extend({
      before: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Message index to page back from (nextBefore of the previous read). Omit for the latest.'),
      limit: z.number().int().min(1).max(50).default(20),
    })
    .strict(),
  agent_chat_cancel: agentChat,
  agent_chat_pending_approvals: agentChat,
  agent_chat_respond_approval: agentChat
    .extend({
      approvalId: z.string().min(1).max(200).describe('id from agent_chat_pending_approvals'),
      turnId: z
        .string()
        .uuid()
        .optional()
        .describe('Original turn ID. Required to answer a pending card on a dormant edit connection.'),
      approved: z.boolean().describe('true approves the card, false refuses it'),
      feedback: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .optional()
        .describe('Refusals only: what the built-in Agent should change, where the card offers adjustments.'),
    })
    .strict(),
} as const;
const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  structuredContent: value as Record<string, unknown>,
});
const schema = (value: z.ZodType) => z.toJSONSchema(value, { target: 'draft-7', io: 'input' }) as Tool['inputSchema'];
// Model providers reject root oneOf even with type:object. The host still
// validates the complete discriminated command before reading or setting it.
const scopedPlatform = z
  .object({
    action: z.enum(['account', 'models', 'media_runtime']),
    includeHistory: z.boolean().optional(),
    kind: z.enum(['image', 'video', 'audio']).optional(),
  })
  .strict();
const desktopLanguageSchema = modelObjectSchema(schema(desktopLanguageCommand));
const agentChatTools: Tool[] = [
  {
    name: 'agent_chat_list',
    description: "List the bound project's built-in Agent chats, and the agent sources/models a new chat can use.",
  },
  {
    name: 'agent_chat_send',
    description:
      "Hand a task to OpenKino's built-in Agent (needs an edit binding). Starts a new chat or continues one; returns as soon as the turn starts with { chatId, turnId, status }. A running chat takes the text as a mid-turn message when its agent supports that, otherwise the call fails without effect: wait and send again. The chat shows live in the project's Agent panel. Follow it with agent_chat_wait.",
  },
  {
    name: 'agent_chat_wait',
    description:
      "Wait until the chat's turn ends (done / failed / stopped), a card or form needs the user in OpenKino (waiting_user, reported once; ask the user to answer it in the app, then wait again), or timeoutSeconds pass (running). Returns the turn's assistant reply so far.",
  },
  {
    name: 'agent_chat_read',
    description: "Read a chat's messages, newest page first: text, plus tool names and states (no tool output).",
  },
  {
    name: 'agent_chat_cancel',
    description: "Stop the chat's running turn, like the Stop button (needs an edit binding).",
  },
  {
    name: 'agent_chat_pending_approvals',
    description:
      "List the approval cards and forms the chat's turn is waiting on (after agent_chat_wait returns waiting_user): id, kind (payment / permission / form), paid, quoted credits, title, related nodeIds, and whether the user's Settings let you approve it (approvable). Also returns that policy.",
  },
  {
    name: 'agent_chat_respond_approval',
    description:
      "Approve or refuse one pending card by id, exactly as the user clicking it in the Agent panel (needs an edit binding and a clientId; the card records which client answered). Only works when the user turned on External Agent approvals in OpenKino Settings: non-paid and paid cards are separate switches and a paid card must be fully quoted within the user's per-card credit limit. Forms cannot be answered. A refused call answers nothing and says why.",
  },
].map(tool =>
  withToolDirectory({ ...tool, inputSchema: schema(agentChatInputs[tool.name as keyof typeof agentChatInputs]) }),
);

function withBindingSchema(input: Tool['inputSchema']): Tool['inputSchema'] {
  const bindingProperty = { type: 'string', format: 'uuid', description: 'From target_project' };
  // Union branches describe the same argument object. Strict branches must
  // recognize the wrapper's bindingId too; adding it only at the root makes
  // every branch reject otherwise valid external calls.
  const extend = (node: Record<string, unknown>): Record<string, unknown> => ({
    ...node,
    ...(node.type === 'object' || node.properties || node === input
      ? {
          properties: { ...(node.properties as Record<string, unknown> | undefined), bindingId: bindingProperty },
        }
      : {}),
    ...Object.fromEntries(
      ['oneOf', 'anyOf', 'allOf']
        .filter(key => Array.isArray(node[key]))
        .map(key => [
          key,
          (node[key] as unknown[]).map(branch =>
            branch && typeof branch === 'object' ? extend(branch as Record<string, unknown>) : branch,
          ),
        ]),
    ),
  });
  return {
    ...extend(input),
    type: 'object',
    required: [...(input.required ?? []), 'bindingId'],
  };
}

/** The exact tools/list of a desktop control; the build-time snapshot served before the app starts uses the same function. */
export function desktopControlTools(flags: {
  implicit: boolean;
  agentChats: boolean;
  desktopLanguage: boolean;
  openView: boolean;
}): Tool[] {
  const projectTools: Tool[] = [
    { name: 'list_projects', description: 'List local OpenKino projects.', inputSchema: schema(z.object({}).strict()) },
    {
      name: 'get_active_project',
      description: 'Read a summary of the active project without creating a binding.',
      inputSchema: schema(z.object({}).strict()),
    },
    {
      name: 'target_project',
      description:
        'Bind a matching open project without navigation. Pass an existing bindingId to inspect its project summary in the background. Only explicit navigation=show (no focus) or focus can open a project, after authorization.',
      inputSchema: schema(targetInput),
    },
    {
      name: 'create_project',
      description: 'Create a local project and return its persisted snapshot.',
      inputSchema: schema(z.object({ name: z.string().trim().min(1).max(200) }).strict()),
    },
    {
      name: 'desktop_confirm',
      description:
        "After the user explicitly agrees in chat, approve a pending CONFIRMATION_REQUIRED request by its confirmationId; then repeat the original call unchanged. Never call it without the user's consent.",
      inputSchema: schema(z.object({ confirmationId: z.string().regex(/^[0-9a-f]{8}$/) }).strict()),
    },
    {
      name: 'desktop_release',
      description: 'Revoke a desktop binding and cancel its pending work.',
      inputSchema: schema(binding),
    },
    ...(flags.openView
      ? [
          {
            name: 'desktop_open_view',
            description:
              'Open the bound project beside the chat: returns one local URL for the built-in browser. With an edit binding it is the full editable OpenKino workspace, the same canvas and video editor as the desktop; with a read binding it is a live read-only view. The URL expires when the binding ends. ' +
              browserViewGuidance,
            inputSchema: schema(openViewInput),
          },
        ]
      : []),
  ].map(tool => withToolDirectory(tool));
  const canvasTools: Tool[] = publicCanvasToolCatalog()
    .map(({ inputSchema: input, ...tool }) => ({
      ...tool,
      inputSchema: flags.implicit ? input : withBindingSchema(input),
    }))
    .map(tool => ('_meta' in tool && tool._meta ? tool : withToolDirectory(tool)));
  if (flags.implicit)
    return canvasTools.map(tool =>
      tool.name === 'canvas_platform'
        ? {
            ...tool,
            inputSchema: schema(scopedPlatform),
            description: 'Read account, models or media_runtime information.',
          }
        : tool,
    );
  // Forms render only in OpenKino's own Agent panel; an external terminal agent would wait on a card nobody sees.
  const languageTools = flags.desktopLanguage
    ? [
        withToolDirectory({
          name: 'desktop_language',
          description:
            'Read or set the app language across local OpenKino desktop windows. Setting it requires an edit binding and an explicit user request.',
          inputSchema: withBindingSchema(desktopLanguageSchema),
        }),
      ]
    : [];
  return [
    ...projectTools,
    ...(flags.agentChats ? agentChatTools : []),
    ...languageTools,
    ...canvasTools.filter(tool => tool.name !== 'canvas_request_form'),
  ];
}

/** Bindings remain explicit across clients, focus changes and CLI invocations. */
export function createDesktopControl(options: {
  windows(): ControlWindow[];
  projects?(): unknown[];
  activeProject?(): unknown;
  projectSnapshot?(projectId: string): unknown;
  createProject?(name: string): Promise<unknown>;
  desktopLanguage?(input: unknown): Promise<DesktopLanguage>;
  confirm?(confirmationId: string): unknown;
  authorizeNavigation?(target: z.infer<typeof namedTarget>, signal?: AbortSignal): Promise<void>;
  openProject?(
    projectId: string,
    navigation: 'show' | 'focus',
    windowId?: number,
    signal?: AbortSignal,
  ): Promise<number>;
  backgroundProgress?(info: ExternalAgentBinding, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  /** Read-only and editable URLs for the client's local browser. */
  openView?(
    binding: ExternalAgentBinding,
    mode: 'read' | 'edit',
    valid: () => boolean,
    signal?: AbortSignal,
  ): Promise<{ url: string }>;
  revokeView?(bindingId: string): void;
  /** The built-in Agent's chats, for outside Agents only: the built-in Agent itself never gets these tools. */
  agentChats?: ReturnType<typeof createAgentChatService>['external'];
  headless?: boolean;
  captureWrites?(): { check(): void; run<T>(projectId: string, action: () => T): T };
  /** The built-in Agent: one fixed project, bound on first use, so tools take no bindingId and there is no target_project step. */
  implicit?: {
    projectId: string;
    clientId: string;
    access?(): 'read' | 'edit';
    projectGuard?(): void;
    navigationToken(): symbol | undefined;
  };
  connect(
    destination: z.infer<typeof namedTarget> & { windowId: number },
    signal?: AbortSignal,
    navigationApproved?: boolean,
  ): Promise<ControlBinding>;
  changed?(): void;
  activity?(event: ExternalAgentActivityEvent): void;
  /** The binding or its previous access was released, evicted or revoked. */
  released?(binding: ExternalAgentBinding): void;
}): LocalMcpService & {
  snapshot(): { bindings: ExternalAgentBinding[]; lastRequestAt?: string };
  readonly activeCalls: number;
  prune(): void;
  reauthorizeImplicit(): void;
  revoke(id: string): void;
  setAccess(id: string, access: 'read' | 'edit'): Promise<void>;
} {
  let activeCalls = 0;
  const bindings = new Map<string, ControlBinding>();
  const metadata = new Map<string, ExternalAgentBinding>();
  const changing = new Set<string>();
  type ConnectResult = {
    bindingId: string;
    windowId: number;
    projectId: string;
    access: 'read' | 'edit';
    instructions: string;
  };
  const pending = new Map<string, { promise: Promise<ConnectResult>; controller: AbortController; waiters: number }>();
  const changingControllers = new Map<string, AbortController>();
  const waitForConnection = async (
    entry: { promise: Promise<ConnectResult>; controller: AbortController; waiters: number },
    signal?: AbortSignal,
  ) => {
    entry.waiters++;
    let cancel!: () => void;
    const cancelled = new Promise<never>((_resolve, reject) => {
      cancel = () => reject(new ToolRecoveryError('BINDING_REVOKED', '连接请求已取消；未授予权限'));
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
    });
    try {
      return await Promise.race([entry.promise, cancelled]);
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (--entry.waiters === 0) entry.controller.abort();
    }
  };
  const instructions =
    '每个 Agent 用独立且稳定的 clientId(UUID)连接；重连保留同一 clientId，恢复其操作回执。复用 bindingId，参数或版本冲突不需要重连。desktop_release 仅撤销该 clientId 的绑定及待处理工作。clientId 是本机协作身份，不是认证密钥。\n' +
    canvasAgentInstructions;
  let lastRequestAt: string | undefined;
  let closed = false;
  let implicitBindingId: string | undefined;
  let turnToken = options.implicit?.navigationToken();
  // Recently revoked bindingIds and why, so a later call can explain itself
  // instead of a bare "revoked". In memory only: an app restart forgets all.
  const revoked = new Map<string, string>();
  // A binding with a clientId belongs to the Agent and the project, not to one
  // window: when its window closes or switches project it goes dormant and the
  // next call resumes it on any window showing that project. Legacy shared
  // bindings (no clientId) keep the old revoke-on-change behaviour.
  const dormant = new Map<string, ExternalAgentBinding>();
  // Neither reopening a project nor re-enabling writes renews an old binding.
  const writeScopes = new WeakMap<ExternalAgentBinding, ReturnType<NonNullable<typeof options.captureWrites>>>();
  // Release and downgrade terminate reads already waiting on disk, a task
  // event or a chat. Never return a payload under a replacement binding.
  const observers = new Map<string, AbortController>();
  const observe = (id: string, request?: AbortSignal) => {
    const lifetime = observers.get(id) ?? new AbortController();
    observers.set(id, lifetime);
    return request ? AbortSignal.any([request, lifetime.signal]) : lifetime.signal;
  };
  const stopObserving = (id: string) => {
    observers.get(id)?.abort(new ToolRecoveryError('BINDING_REVOKED', 'The original binding has changed.'));
    observers.delete(id);
  };
  const forgetDormant = (id: string) => {
    dormant.delete(id);
    stopObserving(id);
  };
  const resuming = new Map<string, Promise<ControlBinding>>();
  const remember = (id: string, reason: string) => {
    revoked.delete(id);
    revoked.set(id, reason);
    if (revoked.size > 200) revoked.delete(revoked.keys().next().value!);
  };
  const revoke = (id: string, reason = '已由 desktop_release 断开', release = false) => {
    changingControllers.get(id)?.abort();
    const info = metadata.get(id) ?? dormant.get(id);
    if (bindings.has(id) || dormant.has(id)) remember(id, reason);
    options.revokeView?.(id);
    bindings.get(id)?.dispose();
    bindings.delete(id);
    metadata.delete(id);
    forgetDormant(id);
    if (release && info) options.released?.(info);
    options.changed?.();
  };
  const prune = () => {
    for (const [id, entry] of bindings)
      if (!entry.valid()) {
        const info = metadata.get(id);
        const reason = entry.invalidReason?.() ?? '原窗口或项目已变化';
        if (options.implicit) {
          if (id === implicitBindingId) implicitBindingId = undefined;
          revoke(id, reason);
          continue;
        }
        if (!info?.clientId || closed) {
          revoke(id, reason);
          continue;
        }
        options.revokeView?.(id);
        entry.dispose();
        bindings.delete(id);
        metadata.delete(id);
        forgetDormant(id);
        dormant.set(id, info);
        if (dormant.size > 200) {
          const oldest = dormant.keys().next().value!;
          options.released?.(dormant.get(oldest)!);
          forgetDormant(oldest);
          remember(oldest, '长时间未恢复，已清理');
        }
        options.changed?.();
      }
  };
  const notOpen = () =>
    new ToolRecoveryError(
      'PROJECT_NOT_OPEN',
      'No matching project window. Reuse an authorized bindingId for background status. Only request navigation="show" or "focus" if the user asked to open the project.',
    );
  const matches = (windowId: number, projectId: string) =>
    options.windows().some(w => w.windowId === windowId && w.projectId === projectId);
  const bindTarget = async (
    args: z.infer<typeof namedTarget>,
    signal?: AbortSignal,
    navigation: 'none' | 'show' | 'focus' = 'none',
  ) => {
    signal?.throwIfAborted();
    const scope = options.captureWrites?.();
    // A supplied window is a constraint, never a hint or a fallback destination.
    if (args.windowId !== undefined && !matches(args.windowId, args.projectId)) throw notOpen();
    if (!args.windowId) args.windowId = options.windows().find(window => window.projectId === args.projectId)?.windowId;
    if (navigation === 'none' && !args.windowId && !options.headless) {
      if (options.implicit) throw new ToolRecoveryError('BINDING_REVOKED', '当前桌面未打开此项目，本次未执行');
      throw notOpen();
    }
    if (navigation !== 'none') {
      if (options.implicit || options.headless || !options.openProject || !options.authorizeNavigation) throw notOpen();
      if (
        bindings.size + pending.size >= 64 &&
        ![...metadata.values()].some(
          info =>
            info.projectId === args.projectId &&
            info.windowId === args.windowId &&
            info.clientId === args.clientId &&
            info.access === args.access,
        )
      )
        throw new Error('连接过多，请先 desktop_release');
      await options.authorizeNavigation(args, signal);
      signal?.throwIfAborted();
      if (closed || (args.windowId && !matches(args.windowId, args.projectId))) throw notOpen();
      const opened = await options.openProject(args.projectId, navigation, args.windowId, signal);
      if ((args.windowId && args.windowId !== opened) || !matches(opened, args.projectId)) throw notOpen();
      args.windowId = opened;
    }
    const targetArgs = { ...args, windowId: args.windowId ?? 0 };
    for (const [bindingId, info] of metadata) {
      if (
        info.clientId === targetArgs.clientId &&
        info.windowId === targetArgs.windowId &&
        info.projectId === targetArgs.projectId &&
        info.access === targetArgs.access &&
        bindings.get(bindingId)?.valid()
      ) {
        if (targetArgs.clientName) info.clientName = targetArgs.clientName;
        if (targetArgs.clientVersion) info.clientVersion = targetArgs.clientVersion;
        options.changed?.();
        return { bindingId, ...targetArgs, instructions, reused: true };
      }
    }
    const key = JSON.stringify([targetArgs.windowId, targetArgs.projectId, targetArgs.access, targetArgs.clientId]);
    const existing = pending.get(key);
    if (existing) {
      const result = await waitForConnection(existing, signal);
      if (closed || !bindings.get(result.bindingId)?.valid()) throw new Error('绑定已失效，请重新连接');
      return { ...result, reused: true };
    }
    if (bindings.size + pending.size >= 64) throw new Error('连接过多，请先 desktop_release');
    const controller = new AbortController();
    const connecting = (async () => {
      const entry = await options.connect(targetArgs, controller.signal, navigation !== 'none');
      if (closed || controller.signal.aborted || !entry.valid()) {
        entry.dispose();
        throw new ToolRecoveryError('BINDING_REVOKED', '窗口、项目或连接请求已变化，请重新连接');
      }
      // The Agent picked a window itself; its dormant bindings for this project are superseded.
      if (targetArgs.clientId)
        for (const [id, info] of dormant)
          if (
            info.clientId === targetArgs.clientId &&
            info.projectId === targetArgs.projectId &&
            info.access === targetArgs.access
          ) {
            forgetDormant(id);
            remember(id, '同一 Agent 已重新连接此项目');
          }
      const bindingId = randomUUID();
      bindings.set(bindingId, entry);
      metadata.set(bindingId, {
        bindingId,
        ...targetArgs,
        projectName:
          options.windows().find(w => w.windowId === targetArgs.windowId && w.projectId === targetArgs.projectId)
            ?.name ?? targetArgs.projectId,
        connectedAt: new Date().toISOString(),
      });
      if (scope) writeScopes.set(metadata.get(bindingId)!, scope);
      options.changed?.();
      return { bindingId, ...targetArgs, instructions };
    })();
    const attempt = { promise: connecting, controller, waiters: 0 };
    pending.set(key, attempt);
    void connecting
      .finally(() => {
        if (pending.get(key) === attempt) pending.delete(key);
      })
      .catch(() => {});
    return { ...(await waitForConnection(attempt, signal)), reused: false };
  };
  const resume = (id: string, info: ExternalAgentBinding) => {
    const existing = resuming.get(id);
    if (existing) return existing;
    const attempt = (async () => {
      const open = options.windows().filter(window => window.projectId === info.projectId);
      const window = open.find(window => window.windowId === info.windowId) ?? open[0];
      if (!window)
        throw new ToolRecoveryError(
          'PROJECT_NOT_OPEN',
          `项目「${info.projectName}」当前没有打开的窗口，本次未执行。请用户在 OpenKino 中打开该项目后重试。`,
        );
      const next = await options.connect(
        {
          windowId: window.windowId,
          projectId: info.projectId,
          access: info.access,
          clientId: info.clientId,
          clientName: info.clientName,
          clientVersion: info.clientVersion,
        },
        observe(id),
      );
      if (closed || dormant.get(id) !== info || !next.valid()) {
        next.dispose();
        throw new ToolRecoveryError('BINDING_REVOKED', '恢复连接期间窗口或连接又发生了变化，本次未执行');
      }
      forgetDormant(id);
      bindings.set(id, next);
      metadata.set(id, { ...info, windowId: window.windowId, projectName: window.name });
      const scope = writeScopes.get(info);
      if (scope) writeScopes.set(metadata.get(id)!, scope);
      options.changed?.();
      return next;
    })();
    resuming.set(id, attempt);
    void attempt
      .catch(() => {})
      .finally(() => {
        if (resuming.get(id) === attempt) resuming.delete(id);
      });
    return attempt;
  };
  const tools = desktopControlTools({
    implicit: Boolean(options.implicit),
    agentChats: Boolean(options.agentChats),
    desktopLanguage: Boolean(options.desktopLanguage),
    openView: Boolean(options.openView),
  });
  const service: LocalMcpService & {
    snapshot(): { bindings: ExternalAgentBinding[]; lastRequestAt?: string };
    readonly activeCalls: number;
    prune(): void;
    reauthorizeImplicit(): void;
    revoke(id: string): void;
    setAccess(id: string, access: 'read' | 'edit'): Promise<void>;
  } = {
    snapshot() {
      prune();
      return {
        bindings: [...metadata.values(), ...dormant.values()].map(value => {
          const window = options
            .windows()
            .find(window => window.windowId === value.windowId && window.projectId === value.projectId);
          return {
            ...value,
            projectName: window?.name ?? value.projectName,
            desktopId: window?.desktopId,
            desktopName: window?.desktopName,
            desktopColor: window?.desktopColor,
          };
        }),
        lastRequestAt,
      };
    },
    prune,
    reauthorizeImplicit() {
      if (!options.implicit) return;
      prune();
      turnToken = options.implicit.navigationToken();
    },
    revoke(id) {
      revoke(binding.parse({ bindingId: id }).bindingId, '用户在 OpenKino 中撤销了此连接', true);
    },
    async setAccess(id, requestedAccess) {
      binding.parse({ bindingId: id });
      const access = z.enum(['read', 'edit']).parse(requestedAccess);
      prune();
      const sleeping = dormant.get(id);
      if (!closed && sleeping && access === 'read') {
        if (sleeping.access === access) return;
        // A downgrade needs no window. Replace the binding identity so a
        // pending decision or resume cannot reuse the former edit grant.
        dormant.set(id, { ...sleeping, access });
        stopObserving(id);
        options.released?.(sleeping);
        options.revokeView?.(id);
        options.changed?.();
        return;
      }
      const previous = bindings.get(id),
        info = metadata.get(id);
      if (!previous || !info || closed) throw new Error('连接已失效，请刷新连接状态');
      if (changing.has(id)) throw new Error('正在修改此连接权限');
      if (info.access === access) return;
      const scope = options.captureWrites?.();
      changing.add(id);
      const controller = new AbortController();
      changingControllers.set(id, controller);
      try {
        const next = await options.connect(
          {
            windowId: info.windowId,
            projectId: info.projectId,
            clientId: info.clientId,
            clientName: info.clientName,
            clientVersion: info.clientVersion,
            access,
          },
          controller.signal,
        );
        if (closed || bindings.get(id) !== previous || !previous.valid() || !next.valid()) {
          next.dispose();
          throw new Error('连接已变化，请刷新连接状态');
        }
        stopObserving(id);
        previous.dispose();
        if (access === 'read') options.released?.(info);
        options.revokeView?.(id);
        bindings.set(id, next);
        metadata.set(id, { ...info, access });
        if (scope) writeScopes.set(metadata.get(id)!, scope);
        options.changed?.();
      } finally {
        changing.delete(id);
        changingControllers.delete(id);
      }
    },
    tools,
    async call(name, input, signal) {
      activeCalls++;
      try {
        if (closed) throw new ToolRecoveryError('BINDING_REVOKED', '桌面控制已关闭');
        lastRequestAt = new Date().toISOString();
        prune();
        if (!tools.some(tool => tool.name === name))
          throw notCommitted(new Error(`未知工具 ${name}，请改用 tools/list 返回的工具`));
        if (options.implicit) {
          if (name === 'canvas_platform') scopedPlatform.parse(input);
          if (options.implicit.projectGuard) options.implicit.projectGuard();
          else if (!turnToken || options.implicit.navigationToken() !== turnToken)
            throw new ToolRecoveryError('BINDING_REVOKED', '画布已切换，请在当前项目发起新一轮');
          let bindingId = implicitBindingId;
          if (!bindingId) {
            const bound = await bindTarget(
              {
                projectId: options.implicit.projectId,
                clientId: options.implicit.clientId,
                access: options.implicit.access?.() ?? 'edit',
              },
              signal,
            );
            implicitBindingId = bound.bindingId;
            bindingId = bound.bindingId;
          }
          input = { ...input, bindingId };
        }
        if (name === 'list_projects') {
          z.object({}).strict().parse(input);
          // windows carries the windowId/desktopNumber that target_project and setup/doctor need.
          return json({
            projects: options.projects
              ? options.projects()
              : options.windows().map(window => ({ id: window.projectId, name: window.name })),
            windows: options.windows(),
            capabilities: { targetProjectNavigation: true, backgroundBindingQueries: true },
          });
        }
        if (name === 'get_active_project') {
          z.object({}).strict().parse(input);
          return json(options.activeProject ? options.activeProject() : (options.windows()[0] ?? { projectId: null }));
        }
        if (name === 'create_project') {
          const args = z
            .object({ name: z.string().trim().min(1).max(200) })
            .strict()
            .parse(input);
          if (!options.createProject) throw new Error('项目创建服务不可用');
          return json(await options.createProject(args.name));
        }
        if (name === 'desktop_confirm') {
          const args = z
            .object({ confirmationId: z.string().regex(/^[0-9a-f]{8}$/) })
            .strict()
            .parse(input);
          return json(options.confirm!(args.confirmationId));
        }
        if (name === 'target_project') {
          const { navigation, bindingId, ...args } = targetInput.parse(input);
          if (bindingId) {
            signal?.throwIfAborted();
            const info = metadata.get(bindingId) ?? dormant.get(bindingId);
            if (
              !info ||
              args.projectId !== info.projectId ||
              (args.clientId && args.clientId !== info.clientId) ||
              args.access !== 'read' ||
              (navigation && navigation !== 'none') ||
              (args.windowId && (args.windowId !== info.windowId || !matches(args.windowId, args.projectId)))
            )
              throw new ToolRecoveryError(
                'BINDING_REVOKED',
                'This query requires the original project binding and no navigation.',
              );
            return json({
              projectId: info.projectId,
              bindingId,
              access: 'read',
              background: dormant.has(bindingId),
              snapshot: options.projectSnapshot?.(info.projectId),
            });
          }
          const result = await bindTarget(args, signal, navigation);
          if (!bindings.get(result.bindingId)?.valid())
            throw new ToolRecoveryError('BINDING_REVOKED', 'The project changed while connecting.');
          return json({ ...result, snapshot: options.projectSnapshot?.(result.projectId) });
        }
        const { bindingId, ...args } = input;
        const id = binding.parse({ bindingId }).bindingId;
        const sleeping = dormant.get(id);
        if (sleeping && name === 'desktop_release') {
          revoke(id, undefined, true);
          return json({ disconnected: true });
        }
        const answerApproval = async (info: ExternalAgentBinding) => {
          const { chatId, approvalId, turnId, approved, feedback } =
            agentChatInputs.agent_chat_respond_approval.parse(input);
          if (!info.clientId) throw notCommitted(new Error('Responding to a card requires a stable clientId.'));
          if (sleeping && !turnId) throw notOpen();
          const validate = () => {
            writeScopes.get(info)?.check();
            const active = metadata.get(id);
            if (
              closed ||
              info.access !== 'edit' ||
              !((active === info && bindings.get(id)?.valid()) || dormant.get(id) === info)
            )
              throw new ToolRecoveryError('BINDING_REVOKED', 'Approval authority changed.');
          };
          validate();
          return json(
            await options.agentChats!.respondApproval(
              info.projectId,
              chatId,
              { approvalId, turnId, approved, feedback },
              { clientId: info.clientId, ...(info.clientName ? { clientName: info.clientName } : {}) },
              validate,
            ),
          );
        };
        if (sleeping && name === 'agent_chat_respond_approval' && sleeping.access === 'edit')
          return await answerApproval(sleeping);
        const observing =
          ['agent_chat_list', 'agent_chat_wait', 'agent_chat_pending_approvals'].includes(name) ||
          (name === 'track_progress' && args.action !== 'cancel' && args.action !== 'recover');
        if (sleeping && (observing || !options.windows().some(w => w.projectId === sleeping.projectId))) {
          // Never resume an editor, create a grant, or send a request through a
          // different window just to observe a dormant connection.
          const { projectId } = sleeping;
          signal = observe(id, signal);
          signal.throwIfAborted();
          const checked = (value: unknown) => {
            signal?.throwIfAborted();
            if (closed || dormant.get(id) !== sleeping)
              throw new ToolRecoveryError('BINDING_REVOKED', 'The original binding has changed.');
            return json(value);
          };
          if (name === 'agent_chat_list') {
            binding.parse(input);
            const chats = await options.agentChats!.list(projectId);
            return checked({ projectId, chats: chats.map(({ chatId, running }) => ({ chatId, running })) });
          }
          if (name === 'agent_chat_wait') {
            const wait = agentChatInputs.agent_chat_wait.parse(input);
            const { chatId, turnId, status } = await options.agentChats!.wait(
              projectId,
              wait.chatId,
              wait.timeoutSeconds * 1000,
              signal,
              true,
            );
            return checked({ projectId, chatId, turnId, status });
          }
          if (name === 'agent_chat_pending_approvals') {
            const { chatId } = agentChatInputs.agent_chat_pending_approvals.parse(input);
            const { cards, turnId } = await options.agentChats!.pendingApprovals(projectId, chatId);
            return checked({
              projectId,
              chatId,
              ...(sleeping.access === 'edit' && turnId ? { turnId } : {}),
              cards: cards.map(({ id, kind, paid, credits, approvable }) => ({
                id,
                kind,
                paid,
                credits,
                approvable: sleeping.access === 'edit' && approvable,
              })),
            });
          }
          if (name === 'track_progress' && options.backgroundProgress)
            return checked(await options.backgroundProgress(sleeping, args, signal));
          throw notOpen();
        }
        const entry = bindings.get(id) ?? (sleeping ? await resume(id, sleeping) : undefined);
        if (!entry) {
          const reason = revoked.get(id) ?? '未找到此绑定：应用可能已重启，或 bindingId 有误';
          throw new ToolRecoveryError(
            'BINDING_REVOKED',
            `绑定已失效（${reason}），请先 list_projects / target_project；不自动重试写入`,
          );
        }
        const info = metadata.get(id);
        if (observing || name === 'agent_chat_read') {
          signal = observe(id, signal);
          signal.throwIfAborted();
        }
        const checkRead = () => {
          signal?.throwIfAborted();
          if (bindings.get(id) !== entry || !entry.valid())
            throw new ToolRecoveryError('BINDING_REVOKED', 'Connection changed while reading.');
        };
        if (info) {
          // Push at most once a minute so idle/active state in the UI stays current.
          const stale = !info.lastRequestAt || Date.parse(lastRequestAt) - Date.parse(info.lastRequestAt) > 60_000;
          info.lastRequestAt = lastRequestAt;
          if (stale && name !== 'desktop_release') options.changed?.();
        }
        if (name === 'desktop_release') {
          binding.parse(input);
          revoke(id, undefined, true);
          return json({ disconnected: true });
        }
        if (name === 'desktop_language') {
          const request = desktopLanguageCommand.parse(args);
          if (!entry.valid()) throw new ToolRecoveryError('BINDING_REVOKED', '绑定已失效，请重新连接');
          if (request.action === 'set' && info?.access !== 'edit')
            throw notCommitted(new Error('An edit binding is required to change the app language.'));
          return json(await options.desktopLanguage!(request));
        }
        if (name === 'desktop_open_view') {
          openViewInput.parse(input);
          const valid = () => {
            if (info?.access === 'edit') {
              try {
                writeScopes.get(info)?.check();
              } catch {
                return false;
              }
            }
            return bindings.get(id) === entry && entry.valid();
          };
          if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', '绑定已失效，请重新连接');
          return json({
            guidance: browserViewGuidance,
            ...(await options.openView!(info!, info!.access, valid, signal)),
          });
        }
        if (name in agentChatInputs) {
          if (!entry.valid()) throw new ToolRecoveryError('BINDING_REVOKED', '绑定已失效，请重新连接');
          const chatsApi = options.agentChats!,
            projectId = info!.projectId;
          if (
            ['agent_chat_respond_approval', 'agent_chat_send', 'agent_chat_cancel'].includes(name) &&
            info!.access !== 'edit'
          )
            throw new ToolRecoveryError(
              'PERMISSION_DENIED',
              '需要 edit 绑定才能答复审批卡、发起或停止内置 Agent；请先取得用户授权。',
            );
          if (name === 'agent_chat_list') {
            agentChatInputs.agent_chat_list.parse(input);
            const chats = await chatsApi.list(projectId);
            checkRead();
            return json({ projectId, chats, sources: chatsApi.sources() });
          }
          if (name === 'agent_chat_send') {
            const { bindingId: _, ...send } = agentChatInputs.agent_chat_send.parse(input);
            return json(
              await chatsApi.send(
                projectId,
                {
                  ...send,
                  clientId: info!.clientId ?? id,
                  ...(info!.clientName ? { clientName: info!.clientName } : {}),
                },
                () => {
                  checkRead();
                  writeScopes.get(info!)?.check();
                },
              ),
            );
          }
          if (name === 'agent_chat_wait') {
            const wait = agentChatInputs.agent_chat_wait.parse(input);
            const result = await chatsApi.wait(projectId, wait.chatId, wait.timeoutSeconds * 1000, signal);
            checkRead();
            return json({ projectId, ...result });
          }
          if (name === 'agent_chat_read') {
            const read = agentChatInputs.agent_chat_read.parse(input);
            const result = await chatsApi.read(projectId, read.chatId, read.before, read.limit);
            checkRead();
            return json(result);
          }
          if (name === 'agent_chat_pending_approvals') {
            const pending = agentChatInputs.agent_chat_pending_approvals.parse(input);
            const result = await chatsApi.pendingApprovals(projectId, pending.chatId);
            checkRead();
            const cards =
              info!.access === 'edit' ? result.cards : result.cards.map(card => ({ ...card, approvable: false }));
            return json({ projectId, ...result, cards });
          }
          if (name === 'agent_chat_respond_approval') return await answerApproval(info!);
          const cancel = agentChatInputs.agent_chat_cancel.parse(input);
          return json(await chatsApi.cancel(projectId, cancel.chatId));
        }
        const nodeIds = new Set<string>(),
          clipIds = new Set<string>();
        const collect = (value: unknown) => {
          if (!value || typeof value !== 'object') return;
          for (const [key, item] of Object.entries(value)) {
            if (key === 'clip' && typeof item === 'string') clipIds.add(item);
            else if ((key === 'id' || key === 'nodeId' || key.endsWith('NodeId')) && typeof item === 'string')
              nodeIds.add(item);
            else if ((key === 'nodeIds' || key.endsWith('NodeIds')) && Array.isArray(item)) {
              for (const candidate of item) if (typeof candidate === 'string') nodeIds.add(candidate);
            } else if (Array.isArray(item)) item.forEach(collect);
          }
        };
        collect(args);
        const emit = (phase: 'start' | 'end', ok?: boolean, code?: string) => {
          if (!info || name.startsWith('desktop_')) return;
          // UI telemetry cannot change a tool's execution or recovery receipt.
          try {
            options.activity?.({
              phase,
              bindingId: id,
              clientName: info.clientName,
              windowId: info.windowId,
              projectId: info.projectId,
              tool: name,
              nodeIds: [...nodeIds],
              clipIds: [...clipIds],
              ...(typeof args.editNodeId === 'string' ? { editNodeId: args.editNodeId } : {}),
              at: new Date().toISOString(),
              ...(ok === undefined ? {} : { ok }),
              ...(code ? { code } : {}),
            });
          } catch {}
        };
        let ok = false,
          code: string | undefined;
        emit('start');
        try {
          const invoke = () => callPublicCanvasTool(entry.bound, name, args, signal);
          const scope = info && writeScopes.get(info);
          const result = await entry.run(() => (scope ? scope.run(info.projectId, invoke) : invoke()));
          if (observing || info?.access === 'read') checkRead();
          ok = !result.isError;
          if (!ok) {
            const text = result.content.find(content => content.type === 'text');
            try {
              code = text?.type === 'text' ? JSON.parse(text.text).code : undefined;
            } catch {}
          }
          if (name === 'canvas_create_node' && ok)
            for (const content of result.content) {
              if (content.type !== 'text') continue;
              try {
                const value = JSON.parse(content.text);
                collect(value.result ?? value);
              } catch {}
            }
          return result;
        } finally {
          emit('end', ok, code);
        }
      } catch (error) {
        if (name === 'target_project' && error instanceof z.ZodError)
          return {
            isError: true,
            ...json({
              code: 'INVALID_INPUT',
              committed: false,
              retrySafe: false,
              message: error.message,
              nextAction:
                'Use list_projects, then target_project with projectId and optional access/clientId. This request did not connect.',
            }),
          };
        return toolFailure(error, { invalidInput: error instanceof z.ZodError });
      } finally {
        activeCalls--;
        lastRequestAt = new Date().toISOString();
      }
    },
    get activeCalls() {
      return activeCalls;
    },
    dispose() {
      closed = true;
      for (const attempt of pending.values()) attempt.controller.abort();
      for (const controller of changingControllers.values()) controller.abort();
      for (const id of dormant.keys()) forgetDormant(id);
      for (const id of bindings.keys()) revoke(id, '桌面控制已关闭');
    },
  };
  return service;
}
