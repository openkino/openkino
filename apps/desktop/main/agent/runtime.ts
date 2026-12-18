import type {
  AgentAttachment,
  AgentElicitation,
  AgentElicitationAnswer,
  AgentSessionConfig,
  AgentSessionModes,
  AgentSource,
  AgentUserReference,
  PermissionApprovalPayload,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import { delimiter } from 'node:path';
import type { ApprovalDecision } from './approval-bridge';
/** A Remote MCP service attached to the session beside openkino_desktop (OpenKino's connector proxy; it gates paid calls itself). */
export interface RuntimeMcpServer {
  name: string;
  url: string;
  headers?: Record<string, string>;
}
export interface RuntimeContext {
  /** Recheck the host admission after adapter startup and before sending a prompt. */
  assertTurn?(): void;
  beforePrompt?(): void;
  turnId?: string;
  clientRequestId?: string;
  document?: import('../../../../packages/shared/media/prompt-document').PromptDocument;
  cwd?: string;
  dataRoot?: string;
  /** Directories put first on the agent's PATH: the app's own ffmpeg/ffprobe, so shell work matches every user's install. */ binDirectories?: string[];
  /** The app's Node launcher (localNodeRuntime): bin goes first on PATH, command becomes OPENKINO_NODE. */ node?: {
    command: string;
    bin: string;
  };
  /** OpenKino media the agent's own tools write for it to look at (canvas assets, edit nodes and their frames, sampled source frames): reads there need no approval; writes always ask (they are shared storage, never SDK working directories). */ readDirectories?: string[];
  mcpUrl?: string;
  mcpToken?: string;
  mcpServers?: RuntimeMcpServer[];
  turnContext?: string;
  appRoot?: string;
  codexHome?: string;
  references?: AgentUserReference[];
  attachments?: (AgentAttachment & { path: string; digest?: string; attachmentId?: string })[];
  requestPermission?(payload: PermissionApprovalPayload): Promise<ApprovalDecision>;
  requestElicitation?(request: Omit<AgentElicitation, 'id'>): Promise<AgentElicitationAnswer>;
}
/**
 * What every agent process runs with, local ACP or cloud SDK alike: the app's own Node launcher and media tools first on
 * PATH, plus the OPENKINO_NODE / OPENKINO_WORKSPACE / OPENKINO_MEDIA_BIN variables that tool descriptions and Skills use.
 */
export const agentEnv = (context: RuntimeContext, hostPath = process.env.PATH): NodeJS.ProcessEnv => ({
  PATH: [context.node?.bin, ...(context.binDirectories ?? []), hostPath].filter(Boolean).join(delimiter),
  ...(context.node && { OPENKINO_NODE: context.node.command }),
  ...(context.cwd && { OPENKINO_WORKSPACE: context.cwd }),
  ...(context.binDirectories?.[0] && { OPENKINO_MEDIA_BIN: context.binDirectories[0] }),
});
export interface AgentRuntime {
  readonly source: AgentSource;
  readonly modes?: AgentSessionModes;
  readonly config?: AgentSessionConfig;
  prepare?(chatId: string, context?: RuntimeContext): Promise<void>;
  setMode?(modeId: string): Promise<void>;
  setConfigOption?(id: string, value: string): Promise<void>;
  startTurn(chatId: string, text: string, context?: RuntimeContext): Promise<void>;
  /** Adds to the running turn; false when no turn could take it. */ steer?(
    text: string,
    references?: AgentUserReference[],
    context?: RuntimeContext,
  ): Promise<boolean>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
}
