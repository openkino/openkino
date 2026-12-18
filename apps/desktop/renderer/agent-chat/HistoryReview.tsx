import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { AgentDraft, HistoryOrigin, ReviewTicket } from '../../../../packages/shared/ipc/agent-submission';
import type { AgentUserReference } from '../../../../packages/shared/ipc/agent-chat-contract';
import { useDesktopLanguage } from '../shared-ui/desktop-language';

export type Recovery = {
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
        <div key={ref.nodeId}>
          {zh ? '节点' : 'Node'} · {nodes.find(n => n.id === ref.nodeId)?.title} · {ref.nodeId}
        </div>
      ))}
      {draft.attachments?.map((file, i) => (
        <div key={i}>
          {i + 1}. {file.name}{' '}
          {file.mimeType.startsWith('image/') && (
            <img src={'data:' + file.mimeType + ';base64,' + file.data} alt={file.name} />
          )}
        </div>
      ))}
      {!!draft.removed?.length && (
        <p>
          {zh ? '已移除' : 'Removed'} · {draft.removed.join(', ')}
        </p>
      )}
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
  const target =
    detail && !['chat', 'review', 'request', 'draft', 'route', 'references'].includes(detail) ? ' · ' + detail : '';
  return zh
    ? '内容或读取权限已变化，请检查引用和附件后重新确认' + target
    : 'Content or access changed. Check references and attachments, then review again' + target;
}
