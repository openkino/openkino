import { Component, memo, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { markdownPreviewEnd } from '../../../../packages/shared/media/markdown-source';

export interface MarkdownViewLabels {
  deepNesting: string;
  failed: string;
  excerpt: string;
}

class MarkdownBoundary extends Component<{ text: string; notice: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      <>
        <p>{this.props.notice}</p>
        <pre>{this.props.text}</pre>
      </>
    ) : (
      this.props.children
    );
  }
}
const MarkdownContent = memo(function MarkdownContent({ text, labels }: { text: string; labels: MarkdownViewLabels }) {
  // Extremely deep blockquotes are legal Markdown but unsuitable for a card DOM.
  if (/(?:^|\n)[ \t]*(?:>[ \t]*){64}/.test(text))
    return (
      <>
        <p>{labels.deepNesting}</p>
        <pre>{text}</pre>
      </>
    );
  return (
    <MarkdownBoundary key={text} text={text} notice={labels.failed}>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        disallowedElements={['img', 'iframe', 'video', 'audio', 'script', 'style']}
        components={{
          a: ({ children }) => <span className='text-document-link'>{children}</span>,
          table: ({ children }) => (
            <div className='text-markdown-table'>
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </MarkdownBoundary>
  );
});

/** No HTML, images, embedded media or automatic external navigation. Code is inert.
 * Cards parse a bounded excerpt. Shared by the desktop card and the shared canvas, which bring their own labels. */
export const MarkdownView = memo(function MarkdownView({
  text,
  compact = false,
  labels,
}: {
  text: string;
  compact?: boolean;
  labels: MarkdownViewLabels;
}) {
  const excerpt = compact ? text.slice(0, markdownPreviewEnd(text, 0, 12_000, 80)) : text;
  return (
    <div className='text-markdown' data-markdown-preview='true'>
      <MarkdownContent text={excerpt} labels={labels} />
      {excerpt.length < text.length && <p className='text-preview-excerpt'>{labels.excerpt}</p>}
    </div>
  );
});

export interface MarkdownDocumentLabels extends MarkdownViewLabels {
  pagination: string;
  previousPage: string;
  nextPage: string;
  page: (current: number, total: number) => string;
}

/** The opened document. Pagination bounds parser/DOM work without truncating the stored document. */
export function MarkdownDocument({
  text,
  page: selectedPage,
  onPageChange,
  labels,
}: {
  text: string;
  page?: number;
  onPageChange?: (page: number) => void;
  labels: MarkdownDocumentLabels;
}) {
  const [localPage, setLocalPage] = useState(0);
  const page = selectedPage ?? localPage,
    setPage = onPageChange ?? setLocalPage;
  const pages = useMemo(() => {
    const boundaries = [0];
    let offset = 0;
    while (offset < text.length) {
      const end = markdownPreviewEnd(text, offset, 24_000, 200);
      boundaries.push(end);
      offset = end;
    }
    return boundaries.length === 1 ? [0, 0] : boundaries;
  }, [text]);
  const current = Math.min(page, pages.length - 2);
  return (
    <>
      {pages.length > 2 && (
        <nav className='text-preview-pages' aria-label={labels.pagination}>
          <button disabled={current === 0} onClick={() => setPage(current - 1)}>
            {labels.previousPage}
          </button>
          <span>{labels.page(current + 1, pages.length - 1)}</span>
          <button disabled={current === pages.length - 2} onClick={() => setPage(current + 1)}>
            {labels.nextPage}
          </button>
        </nav>
      )}
      <MarkdownView text={text.slice(pages[current], pages[current + 1])} labels={labels} />
    </>
  );
}
