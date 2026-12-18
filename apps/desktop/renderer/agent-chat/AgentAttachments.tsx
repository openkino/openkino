import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AgentMessageAttachment } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { AttachmentKey, AttachmentStatus } from '../../../../packages/shared/ipc/agent-submission';
import { useDesktopLanguage } from '../shared-ui/desktop-language';

export type FileIdentity = {
  ordinal: number;
  sourceId?: string;
  originalName?: string;
  disposition?: 'pending' | 'kept' | 'replaced' | 'added' | 'removed';
};
type Card = { name: string; id: string; url?: string; status?: AttachmentStatus; digest?: string };
type Address = AttachmentKey & { projectId: string; chatId: string };
type Preview = { data?: string; mimeType?: string; status: AttachmentStatus };
export function attachmentText(status: AttachmentStatus, zh: boolean) {
  const labels = {
    ready: ['', ''],
    unverified: ['Check this older attachment', '旧附件，请核对内容'],
    file: ['File · not an image', '普通文件，非图片'],
    missing: ['File missing', '找不到文件'],
    denied: ['No access', '无权读取'],
    corrupt: ['Damaged image', '图片损坏'],
    changed: ['Contents changed', '内容已变化'],
    mismatch: ['Image type mismatch', '图片格式不符'],
  };
  return labels[status][zh ? 1 : 0];
}
export const usable = (status?: AttachmentStatus) => !status || ['file', 'ready', 'unverified'].includes(status);
export function inputStatus(mime: string, data: string): AttachmentStatus {
  const prefixes: Record<string, string> = {
    'image/png': 'iVBORw0KGgo',
    'image/jpeg': '/9j/',
    'image/gif': 'R0lGOD',
    'image/webp': 'UklGR',
  };
  const prefix = prefixes[mime];
  if (!prefix) return 'file';
  return data.startsWith(prefix) ? 'ready' : 'mismatch';
}

export function fileLabel(identity: FileIdentity, zh: boolean) {
  const labels = {
    pending: zh ? '待处理' : 'Needs attention',
    kept: zh ? '保留' : 'Kept',
    replaced: zh ? '已替换' : 'Replaced',
    removed: zh ? '已移除' : 'Removed',
    added: zh ? '新增' : 'Added',
  };
  const ordinal = (zh ? '附件 ' : 'File ') + identity.ordinal;
  return identity.disposition ? ordinal + ' · ' + labels[identity.disposition] : ordinal;
}

export function FileSummary({
  identity,
  name,
  status,
}: {
  identity: FileIdentity;
  name: string;
  status?: AttachmentStatus;
}) {
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const changed = identity.originalName && identity.originalName !== name;
  return (
    <span className='agent-file-summary' data-testid={usable(status) ? undefined : 'agent-issue'}>
      <strong>{fileLabel(identity, zh)}</strong>
      <span className='agent-file-name'>
        {changed && <>{identity.originalName} → </>}
        {name}
      </span>
      {status && status !== 'ready' && <span className='agent-file-status'>{attachmentText(status, zh)}</span>}
    </span>
  );
}

function objectUrl(view: Preview) {
  return URL.createObjectURL(
    new Blob([Uint8Array.from(atob(view.data!), c => c.charCodeAt(0))], { type: view.mimeType }),
  );
}

const load = (address: Address, thumbnail: boolean) =>
  window.studio.agentInvoke!({ method: 'submission', intent: 'preview', ...address, thumbnail }).catch(() => ({
    status: 'denied',
  })) as Promise<Preview>;

// Each intersecting card owns one bounded thumbnail. The key includes the
// complete scope and content identity. Offscreen cards retain neither bytes nor URLs.
const tileBytes = 120 * 120 * 4;
let allocated = 0;
export function AttachmentCard({
  card,
  identity,
  address,
  children,
}: {
  card: Card;
  identity: FileIdentity;
  address?: Address;
  children?: ReactNode;
}) {
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const el = useRef<HTMLSpanElement>(null),
    button = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const [loaded, setLoaded] = useState<{ url?: string; status: AttachmentStatus }>();
  const [full, setFull] = useState<string>();
  const epoch = useRef(0);
  const key = JSON.stringify([address, card.digest]);
  const status = loaded?.status ?? card.status;
  const url = address ? loaded?.url : card.url;
  const display = usable(status) ? identity : { ...identity, disposition: 'pending' as const };
  const summary = <FileSummary identity={display} name={card.name} status={status} />;
  const label =
    fileLabel(display, zh) +
    ' · ' +
    card.name +
    (status && status !== 'ready' ? ' · ' + attachmentText(status, zh) : '');
  useEffect(() => {
    if (!address || card.status === 'file') return;
    const node = el.current!,
      root = node.closest('.openkino-agent-viewport');
    let active = false,
      thumb: string | undefined,
      seq = 0;
    const release = () => {
      seq++;
      active = false;
      if (thumb) {
        URL.revokeObjectURL(thumb);
        thumb = undefined;
        allocated -= tileBytes;
      }
    };
    const observer = new IntersectionObserver(
      entries => {
        // A single target can cross the margin several times in one delivery.
        if (!entries[entries.length - 1].isIntersecting) {
          release();
          setLoaded(undefined);
          return;
        }
        if (active) return;
        active = true;
        const current = ++seq;
        void load(address, true).then(view => {
          if (current !== seq) return;
          if (view.data && allocated + tileBytes <= 64 * 1024 * 1024) {
            thumb = objectUrl(view);
            allocated += tileBytes;
          }
          setLoaded({ url: thumb, status: view.status });
        });
      },
      { root, rootMargin: (root?.clientHeight ?? window.innerHeight) + 'px 0px' },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      release();
      epoch.current++;
    };
  }, [key]);
  useEffect(() => {
    if (!full) return;
    const element = dialog.current!;
    element.showModal();
    return () => {
      if (full.startsWith('blob:')) URL.revokeObjectURL(full);
      element.close();
      button.current?.focus();
    };
  }, [full]);
  const open = async () => {
    const current = ++epoch.current;
    if (!address) {
      setFull(url);
      return;
    }
    const view = await load(address, false);
    if (current !== epoch.current || !el.current) return;
    if (!view.data) {
      setLoaded({ status: view.status });
      return;
    }
    setFull(objectUrl(view));
  };
  return (
    <span
      ref={el}
      data-testid={address ? 'agent-message-attachment' : 'agent-attachment'}
      data-attachment-id={card.id}
      data-source-id={identity.sourceId}
      data-digest={card.digest}
      data-status={status}
      className='openkino-agent-attachment'
      title={label}
    >
      {usable(status) && status !== 'file' ? (
        <button
          type='button'
          ref={button}
          className='agent-file-open'
          data-testid='attachment-open'
          onClick={() => void open()}
          aria-label={(zh ? '预览 ' : 'Preview ') + label}
        >
          {url ? <img src={url} alt='' /> : address && <span className='agent-file-placeholder' aria-hidden='true' />}
          {summary}
        </button>
      ) : (
        summary
      )}
      {children}
      {full &&
        createPortal(
          <dialog
            ref={dialog}
            data-testid='agent-preview'
            data-attachment-id={card.id}
            className='agent-file-preview'
            onCancel={() => setFull(undefined)}
            aria-label={label}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Escape') setFull(undefined);
            }}
          >
            <button type='button' onClick={() => setFull(undefined)}>
              {zh ? '关闭' : 'Close'}
            </button>
            <img src={full} alt={card.name} />
            <div>{label}</div>
          </dialog>,
          document.body,
        )}
    </span>
  );
}
export function HistoryAttachments({
  files,
  projectId,
  chatId,
  messageId,
}: {
  files: AgentMessageAttachment[];
  projectId: string;
  chatId: string;
  messageId: string;
}) {
  return (
    <div className='openkino-agent-references'>
      {files.map(({ name, scope, attachmentId, mimeType, digest }, index) => {
        const address = {
          projectId,
          chatId,
          messageId,
          scope: scope ?? '',
          attachmentId: attachmentId ?? String(index),
        };
        return (
          <AttachmentCard
            key={JSON.stringify([address, digest, index])}
            address={address}
            identity={{ ordinal: index + 1, sourceId: address.attachmentId }}
            card={{
              id: address.attachmentId,
              name,
              digest,
              // A legacy file has no digest even before its thumbnail arrives.
              status: /^image\/(png|jpeg|gif|webp)$/.test(mimeType) ? (digest ? undefined : 'unverified') : 'file',
            }}
          />
        );
      })}
    </div>
  );
}
