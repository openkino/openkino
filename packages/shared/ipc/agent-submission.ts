import type { AgentAttachment, AgentUserReference } from './agent-chat-contract';
import type { PromptDocument } from '../media/prompt-document';

/** Only the main process resolves a handle to a snapshot or file. */
export interface AgentDraft {
  id: string;
  text: string;
  attachments?: AgentAttachment[];
  references?: AgentUserReference[];
  draft?: PromptDocument;
}
export interface SubmissionHandle {
  id: string;
  digest: string;
}
export type SubmissionRequest = { method: 'submission'; projectId: string; chatId: string } & (
  { intent: 'stage'; draft: AgentDraft } | { intent: 'send' | 'steer' | 'status' | 'discard'; handle: SubmissionHandle }
);
export type SubmissionResult = SubmissionHandle | 'accepted' | 'unknown' | 'absent' | 'queued' | 'discarded';
