import { memo, useMemo } from "react";
import { MarkdownDocument, MarkdownView } from "./MarkdownView";
import { useDesktopMessage } from "../shared-ui/desktop-language";

function useMarkdownLabels() {
  const t = useDesktopMessage();
  return useMemo(
    () => ({
      deepNesting: t("textDocument.previewDeepNesting"),
      failed: t("textDocument.previewFailed"),
      excerpt: t("textDocument.cardExcerpt"),
      pagination: t("textDocument.previewPagination"),
      previousPage: t("textDocument.previousPage"),
      nextPage: t("textDocument.nextPage"),
      page: (current: number, total: number) => t("textDocument.previewPage", { current, total }),
    }),
    [t],
  );
}

/** The desktop card; see {@link MarkdownView}. */
export const TextMarkdown = memo(function TextMarkdown({ text, compact = false }: { text: string; compact?: boolean }) {
  return <MarkdownView text={text} compact={compact} labels={useMarkdownLabels()} />;
});

/** The desktop document preview; see {@link MarkdownDocument}. */
export function TextDocumentPreview({
  text,
  page,
  onPageChange,
}: {
  text: string;
  page?: number;
  onPageChange?: (page: number) => void;
}) {
  return <MarkdownDocument text={text} page={page} onPageChange={onPageChange} labels={useMarkdownLabels()} />;
}
