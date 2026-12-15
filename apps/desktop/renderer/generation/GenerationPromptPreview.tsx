import { useMemo, useState } from "react";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import { generationPromptPreview } from "../../../../packages/shared/models/generation-prompt-preview";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import "../canvas/text-document.css";

const roleMessages = {
  reference: "promptPreview.mediaReference",
  "first-frame": "reference.firstFrame",
  "last-frame": "reference.lastFrame",
} as const;

export function GenerationPromptPreview({ project, node }: { project: Project; node: CanvasNode }) {
  const t = useDesktopMessage();
  const [open, setOpen] = useState(false);
  const preview = useMemo(() => generationPromptPreview(project, node), [project, node]);
  const textSources = preview.sources.filter(source => source.text !== undefined).length;
  // Without linked text the compiled prompt is just the draft above, so stay out of the way.
  if (!textSources && !preview.error) return null;
  return (
    <section className="generation-prompt-preview" aria-label={t("promptPreview.label")}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{t("promptPreview.sources", { count: textSources })}</span>
        {preview.length !== null && <span>{t("promptPreview.length", { count: preview.length })}</span>}
      </button>
      {preview.error && (
        <p role="alert">{preview.errorCopy ? t(preview.errorCopy.id, preview.errorCopy.values) : preview.error}</p>
      )}
      {open && (
        <div className="generation-prompt-details">
          <ol>
            {preview.sources.map(source => (
              <li key={source.edgeId} value={source.position}>
                {source.title} ·{" "}
                {source.text !== undefined
                  ? t("promptPreview.textReference", { position: source.position, count: source.textLength })
                  : t(roleMessages[source.role])}
                {source.text !== undefined && (
                  <details>
                    <summary>{t("promptPreview.sourceText")}</summary>
                    <pre>{source.text}</pre>
                  </details>
                )}
              </li>
            ))}
          </ol>
          <label>
            {t("promptPreview.compiled")}
            <textarea readOnly value={preview.compiledPrompt ?? t("promptPreview.invalidInput")} />
          </label>
          <small>{t("promptPreview.units")}</small>
          <small>{t("promptPreview.hint")}</small>
        </div>
      )}
    </section>
  );
}
