import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, ChevronLeft, ChevronRight, LoaderCircle, X } from "lucide-react";
import type {
  AgentChatActions,
  AgentElicitation,
  AgentElicitationAnswer,
  AgentElicitationField,
  AgentElicitationValue,
  AgentFormOption,
} from "../../../../packages/shared/ipc/agent-chat-contract";
import { replyFormExtensions } from "../../../../packages/shared/ipc/agent-reply-form";
import { pickWebFilePaths } from "../canvas/web-file-picker";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { DesktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";

type Kind = "single" | "multi" | "text" | "number" | "boolean" | "preview" | "files";
interface Option extends AgentFormOption {
  description?: string;
}
interface Question {
  key: string;
  kind: Kind;
  heading: string;
  label?: string;
  options: Option[];
  required: boolean;
  /** The paired free-text field (`_custom` for Claude, `_note` for Codex). */
  otherKey?: string;
  /** Codex isOther: the option const that stands for "something else"; it is the "other" input row, not a button. */
  otherValue?: string;
  secret: boolean;
  integer: boolean;
  min?: number;
  max?: number;
  multiple: boolean;
}
interface CodexMeta {
  isOther?: boolean;
  isSecret?: boolean;
  role?: string;
}
const codexMeta = (field: AgentElicitationField) => (field._meta?.codex ?? {}) as CodexMeta;

const OTHER = "\u0000other";
/** Codex's escape-hatch options; the paired note field is what the user actually fills in. */
const CODEX_OTHER_VALUES = ["Other", "None of the above"];
const CODEX_WORKING_NOTICE = "Codex keeps working while you answer. An answer sent after it finishes is not delivered.";

const optionsOf = (field: AgentElicitationField): Option[] => {
  if (field.type === "preview" || field.type === "files") return field.options;
  if (field.type === "string")
    return (
      field.oneOf?.map(o => ({ value: o.const, label: o.title ?? o.const, description: o.description })) ??
      field.enum?.map(v => ({ value: v, label: v })) ??
      []
    );
  if (field.type === "array")
    return (
      field.items.anyOf?.map(o => ({ value: o.const, label: o.title ?? o.const, description: o.description })) ??
      field.items.enum?.map(v => ({ value: v, label: v })) ??
      []
    );
  if (field.type === "boolean")
    return [
      { value: "true", label: "true" },
      { value: "false", label: "false" },
    ];
  return [];
};

const kindOf = (field: AgentElicitationField): Kind => {
  if (field.type === "preview" || field.type === "files") return field.type;
  if (field.type === "array") return "multi";
  if (field.type === "boolean") return "boolean";
  if (field.type === "number" || field.type === "integer") return "number";
  return optionsOf(field).length ? "single" : "text";
};

/** `question_<n>` + `question_<n>_custom` (Claude) or `<id>` + `<id>_note` (Codex) is one question (options + "other" input); every other field stands alone. */
export function toQuestions(elicitation: AgentElicitation): Question[] {
  const { properties, required = [] } = elicitation.requestedSchema;
  const questions: Question[] = [];
  for (const [key, field] of Object.entries(properties)) {
    const previous = questions.at(-1);
    if (
      previous &&
      previous.kind !== "preview" &&
      previous.kind !== "files" &&
      !previous.otherKey &&
      field.type === "string" &&
      (codexMeta(field).role === "user_note" || key === `${previous.key}_custom` || key === `${previous.key}_note`)
    ) {
      previous.otherKey = key;
      previous.secret ||= !!codexMeta(field).isSecret;
      continue;
    }
    const options = optionsOf(field);
    const otherValue =
      field.type === "preview" || field.type === "files"
        ? undefined
        : options.find(o => CODEX_OTHER_VALUES.includes(o.value))?.value;
    questions.push({
      key,
      kind: kindOf(field),
      heading: field.description ?? field.title ?? key,
      label: field.description ? field.title : undefined,
      options: options.filter(o => o.value !== otherValue),
      otherValue,
      required: required.includes(key),
      secret: !!codexMeta(field).isSecret,
      integer: field.type === "integer",
      multiple: field.type === "preview" || field.type === "files" ? field.multiple : field.type === "array",
      min: field.type === "number" || field.type === "integer" ? field.minimum : undefined,
      max: field.type === "number" || field.type === "integer" ? field.maximum : undefined,
    });
  }
  // Without a note field there is nowhere to type, so the escape-hatch option stays a plain option.
  for (const q of questions) {
    if (q.otherValue && !q.otherKey) {
      const field = properties[q.key]!;
      q.options = optionsOf(field);
      q.otherValue = undefined;
    }
  }
  // A lone question is asked by `message`; with several, `message` is adapter boilerplate and each field carries its own question text.
  if (questions.length === 1 && elicitation.message !== CODEX_WORKING_NOTICE) {
    const [only] = questions;
    only!.label = only!.label ?? (only!.heading === elicitation.message ? undefined : only!.heading);
    only!.heading = elicitation.message;
  }
  return questions;
}

/** The user's text for a question, trimmed: the one value both `required` and the reply are judged on. */
const textOf = (others: Record<string, string>, q: Question) => others[q.key]?.trim() ?? "";

const numberError = (q: Question, text: string): DesktopMessage | undefined => {
  if (q.kind !== "number" || !text) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value)) return { id: "agentForm.number" };
  if (q.integer && !Number.isInteger(value)) return { id: "agentForm.integer" };
  if (q.min !== undefined && value < q.min) return { id: "agentForm.minimum", values: { limit: q.min } };
  if (q.max !== undefined && value > q.max) return { id: "agentForm.maximum", values: { limit: q.max } };
  return undefined;
};

export function AgentElicitationSlot({
  elicitation,
  actions,
}: {
  elicitation: AgentElicitation;
  actions: AgentChatActions;
}) {
  const t = useDesktopMessage();
  const questions = toQuestions(elicitation);
  const [index, setIndex] = useState(0);
  const [focused, setFocused] = useState(0);
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [others, setOthers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [localFiles, setLocalFiles] = useState<Record<string, AgentFormOption[]>>({});
  const [pickingFiles, setPickingFiles] = useState(false);
  const [fileError, setFileError] = useState<{ field: string; message: string }>();
  const [canvasOpen, setCanvasOpen] = useState(false);
  // Refs hold the latest answers so several clicks in one tick all land; state only drives rendering.
  const selRef = useRef(selections);
  const othRef = useRef(others);
  const commit = (sel: Record<string, string[]>, oth: Record<string, string>) => {
    selRef.current = sel;
    othRef.current = oth;
    setSelections(sel);
    setOthers(oth);
  };
  const container = useRef<HTMLElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);

  const question = questions[index]!;
  const selected = selections[question.key] ?? [];
  const multi = question.multiple;
  const files = question.kind === "files";
  const hasOtherRow =
    !files && question.kind !== "preview" && (question.options.length === 0 || question.otherKey !== undefined);
  const totalRows = question.options.length + (hasOtherRow ? 1 : 0);
  const last = index === questions.length - 1;
  const otherText = others[question.key] ?? "";
  const error = numberError(question, textOf(others, question));

  const answered = (q: Question, sel = selRef.current, oth = othRef.current) =>
    (sel[q.key] ?? []).some(v => v !== OTHER) || !!textOf(oth, q);
  const valid = (q: Question, sel = selRef.current, oth = othRef.current) =>
    !numberError(q, textOf(oth, q)) && (!q.required || answered(q, sel, oth));
  const canSubmit = questions.every(q => valid(q));

  const respond = (answer: AgentElicitationAnswer) => {
    if (submitting) return;
    setSubmitting(true);
    void Promise.resolve(actions.respondToElicitation!(elicitation.id, answer)).finally(() => setSubmitting(false));
  };
  const decline = () => respond({ action: "decline" });
  const cancel = () => respond({ action: "cancel" });

  const submit = (sel: Record<string, string[]>, oth: Record<string, string>) => {
    const content: Record<string, AgentElicitationValue> = {};
    for (const q of questions) {
      const picked = (sel[q.key] ?? []).filter(v => v !== OTHER);
      const text = textOf(oth, q);
      if (q.kind === "text") {
        if (text) content[q.key] = text;
        continue;
      }
      if (q.kind === "number") {
        if (text) content[q.key] = Number(text);
        continue;
      }
      if (text && q.otherValue) picked.push(q.otherValue);
      if (q.multiple || q.kind === "files") {
        if (picked.length) content[q.key] = picked;
      } else if (picked[0] !== undefined) content[q.key] = q.kind === "boolean" ? picked[0] === "true" : picked[0];
      if (text && q.otherKey) content[q.otherKey] = text;
    }
    respond({ action: "accept", content });
  };

  const advance = (sel = selRef.current, oth = othRef.current) => {
    if (!valid(question, sel, oth)) return;
    if (!last) {
      setIndex(i => i + 1);
      return;
    }
    if (questions.every(q => valid(q, sel, oth))) submit(sel, oth);
  };

  const toggle = (value: string) => {
    if (submitting) return;
    const current = selRef.current[question.key] ?? [];
    const next = {
      ...selRef.current,
      [question.key]: multi
        ? current.includes(value)
          ? current.filter(v => v !== value)
          : [...current, value]
        : current[0] === value
          ? []
          : [value],
    };
    const nextOthers = multi ? othRef.current : { ...othRef.current, [question.key]: "" };
    commit(next, nextOthers);
    if (!multi && !files && next[question.key]!.length) advance(next, nextOthers);
  };

  const pickFiles = async () => {
    setPickingFiles(true);
    setFileError(undefined);
    try {
      const field = elicitation.requestedSchema.properties[question.key]!;
      if (field.type !== "files") throw new Error(t("agentForm.noFiles"));
      const uploadedPaths = globalThis.__OPENKINO_MEDIA_BASE__
        ? await pickWebFilePaths(file => window.studio.getPathForFile(file), {
            multiple: field.multiple,
            accept: replyFormExtensions(field.accept).join(","),
          })
        : undefined;
      if (uploadedPaths?.length === 0) return;
      const picked = await actions.pickElicitationFiles!(elicitation.id, question.key, uploadedPaths);
      if (!picked.length) return;
      setLocalFiles(current => ({ ...current, [question.key]: [...(current[question.key] ?? []), ...picked] }));
      const values = multi
        ? [...new Set([...(selRef.current[question.key] ?? []), ...picked.map(option => option.value)])]
        : [picked[0]!.value];
      commit({ ...selRef.current, [question.key]: values }, othRef.current);
    } catch (error) {
      setFileError({ field: question.key, message: error instanceof Error ? error.message : String(error) });
    } finally {
      setPickingFiles(false);
    }
  };

  const setOther = (value: string) => {
    const rest = (selRef.current[question.key] ?? []).filter(v => v !== OTHER);
    const picked = question.options.length === 0 ? rest : value.trim() ? (multi ? [...rest, OTHER] : [OTHER]) : rest;
    commit({ ...selRef.current, [question.key]: picked }, { ...othRef.current, [question.key]: value });
  };

  const focusRow = (row: number) => {
    setFocused(row);
    if (row === question.options.length && hasOtherRow) otherInput.current!.focus();
  };

  useEffect(() => {
    setFocused(0);
    setCanvasOpen(false);
    container.current!.focus();
  }, [index]);
  useEffect(() => {
    if (hasOtherRow && question.options.length === 0) otherInput.current!.focus();
  }, [index]);
  useEffect(() => {
    container.current!.focus();
  }, []);

  // Only while the form itself holds focus; the "other" input keeps native editing and has its own handler.
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (
      event.nativeEvent.isComposing ||
      submitting ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.target === otherInput.current
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (files) return;
    const number = Number(event.key);
    if (Number.isInteger(number) && number >= 1 && number <= totalRows) {
      event.preventDefault();
      if (number - 1 < question.options.length) {
        setFocused(number - 1);
        toggle(question.options[number - 1]!.value);
      } else focusRow(number - 1);
      return;
    }
    if (![" ", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter"].includes(event.key)) return;
    if (event.target instanceof HTMLButtonElement && (event.key === " " || event.key === "Enter")) return;
    event.preventDefault();
    if (event.key === "ArrowDown") focusRow(Math.min(focused + 1, totalRows - 1));
    else if (event.key === "ArrowUp") focusRow(Math.max(focused - 1, 0));
    else if (event.key === "ArrowRight") setIndex(i => Math.min(i + 1, questions.length - 1));
    else if (event.key === "ArrowLeft") setIndex(i => Math.max(i - 1, 0));
    else if (event.key === " ") {
      if (focused < question.options.length) toggle(question.options[focused]!.value);
    } else if (multi || question.options.length === 0) {
      if (answered(question)) advance();
    } else if (focused < question.options.length) toggle(question.options[focused]!.value);
  };

  const needsButton = files || multi || question.options.length === 0 || last;
  return (
    <section
      ref={container}
      tabIndex={-1}
      className="openkino-agent-elicitation"
      data-testid="agent-elicitation"
      aria-label={question.heading}
      onKeyDown={onKeyDown}
    >
      <div className="openkino-agent-elicitation-head">
        <div className="openkino-agent-elicitation-title">
          {question.label && <small className="openkino-agent-elicitation-label-tag">{question.label}</small>}
          {question.heading}
        </div>
        {questions.length > 1 && (
          <>
            <button
              type="button"
              className="openkino-agent-elicitation-icon"
              aria-label={t("agentForm.previous")}
              disabled={index === 0}
              onMouseDown={e => e.preventDefault()}
              onClick={() => setIndex(i => i - 1)}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <span className="openkino-agent-elicitation-pager">
              {index + 1}/{questions.length}
            </span>
            <button
              type="button"
              className="openkino-agent-elicitation-icon"
              aria-label={t("agentForm.next")}
              disabled={last}
              onMouseDown={e => e.preventDefault()}
              onClick={() => setIndex(i => i + 1)}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </>
        )}
        <button
          type="button"
          className="openkino-agent-elicitation-icon"
          aria-label={t("agentForm.cancel")}
          onMouseDown={e => e.preventDefault()}
          onClick={cancel}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      {elicitation.message === CODEX_WORKING_NOTICE && (
        <div className="openkino-agent-elicitation-notice">{t("agentForm.codexWorking")}</div>
      )}
      {files && (
        <div className="openkino-agent-elicitation-file-tools">
          <button
            type="button"
            disabled={submitting || pickingFiles}
            onClick={() => {
              void pickFiles();
            }}
          >
            {t("agentForm.localFiles")}
          </button>
          {fileError?.field === question.key && <p role="alert">{fileError.message}</p>}
          <button
            type="button"
            disabled={submitting}
            aria-expanded={canvasOpen}
            onClick={() => setCanvasOpen(open => !open)}
          >
            {t("agentForm.pickCanvas")}
          </button>
        </div>
      )}
      <div
        className={`openkino-agent-elicitation-rows${question.kind === "preview" ? " openkino-agent-elicitation-previews" : ""}`}
        role="group"
        aria-label={t(files ? "agentForm.canvasMedia" : "agentForm.options")}
      >
        {(!files || canvasOpen) &&
          question.options.map((option, i) => {
            const isSelected = selected.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                className="openkino-agent-elicitation-row"
                aria-pressed={isSelected}
                disabled={submitting}
                data-testid={`agent-form-option-${option.value}`}
                data-selected={isSelected}
                data-focused={focused === i}
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  setFocused(i);
                  toggle(option.value);
                }}
              >
                {multi && (
                  <span className="openkino-agent-elicitation-check" data-checked={isSelected}>
                    {isSelected && <Check aria-hidden="true" />}
                  </span>
                )}
                {option.thumbnail && (
                  <img className="openkino-agent-elicitation-thumbnail" src={option.thumbnail} alt="" />
                )}
                <span className="openkino-agent-elicitation-label">
                  <span>
                    {question.kind === "boolean"
                      ? t(option.value === "true" ? "agentForm.yes" : "agentForm.no")
                      : option.label}
                    {/\(Recommended\)\s*$/i.test(option.label) && (
                      <em className="openkino-agent-elicitation-badge">{t("agentForm.recommended")}</em>
                    )}
                    {!multi && isSelected && <Check className="openkino-agent-elicitation-mark" aria-hidden="true" />}
                  </span>
                  {option.description && <small>{option.description}</small>}
                </span>
                <span className="openkino-agent-elicitation-index">{i + 1}</span>
              </button>
            );
          })}
        {hasOtherRow && (
          <div
            className="openkino-agent-elicitation-row"
            data-focused={focused === question.options.length}
            onClick={() => otherInput.current!.focus()}
          >
            {multi && (
              <span className="openkino-agent-elicitation-check" data-checked={selected.includes(OTHER)}>
                {selected.includes(OTHER) && <Check aria-hidden="true" />}
              </span>
            )}
            <input
              ref={otherInput}
              className="openkino-agent-elicitation-input"
              type={question.secret ? "password" : question.kind === "number" ? "number" : "text"}
              step={question.kind === "number" ? (question.integer ? 1 : "any") : undefined}
              min={question.min}
              max={question.max}
              disabled={submitting}
              aria-invalid={!!error}
              placeholder={t(question.options.length ? "agentForm.other" : "agentForm.answer")}
              value={otherText}
              onChange={event => setOther(event.target.value)}
              onFocus={() => setFocused(question.options.length)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") {
                  event.preventDefault();
                  cancel();
                } else if (event.key === "ArrowUp" && question.options.length) {
                  event.preventDefault();
                  setFocused(question.options.length - 1);
                  container.current!.focus();
                } else if (event.key === "ArrowDown") event.preventDefault();
                else if (event.key === "Enter" && otherText.trim()) {
                  event.preventDefault();
                  advance();
                }
              }}
            />
            <span className="openkino-agent-elicitation-index">{question.options.length + 1}</span>
          </div>
        )}
      </div>
      {files && (
        <ul className="openkino-agent-elicitation-files" aria-label={t("agentForm.selectedFiles")}>
          {selected.map(value => {
            const option = [...question.options, ...(localFiles[question.key] ?? [])].find(
              item => item.value === value,
            )!;
            return (
              <li key={value}>
                {option.thumbnail && (
                  <img className="openkino-agent-elicitation-thumbnail" src={option.thumbnail} alt="" />
                )}
                <span>{option.label}</span>
                <button
                  type="button"
                  disabled={submitting}
                  aria-label={t("agentForm.removeFile", { name: option.label })}
                  onClick={() =>
                    commit(
                      { ...selRef.current, [question.key]: selected.filter(item => item !== value) },
                      othRef.current,
                    )
                  }
                >
                  <X aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <div className="openkino-agent-elicitation-error" role="alert">
          {t(error.id, error.values)}
        </div>
      )}
      <div className="openkino-agent-elicitation-actions">
        <span className="openkino-agent-elicitation-hint">
          {t(files ? "agentForm.fileHint" : "agentForm.answerHint")}
        </span>
        <button
          type="button"
          className="openkino-agent-elicitation-skip"
          disabled={submitting}
          onMouseDown={e => e.preventDefault()}
          onClick={decline}
        >
          {t("agentForm.skip")}
        </button>
        {needsButton && (
          <button
            type="button"
            className="openkino-agent-elicitation-submit"
            data-testid="agent-elicitation-submit"
            disabled={submitting || !valid(question) || (last && !canSubmit)}
            onMouseDown={e => e.preventDefault()}
            onClick={() => advance()}
          >
            {submitting ? (
              <LoaderCircle className="openkino-agent-elicitation-spin" aria-hidden="true" />
            ) : (
              t(last ? "agentForm.submit" : "agentForm.next")
            )}
          </button>
        )}
      </div>
    </section>
  );
}
