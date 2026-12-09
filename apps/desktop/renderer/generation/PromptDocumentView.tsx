import { Fragment } from "react";
import type { GenerationReference } from "../../../../packages/shared/ipc/types";
import {
  promptDocumentText,
  resolvePromptReferences,
  type PromptDocument,
  type PromptMentionResolution,
} from "../../../../packages/shared/media/prompt-document";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import "./prompt-document-view.css";

/** Read-only request meaning. Deliberately accepts no project, asset map or URL:
 * History can only use its frozen snapshot, never a currently replaced input.
 * No thumbnail fetch or provider request is caused by reading this component.
 */
export function PromptDocumentView({
  prompt,
  document,
  references,
  label,
  mappingLabel,
  showMapping = true,
  as = "p",
  emptyText,
}: {
  prompt: string;
  document?: PromptDocument;
  references?: readonly GenerationReference[];
  label: string;
  mappingLabel?: string;
  showMapping?: boolean;
  as?: "p" | "pre";
  emptyText?: string;
}) {
  const t = useDesktopMessage();
  let valid = document;
  let mentions: PromptMentionResolution[] = [];
  let invalid = false;
  if (document) {
    try {
      if (promptDocumentText(document) !== prompt)
        throw new Error("Prompt projection mismatch");
      mentions = resolvePromptReferences(document, references ?? []);
    } catch {
      valid = undefined;
      invalid = true;
    }
  }
  const byPart = new Map(mentions.map((mention) => [mention.partId, mention]));
  const roles = {
    reference: "promptDocument.reference",
    "first-frame": "reference.first",
    "last-frame": "reference.last",
  } as const;
  const detail = (mention: PromptMentionResolution) => {
    if (mention.status === "unresolved") return t("promptDocument.unresolved", { reason: t(mention.issue) });
    const { reference, position } = mention;
    return t("promptDocument.resolved", {
      position,
      role: t(roles[reference.role]),
      source: t("promptDocument.source", { id: reference.sourceNodeId }),
      input: reference.assetId ? t("promptDocument.asset", { id: reference.assetId })
        : t(reference.text !== undefined ? "promptDocument.snapshot" : "promptDocument.upstream"),
    });
  };
  const Element = as;
  return (
    <>
      <Element
        className="prompt-document-view"
        aria-label={label}
        tabIndex={as === "pre" ? 0 : undefined}
      >
        {valid && valid.parts.length
          ? valid.parts.map((part, index) => {
              if (part.type === "text")
                return <Fragment key={`text:${index}`}>{part.text}</Fragment>;
              const mention = byPart.get(part.id)!;
              return (
                <span
                  key={`mention:${part.id}`}
                  className="prompt-document-reference"
                  data-prompt-mention={part.id}
                  data-reference-status={mention.status}
                  data-input-position={
                    mention.status === "resolved" ? mention.position : undefined
                  }
                  title={detail(mention)}
                  aria-label={t("promptDocument.chipAria", { label: part.label || t("promptDocument.unnamed"), detail: detail(mention) })}
                >
                  <span
                    aria-hidden="true"
                    className="prompt-document-reference-number"
                  >
                    @{mention.status === "resolved" ? mention.position : "!"}
                  </span>
                  <span>{part.label || t("promptDocument.unnamed")}</span>
                </span>
              );
            })
          : prompt || (emptyText ?? t("promptDocument.empty"))}
      </Element>
      {invalid && (
        <span className="prompt-document-warning" role="status">
          {t("promptDocument.invalid")}
        </span>
      )}
      {showMapping && mentions.length > 0 && (
        <ol className="prompt-document-mapping" aria-label={mappingLabel ?? t("promptDocument.mapping")}>
          {mentions.map((mention) => (
            <li key={mention.partId} data-reference-status={mention.status}>
              <span>{mention.label || t("promptDocument.unnamed")}</span>
              <span>{detail(mention)}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
