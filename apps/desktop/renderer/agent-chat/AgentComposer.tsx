import { ReferenceAccessContext } from './reference-access';
import { agentChatTitle } from './AgentChatSwitcher';
import { HistoryReview, draftError, referenceLabel, fileIdentity, type Recovery, type Review } from './HistoryReview';
import type {
  AgentDraft,
  ReviewTicket,
  RestoredDraft,
  SubmissionRequest,
  SubmissionResult,
  SubmissionHandle,
} from '../../../../packages/shared/ipc/agent-submission';
import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopMessageId } from '../../../../packages/shared/i18n/locales/desktop.en';
import { AttachmentCard, inputStatus, usable } from './AgentAttachments';
import type { AttachmentStatus } from '../../../../packages/shared/ipc/agent-submission';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ArrowUp, AtSign, Paperclip, Plus, Square, X } from 'lucide-react';
import type {
  AgentAttachment,
  AgentChatActions,
  AgentChatState,
  AgentUserReference,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import {
  normalizePromptDocument,
  promptDocumentFromText,
  promptDocumentText,
  type PromptDocument,
} from '../../../../packages/shared/media/prompt-document';
import type { GenerationReference, Project } from '../../../../packages/shared/ipc/types';
import { creativeSkillRegistry } from '../../../../packages/shared/domain/creative-skills';
import { ComposerPicker, displayTitle } from './ComposerPickers';
import { PromptEditor, type PromptEditorHandle } from '../generation/PromptEditor';
import { AgentApprovalSlot, AgentElicitationSlot, AgentPlanCard, AgentQueueStrip } from './AgentComposerSlots';
import { handoffDocument } from './outbox';
import type { AgentPromptQueue } from './runtime';

/** A task handed over from the canvas or home: sent directly, or left in the input when not submitted. */
export interface AgentComposerRequest {
  id: string;
  text: string;
  submit: boolean;
  append?: boolean;
  references?: AgentUserReference[];
}

export interface AgentRequestHandoff {
  request: AgentComposerRequest;
  /** False when the id was already taken, which keeps a chat switch from replaying it. */
  claim(id: string): boolean;
  handled(id: string, sent: boolean): void;
}

export interface AgentComposerProps {
  state: AgentChatState;
  actions: AgentChatActions;
  /** Model picker and other status-bar controls, left of the send button. */
  statusBar: ReactNode;
  /** Menus portal into the panel so they keep its theme tokens. */
  menuContainer: HTMLElement | null;
  project: Project;
  /** Canvas selection: only orders the @ menu, never attached on its own. */
  selection: readonly string[];
  queue?: AgentPromptQueue;
  handoff?: AgentRequestHandoff;
  prefill?: string;
  /** Increments when a native shortcut asks for the composer. */
  focusRequest?: number;
}

/** A node mention is keyed by the node itself; the @ menu has no canvas edge behind it. */
function mentionReferences(project: Project, selection: readonly string[]): GenerationReference[] {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const picked = new Set(selection);
  const selected = selection.flatMap(id => nodes.get(id) ?? []);
  const others = project.nodes.filter(node => !picked.has(node.id));
  return [...selected, ...others].map(node => ({
    edgeId: node.id,
    sourceNodeId: node.id,
    role: 'reference',
    assetId: node.assetId,
  }));
}

/** Appends canvas node @ tokens to whatever the user has already drafted without discarding text. */
function appendHandoffReferences(
  current: PromptDocument,
  request: AgentComposerRequest,
  project: Project,
): PromptDocument {
  const added = handoffDocument(request, project);
  if (!added.parts.length) return current;
  const existingText = promptDocumentText(current);
  if (!existingText) return added;
  const needsSpace = !/\s$/.test(existingText);
  return normalizePromptDocument({
    version: 1,
    parts: [...current.parts, ...(needsSpace ? [{ type: 'text' as const, text: ' ' }] : []), ...added.parts],
  });
}

/** Sends that fail together all come back, after whatever the user has typed since. */
function appendDocument(current: PromptDocument, failed: PromptDocument): PromptDocument {
  if (!promptDocumentText(current)) return failed;
  return normalizePromptDocument({
    version: 1,
    parts: [...current.parts, { type: 'text', text: '\n' }, ...failed.parts],
  });
}

/** One reference per node, in the order the user mentioned them. */
function documentReferences(document: PromptDocument): AgentUserReference[] {
  const nodeIds = document.parts.flatMap(part => (part.type === 'reference' ? [part.sourceNodeId] : []));
  return [...new Set(nodeIds)].map(nodeId => ({ nodeId }));
}

/** Attachment with what the composer needs to show it before sending. */
export type ComposerAttachment = AgentAttachment & {
  replaces?: string;
  id: string;
  url: string;
  status: AttachmentStatus;
};

const composerAttachment = (attachment: AgentAttachment): ComposerAttachment => ({
  ...attachment,
  status: inputStatus(attachment.mimeType, attachment.data),
  id: crypto.randomUUID(),
  url: `data:${attachment.mimeType};base64,${attachment.data}`,
});

export const readAttachment = (file: File) =>
  new Promise<ComposerAttachment>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () =>
      resolve(
        composerAttachment({
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          data: (reader.result as string).split(',')[1] ?? '',
        }),
      );
    reader.readAsDataURL(file);
  });

// File data is far larger than localStorage allows, so attachments survive chat switches but not a restart.
const recoveredDrafts = new Map<string, { draft: PromptDocument; recovery: Recovery }>();
const draftAttachments = new Map<string, ComposerAttachment[]>();

export function AgentComposer({
  state,
  actions,
  statusBar,
  menuContainer,
  project,
  selection,
  queue,
  handoff,
  prefill,
  focusRequest,
}: AgentComposerProps) {
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const draftKey = `openkino-agent-draft:${project.id}:${state.sessionId}` + (state.chatScope ?? '');
  const zh = locale === 'zh-CN';
  const [document, setDocument] = useState(() => {
    const history = recoveredDrafts.get(draftKey);
    if (history) return history.draft;
    const saved = localStorage.getItem(draftKey);
    return saved ? (JSON.parse(saved).document as PromptDocument) : promptDocumentFromText('');
  });
  const [attachments, setAttachments] = useState<ComposerAttachment[]>(() => draftAttachments.get(draftKey) ?? []);
  const [styleId, setStyleId] = useState<string>();
  const [openTool, setOpenTool] = useState<'style'>();
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [recovery, setRecovery] = useState<Recovery | undefined>(() => recoveredDrafts.get(draftKey)?.recovery);
  const [review, setReview] = useState<Review>();
  const [issue, setIssue] = useState('');
  const [replace, setReplace] = useState<string>();
  const [steer, setSteer] = useState(false);
  const revision = useRef(0),
    loading = useRef(0),
    composing = useRef(false),
    pending = useRef(false),
    alive = useRef(true),
    ticketRef = useRef<ReviewTicket | undefined>(undefined);
  const access = useContext(ReferenceAccessContext);
  const accessible = useMemo(() => {
    if (access.pending) return { ...project, nodes: [] };
    if (!access.denied.size && !recovery?.denied.length) return project;
    return {
      ...project,
      nodes: project.nodes.filter(n => !access.denied.has(n.id) && !recovery?.denied.includes(n.id)),
    };
  }, [project, access, recovery?.denied]);
  const refs = [...documentReferences(document), ...(recovery?.separate ?? [])];
  const missing = refs.filter(
    ref => recovery?.missing.includes(ref.nodeId) || !accessible.nodes.some(n => n.id === ref.nodeId),
  );
  const blocked = recovery && missing.length > 0;

  const text = promptDocumentText(document).trim();
  const canSend =
    !blocked &&
    (text.length > 0 || attachments.length > 0 || !!recovery?.separate.length) &&
    attachments.every(file => usable(file.status));
  // Text typed during a turn queues behind it, so the slot only stops when there is nothing to send.
  const showStop = state.running && !canSend && !recovery;
  const editor = useRef<PromptEditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const references = useMemo(() => mentionReferences(accessible, selection), [accessible, selection]);
  const available = attachments.filter(f => usable(f.status)).length;
  const unresolved = attachments.length - available + missing.length;
  const unverified = attachments.filter(f => f.status === 'unverified').length;
  const labelFor = (id: string) => referenceLabel(document, id, accessible.nodes.find(n => n.id === id)?.title, zh);

  const entries = useMemo(
    () =>
      creativeSkillRegistry.skills.map(skill => {
        const title = `skill.${skill.id}.title` as DesktopMessageId;
        const description = `skill.${skill.id}.description` as DesktopMessageId;
        return {
          id: skill.id,
          title: desktopMessage(locale, title),
          description: desktopMessage(locale, description),
          keywords: skill.title,
        };
      }),
    [locale],
  );
  const styles = entries.filter(skill => skill.id.startsWith('openkino-style-'));
  const skills = entries.filter(skill => !skill.id.startsWith('openkino-style-'));

  // PromptEditor owns its contenteditable element and portaled @ menu, and takes no data attributes.
  useLayoutEffect(() => {
    editor.current!.getElement()!.setAttribute('data-testid', 'agent-input');
  }, []);

  useEffect(() => {
    if (focusRequest) editor.current!.focus();
  }, [focusRequest]);

  const submission = (payload: Omit<SubmissionRequest, 'method' | 'projectId' | 'chatId'> & Record<string, unknown>) =>
    window.studio.agentInvoke!({
      method: 'submission',
      projectId: project.id,
      chatId: state.sessionId,
      ...payload,
    } as SubmissionRequest) as Promise<SubmissionResult>;
  const discard = (ticket?: ReviewTicket) => {
    if (ticket) void submission({ intent: 'discard', handle: ticket.handle }).catch(() => undefined);
  };
  const cancelReview = () => {
    if (refs.length) access.refresh();
    revision.current++;
    discard(ticketRef.current);
    ticketRef.current = undefined;
    setReview(undefined);
    requestAnimationFrame(() => editor.current?.focus());
  };
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      loading.current++;
      discard(ticketRef.current);
    };
  }, [draftKey]);
  useLayoutEffect(() => {
    revision.current++;
    if (ticketRef.current) cancelReview();
  }, [document, attachments, styleId, recovery, steer, state.running]);
  useEffect(() => {
    if (recovery) {
      recoveredDrafts.set(draftKey, { draft: document, recovery });
      localStorage.removeItem(draftKey);
    } else {
      recoveredDrafts.delete(draftKey);
      localStorage.setItem(draftKey, JSON.stringify({ document }));
    }
    draftAttachments.set(draftKey, attachments);
  }, [draftKey, document, attachments, recovery]);

  const restore = async () => {
    const epoch = ++loading.current,
      initial = revision.current;
    try {
      const result = (await submission({ intent: 'restore' })) as RestoredDraft | null;
      if (
        !result ||
        !alive.current ||
        epoch !== loading.current ||
        initial !== revision.current ||
        composing.current ||
        promptDocumentText(editor.current!.getDocument())
      )
        return;
      const { origin, draft, files, missing, separate } = result;
      if (result.denied.length) access.refresh();
      setRecovery({
        origin,
        missing,
        separate,
        removed: [],
        removedAttachmentIds: [],
        denied: result.denied,
        originals: files.map(({ attachmentId, name, unverified }) => ({ attachmentId, name, unverified })),
      });
      setDocument(draft);
      setIssue('');
      setAttachments(files.map(f => ({ ...composerAttachment(f), id: f.attachmentId, status: f.status })));
      editor.current?.focus();
    } catch (e) {
      if (alive.current) setIssue(draftError(e, zh));
    }
  };

  useEffect(() => {
    const root = editor.current!.getElement()!;
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || composing.current) return;
      const current = promptDocumentText(editor.current!.getDocument());
      if (
        event.key === 'ArrowUp' &&
        !event.repeat &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !current &&
        !recovery &&
        !attachments.length &&
        !slashOpen &&
        !openTool &&
        !root.ownerDocument.querySelector('[data-testid=agent-mention-menu],[role=menu],[role=listbox]')
      ) {
        event.preventDefault();
        event.stopPropagation();
        void restore();
        return;
      }
      // Only a leading slash is a command; a slash inside a sentence is just text.
      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !root.textContent.trim()) {
        setSlashIndex(0);
        setSlashOpen(true);
      }
    };
    root.addEventListener('keydown', keydown, true);
    return () => root.removeEventListener('keydown', keydown, true);
  }, [draftKey, recovery, attachments, openTool, slashOpen]);

  useEffect(() => {
    if (prefill === undefined) return;
    setDocument(promptDocumentFromText(prefill));
    editor.current!.focus();
  }, [prefill]);

  const reading = useRef(Promise.resolve());
  const addFiles = (files: File[]) => {
    loading.current++;
    reading.current = reading.current
      .then(async () => {
        const added = await Promise.all(files.map(readAttachment));
        if (alive.current) setAttachments(current => [...current, ...added]);
      })
      .catch(e => setIssue(draftError(e, zh)));
  };

  // The whole panel is a drop target; a file dropped on the message list must not leave the app.
  useEffect(() => {
    const panel = editor.current!.getElement()!.closest('.openkino-agent-chat')!;
    const over = (event: Event) => {
      if ((event as DragEvent).dataTransfer!.types.includes('Files')) event.preventDefault();
    };
    const drop = (event: Event) => {
      const transfer = (event as DragEvent).dataTransfer!;
      if (!transfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      addFiles([...transfer.files]);
    };
    panel.addEventListener('dragover', over);
    panel.addEventListener('drop', drop);
    return () => {
      panel.removeEventListener('dragover', over);
      panel.removeEventListener('drop', drop);
    };
  }, []);

  // Not awaited: a send settles only when its own turn ends, and the composer stays usable meanwhile.
  const send = (
    message: string,
    sent: PromptDocument,
    messageReferences?: AgentUserReference[],
    files: ComposerAttachment[] = [],
  ) => {
    // Only a confirmed rejection comes back here. Keep all editable parts together.
    const payload = files.length ? files.map(({ name, mimeType, data }) => ({ name, mimeType, data })) : undefined;
    void Promise.resolve(actions.send(message, payload, messageReferences, sent)).catch(() => {
      setDocument(current => appendDocument(current, sent));
      setAttachments(current => [...current, ...files]);
    });
  };

  const request = handoff?.request;
  useEffect(() => {
    if (!handoff || !request || (request.references?.length && access.pending) || !handoff.claim(request.id)) return;
    const sending = request.submit && !state.running;
    if (sending) {
      const handed = handoffDocument(request, accessible);
      send(request.text, handed, request.references);
    } else if (request.append) {
      setDocument(current => appendHandoffReferences(current, request, accessible));
      editor.current!.focus();
    } else {
      const handed = handoffDocument(request, accessible);
      setDocument(handed);
      editor.current!.focus();
    }
    handoff.handled(request.id, sending);
  }, [request?.id, access.pending]);

  const reset = () => {
    setDocument(promptDocumentFromText(''));
    setAttachments([]);
    setRecovery(undefined);
    setIssue('');
    setSteer(false);
    setSlashOpen(false);
    setReplace(undefined);
    editor.current?.focus();
  };
  const failReview = (error: unknown) => {
    setIssue(draftError(error, zh));
    const item = /#(\d+) /.exec(String(error));
    if (item) {
      // The error refers to a slot in the submitted snapshot. Re-read that
      // source under its original scope and never update a replacement by index.
      const file = attachments[Number(item[1]) - 1];
      if (file) {
        const mark = (status: AttachmentStatus) =>
          setAttachments(files => files.map(f => (f.id === file.id ? { ...f, status } : f)));
        mark('changed');
        if (file.source)
          void submission({ intent: 'preview', ...file.source, thumbnail: true })
            .then(value => {
              if (alive.current && value && typeof value === 'object' && 'status' in value && !usable(value.status))
                mark(value.status);
            })
            .catch(() => {
              if (alive.current) mark('denied');
            });
      }
    }
    const failed = refs.filter(r => String(error).includes(': ' + r.nodeId + '.'));
    if (failed.length) {
      const ids = failed.map(x => x.nodeId);
      const denied = String(error).includes('Reference access denied:');
      if (denied) access.refresh();
      setRecovery(
        r => r && { ...r, missing: [...r.missing, ...ids], denied: denied ? [...r.denied, ...ids] : r.denied },
      );
    }
  };
  const beginReview = async (message: string) => {
    if (!recovery || pending.current || review) return;
    pending.current = true;
    setIssue('');
    const current = revision.current;
    const draft: AgentDraft = {
      id: crypto.randomUUID(),
      revision: current,
      origin: recovery.origin,
      removed: recovery.removed,
      removedAttachmentIds: recovery.removedAttachmentIds,
      originalFiles: recovery.originals.map(file => {
        const replacementIndex = attachments.findIndex(a => a.replaces === file.attachmentId);
        return replacementIndex < 0 ? file : { ...file, replacementIndex };
      }),
      text: message,
      draft: document,
      references: refs,
      attachments: attachments.map(({ name, mimeType, data, source }) => ({ name, mimeType, data, source })),
    };
    const route = state.running || queue?.items.length ? (steer && !attachments.length ? 'steer' : 'queue') : 'send';
    try {
      const ticket = (await submission({ intent: 'review', draft, route })) as ReviewTicket;
      if (current !== revision.current || !alive.current) {
        discard(ticket);
        return;
      }
      ticketRef.current = ticket;
      // Keep the labels shown for this ticket fixed even if the live
      // project changes. The host revalidates access and versions at confirm.
      const nodeNames = new Map(
        accessible.nodes.filter(n => refs.some(r => r.nodeId === n.id)).map(n => [n.id, n.title]),
      );
      setReview({ ticket, draft, nodeNames });
    } catch (e) {
      if (alive.current) failReview(e);
    } finally {
      pending.current = false;
    }
  };
  const confirm = async () => {
    if (
      !review ||
      pending.current ||
      ticketRef.current !== review.ticket ||
      review.ticket.revision !== revision.current
    )
      return;
    const { ticket, draft } = review;
    pending.current = true;
    try {
      const handle = (await submission({ intent: 'confirm', ...ticket })) as SubmissionHandle;
      if (!alive.current || ticket.revision !== revision.current) {
        discard(ticket);
        return;
      }
      ticketRef.current = undefined;
      setReview(undefined);
      const task = actions.send(draft.text, draft.attachments, draft.references, draft.draft, {
        draft,
        handle,
        route: ticket.route,
      });
      reset();
      // The ticket has been consumed. Delivery can last the entire turn.
      // Release the confirmation lock for the new draft while the outbox
      // still owns this request and serializes later sends and steering.
      void Promise.resolve(task).catch((e: unknown) => {
        if (alive.current) {
          setDocument(current => appendDocument(current, document));
          setRecovery(recovery);
          setAttachments(current => [...current, ...attachments]);
          failReview(e);
        } else {
          recoveredDrafts.set(draftKey, { draft: document, recovery: recovery! });
          draftAttachments.set(draftKey, attachments);
        }
      });
    } catch (e) {
      ticketRef.current = undefined;
      discard(ticket);
      setReview(undefined);
      if (alive.current) failReview(e);
    } finally {
      pending.current = false;
    }
  };
  const submit = () => {
    if (!canSend || pending.current) return;
    const context = styleId ? '\n\n[设计风格: ' + styleId + ']' : '';
    if (recovery) {
      void beginReview(text + context);
      return;
    }
    reset();
    send(text + context, document, documentReferences(document), attachments);
  };

  const recordRemoval = (file: ComposerAttachment) => {
    const id = file.source?.attachmentId;
    setIssue('');
    setRecovery(
      r =>
        r && {
          ...r,
          removedAttachmentIds: id ? [...new Set([...r.removedAttachmentIds, id])] : r.removedAttachmentIds,
        },
    );
  };
  const changeReference = (old: string, next?: string) => {
    const node = accessible.nodes.find(n => n.id === next);
    setDocument(doc =>
      node && recovery?.separate.some(q => q.nodeId === old)
        ? appendDocument(doc, handoffDocument({ text: '', references: [{ nodeId: node.id }] }, accessible))
        : normalizePromptDocument({
            ...doc,
            parts: doc.parts.flatMap(part =>
              part.type === 'reference' && part.sourceNodeId === old
                ? node
                  ? [{ ...part, sourceNodeId: node.id, edgeId: node.id, label: node.title }]
                  : []
                : [part],
            ),
          }),
    );
    setRecovery(
      r =>
        r && {
          ...r,
          missing: r.missing.filter(id => id !== old),
          removed: [...r.removed, labelFor(old)],
          separate: r.separate.filter(q => q.nodeId !== old),
        },
    );
    setReplace(undefined);
    setIssue('');
  };
  // The menu follows a leading "/query"; a space or a cleared slash ends it.
  // Internal agent helpers (canvas rules, openkino-form reply blocks) are loaded silently by tools rather than surfaced as user / commands.
  const internalSlashSkills = new Set(['openkino-canvas', 'openkino-widget-forms']);
  const slashQuery = slashOpen ? /^\/(\S*)$/.exec(text)?.[1]?.toLowerCase() : undefined;
  const slashItems =
    slashQuery === undefined
      ? []
      : (
          [
            { label: '/image', hint: desktopMessage(locale, 'agent.composer.slashImage'), insert: '/image ' },
            { label: '/video', hint: desktopMessage(locale, 'agent.composer.slashVideo'), insert: '/video ' },
            { label: '/edit', hint: desktopMessage(locale, 'agent.composer.slashEdit'), insert: '/edit ' },
            ...skills
              .filter(skill => !internalSlashSkills.has(skill.id))
              .map(skill => ({
                label: `/${skill.id}`,
                hint: skill.title,
                insert: `/${skill.id} `,
                keywords: skill.keywords,
              })),
          ] as { label: string; hint: string; insert: string; keywords?: string }[]
        ).filter(item =>
          [item.label, item.hint, item.keywords ?? ''].some(value => value.toLowerCase().includes(slashQuery)),
        );
  useEffect(() => {
    if (slashOpen && text && slashQuery === undefined) setSlashOpen(false);
    setSlashIndex(0);
  }, [slashQuery]);
  const selectedSlashIndex = Math.min(slashIndex, Math.max(0, slashItems.length - 1));
  const chooseSlash = (insert: string) => {
    setDocument(promptDocumentFromText(insert));
    setSlashOpen(false);
    editor.current!.focus();
  };

  const editQueued = (id: string) => {
    const item = queue!.take(id);
    if (item.origin)
      setRecovery({
        origin: item.origin,
        originals:
          item.originalFiles?.map(({ attachmentId, name, unverified }) => ({ attachmentId, name, unverified })) ?? [],
        denied: [],
        missing: [],
        separate: (item.references ?? []).filter(
          r => !documentReferences(item.draft!).some(t => t.nodeId === r.nodeId),
        ),
        removed: item.removed ?? [],
        removedAttachmentIds: item.removedAttachmentIds ?? [],
      });
    setDocument(current => appendDocument(current, item.draft as PromptDocument));
    setAttachments(current => [
      ...current,
      ...(item.attachments ?? []).map((file, index) => {
        const added = composerAttachment(file);
        const original = item.originalFiles?.find(f => f.attachmentId === file.source?.attachmentId);
        const replaces = item.originalFiles?.find(f => f.replacementIndex === index)?.attachmentId;
        return {
          ...added,
          replaces,
          id: original?.attachmentId ?? added.id,
          status: original?.unverified ? ('unverified' as const) : added.status,
        };
      }),
    ]);
    editor.current!.focus();
  };

  return (
    <div className='openkino-agent-composer'>
      {state.plan && state.plan.entries.some(entry => entry.status !== 'completed') && (
        <AgentPlanCard plan={state.plan} />
      )}
      {state.elicitation && (
        <AgentElicitationSlot key={state.elicitation.id} elicitation={state.elicitation} actions={actions} />
      )}
      <AgentApprovalSlot state={state} actions={actions} />
      {queue && <AgentQueueStrip queue={queue} onEdit={editQueued} />}
      {state.model === 'external-form' && !state.elicitation && (
        <p className='openkino-agent-elicitation-notice'>{desktopMessage(locale, 'agent.composer.formReturned')}</p>
      )}
      <div className='openkino-agent-composer-surface' hidden={!!state.elicitation || state.model === 'external-form'}>
        <PromptEditor
          ref={editor}
          canvasElements
          submitOnEnter
          ariaLabel={copy.agentInput}
          className='openkino-agent-composer-input'
          placeholder={copy.agentPlaceholder}
          value={document}
          project={accessible}
          references={references}
          menu={
            slashItems.length
              ? {
                  count: slashItems.length,
                  selectedIndex: selectedSlashIndex,
                  onHighlight: setSlashIndex,
                  onSelect: index => chooseSlash(slashItems[index].insert),
                  onClose: () => setSlashOpen(false),
                }
              : undefined
          }
          onCompositionChange={value => {
            composing.current = value;
            if (value) loading.current++;
          }}
          onChange={setDocument}
          onSubmit={submit}
          onPasteFiles={addFiles}
        />
        {slashItems.length > 0 && (
          <div className='openkino-agent-slash-menu' role='menu' data-testid='agent-slash-menu'>
            <div className='openkino-agent-menu-label'>{copy.agentCommands}</div>
            {slashItems.map((item, index) => (
              <button
                type='button'
                role='menuitem'
                key={item.insert}
                className='openkino-agent-menu-item'
                aria-selected={index === selectedSlashIndex}
                data-highlighted={index === selectedSlashIndex ? '' : undefined}
                onMouseMove={() => setSlashIndex(index)}
                onMouseDown={event => event.preventDefault()}
                onClick={() => chooseSlash(item.insert)}
              >
                <strong>{item.label}</strong>
                <span>{item.hint}</span>
              </button>
            ))}
          </div>
        )}
        {review && (
          <HistoryReview
            title={
              agentChatTitle(state, zh ? '未命名会话' : 'Untitled chat').slice(0, 80) +
              ' · ' +
              state.sessionId.slice(-8)
            }
            review={review}
            cancel={cancelReview}
            confirm={() => void confirm()}
          />
        )}
        {issue && (
          <div role='alert' data-testid='agent-issue'>
            {issue}
          </div>
        )}
        {recovery && (
          <section className='agent-restored' aria-live='polite'>
            <div>
              <strong>{zh ? '已恢复，发送前请核对' : 'Recovered · review before sending'}</strong>
              <div>
                {zh
                  ? `${refs.length} 个引用 · ${available} 个可用附件 · ${unresolved} 项待处理`
                  : `${refs.length} reference${refs.length === 1 ? '' : 's'} · ${available} available file${available === 1 ? '' : 's'} · ${unresolved} to resolve`}
                {unverified > 0 && (zh ? ` · ${unverified} 项待核对` : ` · ${unverified} to verify`)}
              </div>
            </div>
            {refs.map(({ nodeId }, index) => {
              const invalid = missing.some(q => q.nodeId === nodeId);
              return (
                <div
                  className='agent-reference-repair'
                  key={nodeId + index}
                  data-testid={invalid ? 'agent-issue' : undefined}
                >
                  <span>
                    {labelFor(nodeId)}
                    {invalid && (
                      <strong className='agent-file-status'>
                        {' '}
                        ·{' '}
                        {access.denied.has(nodeId) || recovery.denied.includes(nodeId)
                          ? zh
                            ? '无权读取'
                            : 'No access'
                          : !project.nodes.some(n => n.id === nodeId)
                            ? zh
                              ? '已删除'
                              : 'Deleted'
                            : zh
                              ? '不可用'
                              : 'Unavailable'}
                      </strong>
                    )}
                  </span>
                  <button type='button' data-testid='repair-reference' onClick={() => setReplace(nodeId)}>
                    {zh ? '重选' : 'Replace'}
                  </button>
                  <button type='button' onClick={() => changeReference(nodeId)}>
                    {zh ? '移除' : 'Remove'}
                  </button>
                  {replace === nodeId &&
                    accessible.nodes.map(n => (
                      <button
                        type='button'
                        key={n.id}
                        data-replacement={n.id}
                        onClick={() => changeReference(nodeId, n.id)}
                      >
                        {n.title} · {n.id.slice(-6)}
                      </button>
                    ))}
                </div>
              );
            })}
            {state.running && queue?.steerable && !attachments.length && (
              <button
                type='button'
                data-testid='agent-route-steer'
                aria-pressed={steer}
                onClick={() => setSteer(value => !value)}
              >
                {steer ? (zh ? '改为排队' : 'Queue instead') : zh ? '引导当前轮次' : 'Steer current turn'}
              </button>
            )}
            {state.running && (!steer || !!attachments.length) && (
              <div>{zh ? '确认后完整排队' : 'Queue after confirmation'}</div>
            )}
          </section>
        )}
        {attachments.length > 0 && (
          <div className='openkino-agent-attachments'>
            {attachments.map((file, index) => (
              <AttachmentCard
                key={file.id}
                card={file}
                identity={fileIdentity(
                  recovery?.originals,
                  file.source?.attachmentId ?? file.replaces,
                  index,
                  !!file.replaces,
                )}
              >
                {recovery && (
                  <label className='agent-replace'>
                    {zh ? '补选' : 'Replace'}
                    <input
                      data-testid='attachment-replace'
                      type='file'
                      onChange={async e => {
                        const selected = e.target.files?.[0];
                        if (!selected) return;
                        const before = revision.current;
                        try {
                          const replacement = await readAttachment(selected);
                          if (!alive.current || revision.current !== before) return;
                          setAttachments(current =>
                            current.map(f =>
                              f.id === file.id
                                ? { ...replacement, replaces: file.source?.attachmentId ?? file.replaces }
                                : f,
                            ),
                          );
                          recordRemoval(file);
                        } catch (error) {
                          if (alive.current) setIssue(draftError(error, zh));
                        }
                      }}
                    />
                  </label>
                )}
                <button
                  data-testid='attachment-remove'
                  type='button'
                  aria-label={copy.remove(file.name)}
                  onClick={() => {
                    setAttachments(current => current.filter(item => item.id !== file.id));
                    recordRemoval(file);
                  }}
                >
                  <X aria-hidden='true' />
                </button>
              </AttachmentCard>
            ))}
          </div>
        )}
        <div className='openkino-agent-composer-footer'>
          <div className='openkino-agent-composer-status'>{statusBar}</div>
          <input
            ref={fileInput}
            type='file'
            multiple
            hidden
            data-testid='agent-attachment-input'
            onChange={event => {
              addFiles([...event.target.files!]);
              event.target.value = '';
            }}
          />
          {styles.length > 0 && (
            <ComposerPicker
              label={copy.style}
              testId='agent-style-picker'
              multiple={false}
              badge={styleId ? displayTitle(styles.find(style => style.id === styleId)!.title) : undefined}
              open={openTool === 'style'}
              onOpenChange={open => setOpenTool(open ? 'style' : undefined)}
              options={styles}
              selected={styleId ? [styleId] : []}
              onToggle={id => {
                setStyleId(id === styleId ? undefined : id);
                setOpenTool(undefined);
              }}
              clearLabel={copy.noStyle}
              onClear={() => {
                setStyleId(undefined);
                setOpenTool(undefined);
              }}
            />
          )}
          <button
            type='button'
            className='openkino-agent-composer-tool'
            data-testid='agent-mention'
            aria-label={desktopMessage(locale, 'agent.composer.mentionCanvas')}
            title={desktopMessage(locale, 'agent.composer.mentionCanvas')}
            onMouseDown={event => event.preventDefault()}
            onClick={() => editor.current?.openMentions()}
          >
            <AtSign aria-hidden='true' />
          </button>
          <Menu.Root modal={false}>
            <Menu.Trigger asChild>
              <button
                type='button'
                className='openkino-agent-composer-tool'
                data-testid='agent-add'
                aria-label={copy.add}
              >
                <Plus aria-hidden='true' />
              </button>
            </Menu.Trigger>
            <Menu.Portal container={menuContainer}>
              <Menu.Content className='openkino-agent-menu' side='top' align='end' sideOffset={6} collisionPadding={8}>
                <Menu.Item
                  className='openkino-agent-menu-item'
                  data-testid='agent-add-mention'
                  onSelect={() => {
                    requestAnimationFrame(() => editor.current?.openMentions());
                  }}
                >
                  <AtSign aria-hidden='true' />
                  <span className='openkino-agent-menu-label-text'>
                    {desktopMessage(locale, 'agent.composer.mentionCanvas')}
                  </span>
                </Menu.Item>
                <Menu.Item
                  className='openkino-agent-menu-item'
                  data-testid='agent-add-file'
                  onSelect={() => fileInput.current!.click()}
                >
                  <Paperclip aria-hidden='true' />
                  <span className='openkino-agent-menu-label-text'>{copy.addFiles}</span>
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          {showStop ? (
            <button
              type='button'
              data-testid='agent-interrupt'
              className='openkino-agent-btn-cancel'
              onClick={() => void actions.cancel()}
            >
              <Square aria-hidden='true' />
              <span className='openkino-agent-sr-only'>{copy.stop}</span>
            </button>
          ) : (
            <button
              type='button'
              data-testid='agent-send'
              className='openkino-agent-btn-send'
              disabled={!canSend}
              onClick={submit}
            >
              <ArrowUp aria-hidden='true' />
              <span className='openkino-agent-sr-only'>{copy.send}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
