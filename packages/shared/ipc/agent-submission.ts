import type { AgentAttachment, AgentUserReference } from './agent-chat-contract';
import type { PromptDocument } from '../media/prompt-document';
export type AttachmentStatus =
  'ready' | 'unverified' | 'file' | 'missing' | 'corrupt' | 'changed' | 'denied' | 'mismatch';
export interface AttachmentKey {
  messageId: string;
  attachmentId: string;
  scope: string;
}
export interface HistoryOrigin {
  messageId: string;
  scope: string;
}
export interface RestoredFile extends AgentAttachment {
  unverified: boolean;
  attachmentId: string;
  status: AttachmentStatus;
}
export interface RestoredDraft {
  origin: HistoryOrigin;
  draft: PromptDocument;
  separate: AgentUserReference[];
  missing: string[];
  denied: string[];
  files: RestoredFile[];
}
export type DraftRoute = 'send' | 'queue' | 'steer';
/** Original order is immutable. A replacement points into the current reviewed payload. */
export interface OriginalFile {
  attachmentId: string;
  name: string;
  unverified: boolean;
  replacementIndex?: number;
}
export interface AgentDraft {
  id: string;
  text: string;
  attachments?: AgentAttachment[];
  references?: AgentUserReference[];
  draft?: PromptDocument;
  revision?: number;
  origin?: HistoryOrigin;
  removed?: string[];
  removedAttachmentIds?: string[];
  originalFiles?: OriginalFile[];
}
export interface SubmissionHandle {
  id: string;
  digest: string;
}
export interface ReviewTicket {
  handle: SubmissionHandle;
  token: string;
  revision: number;
  route: DraftRoute;
}
export interface ApprovedDraft {
  draft: AgentDraft;
  handle: SubmissionHandle;
  route: DraftRoute;
}
export interface ReferenceAccess {
  scope: string;
  revision: number;
  projectWide: boolean;
  denied: string[];
}
export type SubmissionRequest = { method: 'submission'; projectId: string; chatId: string } & (
  | { intent: 'stage'; draft: AgentDraft }
  | { intent: 'restore' }
  | { intent: 'referenceAccess'; scope: string }
  | ({ intent: 'preview'; thumbnail?: boolean } & AttachmentKey)
  | { intent: 'review'; draft: AgentDraft; route: DraftRoute }
  | ({ intent: 'confirm' } & ReviewTicket)
  | { intent: 'send' | 'steer' | 'status' | 'discard'; handle: SubmissionHandle; route?: DraftRoute }
);
export type SubmissionResult =
  | SubmissionHandle
  | ReviewTicket
  | RestoredDraft
  | ReferenceAccess
  | { status: AttachmentStatus; data?: string; mimeType?: string }
  | null
  | 'accepted'
  | 'unknown'
  | 'absent'
  | 'queued'
  | 'discarded';
