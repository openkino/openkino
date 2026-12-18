import type { PaymentApproval } from './payment-approval';
export type AgentSource = 'cloud' | 'claude-local' | 'codex-local' | 'antigravity-local';
export const LOCAL_AGENT_NAMES = {
  'claude-local': 'Claude Code',
  'codex-local': 'Codex',
  'antigravity-local': 'Antigravity',
} as const;
export interface PermissionApprovalPayload {
  toolName: string;
  title?: string;
  description?: string;
  target?: string;
  reason?: string;
  /** The agent offers a standing allow for this kind of call. */ allowAlways?: boolean;
  /** The runtime can hand the user's adjustment text back to the agent with the refusal. */ allowAdjust?: boolean;
  /** Approving may spend credits (a non-video generation); `credits` is the gateway quote when there is one. */
  paid?: { credits?: number };
}
/** An Agent outside OpenKino that answered the card through MCP instead of the user. */
export interface AgentApprovalDecider {
  clientId: string;
  clientName?: string;
}
export type AgentPart =
  | {
      type: 'text';
      text: string;
      id?: string;
      startedAt?: number;
      endedAt?: number;
      /** Said by the subagent this Agent tool call runs. */ parentId?: string;
    }
  | {
      type: 'thinking';
      text: string;
      id?: string;
      startedAt?: number;
      endedAt?: number;
      /** Said by the subagent this Agent tool call runs. */ parentId?: string;
    }
  | {
      type: 'tool';
      id: string;
      name: string;
      input: unknown;
      status: 'running' | 'done' | 'error';
      output?: unknown;
      startedAt?: number;
      endedAt?: number;
      /** Called by the subagent this Agent tool call runs. */ parentId?: string;
    }
  | {
      type: 'approval';
      id: string;
      kind: 'payment';
      payload: PaymentApproval;
      state: 'pending' | 'approved' | 'denied' | 'cancelled';
      cancellationReason?: 'access_changed';
      /** Set when the user refused with an adjustment for the agent. */ feedback?: string;
      /** When the card was answered or cancelled; the turn did not work while it waited. */ decidedAt?: number;
      /** Set when an outside Agent answered instead of the user. */ decidedBy?: AgentApprovalDecider;
    }
  | {
      type: 'approval';
      id: string;
      kind: 'permission';
      payload: PermissionApprovalPayload;
      state: 'pending' | 'approved' | 'denied' | 'cancelled';
      cancellationReason?: 'access_changed';
      /** Set when the user refused with an adjustment for the agent. */ feedback?: string;
      /** When the card was answered or cancelled; the turn did not work while it waited. */ decidedAt?: number;
      /** Set when an outside Agent answered instead of the user. */ decidedBy?: AgentApprovalDecider;
    };
/** A canvas node the user attached with an explicit @ mention. */
export interface AgentUserReference {
  /** Set only in a public transcript when live node data must not be shown. */
  denied?: boolean;
  revision?: string;
  nodeId: string;
  role?: 'reference' | 'first-frame' | 'last-frame';
}
/** A file sent with a message; `data` is base64 and is not kept in the transcript. */
export interface AgentAttachment {
  source?: import('./agent-submission').AttachmentKey;
  name: string;
  mimeType: string;
  data: string;
}
/** What the transcript keeps of an attachment. */
export interface AgentMessageAttachment {
  scope?: string;
  order?: number;
  size?: number;
  digest?: string;
  attachmentId?: string;
  name: string;
  mimeType: string;
  path?: string;
}
export type AgentTurnOwner = { turnId: string; clientRequestId: string };
export interface AgentMessage {
  turnId?: string;
  owner?: string;
  clientRequestId?: string;
  document?: import('../media/prompt-document').PromptDocument;
  id: string;
  role: 'user' | 'assistant';
  parts: AgentPart[];
  createdAt: number;
  references?: AgentUserReference[];
  attachments?: AgentMessageAttachment[];
  /** Set on the last assistant message of a turn the user stopped. */ stoppedAt?: number;
}
/** Reported by the ACP adapter for a live session; never persisted, the adapter restores it on resume. */
export interface AgentSessionModes {
  currentModeId: string;
  availableModes: { id: string; name: string; description?: string | null }[];
}
export interface AgentSessionConfigOption {
  id: string;
  name: string;
  category?: string;
  currentValue: string;
  values: { value: string; name: string; description?: string }[];
}
export interface AgentSessionConfig {
  options: AgentSessionConfigOption[];
}
export interface AgentStalled {
  since: number;
}
/** The agent's current ACP plan; each update replaces the whole list. Live only, like modes. */
export interface AgentPlan {
  entries: { content: string; priority: 'high' | 'medium' | 'low'; status: 'pending' | 'in_progress' | 'completed' }[];
}
/** One field of an ACP form elicitation (MCP-style restricted JSON Schema). Claude Code sends AskUserQuestion as
 * `question_<n>` (single: string+oneOf, multi: array+items.anyOf) followed by an optional free-text `question_<n>_custom`. */
export interface AgentFormOption {
  value: string;
  label: string;
  thumbnail?: string;
}
export type AgentElicitationField =
  | {
      type: 'preview';
      title?: string;
      description?: string;
      _meta?: Record<string, unknown>;
      multiple: boolean;
      options: AgentFormOption[];
    }
  | {
      type: 'files';
      title?: string;
      description?: string;
      _meta?: Record<string, unknown>;
      multiple: boolean;
      accept: string[];
      options: AgentFormOption[];
    }
  | {
      type: 'string';
      title?: string;
      description?: string;
      _meta?: Record<string, unknown>;
      oneOf?: { const: string; title?: string; description?: string }[];
      enum?: string[];
      default?: string;
    }
  | {
      type: 'array';
      title?: string;
      description?: string;
      _meta?: Record<string, unknown>;
      items: { anyOf?: { const: string; title?: string; description?: string }[]; enum?: string[] };
      default?: string[];
    }
  | { type: 'boolean'; title?: string; description?: string; _meta?: Record<string, unknown>; default?: boolean }
  | {
      type: 'number' | 'integer';
      title?: string;
      description?: string;
      _meta?: Record<string, unknown>;
      minimum?: number;
      maximum?: number;
      default?: number;
    };
export type AgentElicitationValue = string | string[] | boolean | number;
/** A pending ACP form elicitation, as the adapter sent it. Field order in `properties` is display order. */
export interface AgentElicitation {
  id: string;
  message: string;
  requestedSchema: { type: 'object'; properties: Record<string, AgentElicitationField>; required?: string[] };
}
export type AgentElicitationAnswer =
  { action: 'accept'; content: Record<string, AgentElicitationValue> } | { action: 'decline' } | { action: 'cancel' };
export interface AgentChatState {
  activeTurn?: AgentTurnOwner;
  starting?: string;
  chatScope?: string;
  sessionId: string;
  source: AgentSource;
  model: string;
  title?: string;
  createdAt?: number;
  messages: AgentMessage[];
  running: boolean;
  stalled?: AgentStalled;
  error?: string;
  modes?: AgentSessionModes;
  config?: AgentSessionConfig;
  plan?: AgentPlan;
  elicitation?: AgentElicitation;
  /** Set by the renderer when a send fails, so the error card can retry it. */ failedSend?: {
    text: string;
    attachments?: AgentAttachment[];
    references?: AgentUserReference[];
  };
  /** Set by the renderer when a sign-in resolved the failure the card showed; the next send clears it. */ notice?: string;
}
export interface AgentChatActions {
  send(
    text: string,
    attachments?: AgentAttachment[],
    references?: AgentUserReference[],
    draft?: import('../media/prompt-document').PromptDocument,
    approved?: import('./agent-submission').ApprovedDraft,
  ): void | Promise<void>;
  cancel(): void | Promise<void>;
  resolveApproval(id: string, approved: boolean, always?: boolean, feedback?: string): void | Promise<void>;
  respondToElicitation?(id: string, answer: AgentElicitationAnswer): void | Promise<void>;
  pickElicitationFiles?(id: string, field: string, uploadedPaths?: string[]): Promise<AgentFormOption[]>;
  selectSource(source: AgentSource, model: string): void | Promise<void>;
  setMode(modeId: string): void | Promise<void>;
  setConfigOption?(id: string, value: string): void | Promise<boolean | void>;
  signIn?(switchAccount?: boolean): Promise<void>;
}
