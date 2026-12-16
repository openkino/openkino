import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { desktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import type { DesktopMessageId } from "../../../../packages/shared/i18n/locales/desktop.en";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowUp, AtSign, Check, File as FileIcon, Paperclip, Plus, Square, X } from "lucide-react";
import type {
  AgentAttachment,
  AgentChatActions,
  AgentChatState,
  AgentUserReference,
} from "../../../../packages/shared/ipc/agent-chat-contract";
import {
  normalizePromptDocument,
  promptDocumentFromText,
  promptDocumentText,
  type PromptDocument,
  type PromptPart,
} from "../../../../packages/shared/media/prompt-document";
import type { GenerationReference, Project } from "../../../../packages/shared/ipc/types";
import { creativeSkillRegistry } from "../../../../packages/shared/domain/creative-skills";
import { ComposerPicker, displayTitle } from "./ComposerPickers";
import { PromptEditor, type PromptEditorHandle } from "../generation/PromptEditor";
import { canRetryAgentError } from "./AgentMessageList";
import { AgentApprovalSlot, AgentElicitationSlot, AgentPlanCard, AgentQueueStrip } from "./AgentComposerSlots";
import type { AgentPromptQueue } from "./runtime";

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
    role: "reference",
    assetId: node.assetId,
  }));
}

/** A prefilled task carries its nodes as visible, removable @ tokens. */
function handoffDocument(request: AgentComposerRequest, project: Project): PromptDocument {
  const tokens = (request.references ?? []).flatMap((reference): PromptPart[] => {
    const node = project.nodes.find(item => item.id === reference.nodeId);
    if (!node) return [];
    return [
      {
        type: "reference",
        id: crypto.randomUUID(),
        edgeId: reference.nodeId,
        sourceNodeId: reference.nodeId,
        label: node.title,
      },
      { type: "text", text: " " },
    ];
  });
  return normalizePromptDocument({
    version: 1,
    parts: [...tokens, ...(request.text ? [{ type: "text" as const, text: request.text }] : [])],
  });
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
    parts: [...current.parts, ...(needsSpace ? [{ type: "text" as const, text: " " }] : []), ...added.parts],
  });
}

/** Sends that fail together all come back, after whatever the user has typed since. */
function appendDocument(current: PromptDocument, failed: PromptDocument): PromptDocument {
  if (!promptDocumentText(current)) return failed;
  return normalizePromptDocument({
    version: 1,
    parts: [...current.parts, { type: "text", text: "\n" }, ...failed.parts],
  });
}

/** One reference per node, in the order the user mentioned them. */
function documentReferences(document: PromptDocument): AgentUserReference[] {
  const nodeIds = document.parts.flatMap(part => (part.type === "reference" ? [part.sourceNodeId] : []));
  return [...new Set(nodeIds)].map(nodeId => ({ nodeId }));
}

/** Attachment with what the composer needs to show it before sending. */
export type ComposerAttachment = AgentAttachment & { id: string; url: string };

const composerAttachment = (attachment: AgentAttachment): ComposerAttachment => ({
  ...attachment,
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
          mimeType: file.type || "application/octet-stream",
          data: (reader.result as string).split(",")[1] ?? "",
        }),
      );
    reader.readAsDataURL(file);
  });

// File data is far larger than localStorage allows, so attachments survive chat switches but not a restart.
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
  const locale = useDesktopLanguage()?.locale ?? "en";
  const draftKey = `openkino-agent-draft:${project.id}:${state.sessionId}`;
  const historyKey = `openkino-agent-history:${project.id}`;
  const [document, setDocument] = useState(() => {
    const saved = localStorage.getItem(draftKey);
    return saved ? (JSON.parse(saved).document as PromptDocument) : promptDocumentFromText("");
  });
  const [attachments, setAttachments] = useState<ComposerAttachment[]>(() => draftAttachments.get(draftKey) ?? []);
  const [styleId, setStyleId] = useState<string>();
  const [openTool, setOpenTool] = useState<"style">();
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const text = promptDocumentText(document).trim();
  const canSend = text.length > 0 || attachments.length > 0;
  // Text typed during a turn queues behind it, so the slot only stops when there is nothing to send.
  const showStop = state.running && !canSend;
  const editor = useRef<PromptEditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const references = useMemo(() => mentionReferences(project, selection), [project, selection]);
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
  const styles = entries.filter(skill => skill.id.startsWith("openkino-style-"));
  const skills = entries.filter(skill => !skill.id.startsWith("openkino-style-"));

  // PromptEditor owns its contenteditable element and portaled @ menu, and takes no data attributes.
  useLayoutEffect(() => {
    editor.current!.getElement()!.setAttribute("data-testid", "agent-input");
  }, []);

  useEffect(() => {
    if (focusRequest) editor.current!.focus();
  }, [focusRequest]);

  useEffect(() => {
    localStorage.setItem(draftKey, JSON.stringify({ document }));
    draftAttachments.set(draftKey, attachments);
  }, [draftKey, document, attachments]);

  useEffect(() => {
    const root = editor.current!.getElement()!;
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const current = promptDocumentText(editor.current!.getDocument());
      if (!slashOpen && (event.key === "ArrowUp" || event.key === "ArrowDown") && !current.trim()) {
        const history = JSON.parse(localStorage.getItem(historyKey) ?? "[]") as string[];
        if (!history.length) return;
        event.preventDefault();
        const next = Math.max(-1, Math.min(history.length - 1, historyIndex + (event.key === "ArrowUp" ? 1 : -1)));
        setHistoryIndex(next);
        setDocument(promptDocumentFromText(next < 0 ? "" : history[history.length - 1 - next]!));
        return;
      }
      // Only a leading slash is a command; a slash inside a sentence is just text.
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !root.textContent!.trim()) {
        setSlashIndex(0);
        setSlashOpen(true);
      }
    };
    root.addEventListener("keydown", keydown, true);
    return () => root.removeEventListener("keydown", keydown, true);
  }, [historyKey, historyIndex, slashOpen]);

  useEffect(() => {
    if (prefill === undefined) return;
    setDocument(promptDocumentFromText(prefill));
    editor.current!.focus();
  }, [prefill]);

  const addFiles = (files: File[]) =>
    void Promise.all(files.map(readAttachment)).then(added => setAttachments(current => [...current, ...added]));

  // The whole panel is a drop target; a file dropped on the message list must not leave the app.
  useEffect(() => {
    const panel = editor.current!.getElement()!.closest(".openkino-agent-chat")!;
    const over = (event: Event) => {
      if ((event as DragEvent).dataTransfer!.types.includes("Files")) event.preventDefault();
    };
    const drop = (event: Event) => {
      const transfer = (event as DragEvent).dataTransfer!;
      if (!transfer.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      addFiles([...transfer.files]);
    };
    panel.addEventListener("dragover", over);
    panel.addEventListener("drop", drop);
    return () => {
      panel.removeEventListener("dragover", over);
      panel.removeEventListener("drop", drop);
    };
  }, []);

  // Not awaited: a send settles only when its own turn ends, and the composer stays usable meanwhile.
  const send = (
    message: string,
    sent: PromptDocument,
    messageReferences?: AgentUserReference[],
    files: ComposerAttachment[] = [],
  ) => {
    // A failed send the error card can retry stays with the card; one it cannot (sign-in, quota) goes back into the composer.
    const payload = files.length ? files.map(({ name, mimeType, data }) => ({ name, mimeType, data })) : undefined;
    void Promise.resolve(actions.send(message, payload, messageReferences, sent)).catch((error: unknown) => {
      if (canRetryAgentError(error instanceof Error ? error.message : String(error))) return;
      setDocument(current => appendDocument(current, sent));
      setAttachments(current => [...current, ...files]);
    });
  };

  const request = handoff?.request;
  useEffect(() => {
    if (!handoff || !request || !handoff.claim(request.id)) return;
    const sending = request.submit && !state.running;
    if (sending) {
      const handed = handoffDocument(request, project);
      send(request.text, handed, request.references);
    } else if (request.append) {
      setDocument(current => appendHandoffReferences(current, request, project));
      editor.current!.focus();
    } else {
      const handed = handoffDocument(request, project);
      setDocument(handed);
      editor.current!.focus();
    }
    handoff.handled(request.id, sending);
  }, [request?.id]);

  const submit = () => {
    if (!canSend) return;
    const sent = document;
    const files = attachments;
    setDocument(promptDocumentFromText(""));
    setAttachments([]);
    setSlashOpen(false);
    setHistoryIndex(-1);
    const history = JSON.parse(localStorage.getItem(historyKey) ?? "[]") as string[];
    localStorage.setItem(historyKey, JSON.stringify([...history.filter(item => item !== text), text].slice(-50)));
    const context = [styleId && `\n\n[设计风格: ${styleId}]`].filter(Boolean).join("");
    send(text + context, sent, documentReferences(sent), files);
    editor.current!.focus();
  };

  // The menu follows a leading "/query"; a space or a cleared slash ends it.
  // Internal agent helpers (canvas rules, openkino-form reply blocks) are loaded silently by tools rather than surfaced as user / commands.
  const internalSlashSkills = new Set(["openkino-canvas", "openkino-widget-forms"]);
  const slashQuery = slashOpen ? /^\/(\S*)$/.exec(text)?.[1]?.toLowerCase() : undefined;
  const slashItems =
    slashQuery === undefined
      ? []
      : (
          [
            { label: "/image", hint: desktopMessage(locale, "agent.composer.slashImage"), insert: "/image " },
            { label: "/video", hint: desktopMessage(locale, "agent.composer.slashVideo"), insert: "/video " },
            { label: "/edit", hint: desktopMessage(locale, "agent.composer.slashEdit"), insert: "/edit " },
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
          [item.label, item.hint, item.keywords ?? ""].some(value => value.toLowerCase().includes(slashQuery)),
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
    setDocument(current => appendDocument(current, item.draft as PromptDocument));
    setAttachments(current => [...current, ...(item.attachments ?? []).map(composerAttachment)]);
    editor.current!.focus();
  };

  return (
    <div className="openkino-agent-composer">
      {state.plan && state.plan.entries.some(entry => entry.status !== "completed") && (
        <AgentPlanCard plan={state.plan} />
      )}
      {state.elicitation && (
        <AgentElicitationSlot key={state.elicitation.id} elicitation={state.elicitation} actions={actions} />
      )}
      <AgentApprovalSlot state={state} actions={actions} />
      {queue && <AgentQueueStrip queue={queue} onEdit={editQueued} />}
      {state.model === "external-form" && !state.elicitation && (
        <p className="openkino-agent-elicitation-notice">{desktopMessage(locale, "agent.composer.formReturned")}</p>
      )}
      <div className="openkino-agent-composer-surface" hidden={!!state.elicitation || state.model === "external-form"}>
        <PromptEditor
          ref={editor}
          canvasElements
          submitOnEnter
          ariaLabel={copy.agentInput}
          className="openkino-agent-composer-input"
          placeholder={copy.agentPlaceholder}
          value={document}
          project={project}
          references={references}
          menu={
            slashItems.length
              ? {
                  count: slashItems.length,
                  selectedIndex: selectedSlashIndex,
                  onHighlight: setSlashIndex,
                  onSelect: index => chooseSlash(slashItems[index]!.insert),
                  onClose: () => setSlashOpen(false),
                }
              : undefined
          }
          onChange={setDocument}
          onSubmit={submit}
          onPasteFiles={addFiles}
        />
        {slashItems.length > 0 && (
          <div className="openkino-agent-slash-menu" role="menu" data-testid="agent-slash-menu">
            <div className="openkino-agent-menu-label">{copy.agentCommands}</div>
            {slashItems.map((item, index) => (
              <button
                type="button"
                role="menuitem"
                key={item.insert}
                className="openkino-agent-menu-item"
                aria-selected={index === selectedSlashIndex}
                data-highlighted={index === selectedSlashIndex ? "" : undefined}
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
        {attachments.length > 0 && (
          <div className="openkino-agent-attachments">
            {attachments.map(file => (
              <span
                key={file.id}
                className="openkino-agent-attachment"
                data-testid="agent-attachment"
                title={file.name}
              >
                {file.mimeType.startsWith("image/") ? (
                  <img src={resolveMediaUrl(file.url)} alt="" />
                ) : (
                  <FileIcon aria-hidden="true" />
                )}
                <span>{file.name}</span>
                <button
                  type="button"
                  aria-label={copy.remove(file.name)}
                  onClick={() => setAttachments(current => current.filter(item => item.id !== file.id))}
                >
                  <X aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="openkino-agent-composer-footer">
          <div className="openkino-agent-composer-status">{statusBar}</div>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            data-testid="agent-attachment-input"
            onChange={event => {
              addFiles([...event.target.files!]);
              event.target.value = "";
            }}
          />
          {styles.length > 0 && (
            <ComposerPicker
              label={copy.style}
              testId="agent-style-picker"
              multiple={false}
              badge={styleId ? displayTitle(styles.find(style => style.id === styleId)!.title) : undefined}
              open={openTool === "style"}
              onOpenChange={open => setOpenTool(open ? "style" : undefined)}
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
            type="button"
            className="openkino-agent-composer-tool"
            data-testid="agent-mention"
            aria-label={desktopMessage(locale, "agent.composer.mentionCanvas")}
            title={desktopMessage(locale, "agent.composer.mentionCanvas")}
            onMouseDown={event => event.preventDefault()}
            onClick={() => editor.current?.openMentions()}
          >
            <AtSign aria-hidden="true" />
          </button>
          <Menu.Root modal={false}>
            <Menu.Trigger asChild>
              <button
                type="button"
                className="openkino-agent-composer-tool"
                data-testid="agent-add"
                aria-label={copy.add}
              >
                <Plus aria-hidden="true" />
              </button>
            </Menu.Trigger>
            <Menu.Portal container={menuContainer}>
              <Menu.Content className="openkino-agent-menu" side="top" align="end" sideOffset={6} collisionPadding={8}>
                <Menu.Item
                  className="openkino-agent-menu-item"
                  data-testid="agent-add-mention"
                  onSelect={() => {
                    requestAnimationFrame(() => editor.current?.openMentions());
                  }}
                >
                  <AtSign aria-hidden="true" />
                  <span className="openkino-agent-menu-label-text">
                    {desktopMessage(locale, "agent.composer.mentionCanvas")}
                  </span>
                </Menu.Item>
                <Menu.Item
                  className="openkino-agent-menu-item"
                  data-testid="agent-add-file"
                  onSelect={() => fileInput.current!.click()}
                >
                  <Paperclip aria-hidden="true" />
                  <span className="openkino-agent-menu-label-text">{copy.addFiles}</span>
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          {showStop ? (
            <button
              type="button"
              data-testid="agent-interrupt"
              className="openkino-agent-btn-cancel"
              onClick={() => void actions.cancel()}
            >
              <Square aria-hidden="true" />
              <span className="openkino-agent-sr-only">{copy.stop}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="agent-send"
              className="openkino-agent-btn-send"
              disabled={!canSend}
              onClick={submit}
            >
              <ArrowUp aria-hidden="true" />
              <span className="openkino-agent-sr-only">{copy.send}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
