import { Film, FolderOpen, Globe, ImagePlus, LoaderCircle } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  MEASURE_CANVAS_HTML,
  WAIT_FOR_CANVAS_HTML_MEDIA,
  animationCardHeight,
  canvasHtmlContent,
  webpageCardHeight,
} from '../../../../packages/shared/domain/canvas-html';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import { PreviewCloseButton } from './PreviewCloseButton';
import { IconButton, Popover } from './ui';
import { Select } from '../shared-ui/Select';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { WebpageShareModal } from './WebpageShareModal';
import './canvas-html.css';

// Last snapshot seen per webpage node, so a card that is parked (off-screen or at placeholder zoom)
// keeps its picture without a live page.
const knownSnapshots = new Map<string, { content: string; url: string }>();

export function CanvasHtmlCard({
  projectId,
  node,
  live = true,
  onHeight,
  onPreviewClose,
}: {
  projectId: string;
  node: CanvasNode;
  /** false: show the last snapshot only and keep no live page. */
  live?: boolean;
  onHeight?: (height: number, content: string, width: number) => void;
  onPreviewClose?: () => void;
}) {
  const t = useDesktopMessage();
  const mount = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();
  const [snapshotUrl, setSnapshotUrl] = useState<string>();
  const [ready, setReady] = useState(false);
  const html = node.html!;
  const sourceKey = useMemo(() => canvasHtmlContent(html), [html]);
  const nodeId = node.id;
  const nodeWidth = useRef(node.width);
  nodeWidth.current = node.width;
  const frame = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number }>();
  const stage = html.animation;
  const fitsStage = Boolean(stage);
  useLayoutEffect(() => {
    if (!fitsStage || !live) return;
    const element = frame.current!;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitsStage, live]);

  const remember = (url: string | undefined) => {
    if (url) knownSnapshots.set(nodeId, { content: sourceKey, url });
    setSnapshotUrl(url);
  };
  const parked = knownSnapshots.get(nodeId);
  const parkedUrl = parked?.content === sourceKey ? parked.url : undefined;

  const onHeightRef = useRef(onHeight);
  onHeightRef.current = onHeight;
  const onPreviewCloseRef = useRef(onPreviewClose);
  onPreviewCloseRef.current = onPreviewClose;
  const hasPreviewClose = Boolean(onPreviewClose);

  const bodyAriaLabel = t('webpageCard.bodyAria');
  const bodyAriaLabelRef = useRef(bodyAriaLabel);
  bodyAriaLabelRef.current = bodyAriaLabel;
  useEffect(() => {
    mount.current?.querySelector('webview')?.setAttribute('aria-label', bodyAriaLabel);
  }, [bodyAriaLabel]);
  useEffect(() => {
    if (!live) return;
    const container = mount.current!;
    const api = window.studio;
    let active = true;
    let id: string | undefined;
    let view: Electron.WebviewTag | undefined;
    let observer: ResizeObserver | undefined;
    const removeEscape = hasPreviewClose
      ? api.onCanvasHtmlPreviewEscape(closed => {
          if (id === closed) onPreviewCloseRef.current?.();
        })
      : undefined;
    const failed = (reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    };
    setError(undefined);
    setSnapshotUrl(parkedUrl);
    setReady(false);
    void api.prepareCanvasHtmlCard({ projectId, nodeId, preview: hasPreviewClose }).then(card => {
      if (!active) return api.releaseCanvasHtmlCard(card.id);
      id = card.id;
      if (card.snapshotUrl) remember(card.snapshotUrl);
      const guest = (view = document.createElement('webview'));
      guest.setAttribute('partition', card.partition);
      guest.setAttribute('aria-label', bodyAriaLabelRef.current);
      guest.tabIndex = hasPreviewClose ? 0 : -1;
      guest.addEventListener('did-fail-load', event => {
        if (event.isMainFrame && event.errorCode !== -3) failed(event.errorDescription);
      });
      const measure = () => {
        const width = nodeWidth.current;
        if (html.animation) {
          onHeightRef.current?.(animationCardHeight(width, html.animation), sourceKey, width);
          void api.snapshotCanvasHtmlCard({ projectId, nodeId, guestId: guest.getWebContentsId() }).then(snapshot => {
            if (active) {
              remember(snapshot.url);
              setReady(true);
            }
          }, failed);
          return;
        }
        void guest.executeJavaScript(MEASURE_CANVAS_HTML).then(async (height: number) => {
          if (!active || !Number.isFinite(height)) return;
          onHeightRef.current?.(webpageCardHeight(height), sourceKey, width);
          await guest.executeJavaScript(WAIT_FOR_CANVAS_HTML_MEDIA).catch(() => {});
          if (!active) return;
          void api.snapshotCanvasHtmlCard({ projectId, nodeId, guestId: guest.getWebContentsId() }).then(snapshot => {
            if (active) {
              remember(snapshot.url);
              setReady(true);
            }
          }, failed);
        }, failed);
      };
      {
        guest.addEventListener('did-stop-loading', () => {
          measure();
          if (!onHeightRef.current || observer) return;
          let width = container.clientWidth;
          observer = new ResizeObserver(() => {
            if (width === container.clientWidth) return;
            width = container.clientWidth;
            measure();
          });
          observer.observe(container);
        });
      }
      guest.src = card.url;
      container.append(guest);
      return undefined;
    }, failed);
    return () => {
      active = false;
      removeEscape?.();
      observer?.disconnect();
      if (view?.isConnected) view.remove();
      if (id) void api.releaseCanvasHtmlCard(id);
    };
  }, [projectId, nodeId, sourceKey, live, hasPreviewClose]);

  if (!live)
    return (
      <div className='webpage-card-content'>
        {parkedUrl && <img className='webpage-card-snapshot' src={parkedUrl} alt='' aria-hidden='true' />}
      </div>
    );
  // An animated page lays out in its declared render viewport; card and preview both scale the whole frame to fit.
  const scale = stage && box ? Math.min(box.width / stage.width, box.height / stage.height) : undefined;
  return (
    <div className='webpage-card-content' ref={frame}>
      <div
        className='webpage-card-viewport'
        data-interactive={Boolean(onPreviewClose) || undefined}
        data-ready={ready || undefined}
        ref={mount}
        data-stage={stage ? '' : undefined}
        style={
          stage
            ? { width: stage.width, height: stage.height, transform: `translate(-50%, -50%) scale(${scale ?? 0})` }
            : undefined
        }
      />
      {snapshotUrl && <img className='webpage-card-snapshot' src={snapshotUrl} alt='' aria-hidden='true' />}
      {error && (
        <div className='text-content' role='alert'>
          {error}
        </div>
      )}
    </div>
  );
}

export type WebpageOutput = { kind: 'image'; assetId: string } | { kind: 'video'; assetId: string; editNodeId: string };

type WebpageOutputActionsProps = {
  project: Project;
  node: CanvasNode;
  notify: (message: string) => void;
  onOutput?: (nodeId: string, output: WebpageOutput) => void;
  capture: () => Promise<{ assetId: string }>;
};

export function WebpageOutputActions({ project, node, notify, onOutput, capture }: WebpageOutputActionsProps) {
  const t = useDesktopMessage();
  const videoPanelId = useId();
  const [videoOpen, setVideoOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [pending, setPending] = useState<'image' | 'video'>();
  const animation = node.html!.animation;
  const edits = animation && videoOpen ? project.nodes.filter(candidate => candidate.edit) : [];
  const target = edits.find(edit => edit.id === targetId) ?? edits[0];
  const convert = async (destination: { kind: 'image' } | { kind: 'video'; edit: CanvasNode }) => {
    setPending(destination.kind);
    try {
      if (destination.kind === 'image') {
        const { assetId } = await capture();
        onOutput?.(node.id, { kind: 'image', assetId });
        notify(t('webpageCard.capturedImage'));
      } else {
        const { assetId, editNodeId } = await window.studio.renderCanvasHtmlVideo({
          projectId: project.id,
          nodeId: node.id,
          editNodeId: destination.edit.id,
        });
        onOutput?.(node.id, { kind: 'video', assetId, editNodeId });
        setVideoOpen(false);
        notify(t('webpageCard.renderedVideo', { title: destination.edit.title }));
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(undefined);
    }
  };
  return (
    <>
      <IconButton
        label={t(pending === 'image' ? 'webpageCard.capturingImage' : 'webpageCard.captureImage')}
        disabled={Boolean(pending)}
        onClick={() => void convert({ kind: 'image' })}
      >
        {pending === 'image' ? <LoaderCircle size={14} className='spin' /> : <ImagePlus size={14} />}
      </IconButton>
      {animation && (
        <div className='relative'>
          <IconButton
            label={t(pending === 'video' ? 'webpageCard.renderingVideo' : 'webpageCard.renderVideo')}
            disabled={Boolean(pending)}
            data-popover-anchor
            aria-expanded={videoOpen}
            aria-controls={videoOpen ? videoPanelId : undefined}
            onClick={() => setVideoOpen(open => !open)}
          >
            {pending === 'video' ? <LoaderCircle size={14} className='spin' /> : <Film size={14} />}
          </IconButton>
          {videoOpen && (
            <Popover
              label={t('webpageCard.videoOutput')}
              className='webpage-video-output'
              onClose={() => setVideoOpen(false)}
            >
              <div id={videoPanelId}>
                {target ? (
                  <>
                    <div className='webpage-video-target'>
                      {edits.length > 1 ? (
                        <label>
                          {t('webpageCard.saveToEditPool')}
                          <Select
                            size='sm'
                            value={target.id}
                            disabled={Boolean(pending)}
                            onChange={setTargetId}
                            options={edits.map(edit => ({ value: edit.id, label: edit.title }))}
                          />
                        </label>
                      ) : (
                        <span>{t('webpageCard.saveToNamedEditPool', { title: target.title })}</span>
                      )}
                      <button
                        type='button'
                        disabled={Boolean(pending)}
                        onClick={() => void convert({ kind: 'video', edit: target })}
                      >
                        {t(pending === 'video' ? 'webpageCard.generatingMp4' : 'webpageCard.generateMp4')}
                      </button>
                    </div>
                    <div className='webpage-video-details'>
                      {t('webpageCard.videoDetails', {
                        duration: animation.durationSeconds,
                        width: animation.width,
                        height: animation.height,
                        fps: animation.fps,
                      })}
                    </div>
                  </>
                ) : (
                  <div className='webpage-video-details'>{t('webpageCard.noEditHint')}</div>
                )}
              </div>
            </Popover>
          )}
        </div>
      )}
      <IconButton label={t('webpageShare.modalTitle')} disabled={Boolean(pending)} onClick={() => setShareOpen(true)}>
        <Globe size={14} />
      </IconButton>
      {shareOpen && (
        <WebpageShareModal
          project={project}
          node={node}
          snapshotUrl={knownSnapshots.get(node.id)?.url}
          notify={notify}
          onClose={() => setShareOpen(false)}
        />
      )}
    </>
  );
}

export function CanvasHtmlPreview({
  project,
  node,
  outputs,
  onOutput,
  notify,
  onClose,
}: {
  project: Project;
  node: CanvasNode;
  outputs: readonly WebpageOutput[];
  onOutput: WebpageOutputActionsProps['onOutput'];
  notify: WebpageOutputActionsProps['notify'];
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const preview = useRef<HTMLElement>(null);
  const [finderOpen, setFinderOpen] = useState(false);
  const revealLabel = t(
    window.studio.platformFeatures.macChrome ? 'webpageCard.revealInFinder' : 'webpageCard.revealInExplorer',
  );
  const reveal = (output: WebpageOutput) => {
    setFinderOpen(false);
    void window.studio
      .revealAssetInFinder({
        projectId: project.id,
        assetId: output.assetId,
        ...(output.kind === 'video' ? { editNodeId: output.editNodeId } : {}),
      })
      .catch(error => notify(error instanceof Error ? error.message : String(error)));
  };
  useEffect(() => {
    const previous = document.activeElement;
    preview.current!.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && document.activeElement === document.body)
        previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <section
      className='text-document-editor webpage-preview'
      role='dialog'
      aria-label={node.title}
      ref={preview}
      tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header>
        <span>{node.title}</span>
        <div className='webpage-preview-actions'>
          {outputs.length > 0 && (
            <div className='relative'>
              <button
                type='button'
                className='preview-close'
                aria-label={revealLabel}
                title={revealLabel}
                data-popover-anchor
                aria-expanded={outputs.length > 1 ? finderOpen : undefined}
                onClick={() => {
                  if (outputs.length === 1) reveal(outputs[0]);
                  else setFinderOpen(open => !open);
                }}
              >
                <FolderOpen size={18} aria-hidden='true' />
              </button>
              {finderOpen && (
                <Popover label={revealLabel} className='webpage-finder-menu' onClose={() => setFinderOpen(false)}>
                  {outputs.map(output => (
                    <button key={output.kind} type='button' role='menuitem' onClick={() => reveal(output)}>
                      {t(output.kind === 'image' ? 'webpageCard.outputImage' : 'webpageCard.outputVideo')}
                    </button>
                  ))}
                </Popover>
              )}
            </div>
          )}
          <PreviewCloseButton label={t('webpageCard.closePreview')} onClick={onClose} />
        </div>
      </header>
      <div
        className='node-toolbar text-node-toolbar webpage-preview-toolbar'
        role='toolbar'
        aria-label={t('canvasUi.webpageToolbar')}
      >
        <WebpageOutputActions
          project={project}
          node={node}
          notify={notify}
          onOutput={onOutput}
          capture={() => {
            const guest = preview.current!.querySelector<Electron.WebviewTag>('webview');
            if (!guest) throw new Error(t('webpageCard.bodyNotLoaded'));
            return window.studio.captureCanvasHtmlCard({
              projectId: project.id,
              nodeId: node.id,
              guestId: guest.getWebContentsId(),
            });
          }}
        />
      </div>
      <CanvasHtmlCard projectId={project.id} node={node} onPreviewClose={onClose} />
    </section>
  );
}
