import { ReferenceAccessContext } from './reference-access';
import { HistoryAttachments } from './AgentAttachments';
import { handoffDocument } from './outbox';
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { createContext, memo, useContext, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, Copy, FolderOpen } from 'lucide-react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import type {
  AgentChatActions,
  AgentMessage,
  AgentPart,
  AgentUserReference,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import type { AgentFile, CanvasNode, MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import {
  HoverPreviewBody,
  hoverMedia,
  hoverPreviewPosition,
  type HoverMedia,
} from '../generation/reference-hover-preview';
import { collectTurnFileReferences, isLocalFileLink } from '../../../../packages/shared/ipc/agent-tool-activity';
import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { promptNodeKindMessages } from '../generation/prompt-editor-model';
import { approvalHeading, type ApprovalPart } from './AgentComposerSlots';
import {
  SUBAGENT_TOOLS,
  SubagentGroup,
  ThinkingBlock,
  ToolGroup,
  formatWorkDuration,
  useExpandedRow,
  type ToolPart,
} from './AgentActivity';
import { AgentFindQueryContext, highlightFindText, rehypeFindHighlight } from './AgentChatFind';
import { splitReplyChoices } from '../../../../packages/shared/ipc/agent-choices';
import { splitReplyWidgets } from '../../../../packages/shared/ipc/agent-widget';
import { AgentWidget } from './AgentWidget';

// Test builds use openkino-<id>:// and only the main process knows the current scheme, so it validates the link.
const NODE_LINK = /^openkino(-[a-z0-9]{1,40})?:\/\//i;
const LOCAL_FILE_LINK = /^(?:[A-Za-z]:[\\/]|file:\/\/)/i;
const keepNodeLinks = (url: string) =>
  NODE_LINK.test(url) || LOCAL_FILE_LINK.test(url) ? url : defaultUrlTransform(url);

const ProjectIdContext = createContext('');

export function AgentLink({ href, children }: { href?: string; children?: ReactNode }) {
  const projectId = useContext(ProjectIdContext);
  const [error, setError] = useState<string>();
  return (
    <>
      <a
        href={href}
        onClick={event => {
          event.preventDefault();
          if (!href) return;
          setError(undefined);
          // A relative or file link names a file the Agent wrote; it opens where it lives, like the reference chat's file links.
          const opened = isLocalFileLink(href)
            ? window.studio.revealAgentFile(projectId, href)
            : window.studio.openAgentLink(href);
          opened.catch((reason: Error) => setError(reason.message));
        }}
      >
        {children}
      </a>
      {error && (
        <span className='openkino-agent-link-error' role='alert'>
          {error}
        </span>
      )}
    </>
  );
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Reference TurnFileCards: what a finished turn produced, playable in place, under the reply. */
function TurnFileCards({ projectId, paths }: { projectId: string; paths: string[] }) {
  const t = useDesktopMessage();
  const [files, setFiles] = useState<AgentFile[]>([]);
  const key = paths.join('\n');
  useEffect(() => {
    let live = true;
    // A turn can end (stop, quota) while an export runs on: its reserved file is empty until written. Empty files are
    // not shown; until the turn's files are there, a project change (a finished export records itself) re-reads them.
    let unsubscribe = () => {};
    const read = () =>
      void window.studio.agentFiles(projectId, paths).then(found => {
        if (!live) return;
        const written = found.filter(file => file.size > 0);
        setFiles(written);
        if (written.length) unsubscribe();
      });
    unsubscribe = window.studio.onProject(changed => {
      if (changed.id === projectId) read();
    });
    read();
    return () => {
      live = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the joined paths
  }, [projectId, key]);
  if (!files.length) return null;
  return (
    <div className='openkino-agent-files' data-testid='agent-turn-files'>
      {files.map(file => (
        <div
          key={`${file.path}:${file.size}`}
          className='openkino-agent-file-card'
          data-kind={file.kind}
          data-path={file.path}
        >
          <div className='openkino-agent-file-head'>
            <div className='openkino-agent-file-meta'>
              <span className='openkino-agent-file-name'>{file.name}</span>
              <span className='openkino-agent-file-size'>
                {t(`agentMessage.file.${file.kind}`)} · {formatSize(file.size)}
              </span>
            </div>
            <button
              type='button'
              aria-label={t('agentMessage.revealFile')}
              title={t('agentMessage.revealFile')}
              onClick={() => void window.studio.revealAgentFile(projectId, file.path)}
            >
              <FolderOpen aria-hidden='true' />
            </button>
          </div>
          {file.kind === 'video' ? (
            <video src={resolveMediaUrl(file.url)} controls preload='metadata' />
          ) : file.kind === 'audio' ? (
            <audio src={resolveMediaUrl(file.url)} controls preload='metadata' />
          ) : (
            <img src={resolveMediaUrl(file.url)} alt={file.name} />
          )}
        </div>
      ))}
    </div>
  );
}

const MARKDOWN_COMPONENTS = { a: AgentLink };

/** What a reply's forms need: the project for media cards, whether this reply still takes answers, and the send. */
interface WidgetHost {
  project: Project;
  interactive: boolean;
  actions: AgentChatActions;
}

function TextPart({ text, streaming, widgets }: { text: string; streaming: boolean; widgets?: WidgetHost }) {
  const findQuery = useContext(AgentFindQueryContext);
  const markdown = (body: string, key?: number) => (
    <ReactMarkdown
      key={key}
      remarkPlugins={[remarkGfm, remarkBreaks]}
      rehypePlugins={findQuery ? [[rehypeFindHighlight, findQuery]] : undefined}
      urlTransform={keepNodeLinks}
      components={MARKDOWN_COMPONENTS}
    >
      {body}
    </ReactMarkdown>
  );
  const body = splitReplyChoices(text).body;
  return (
    <div className='openkino-agent-text' data-part-type='text' data-streaming={streaming}>
      {widgets
        ? splitReplyWidgets(body).map((segment, index) =>
            segment.type === 'text' ? (
              markdown(segment.text, index)
            ) : (
              <AgentWidget
                key={index}
                widget={segment.widget}
                project={widgets.project}
                interactive={widgets.interactive && !streaming}
                onSubmit={(answer, attachments, references) =>
                  widgets.actions.send(
                    answer,
                    attachments,
                    references,
                    handoffDocument({ text: answer, references }, widgets.project),
                  )
                }
              />
            ),
          )
        : markdown(body)}
    </div>
  );
}

/** A settled request stays in the transcript as one line; a pending one lives by the composer. */
function ApprovalRecord({ part }: { part: ApprovalPart }) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  if (part.state === 'pending') return null;
  const heading = approvalHeading(part, locale);
  return (
    <div
      className='openkino-agent-approval-record'
      data-part-type='approval'
      data-approval-id={part.id}
      data-kind={part.kind}
      data-state={part.state}
      title={heading}
    >
      {part.cancellationReason === 'access_changed'
        ? t('agentApproval.record.accessChanged', { heading })
        : part.feedback
          ? t('agentApproval.record.adjusted', { heading, feedback: part.feedback })
          : t(`agentApproval.record.${part.state}`, { heading })}
      {part.decidedBy &&
        t('agentApproval.record.decidedBy', { client: part.decidedBy.clientName ?? part.decidedBy.clientId })}
    </div>
  );
}

/** A sent reference previews its media on hover, as the composer's @ chip does. */
function ReferenceButton({
  node,
  asset,
  children,
  ...button
}: { node: CanvasNode; asset: MediaAsset | undefined; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const [preview, setPreview] = useState<{
    media: HoverMedia;
    left: number;
    top: number;
    width: number;
    height: number;
  }>();
  const t = useDesktopMessage();
  const media = hoverMedia(node, asset, node.title.trim() || t(promptNodeKindMessages[node.kind]));
  // The preview is placed once from the chip's rect; a scroll of any ancestor would leave it behind.
  useEffect(() => {
    if (!preview) return;
    const close = () => setPreview(undefined);
    window.addEventListener('scroll', close, { capture: true, once: true });
    return () => window.removeEventListener('scroll', close, { capture: true });
  }, [preview]);
  return (
    <>
      <button
        type='button'
        {...button}
        onPointerEnter={event => {
          if (media && !event.buttons && event.pointerType !== 'touch')
            setPreview({ media, ...hoverPreviewPosition(media, event.currentTarget.getBoundingClientRect()) });
        }}
        onPointerLeave={() => setPreview(undefined)}
        onPointerDown={() => setPreview(undefined)}
      >
        {children}
      </button>
      {preview &&
        createPortal(
          <div
            role='tooltip'
            className='reference-strip-preview'
            style={{ left: preview.left, top: preview.top, width: preview.width, height: preview.height }}
          >
            <HoverPreviewBody media={preview.media} onError={() => setPreview(undefined)} />
          </div>,
          document.body,
        )}
    </>
  );
}

function ReferenceChip({
  reference,
  label,
  project,
  onLocate,
}: {
  reference: AgentUserReference;
  label?: string;
  project: Project;
  onLocate?: (nodeId: string) => void;
}) {
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const access = useContext(ReferenceAccessContext);
  const denied = reference.denied || access.denied.has(reference.nodeId);
  const node = denied || access.pending ? undefined : project.nodes.find(item => item.id === reference.nodeId);
  const t = useDesktopMessage();
  if (!node)
    return (
      <span
        className='openkino-agent-reference-chip'
        data-testid='agent-message-reference'
        data-node-id={reference.nodeId}
        data-deleted='true'
        aria-disabled='true'
      >
        {label ?? (zh ? '历史引用' : 'Previous reference')} ·{' '}
        {denied
          ? zh
            ? '无权读取'
            : 'No access'
          : access.pending
            ? zh
              ? '正在核验'
              : 'Checking'
            : t('reference.deleted')}
      </span>
    );
  const asset = node.assetId ? project.assets[node.assetId] : undefined;
  return (
    <ReferenceButton
      node={node}
      asset={asset}
      title={node.title}
      className={label ? 'openkino-agent-inline-reference' : 'openkino-agent-reference-chip'}
      data-testid='agent-message-reference'
      data-node-id={reference.nodeId}
      data-deleted='false'
      onClick={() => onLocate?.(reference.nodeId)}
    >
      {asset?.kind === 'image' && <img src={resolveMediaUrl(asset.url)} alt='' draggable={false} />}
      <span>{label || node.title.trim() || t(promptNodeKindMessages[node.kind])}</span>
    </ReferenceButton>
  );
}

export function UserReferences({
  references,
  project,
  onLocate,
}: {
  references: readonly AgentUserReference[];
  project: Project;
  onLocate?: (nodeId: string) => void;
}) {
  return (
    <div className='openkino-agent-references'>
      {references.map(reference => (
        <ReferenceChip key={reference.nodeId} reference={reference} project={project} onLocate={onLocate} />
      ))}
    </div>
  );
}

const timeFormat = {
  en: new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }),
  'zh-CN': new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }),
};

/** `project` is only needed, and only passed, when the message references canvas nodes. */
export const UserMessage = memo(function UserMessage({
  message,
  projectId,
  chatId,
  project,
  onLocate,
}: {
  message: AgentMessage;
  projectId: string;
  chatId: string;
  project?: Project;
  onLocate?: (nodeId: string) => void;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const text = message.parts.flatMap(part => (part.type === 'text' ? [part.text] : [])).join('\n');
  const [expanded, setExpanded] = useState(false);
  const findQuery = useContext(AgentFindQueryContext);
  // A match clipped by the fold could never be scrolled into view.
  const folded = text.length > 420 && !expanded && !(findQuery && text.toLowerCase().includes(findQuery.toLowerCase()));
  const hasBody = message.document
    ? message.document.parts.some(part => part.type !== 'text' || !!part.text.trim())
    : !!text.trim();
  const mentioned = new Set<string>();
  const inlineText =
    message.document?.parts.map((part, i) => {
      if (part.type === 'text') return <span key={i}>{highlightFindText(part.text, findQuery)}</span>;
      if (part.type === 'unresolved-reference' || !project) return <span key={part.id}>{part.label}</span>;
      mentioned.add(part.sourceNodeId);
      return (
        <ReferenceChip
          key={part.id}
          label={part.label}
          reference={message.references?.find(ref => ref.nodeId === part.sourceNodeId) ?? { nodeId: part.sourceNodeId }}
          project={project}
          onLocate={onLocate}
        />
      );
    }) ?? highlightFindText(text, findQuery);
  const extra = message.references?.filter(ref => {
    if (mentioned.has(ref.nodeId)) return false;
    mentioned.add(ref.nodeId);
    return true;
  });
  return (
    <div
      className='openkino-agent-msg-user'
      data-testid='agent-message'
      data-message-id={message.id}
      data-turn-id={message.turnId}
      data-request-id={message.clientRequestId}
      data-has-attachments={message.attachments?.length ? true : undefined}
      data-role='user'
    >
      <time className='openkino-agent-user-meta' dateTime={new Date(message.createdAt).toISOString()}>
        {timeFormat[locale].format(message.createdAt)}
      </time>
      {message.attachments?.length ? (
        <HistoryAttachments files={message.attachments} projectId={projectId} chatId={chatId} messageId={message.id} />
      ) : null}
      {hasBody && (
        <div className='openkino-agent-user-bubble' data-part-type='text' data-streaming={false} data-folded={folded}>
          {inlineText}
        </div>
      )}
      {extra?.length ? <UserReferences references={extra} project={project!} onLocate={onLocate} /> : null}
      {!!text.trim() && (
        <div className='openkino-agent-user-actions'>
          {text.length > 420 && (
            <button type='button' className='openkino-agent-user-fold' onClick={() => setExpanded(value => !value)}>
              {t(expanded ? 'agentMessage.collapsePrompt' : 'agentMessage.expandPrompt')}
            </button>
          )}
          <CopyAction text={text} />
        </div>
      )}
    </div>
  );
});

type ThinkingPart = Extract<AgentPart, { type: 'thinking' }>;
export type ActivityItem = ToolPart | ThinkingPart;

type Block =
  | { kind: 'tools'; items: ActivityItem[] }
  | { kind: 'agents'; calls: ToolPart[] }
  | { kind: 'part'; part: Exclude<AgentPart, ToolPart> };

/** Like the reference chat: a run of tools and thoughts between replies is one activity group; a run of thoughts alone stays thoughts. */
function toBlocks(parts: readonly AgentPart[], isSubagent: (part: ToolPart) => boolean) {
  const blocks: Block[] = [];
  let run: ActivityItem[] = [];
  const flush = () => {
    if (run.some(item => item.type === 'tool')) blocks.push({ kind: 'tools', items: run });
    else for (const part of run as ThinkingPart[]) blocks.push({ kind: 'part', part });
    run = [];
  };
  for (const part of parts) {
    if (part.type === 'tool' && isSubagent(part)) {
      flush();
      const last = blocks.at(-1);
      if (last?.kind === 'agents') last.calls.push(part);
      else blocks.push({ kind: 'agents', calls: [part] });
      continue;
    }
    if (part.type === 'tool' || part.type === 'thinking') {
      run.push(part);
      continue;
    }
    flush();
    blocks.push({ kind: 'part', part });
  }
  flush();
  return blocks;
}

// A settled approval is part of the work it allowed, so a finished turn folds it with the tool calls.
const isActivity = (block: Block) =>
  block.kind !== 'part' || block.part.type === 'thinking' || block.part.type === 'approval';

// A stopped turn ends when Stop was pressed, including while an approval card was still open.
const turnEnd = (message: AgentMessage) => {
  const ended = message.parts.flatMap(part => ('endedAt' in part && part.endedAt !== undefined ? [part.endedAt] : []));
  if (message.stoppedAt !== undefined) ended.push(message.stoppedAt);
  return ended.length ? Math.max(...ended) : undefined;
};

/** Time the turn spent on approval cards inside this message's span; the turn was not working then. */
export function turnWaitedMs(message: AgentMessage, turn: readonly AgentMessage[]) {
  const end = turnEnd(message);
  if (end === undefined) return 0;
  return turn.reduce(
    (total, other) =>
      total +
      other.parts.reduce(
        (sum, part) =>
          part.type === 'approval' &&
          part.decidedAt !== undefined &&
          other.createdAt >= message.createdAt &&
          part.decidedAt <= end
            ? sum + part.decidedAt - other.createdAt
            : sum,
        0,
      ),
    0,
  );
}

/** Reference WorkedForHeader: the wait shows only when it was long and a real share of the turn. */
function WorkedFor({
  rowId,
  durationMs,
  waitedMs,
  stopped,
  children,
}: {
  rowId: string;
  durationMs?: number;
  waitedMs: number;
  stopped: boolean;
  children: ReactNode;
}) {
  const [open, toggle] = useExpandedRow(rowId);
  const t = useDesktopMessage();
  const copy = useDesktopCopy();
  const worked = durationMs !== undefined ? durationMs - waitedMs : undefined;
  let label = t(stopped ? 'agentMessage.stopped' : 'agentMessage.completed');
  if (worked !== undefined && worked >= 1000) {
    label = t(stopped ? 'agentMessage.stoppedAfter' : 'agentMessage.workedFor', {
      duration: formatWorkDuration(worked, copy),
    });
  }
  if (worked !== undefined && waitedMs >= 5000 && waitedMs / (worked + waitedMs) >= 0.2) {
    label = t('agentMessage.workedAndWaited', { label, duration: formatWorkDuration(waitedMs, copy) });
  }
  return (
    <div className='openkino-agent-worked'>
      <button type='button' className='openkino-agent-worked-header' aria-expanded={open} onClick={toggle}>
        <span>{label}</span>
        <ChevronRight className='openkino-agent-chevron' data-open={open} aria-hidden='true' />
      </button>
      {/* Stays mounted while folded so the finished tool rows keep their state. */}
      <div className='openkino-agent-worked-body' hidden={!open}>
        {children}
      </div>
    </div>
  );
}

function CopyAction({ text }: { text: string }) {
  const t = useDesktopMessage();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void window.studio.copyText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  return (
    <div className='openkino-agent-reply-actions'>
      <button type='button' aria-label={t('agentMessage.copy')} title={t('agentMessage.copy')} onClick={copy}>
        {copied ? <Check aria-hidden='true' /> : <Copy aria-hidden='true' />}
      </button>
    </div>
  );
}

/** The reply's choices as buttons under it; only the newest settled reply offers them, and a click is the user's answer. */
function ReplyChoices({ options, actions }: { options: string[]; actions: AgentChatActions }) {
  return (
    <div className='openkino-agent-choices' data-testid='agent-reply-choices'>
      {options.map(option => (
        <button
          key={option}
          type='button'
          className='openkino-agent-choice'
          onClick={() => void Promise.resolve(actions.send(option, [], [])).catch(() => undefined)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/** `project` is passed only when the reply holds a form, so canvas edits leave the other replies alone. */
export const AssistantMessage = memo(function AssistantMessage({
  message,
  running,
  actions,
  projectId,
  waitedMs,
  offersChoices,
  project,
}: {
  message: AgentMessage;
  running: boolean;
  actions: AgentChatActions;
  projectId: string;
  waitedMs: number;
  offersChoices: boolean;
  project?: Project;
}) {
  const visible = message.parts.filter(
    part => (part.type !== 'text' && part.type !== 'thinking') || part.text.trim().length > 0,
  );
  // A subagent's own steps and words belong under its Agent call, not in the main conversation.
  const calls = new Set(visible.flatMap(part => (part.type === 'tool' ? [part.id] : [])));
  const childrenOf = new Map<string, AgentPart[]>();
  for (const part of visible)
    if ('parentId' in part && part.parentId && calls.has(part.parentId))
      childrenOf.set(part.parentId, [...(childrenOf.get(part.parentId) ?? []), part]);
  const parts = visible.filter(part => !('parentId' in part && part.parentId && calls.has(part.parentId)));
  const blocks = toBlocks(parts, part => SUBAGENT_TOOLS.has(part.name) || childrenOf.has(part.id));
  const renderBlock = (block: Block, index: number) => {
    if (block.kind === 'agents')
      return (
        <SubagentGroup
          key={block.calls[0].id}
          calls={block.calls}
          childrenOf={childrenOf}
          messageId={message.id}
          running={running}
        />
      );
    if (block.kind === 'tools')
      return (
        <ToolGroup
          key={block.items.find(item => item.type === 'tool')!.id}
          items={block.items}
          messageId={message.id}
          running={running}
        />
      );
    const part = block.part;
    const key = part.id ?? `${part.type}-${index}`;
    if (part.type === 'text')
      return (
        <TextPart
          key={key}
          text={part.text}
          streaming={running && index === blocks.length - 1}
          widgets={project ? { project, interactive: offersChoices && !running, actions } : undefined}
        />
      );
    if (part.type === 'thinking')
      return (
        <ThinkingBlock
          key={key}
          part={part}
          rowId={`${message.id}:${key}`}
          streaming={running && part.endedAt === undefined}
        />
      );
    return <ApprovalRecord key={key} part={part} />;
  };
  const lastActivity = blocks.map(isActivity).lastIndexOf(true);
  const folds = !running && lastActivity >= 0;
  const texts = parts.flatMap(part => (part.type === 'text' ? [part.text] : []));
  const reply = texts
    .map(text =>
      splitReplyWidgets(splitReplyChoices(text).body)
        .flatMap(segment => (segment.type === 'text' ? [segment.text.trim()] : []))
        .join('\n\n'),
    )
    .join('\n\n');
  const choices = offersChoices && !running && texts.length ? splitReplyChoices(texts[texts.length - 1]).options : [];
  const filePaths = running
    ? []
    : collectTurnFileReferences(
        parts.flatMap(part => (part.type === 'text' ? [part.text] : [])),
        parts.filter((part): part is ToolPart => part.type === 'tool'),
      );
  return (
    <ProjectIdContext.Provider value={projectId}>
      <div
        className='openkino-agent-msg-assistant'
        data-testid='agent-message'
        data-message-id={message.id}
        data-turn-id={message.turnId}
        data-request-id={message.clientRequestId}
        data-role='assistant'
      >
        {folds ? (
          <>
            <WorkedFor
              rowId={`${message.id}:worked`}
              durationMs={turnEnd(message) === undefined ? undefined : turnEnd(message)! - message.createdAt}
              waitedMs={waitedMs}
              stopped={message.stoppedAt !== undefined}
            >
              {blocks.map((block, index) => (index <= lastActivity ? renderBlock(block, index) : null))}
            </WorkedFor>
            {blocks.map((block, index) => (index > lastActivity ? renderBlock(block, index) : null))}
          </>
        ) : (
          blocks.map(renderBlock)
        )}
        {choices.length > 0 && <ReplyChoices options={choices} actions={actions} />}
        {filePaths.length > 0 && <TurnFileCards projectId={projectId} paths={filePaths} />}
        {!running && reply && <CopyAction text={reply} />}
      </div>
    </ProjectIdContext.Provider>
  );
});
