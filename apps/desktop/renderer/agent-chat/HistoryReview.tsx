import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type {
  AgentDraft,
  HistoryOrigin,
  ReviewTicket,
  OriginalFile,
} from '../../../../packages/shared/ipc/agent-submission';
import type { AgentUserReference } from '../../../../packages/shared/ipc/agent-chat-contract';
import { useDesktopLanguage } from '../shared-ui/desktop-language';

import { FileSummary, type FileIdentity } from './AgentAttachments';
import type { PromptDocument } from '../../../../packages/shared/media/prompt-document';

export function referenceLabel(doc: PromptDocument | undefined, id: string, title: string | undefined, zh: boolean) {
  const saved = doc?.parts.find(p => p.type === 'reference' && p.sourceNodeId === id);
  const name = saved?.type === 'reference' ? saved.label : undefined;
  const current =
    name && title && name !== title ? name + ' → ' + title : title || name || (zh ? '历史引用' : 'Previous reference');
  return current + ' · ' + id.slice(-6);
}

export function fileIdentity(
  originals: OriginalFile[] | undefined,
  id: string | undefined,
  index: number,
  replaced = false,
): FileIdentity {
  if (!originals) return { ordinal: index + 1 };
  const source = originals.findIndex(f => f.attachmentId === id);
  if (source === -1) return { ordinal: originals.length + index + 1, disposition: 'added' };
  return {
    sourceId: id,
    ordinal: source + 1,
    originalName: originals[source].name,
    disposition: replaced ? 'replaced' : 'kept',
  };
}

export type Recovery = {
  originals: OriginalFile[];
  denied: string[];
  origin: HistoryOrigin;
  separate: AgentUserReference[];
  missing: string[];
  removed: string[];
  removedAttachmentIds: string[];
};
export interface Review {
  ticket: ReviewTicket;
  draft: AgentDraft;
}
export function HistoryReview({
  review,
  title,
  nodes,
  cancel,
  confirm,
}: {
  review: Review;
  title: string;
  nodes: readonly { id: string; title: string }[];
  cancel: () => void;
  confirm: () => void;
}) {
  const el = useRef<HTMLDialogElement>(null);
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const { ticket, draft } = review;
  useEffect(() => {
    const dialog = el.current!;
    dialog.showModal();
    dialog.querySelector('button')!.focus();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog
      ref={el}
      className='agent-history-review'
      data-testid='agent-review'
      onCancel={e => {
        e.preventDefault();
        cancel();
      }}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.repeat || e.nativeEvent.isComposing) e.preventDefault();
        if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      }}
    >
      <h3>{zh ? '核对并发送' : 'Review message'}</h3>
      <p>
        {zh ? '会话' : 'Chat'} · {title} ·{' '}
        {ticket.route === 'queue'
          ? zh
            ? '完整排队'
            : 'Queue message'
          : ticket.route === 'steer'
            ? zh
              ? '引导当前轮次'
              : 'Steer current turn'
            : zh
              ? '直接发送'
              : 'Send now'}
      </p>
      <p className='agent-review-text'>{draft.text}</p>
      {draft.references?.map(ref => (
        <div key={ref.nodeId} data-review-ref>
          {zh ? '节点' : 'Node'} ·{' '}
          {referenceLabel(draft.draft, ref.nodeId, nodes.find(n => n.id === ref.nodeId)?.title, zh)}
        </div>
      ))}
      {draft.attachments?.map((file, i) => {
        const replacement = draft.originalFiles?.find(f => f.replacementIndex === i);
        const identity = fileIdentity(
          draft.originalFiles,
          file.source?.attachmentId ?? replacement?.attachmentId,
          i,
          !!replacement,
        );
        const verify = file.source && draft.originalFiles?.[identity.ordinal - 1]?.unverified;
        return (
          <div
            className='agent-review-file'
            data-review-file
            data-source-id={identity.sourceId}
            key={identity.sourceId ?? i}
          >
            {file.mimeType.startsWith('image/') && (
              <img src={'data:' + file.mimeType + ';base64,' + file.data} alt={file.name} />
            )}
            <FileSummary identity={identity} name={file.name} status={verify ? 'unverified' : undefined} />
          </div>
        );
      })}
      {draft.originalFiles?.map(
        (file, index) =>
          file.replacementIndex === undefined &&
          draft.removedAttachmentIds?.includes(file.attachmentId) && (
            <div
              data-review-ref
              data-source-id={file.attachmentId}
              key={file.attachmentId}
              className='agent-review-file'
            >
              <FileSummary identity={{ ordinal: index + 1, disposition: 'removed' }} name={file.name} />
            </div>
          ),
      )}
      {draft.removed?.map((label, i) => (
        <div key={i} data-review-ref>
          {zh ? '已移除引用' : 'Removed reference'} · {label}
        </div>
      ))}
      <footer>
        <button type='button' data-testid='agent-back' onClick={cancel}>
          {zh ? '继续编辑' : 'Keep editing'}
        </button>
        <button type='button' data-testid='agent-confirm' onClick={confirm}>
          {zh ? '确认发送' : 'Confirm send'}
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}

export function draftError(error: unknown, zh: boolean) {
  const message = error instanceof Error ? error.message : String(error);
  const detail = /Unavailable or changed: ([^/\\\n]{1,100})\. Edit/.exec(message)?.[1];
  const target = detail && /^#\d+ /.test(detail) ? ' · ' + detail : '';
  return zh
    ? '内容或读取权限已变化，请检查引用和附件后重新确认' + target
    : 'Content or access changed. Check references and attachments, then review again' + target;
}
