import type {
  AgentDraft,
  DraftRoute,
  SubmissionRequest,
  SubmissionHandle,
  SubmissionResult,
} from '../../../../packages/shared/ipc/agent-submission';

import type { Project } from '../../../../packages/shared/ipc/types';
import {
  normalizePromptDocument,
  type PromptDocument,
  type PromptPart,
} from '../../../../packages/shared/media/prompt-document';

/** A prefilled task carries its nodes as visible, removable @ tokens. */
export function handoffDocument(request: Pick<AgentDraft, 'text' | 'references'>, project?: Project): PromptDocument {
  const tokens = (request.references ?? []).flatMap((reference): PromptPart[] => {
    const node = project?.nodes.find(item => item.id === reference.nodeId);
    return [
      {
        type: 'reference',
        id: crypto.randomUUID(),
        edgeId: reference.nodeId,
        sourceNodeId: reference.nodeId,
        label: node?.title ?? reference.nodeId,
      },
      { type: 'text', text: ' ' },
    ];
  });
  return normalizePromptDocument({
    version: 1,
    parts: [...tokens, ...(request.text ? [{ type: 'text' as const, text: request.text }] : [])],
  });
}

/** A queue entry always carries the original editor document. Edits stage a new request. */
export type PendingAgentSend = AgentDraft & { handle: SubmissionHandle; queued?: boolean; route?: DraftRoute };
export class AgentOutbox {
  constructor(
    private readonly projectId: string,
    private readonly chatId: string,
    private readonly invoke: (request: SubmissionRequest) => Promise<unknown>,
  ) {}

  async stage(draft: AgentDraft): Promise<PendingAgentSend> {
    const handle = (await this.invoke({
      method: 'submission',
      intent: 'stage',
      projectId: this.projectId,
      chatId: this.chatId,
      draft,
    })) as SubmissionHandle;
    if (handle?.id !== draft.id || !handle.digest) throw Error('Invalid draft receipt');
    return { ...draft, handle };
  }

  private request(handle: SubmissionHandle, intent: 'send' | 'steer' | 'status' | 'discard', route?: DraftRoute) {
    return this.invoke({
      method: 'submission',
      intent,
      route,
      projectId: this.projectId,
      chatId: this.chatId,
      handle,
    }) as Promise<SubmissionResult>;
  }

  status(item: Pick<PendingAgentSend, 'handle'>) {
    return this.request(item.handle, 'status');
  }

  discard(item: PendingAgentSend) {
    return this.request(item.handle, 'discard');
  }

  private get prefix() {
    return 'openkino.pending.' + JSON.stringify([this.projectId, this.chatId]) + '.';
  }

  async reconcile() {
    if (typeof localStorage === 'undefined') return false;
    const keys = Object.keys(localStorage).filter(key => key.startsWith(this.prefix));
    let pending = false;
    for (const key of keys) {
      const handle = JSON.parse(localStorage.getItem(key)!) as SubmissionHandle;
      if ((await this.status({ handle })) === 'unknown') pending = true;
      else localStorage.removeItem(key);
    }
    return pending;
  }

  async deliver(item: PendingAgentSend, intent: 'send' | 'steer') {
    if (intent === 'steer' && item.attachments?.length) return 'queued';
    const key = this.prefix + item.id;
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(item.handle));
    const result = await this.request(item.handle, intent, item.route);
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
    if (result !== 'accepted' && result !== 'queued')
      throw Error('Unconfirmed request. Check chat history before sending.');
    return result;
  }
}
