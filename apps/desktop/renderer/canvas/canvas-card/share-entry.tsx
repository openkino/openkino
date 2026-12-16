import { useLayoutEffect, useRef, type CSSProperties, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ReadonlyCard, ReadonlyWebpage } from './ReadonlyCard';
import { mountReadonlyCanvas } from '../readonly-canvas/ReadonlyCanvas';
import { MarkdownDocument } from '../MarkdownView';
import { PreviewCloseButton } from '../PreviewCloseButton';
import { textAppearance, TEXT_FONT_SIZES, TEXT_THEMES } from '../../../../../packages/shared/media/text-appearance';
import { shareCardLabels, type ShareLocale } from './parts';
import type { ShareManifestNode } from '../../../../../packages/shared/domain/share-manifest';
import type { ReadonlyCardNode, ReadonlyCardOptions } from './types';
const roots = new WeakMap<Element, Root>();

function renderInto(container: Element, element: ReactElement) {
  let root = roots.get(container);
  if (!root) {
    root = createRoot(container);
    roots.set(container, root);
  }
  root.render(element);
}

function renderCard(container: Element, node: ReadonlyCardNode, opts?: ReadonlyCardOptions) {
  renderInto(container, <ReadonlyCard node={node} opts={opts} />);
}

function unmount(container: Element) {
  const root = roots.get(container);
  root?.unmount();
  roots.delete(container);
}

type NodeViewOptions = {
  htmlUrl: (bundle: string) => string;
  locale: ShareLocale;
  actions: Element;
  onClose: () => void;
};

/** Hosts the share page's own controls (comments, download) inside the desktop layout. */
function ActionSlot({ actions, className }: { actions: Element; className?: string }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    slot.current!.append(actions);
  }, [actions]);
  return <div ref={slot} className={className} />;
}

/** The opened node, laid out as the desktop opens it: the webpage preview (src/CanvasHtmlCard.tsx CanvasHtmlPreview)
 * or the text document (src/Node.tsx), read-only. */
function NodeView({ node, opts }: { node: ShareManifestNode; opts: NodeViewOptions }) {
  const labels = shareCardLabels[opts.locale];
  const title = node.title || labels.node(labels.kinds[node.kind as keyof typeof labels.kinds] ?? node.kind);
  if (node.html)
    return (
      <section className='text-document-editor webpage-preview' role='dialog' aria-label={title}>
        <header>
          <span>{title}</span>
          <div className='webpage-preview-actions'>
            <ActionSlot actions={opts.actions} className='webpage-preview-actions' />
            <PreviewCloseButton label={labels.close} onClick={opts.onClose} />
          </div>
        </header>
        <ReadonlyWebpage url={opts.htmlUrl(node.html.bundle)} title={labels.webpageBody} interactive />
      </section>
    );
  const appearance = textAppearance(node);
  const text = node.text ?? '';
  return (
    <section
      className='text-document-editor'
      role='dialog'
      aria-label={title}
      style={
        {
          '--text-document-bg': TEXT_THEMES[appearance.theme].background,
          '--text-document-font-size': `${TEXT_FONT_SIZES[appearance.fontSize]}px`,
        } as CSSProperties
      }
    >
      <PreviewCloseButton label={labels.close} onClick={opts.onClose} />
      <div className='text-document-toolbar'>
        <span>{title}</span>
        <ActionSlot actions={opts.actions} className='webpage-preview-actions' />
      </div>
      {node.textFormat === 'markdown' ? (
        <div className='text-document-preview' role='region' tabIndex={0}>
          <MarkdownDocument text={text} labels={labels.markdown} />
        </div>
      ) : (
        <textarea aria-label={labels.textBody} value={text} readOnly spellCheck={false} />
      )}
    </section>
  );
}

/** Renders a webpage or text node's opened view; returns false for other kinds, which the share page shows itself. */
function renderNodeView(container: Element, node: ShareManifestNode, opts: NodeViewOptions) {
  if (!node.html && node.kind !== 'text') return false;
  renderInto(container, <NodeView node={node} opts={opts} />);
  return true;
}

const api = { renderCard, unmount };
if (typeof window !== 'undefined')
  (window as typeof window & { OpenKinoCanvasCard?: typeof api }).OpenKinoCanvasCard = api;
export { renderCard, unmount, renderNodeView };
export { mountReadonlyCanvas };
if (typeof window !== 'undefined')
  (
    window as typeof window & {
      OpenKinoCanvas?: {
        mount: typeof mountReadonlyCanvas;
        renderNodeView: typeof renderNodeView;
        unmount: typeof unmount;
      };
    }
  ).OpenKinoCanvas = { mount: mountReadonlyCanvas, renderNodeView, unmount };
