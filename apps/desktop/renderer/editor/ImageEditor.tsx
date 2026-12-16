import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { AnnotationImageViewport } from '../canvas/ImageViewport';
import { Select } from '../shared-ui/Select';
import {
  ArrowUp,
  Check,
  ChevronDown,
  Crop,
  Expand,
  Grid2X2,
  ImageUpscale,
  LoaderCircle,
  Maximize2,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { createNode, defaultConfig } from '../../../../packages/shared/domain/domain';
import { MOCK_PROVIDER_ENABLED, mockProviderIssue } from '../../../../packages/shared/models/mock-provider';
import { imageNodeFit } from '../../../../packages/shared/media/image-node-fit';
import { placeMediaGroup } from '../../../../packages/shared/media/media-placement';
import type { CanvasNode, Command, MediaAsset, Project, Viewport } from '../../../../packages/shared/ipc/types';
import type { Dispatch } from '../App';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopMessageId } from '../../../../packages/shared/i18n/locales/desktop.en';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { registerProjectDraft } from '../canvas/draft-registry';
import { useAnnotationRecovery } from '../generation/useAnnotationRecovery';
import { useAnnotationSave } from '../generation/useAnnotationSave';
import type { AnnotationSaveResult } from '../../../../packages/shared/media/image-annotation-save';
import { annotationMarksSignature } from '../../../../packages/shared/media/image-annotation-draft';
import { IconButton, Popover, uid } from '../canvas/ui';
import './image-editor.css';
import { ImageDoodle } from '../canvas/ImageDoodle';
import type { DoodleMark } from '../../../../packages/shared/media/image-doodle';
import { doodleMarksSchema } from '../../../../packages/shared/media/image-doodle';
import { unavailableImageOperations } from '../../../../packages/shared/media/image-editing';
import { ImageCutoutEditor } from '../canvas/ImageCutoutEditor';
import { ImageEnhanceEditor } from '../canvas/ImageEnhanceEditor';

interface Props {
  project: Project;
  node: CanvasNode;
  operation: string;
  onClose: () => void;
  dispatch: Dispatch;
  notify: (message: string | DesktopMessage) => void;
  canvasElement?: HTMLElement | null;
  onViewport?: (viewport: Viewport) => void;
  onCreated?: (ids: string[]) => void;
}
interface CropBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
type Handle = 'move' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
interface Drag {
  pointerId: number;
  handle: Handle;
  clientX: number;
  clientY: number;
  box: CropBounds;
  scale: number;
}
const operations = {
  transform: {
    title: 'imageEdit.transform.title',
    instruction: 'imageEdit.transform.instruction',
    verb: 'imageEdit.transform.verb',
  },
  convert: {
    title: 'imageEdit.convert.title',
    instruction: 'imageEdit.convert.instruction',
    verb: 'imageEdit.convert.verb',
  },
  doodle: {
    title: 'imageEdit.doodle.title',
    instruction: 'imageEdit.doodle.instruction',
    verb: 'imageEdit.doodle.verb',
  },
  crop: { title: 'imageEdit.crop.title', instruction: 'imageEdit.crop.instruction', verb: 'imageEdit.crop.verb' },
  resize: {
    title: 'imageEdit.resize.title',
    instruction: 'imageEdit.resize.instruction',
    verb: 'imageEdit.resize.verb',
  },
  split: { title: 'imageEdit.split.title', instruction: 'imageEdit.split.instruction', verb: 'imageEdit.split.verb' },
  redraw: {
    title: 'imageEdit.redraw.title',
    instruction: 'imageEdit.redraw.instruction',
    verb: 'imageEdit.redraw.verb',
  },
  erase: { title: 'imageEdit.erase.title', instruction: 'imageEdit.erase.instruction', verb: 'imageEdit.erase.verb' },
  relight: {
    title: 'imageEdit.relight.title',
    instruction: 'imageEdit.relight.instruction',
    verb: 'imageEdit.relight.verb',
  },
  angle: { title: 'imageEdit.angle.title', instruction: 'imageEdit.angle.instruction', verb: 'imageEdit.angle.verb' },
  enhance: {
    title: 'imageEdit.enhance.title',
    instruction: 'imageEdit.enhance.instruction',
    verb: 'imageEdit.enhance.verb',
  },
  cutout: {
    title: 'imageEdit.cutout.title',
    instruction: 'imageEdit.cutout.instruction',
    verb: 'imageEdit.cutout.verb',
  },
  annotate: {
    title: 'imageEdit.annotate.title',
    instruction: 'imageEdit.annotate.instruction',
    verb: 'imageEdit.annotate.verb',
  },
} satisfies Record<string, Record<'title' | 'instruction' | 'verb', DesktopMessageId>>;
const ratios = ['free', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'];
const handles: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const positiveInteger = (value: number) => Number.isInteger(value) && value > 0;

export function ImageEditor(props: Props) {
  return props.operation === 'enhance' ? (
    <ImageEnhanceEditor {...props} />
  ) : props.operation === 'cutout' ? (
    <ImageCutoutEditor {...props} />
  ) : (
    <StandardImageEditor {...props} />
  );
}

function StandardImageEditor({
  project,
  node,
  operation,
  onClose,
  dispatch,
  notify,
  canvasElement,
  onViewport,
  onCreated,
}: Props) {
  // Freeze the edit's source identity. A concurrent agent edit cannot change the pixels under this editor.
  const [source] = useState(() => ({
    projectId: project.id,
    nodeId: node.id,
    assetId: node.assetId,
    asset: node.assetId ? project.assets[node.assetId] : undefined,
    baseAsset:
      node.assetId && project.assets[node.assetId]?.doodleLayer
        ? project.assets[project.assets[node.assetId].doodleLayer!.baseAssetId]
        : undefined,
  }));
  const asset = source.asset;
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>();
  const sourceWidth = naturalSize?.width ?? asset?.width ?? 1;
  const sourceHeight = naturalSize?.height ?? asset?.height ?? 1;
  const t = useDesktopMessage();
  const tool = operations[operation as keyof typeof operations] ?? operations.redraw;
  const local = ['crop', 'resize', 'split', 'doodle', 'transform', 'convert'].includes(operation);
  const [format, setFormat] = useState<'png' | 'jpeg' | 'webp'>('png');
  const [quality, setQuality] = useState(90);
  const [background, setBackground] = useState('#ffffff');
  const [aspectLocked, setAspectLocked] = useState(true);
  const [lockedAspect, setLockedAspect] = useState<number>();
  const unavailable =
    (!local && !MOCK_PROVIDER_ENABLED) || (unavailableImageOperations as readonly string[]).includes(operation);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [flipHorizontal, setFlipHorizontal] = useState(false);
  const [flipVertical, setFlipVertical] = useState(false);
  const transformed = rotation !== 0 || flipHorizontal || flipVertical;
  const [initialMarks] = useState<DoodleMark[]>(() => structuredClone(source.asset?.doodleLayer?.marks ?? []));
  const recovery = useAnnotationRecovery(source, initialMarks, operation === 'doodle');
  const { marks, setMarks } = recovery;
  const annotationSave = useAnnotationSave(
    { projectId: source.projectId, nodeId: source.nodeId, assetId: source.assetId ?? 'missing' },
    operation === 'doodle',
  );
  const doodleDirty = annotationMarksSignature(marks) !== annotationMarksSignature(initialMarks);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmDraftReload, setConfirmDraftReload] = useState(false);
  const [savedImageAwaitingCleanup, setSavedImageAwaitingCleanup] = useState(false);
  const requestClose = () => {
    if (savedImageAwaitingCleanup) {
      notify(recovery.versionConflict ? t('imageEdit.newerDraftClose') : t('imageEdit.cleanupCheck'));
      return;
    }
    if (operation === 'doodle' && doodleDirty) setConfirmDiscard(true);
    else onClose();
  };
  const validDoodle = useMemo(
    () => operation !== 'doodle' || doodleMarksSchema.safeParse(marks).success,
    [marks, operation],
  );
  useEffect(() => {
    if (operation !== 'doodle') return;
    return registerProjectDraft(source.projectId, `image-doodle:${source.nodeId}`, recovery.flush);
  }, [marks, recovery.loading, recovery.conflict, operation, source.projectId, source.nodeId]);
  const cropSelection = ['crop', 'redraw', 'erase', 'annotate'].includes(operation);
  const cropping = operation === 'crop';
  const [box, setBox] = useState<CropBounds>({
    x: cropping ? Math.floor((sourceWidth - Math.round(sourceWidth * 0.8)) / 2) : 0,
    y: cropping ? Math.floor((sourceHeight - Math.round(sourceHeight * 0.8)) / 2) : 0,
    width: cropping ? Math.max(1, Math.round(sourceWidth * 0.8)) : sourceWidth,
    height: cropping ? Math.max(1, Math.round(sourceHeight * 0.8)) : sourceHeight,
  });
  const [output, setOutput] = useState({
    width: sourceWidth,
    height: sourceHeight,
  });
  const [ratio, setRatio] = useState('free');
  const [grid, setGrid] = useState(2);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const applying = useRef(false);
  const [error, setError] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [ratioMenu, setRatioMenu] = useState(false);
  const [customRatio, setCustomRatio] = useState(false);
  const [ratioInput, setRatioInput] = useState({ width: '', height: '' });
  const ratioButton = useRef<HTMLButtonElement>(null);
  const ratioWidthInput = useRef<HTMLInputElement>(null);
  const [canvasBounds, setCanvasBounds] = useState({
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  });
  const [stageSize, setStageSize] = useState({ width: 720, height: 440 });
  const stageRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const latest = useRef({ project, node });
  latest.current = { project, node };
  const extent =
    operation === 'transform' && rotation % 180 !== 0
      ? { width: sourceHeight, height: sourceWidth }
      : { width: sourceWidth, height: sourceHeight };
  const cropZoom = Math.max(
    0.05,
    Math.min(8, (canvasBounds.width - 112) / node.width, (canvasBounds.height - 160) / node.height),
  );
  const scale = cropping
    ? Math.min(node.width / sourceWidth, node.height / sourceHeight) * cropZoom
    : Math.max(0.0001, Math.min(1.4, (stageSize.width - 128) / extent.width, (stageSize.height - 64) / extent.height));
  const displayWidth = extent.width * scale;
  const displayHeight = extent.height * scale;
  const cropLeft = canvasBounds.left + (canvasBounds.width - displayWidth) / 2;
  const cropTop = canvasBounds.top + (canvasBounds.height - displayHeight) / 2 - 3;
  const validSource =
    asset?.kind === 'image' && positiveInteger(asset.width ?? 0) && positiveInteger(asset.height ?? 0);
  const validBox =
    [box.x, box.y, box.width, box.height].every(Number.isInteger) &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.width >= 1 &&
    box.height >= 1 &&
    box.x + box.width <= sourceWidth &&
    box.y + box.height <= sourceHeight;
  const validOutput =
    positiveInteger(output.width) &&
    positiveInteger(output.height) &&
    output.width <= 16384 &&
    output.height <= 16384 &&
    output.width * output.height <= 100_000_000;
  const canApply =
    validSource &&
    !savedImageAwaitingCleanup &&
    !unavailable &&
    (operation !== 'transform' || transformed) &&
    (operation !== 'doodle' || (doodleDirty && !recovery.blocked && annotationSave.canSave)) &&
    validDoodle &&
    !busy &&
    (operation === 'crop' ? validBox : operation === 'resize' ? validOutput : true);

  useEffect(() => {
    if (!stageRef.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setStageSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!cropping || !canvasElement) return;
    const measure = () => {
      const rect = canvasElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      setCanvasBounds({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });
      const zoom = Math.max(0.05, Math.min(8, (rect.width - 112) / node.width, (rect.height - 160) / node.height));
      onViewport?.({
        x: (rect.width - node.width * zoom) / 2 - node.x * zoom,
        y: (rect.height - node.height * zoom) / 2 - 3 - node.y * zoom,
        zoom,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvasElement);
    return () => observer.disconnect();
  }, [cropping, canvasElement, onViewport, node.x, node.y, node.width, node.height]);
  useEffect(() => {
    if (customRatio) ratioWidthInput.current?.focus();
  }, [customRatio]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const sourceIsCurrent = () =>
    latest.current.project.id === source.projectId &&
    latest.current.node.id === source.nodeId &&
    latest.current.node.assetId === source.assetId &&
    latest.current.project.nodes.some(item => item.id === source.nodeId);
  const reset = () => {
    setLockedAspect(undefined);
    setRotation(0);
    setFlipHorizontal(false);
    setFlipVertical(false);
    setBox({ x: 0, y: 0, width: sourceWidth, height: sourceHeight });
    setOutput({
      width: sourceWidth,
      height: sourceHeight,
    });
    setRatio('free');
    setError('');
  };
  const imageLoaded = (image: HTMLImageElement) => {
    if (!image.naturalWidth || !image.naturalHeight) return;
    const width = image.naturalWidth,
      height = image.naturalHeight;
    setNaturalSize({ width, height });
    if (naturalSize || (width === sourceWidth && height === sourceHeight)) return;
    const w = cropping ? Math.max(1, Math.round(width * 0.8)) : width;
    const h = cropping ? Math.max(1, Math.round(height * 0.8)) : height;
    setBox({
      x: cropping ? Math.floor((width - w) / 2) : 0,
      y: cropping ? Math.floor((height - h) / 2) : 0,
      width: w,
      height: h,
    });
    setOutput({ width: width, height: height });
  };
  useEffect(() => {
    if (!cropping || !asset) return;
    const image = new Image();
    image.onload = () => imageLoaded(image);
    image.onerror = () => setError(t('imageEdit.loadFailed'));
    image.src = resolveMediaUrl(asset.url);
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [cropping, asset?.url]);
  const chooseRatio = (nextRatio: string) => {
    setRatio(nextRatio);
    if (nextRatio === 'free') return;
    const [a, b] = nextRatio.split(':').map(Number);
    const target = a / b;
    if (operation === 'resize') {
      setLockedAspect(target);
      setOutput(current => ({
        ...current,
        height: Math.max(1, Math.round(current.width / target)),
      }));
      return;
    }
    const width = Math.min(sourceWidth, Math.round(sourceHeight * target));
    const height = Math.min(sourceHeight, Math.round(sourceWidth / target));
    setBox({
      x: Math.floor((sourceWidth - width) / 2),
      y: Math.floor((sourceHeight - height) / 2),
      width,
      height,
    });
  };
  const updateOutput = (key: 'width' | 'height', value: number) => {
    setOutput(current => {
      if (operation !== 'resize' || !aspectLocked || !positiveInteger(value)) return { ...current, [key]: value };
      const aspect = lockedAspect ?? sourceWidth / sourceHeight;
      return key === 'width'
        ? { width: value, height: Math.max(1, Math.round(value / aspect)) }
        : { width: Math.max(1, Math.round(value * aspect)), height: value };
    });
    setRatio('free');
  };
  const updateCustomRatio = (dimension: 'width' | 'height', value: string) => {
    const next = { ...ratioInput, [dimension]: value };
    setRatioInput(next);
    if (!positiveInteger(Number(next.width)) || !positiveInteger(Number(next.height))) return;
    chooseRatio(`${next.width}:${next.height}`);
  };
  const beginDrag = (event: PointerEvent<HTMLElement>, handle: Handle) => {
    if (busy || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      handle,
      clientX: event.clientX,
      clientY: event.clientY,
      box,
      scale,
    };
  };
  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = Math.round((event.clientX - drag.clientX) / drag.scale);
    const dy = Math.round((event.clientY - drag.clientY) / drag.scale);
    const original = drag.box;
    if (drag.handle === 'move') {
      setBox({
        ...original,
        x: clamp(original.x + dx, 0, sourceWidth - original.width),
        y: clamp(original.y + dy, 0, sourceHeight - original.height),
      });
      return;
    }
    let left = original.x;
    let top = original.y;
    let right = original.x + original.width;
    let bottom = original.y + original.height;
    if (drag.handle.includes('w')) left = clamp(original.x + dx, 0, right - 1);
    if (drag.handle.includes('e')) right = clamp(original.x + original.width + dx, left + 1, sourceWidth);
    if (drag.handle.includes('n')) top = clamp(original.y + dy, 0, bottom - 1);
    if (drag.handle.includes('s')) bottom = clamp(original.y + original.height + dy, top + 1, sourceHeight);
    if (ratio !== 'free') {
      const [a, b] = ratio.split(':').map(Number);
      const target = a / b;
      let width = right - left;
      let height = bottom - top;
      if (drag.handle === 'n' || drag.handle === 's') width = Math.round(height * target);
      else height = Math.round(width / target);
      const availableWidth = drag.handle.includes('w') ? original.x + original.width : sourceWidth - left;
      const availableHeight = drag.handle.includes('n') ? original.y + original.height : sourceHeight - top;
      const fit = Math.min(1, availableWidth / width, availableHeight / height);
      width = Math.max(1, Math.round(width * fit));
      height = Math.max(1, Math.round(height * fit));
      if (drag.handle.includes('w')) left = original.x + original.width - width;
      else right = left + width;
      if (drag.handle.includes('n')) top = original.y + original.height - height;
      else bottom = top + height;
    }
    setBox({ x: left, y: top, width: right - left, height: bottom - top });
  };
  const endDrag = () => {
    dragRef.current = null;
  };
  const commitAssets = async (assets: MediaAsset[]) => {
    if (!sourceIsCurrent()) throw new Error(t('imageEdit.sourceContextChanged'));
    const current = window.studio.loadProject ? await window.studio.loadProject() : latest.current.project;
    const live = current.nodes.find(item => item.id === source.nodeId);
    if (
      current.id !== source.projectId ||
      !live ||
      live.assetId !== source.assetId ||
      JSON.stringify(current.assets[source.assetId!]) !== JSON.stringify(source.asset) ||
      (source.baseAsset && JSON.stringify(current.assets[source.baseAsset.id]) !== JSON.stringify(source.baseAsset))
    )
      throw new Error(t('imageEdit.sourceLayerChanged'));
    const createdIds: string[] = [];
    const prepared = assets.map((result, index) => {
      const derived = createNode('image');
      derived.assetId = result.id;
      derived.title = cropping
        ? 'Cropped Image'
        : `${node.title} · ${t(tool.title)}${assets.length > 1 ? ` ${index + 1}` : ''}`;
      createdIds.push(derived.id);
      Object.assign(derived, imageNodeFit(derived, result));
      derived.prompt = node.prompt ?? '';
      derived.config =
        node.config && !mockProviderIssue(node.config.provider) ? { ...node.config } : defaultConfig('image');
      // A derived crop/transform is a new source, not the old frozen mask job.
      delete derived.config.inpaint;
      return derived;
    });
    // Final displayed sizes feed the same shelves/source column as Agent edits.
    const placed = placeMediaGroup(prepared, current.nodes, Infinity, { anchor: live });
    const commands: Command[] = placed.flatMap(derived => [
      { type: 'create_node' as const, node: derived },
      {
        type: 'connect' as const,
        edge: {
          id: uid(),
          source: source.nodeId,
          target: derived.id,
          role: 'derived' as const,
        },
      },
    ]);
    if (!(await dispatch({ type: 'batch', commands }, { projectId: current.id, revision: current.revision })))
      throw new Error(t('imageEdit.canvasWriteFailed'));
    onCreated?.(createdIds);
  };
  const finishAnnotationSave = async (result: AnnotationSaveResult, preserveDraft = false) => {
    if (result.state !== 'completed') {
      setError(result.message ?? t('imageEdit.annotationSaveUnknown'));
      return false;
    }
    if (preserveDraft) {
      // Reopening may have loaded a newer draft from a human or Agent. An old
      // image receipt is never authority to discard that current draft.
      if (!recovery.available || !(await recovery.flush())) {
        setError(t('imageEdit.keepCurrentDraft'));
        return false;
      }
      await annotationSave.acknowledge();
      onCreated?.(result.nodeIds ?? []);
      notify(t('imageEdit.annotationSavedWithDraft'));
      return true;
    }
    setSavedImageAwaitingCleanup(true);
    onCreated?.(result.nodeIds ?? []);
    if (!(await recovery.discard())) {
      notify(t('imageEdit.cleanupRetry'));
      return false;
    }
    await annotationSave.acknowledge();
    notify(t('imageEdit.annotationSaved'));
    return true;
  };
  const queryAnnotationSave = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (await finishAnnotationSave(await annotationSave.query(), true)) onClose();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };
  const closeAfterAnnotationCleanup = async (signal?: AbortSignal) => {
    try {
      await annotationSave.acknowledge();
      signal?.throwIfAborted();
      flushSync(() => onClose());
      return true;
    } catch (cause) {
      setError(String(cause));
      return false;
    }
  };
  const apply = async () => {
    if (applying.current || !canApply || !asset) return;
    if (!sourceIsCurrent()) {
      setError(t('imageEdit.imageChanged'));
      return;
    }
    const saveOperationId = crypto.randomUUID();
    const releaseOperation = registerProjectDraft(
      source.projectId,
      'image-editor-apply:' + saveOperationId,
      async () => false,
    );
    applying.current = true;
    setBusy(true);
    setError('');
    try {
      if (operation === 'doodle' && recovery.available && !(await recovery.flush()))
        throw Error(t('imageEdit.saveDraftFirst'));
      if (operation === 'doodle') {
        if (!(await finishAnnotationSave(await annotationSave.save(marks, saveOperationId)))) return;
      } else if (local) {
        const results = await window.studio.editImage(
          operation === 'convert'
            ? { assetId: asset.id, projectId: source.projectId, operation: 'convert', format, quality, background }
            : operation === 'transform'
              ? {
                  assetId: asset.id,
                  projectId: source.projectId,
                  operation: 'transform',
                  rotation,
                  flipHorizontal,
                  flipVertical,
                }
              : operation === 'crop'
                ? {
                    assetId: asset.id,
                    projectId: source.projectId,
                    operation: 'crop',
                    coordinateSpace: 'display',
                    ...box,
                  }
                : operation === 'resize'
                  ? {
                      assetId: asset.id,
                      projectId: source.projectId,
                      operation: 'resize',
                      coordinateSpace: 'display',
                      ...output,
                    }
                  : {
                      assetId: asset.id,
                      projectId: source.projectId,
                      operation: 'split',
                      coordinateSpace: 'display',
                      grid,
                    },
        );
        await commitAssets(results);
        notify(t('imageEdit.outputSaved', { action: t(tool.title), count: results.length }));
      } else if (MOCK_PROVIDER_ENABLED) {
        const derived = createNode('image', node.x + node.width + 120, node.y);
        derived.title = `${node.title} · ${t(tool.title)}`;
        const bounds = cropSelection ? t('imageEdit.mockRegion', { ...box }) : '';
        derived.prompt = t('imageEdit.mockPrompt', {
          verb: t(tool.verb),
          bounds,
          prompt: prompt.trim() ? '\n' + prompt.trim() : '',
        });
        derived.config = {
          ...defaultConfig('image'),
          ...node.config,
          provider: 'mock',
          model: 'mock-image',
          count: 1,
          mode: operation,
          ratio: ratio === 'free' ? (node.config?.ratio ?? '1:1') : ratio,
        };
        const result = await dispatch({
          type: 'batch',
          commands: [
            { type: 'create_node', node: derived },
            {
              type: 'connect',
              edge: {
                id: uid(),
                source: source.nodeId,
                target: derived.id,
                role: 'reference',
              },
            },
          ],
        });
        if (!result) throw new Error(t('imageEdit.noEditDraft'));
        try {
          await window.studio.generate(derived.id, false, source.projectId);
        } catch (cause) {
          notify(t('imageEdit.mockStartFailed') + String(cause).replace(/^Error: /, ''));
          onClose();
          return;
        }
        notify(t('imageEdit.mockStarted'));
      }
      onClose();
    } catch (cause) {
      setError(String(cause).replace(/^Error: /, ''));
    } finally {
      releaseOperation();
      applying.current = false;
      setBusy(false);
    }
  };

  const trapKeys = (event: React.KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.key === 'Escape' && busy && operation === 'doodle' && annotationSave.processing) {
      event.preventDefault();
      void annotationSave.cancel();
      return;
    }
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      if (ratioMenu || customRatio) {
        setRatioMenu(false);
        setCustomRatio(false);
        ratioButton.current?.focus();
      } else if (confirmDraftReload) {
        setConfirmDraftReload(false);
        dialogRef.current?.focus();
      } else if (confirmDiscard) {
        setConfirmDiscard(false);
        dialogRef.current?.focus();
      } else requestClose();
    }
    if (event.key === 'Tab') {
      const focusScope =
        confirmDiscard || confirmDraftReload
          ? (event.currentTarget.querySelector('[role="alertdialog"]') ?? event.currentTarget)
          : event.currentTarget;
      const focusable = Array.from(
        focusScope.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
        ),
      );
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  };
  const selection = (
    <div
      className={'image-editor-selection ' + (cropping ? '' : 'ai-selection')}
      style={{
        left: box.x * scale,
        top: box.y * scale,
        width: box.width * scale,
        height: box.height * scale,
      }}
      onPointerDown={event => beginDrag(event, 'move')}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {!cropping && (
        <>
          <GridLines grid={3} />
          <span className='image-editor-size-label'>
            {box.width} × {box.height}
          </span>
        </>
      )}
      {handles.map(handle => (
        <span
          key={handle}
          className={'image-editor-handle handle-' + handle}
          onPointerDown={event => beginDrag(event, handle)}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          aria-hidden='true'
        />
      ))}
    </div>
  );
  if (cropping)
    return (
      <section
        className='image-editor image-editor-crop'
        role='dialog'
        aria-modal='true'
        aria-label={t('imageEdit.crop')}
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={trapKeys}
        onPointerDown={event => {
          if (!(event.target as Element).closest('.crop-ratio-control')) {
            setRatioMenu(false);
            setCustomRatio(false);
          }
        }}
      >
        {validSource && (
          <div
            className='crop-image-bounds'
            style={{
              left: cropLeft,
              top: cropTop,
              width: displayWidth,
              height: displayHeight,
            }}
          >
            {selection}
          </div>
        )}
        <form
          className='crop-toolbar'
          style={{
            left: cropLeft + displayWidth / 2,
            top: cropTop + displayHeight + 18,
          }}
          onSubmit={event => {
            event.preventDefault();
            void apply();
          }}
        >
          <IconButton label={t('imageEdit.cancelCrop')} onClick={onClose} disabled={busy} type='button'>
            <X size={14} />
          </IconButton>
          <span className='crop-divider' />
          <div className='crop-ratio-control'>
            <button
              ref={ratioButton}
              type='button'
              data-popover-anchor='true'
              aria-label={t('imageEdit.aspectRatio')}
              aria-expanded={ratioMenu || customRatio}
              disabled={busy}
              onClick={() => {
                ratioButton.current?.focus();
                setRatioMenu(!ratioMenu);
                setCustomRatio(false);
              }}
            >
              <Crop size={13} />
              {t('imageEdit.aspectRatio')}
            </button>
            {ratioMenu && (
              <Popover
                label={t('imageEdit.cropRatio')}
                className='crop-ratio-menu'
                onClose={() => {
                  setRatioMenu(false);
                  setCustomRatio(false);
                  ratioButton.current?.focus();
                }}
              >
                {['original', '1 : 1', '4 : 3', '3 : 4', '16 : 9', '9 : 16', '21 : 9'].map(item => (
                  <button
                    key={item}
                    type='button'
                    onClick={() => {
                      setRatioMenu(false);
                      setCustomRatio(false);
                      chooseRatio(item === 'original' ? `${sourceWidth}:${sourceHeight}` : item.replaceAll(' ', ''));
                      ratioButton.current?.focus();
                    }}
                  >
                    {item === 'original' ? t('imageEdit.originalRatio') : item}
                  </button>
                ))}
                {customRatio ? (
                  <div
                    className='crop-custom-ratio'
                    onKeyDown={event => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        event.stopPropagation();
                      }
                    }}
                  >
                    {(['width', 'height'] as const).map((dimension, index) => (
                      <span key={dimension}>
                        {index === 1 && <span>:</span>}
                        <input
                          ref={index === 0 ? ratioWidthInput : undefined}
                          aria-label={index === 0 ? t('imageEdit.ratioWidth') : t('imageEdit.ratioHeight')}
                          placeholder={index === 0 ? t('imageEdit.width') : t('imageEdit.height')}
                          type='number'
                          min='1'
                          value={ratioInput[dimension]}
                          onChange={e => updateCustomRatio(dimension, e.target.value)}
                        />
                      </span>
                    ))}
                  </div>
                ) : (
                  <button
                    type='button'
                    className='crop-custom-option'
                    onClick={() => {
                      setRatioInput({ width: '', height: '' });
                      setCustomRatio(true);
                    }}
                  >
                    {t('imageEdit.customRatio')}
                  </button>
                )}
              </Popover>
            )}
          </div>
          <span className='crop-divider' />
          <button className='crop-confirm' type='submit' aria-label={t('imageEdit.confirmCrop')} disabled={!canApply}>
            {busy ? <LoaderCircle size={13} className='spin' /> : <Check size={13} />}
            {t('imageEdit.confirmCrop')}
          </button>
          {(error || !validSource) && (
            <div className='image-editor-error crop-error' role='alert'>
              {error || t('imageEdit.imageDimensions')}
            </div>
          )}
        </form>
      </section>
    );
  return (
    <section
      className='image-editor'
      role='dialog'
      aria-modal='true'
      aria-label={t(tool.title)}
      tabIndex={-1}
      ref={dialogRef}
      onKeyDown={trapKeys}
    >
      {confirmDiscard && (
        <div
          className='image-editor-discard'
          role='alertdialog'
          aria-modal='true'
          aria-label={t('imageEdit.unsavedAnnotation')}
        >
          <div>
            <p>{recovery.available ? t('imageEdit.discardWithDraft') : t('imageEdit.discardWithoutDraft')}</p>
            <button
              type='button'
              autoFocus
              onClick={() => {
                setConfirmDiscard(false);
                dialogRef.current?.focus();
              }}
            >
              {t('imageEdit.continue')}
            </button>
            <button
              type='button'
              disabled={!canApply}
              onClick={() => {
                setConfirmDiscard(false);
                void apply();
              }}
            >
              {t('imageEdit.saveAnnotation')}
            </button>
            {annotationSave.pending && (
              <button
                type='button'
                disabled={busy}
                onClick={() => {
                  setConfirmDiscard(false);
                  void queryAnnotationSave();
                }}
              >
                {t('imageEdit.checkOriginalSave')}
              </button>
            )}
            {recovery.available && (
              <button
                type='button'
                disabled={busy || recovery.blocked}
                onClick={async () => {
                  if (await recovery.flush()) onClose();
                }}
              >
                {t('imageEdit.keepDraft')}
              </button>
            )}
            <button
              type='button'
              disabled={busy}
              onClick={async () => {
                if (await recovery.discard()) onClose();
              }}
            >
              {t('imageEdit.discardDraft')}
            </button>
          </div>
        </div>
      )}
      <div className='image-editor-topline'>
        <span>
          {operation === 'crop' ? (
            <Crop size={14} />
          ) : operation === 'split' ? (
            <Grid2X2 size={14} />
          ) : operation === 'resize' ? (
            <ImageUpscale size={14} />
          ) : (
            <Sparkles size={14} />
          )}
          {t(tool.title)}
        </span>
        <span className='image-editor-source-name'>{node.title}</span>
        <IconButton label={t('imageEdit.close')} onClick={requestClose} disabled={busy}>
          <X size={17} />
        </IconButton>
      </div>
      <div className='image-editor-stage' ref={stageRef}>
        {operation === 'doodle' && recovery.available && (
          <div className='image-annotation-recovery' role={recovery.error || recovery.conflict ? 'alert' : 'status'}>
            {recovery.loading
              ? t('imageEdit.restoreLoading')
              : recovery.versionConflict
                ? savedImageAwaitingCleanup
                  ? t('imageEdit.newerDraftKept')
                  : t('imageEdit.newerDraftConflict')
                : recovery.conflict
                  ? t('imageEdit.sourceDraftConflict')
                  : recovery.error
                    ? t('imageEdit.draftError', { reason: recovery.error })
                    : recovery.saving
                      ? t('imageEdit.draftSaving')
                      : recovery.recovered
                        ? t('imageEdit.draftRecovered')
                        : t('imageEdit.draftAutoSave')}
            {savedImageAwaitingCleanup && !recovery.versionConflict && <p>{t('imageEdit.cleanupUnknown')}</p>}
            {savedImageAwaitingCleanup && recovery.versionConflict && (
              <button
                type='button'
                onClick={() => {
                  notify(t('imageEdit.latestDraftKept'));
                  void closeAfterAnnotationCleanup();
                }}
              >
                {t('imageEdit.keepLatestDraft')}
              </button>
            )}
            {savedImageAwaitingCleanup && !recovery.versionConflict && (
              <button
                type='button'
                disabled={busy || recovery.loading}
                onClick={async () => {
                  if (await recovery.discard()) await closeAfterAnnotationCleanup();
                }}
              >
                {t('imageEdit.retryCleanup')}
              </button>
            )}
            {recovery.error && !recovery.versionConflict && !savedImageAwaitingCleanup && (
              <button type='button' onClick={() => void recovery.retry()}>
                {t('imageEdit.retryDraft')}
              </button>
            )}
            {recovery.versionConflict && !savedImageAwaitingCleanup && !confirmDraftReload && (
              <button type='button' onClick={() => setConfirmDraftReload(true)}>
                {t('imageEdit.readLatest')}
              </button>
            )}
            {confirmDraftReload && !savedImageAwaitingCleanup && (
              <div role='alertdialog' aria-label={t('imageEdit.reloadDraft')}>
                <p>{t('imageEdit.reloadDraftWarning')}</p>
                <button type='button' autoFocus onClick={() => setConfirmDraftReload(false)}>
                  {t('imageEdit.keepLocalChanges')}
                </button>
                <button
                  type='button'
                  onClick={async () => {
                    if (await recovery.reload(true)) {
                      setConfirmDraftReload(false);
                      dialogRef.current?.focus();
                    }
                  }}
                >
                  {t('imageEdit.replaceWithLatest')}
                </button>
              </div>
            )}
            {recovery.conflict && (
              <button
                type='button'
                onClick={async () => {
                  if (await recovery.discard()) onClose();
                }}
              >
                {t('imageEdit.discardOldSourceDraft')}
              </button>
            )}
          </div>
        )}
        {!validSource ? (
          <p className='image-editor-empty'>{t('imageEdit.imageDimensions')}</p>
        ) : (
          <AnnotationImageViewport
            enabled={operation === 'doodle'}
            source={{ projectId: source.projectId, nodeId: source.nodeId, assetId: asset.id }}
            width={sourceWidth}
            height={sourceHeight}
            nativeBusy={busy}
            disabled={
              busy ||
              Boolean(annotationSave.pending) ||
              !naturalSize ||
              recovery.loading ||
              recovery.blocked ||
              !sourceIsCurrent()
            }
            disabledReason={
              !naturalSize
                ? t('imageEdit.readingDimensions')
                : annotationSave.pending
                  ? t('imageEdit.checkSaveFirst')
                  : undefined
            }
            onCloseViewport={async signal => {
              if (busy) return { closed: false, code: 'VIEWPORT_BUSY', message: t('imageEdit.imagePending') };
              signal.throwIfAborted();
              if (savedImageAwaitingCleanup) {
                if (!recovery.versionConflict && !(await recovery.discard()))
                  return { closed: false, code: 'DRAFT_NOT_DURABLE', message: t('imageEdit.cleanupStillUnknown') };
                signal.throwIfAborted();
                if (!(await closeAfterAnnotationCleanup(signal)))
                  return {
                    closed: false,
                    code: 'SAVE_NOT_ACKNOWLEDGED',
                    message: t('imageEdit.annotationCloseUnknown'),
                  };
                return { closed: true };
              }
              if (!sourceIsCurrent())
                return { closed: false, code: 'STALE_SOURCE', message: t('imageEdit.oldSourceDraftKept') };
              if (!(await recovery.flush()))
                return { closed: false, code: 'DRAFT_NOT_DURABLE', message: t('imageEdit.draftUnconfirmed') };
              signal.throwIfAborted();
              if (!sourceIsCurrent())
                return { closed: false, code: 'STALE_SOURCE', message: t('imageEdit.sourceChangedDuringDraft') };
              flushSync(() => onClose());
              return { closed: true };
            }}
          >
            <div
              className='image-editor-frame'
              style={{
                width: operation === 'doodle' ? '100%' : displayWidth,
                height: operation === 'doodle' ? '100%' : displayHeight,
              }}
            >
              <img
                className='image-editor-source'
                src={resolveMediaUrl(operation === 'doodle' ? (source.baseAsset?.url ?? asset.url) : asset.url)}
                onLoad={event => imageLoaded(event.currentTarget)}
                onError={() => setError(t('imageEdit.loadFailed'))}
                alt={node.title}
                draggable={false}
                style={
                  operation === 'transform'
                    ? {
                        width: sourceWidth * scale,
                        height: sourceHeight * scale,
                        position: 'absolute',
                        left: '50%',
                        top: '50%',
                        transform: `translate(-50%, -50%) scale(${flipHorizontal ? -1 : 1}, ${flipVertical ? -1 : 1}) rotate(${rotation}deg)`,
                      }
                    : operation === 'doodle' &&
                        asset.doodleLayer?.version === 2 &&
                        asset.doodleLayer.output.format === 'jpeg'
                      ? { backgroundColor: asset.doodleLayer.output.background ?? '#ffffff' }
                      : operation === 'convert' && format === 'jpeg'
                        ? { backgroundColor: background }
                        : undefined
                }
              />
              {cropSelection && selection}
              {operation === 'doodle' && !recovery.loading && (
                <ImageDoodle
                  marks={marks}
                  onChange={setMarks}
                  disabled={busy || Boolean(annotationSave.pending) || !naturalSize || recovery.blocked}
                  onBusy={setBusy}
                  aspect={sourceHeight / sourceWidth}
                  onAlign={(draft, ids, alignment) =>
                    window.studio.alignDoodleDraft({
                      projectId: source.projectId,
                      assetId: asset.id,
                      marks: draft,
                      ids,
                      alignment,
                    })
                  }
                  onMoveIntoFrame={(draft, ids) =>
                    window.studio.alignDoodleDraft({
                      action: 'move_into_frame',
                      projectId: source.projectId,
                      assetId: asset.id,
                      marks: draft,
                      ids,
                    })
                  }
                />
              )}
              {operation === 'split' && (
                <div className='image-editor-split-grid' style={{ '--split-grid': grid } as CSSProperties}>
                  {Array.from({ length: grid * grid }, (_, index) => (
                    <div key={index}>
                      <span>{index + 1}</span>
                    </div>
                  ))}
                </div>
              )}
              {operation === 'resize' && (
                <div className='image-editor-resize-caption'>
                  <Maximize2 size={13} />
                  {sourceWidth} × {sourceHeight} <span>→</span> {output.width} × {output.height}
                </div>
              )}
            </div>
          </AnnotationImageViewport>
        )}
      </div>
      <div className={'image-editor-bottom ' + (!local ? 'image-editor-ai' : '')}>
        {error && (
          <div className='image-editor-error' role='alert'>
            {error}
          </div>
        )}
        {operation === 'doodle' && !validDoodle && (
          <div className='image-editor-error' role='alert'>
            {t('imageEdit.emptyAnnotation')}
          </div>
        )}
        {operation === 'doodle' && (annotationSave.loading || annotationSave.error || annotationSave.pending) && (
          <div className='image-annotation-save-status' role='status'>
            {annotationSave.loading
              ? t('imageEdit.checkingSave')
              : annotationSave.processing
                ? annotationSave.cancelRequested
                  ? t('imageEdit.waitingForCancellation')
                  : t('imageEdit.savingAnnotation')
                : annotationSave.error}
            {annotationSave.processing && (
              <button
                type='button'
                disabled={annotationSave.cancelRequested}
                onClick={() => void annotationSave.cancel()}
              >
                {t('imageEdit.cancelSave')}
              </button>
            )}
            {annotationSave.pending && !busy && !savedImageAwaitingCleanup && (
              <button type='button' onClick={() => void queryAnnotationSave()}>
                {t('imageEdit.checkSave')}
              </button>
            )}
            {!busy && !savedImageAwaitingCleanup && annotationSave.error && (
              <button type='button' onClick={() => void annotationSave.refresh()}>
                {t('imageEdit.reloadSave')}
              </button>
            )}
          </div>
        )}
        <form
          className='image-editor-controls'
          onSubmit={event => {
            event.preventDefault();
            void apply();
          }}
        >
          <div className='image-editor-toolrow'>
            <IconButton label={t('imageEdit.cancel')} onClick={requestClose} disabled={busy} type='button'>
              <X size={16} />
            </IconButton>
            {operation === 'split' ? (
              <Select
                size='sm'
                leading={<Grid2X2 size={13} />}
                aria-label={t('imageEdit.grid')}
                value={String(grid)}
                disabled={busy}
                onChange={next => setGrid(Number(next))}
                options={[2, 3, 4].map(value => ({ value: String(value), label: `${value} × ${value}` }))}
              />
            ) : ['doodle', 'transform', 'convert'].includes(operation) ? null : (
              <Select
                size='sm'
                leading={<Expand size={13} />}
                aria-label={t('imageEdit.editRatio')}
                value={ratio}
                disabled={busy}
                onChange={chooseRatio}
                options={ratios.map(value => ({ value, label: value === 'free' ? t('imageEdit.free') : value }))}
              />
            )}
            <span className='image-editor-instruction'>{t(tool.instruction)}</span>
            <IconButton
              label={t('imageEdit.reset')}
              onClick={reset}
              disabled={busy || operation === 'doodle'}
              type='button'
            >
              <RotateCcw size={13} />
            </IconButton>
          </div>
          {operation === 'convert' && (
            <div className='image-transform-controls'>
              <label>
                {t('imageEdit.format')}
                <Select
                  size='sm'
                  aria-label={t('imageEdit.imageFormat')}
                  value={format}
                  disabled={busy}
                  onChange={next => setFormat(next as typeof format)}
                  options={[
                    { value: 'png', label: t('imageEdit.png') },
                    { value: 'jpeg', label: t('imageEdit.jpeg') },
                    { value: 'webp', label: t('imageEdit.webp') },
                  ]}
                />
              </label>
              {format !== 'png' && (
                <label>
                  {t('imageEdit.quality')}
                  <input
                    aria-label={t('imageEdit.compressionQuality')}
                    type='range'
                    min={1}
                    max={100}
                    value={quality}
                    disabled={busy}
                    onChange={e => setQuality(Number(e.target.value))}
                  />
                  {quality}
                </label>
              )}
              {format === 'jpeg' && (
                <label>
                  {t('imageEdit.background')}
                  <input
                    aria-label={t('imageEdit.jpegBackground')}
                    type='color'
                    value={background}
                    disabled={busy}
                    onChange={e => setBackground(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}
          {operation === 'transform' && (
            <div className='image-transform-controls' role='group' aria-label={t('imageEdit.orientation')}>
              <button
                type='button'
                disabled={busy}
                onClick={() => setRotation(value => ((value + 270) % 360) as typeof rotation)}
              >
                {t('imageEdit.rotateLeft')}
              </button>
              <button
                type='button'
                disabled={busy}
                onClick={() => setRotation(value => ((value + 90) % 360) as typeof rotation)}
              >
                {t('imageEdit.rotateRight')}
              </button>
              <button
                type='button'
                disabled={busy}
                aria-pressed={flipHorizontal}
                onClick={() => setFlipHorizontal(value => !value)}
              >
                {t('imageEdit.flipHorizontal')}
              </button>
              <button
                type='button'
                disabled={busy}
                aria-pressed={flipVertical}
                onClick={() => setFlipVertical(value => !value)}
              >
                {t('imageEdit.flipVertical')}
              </button>
              <span>
                {extent.width} × {extent.height} px
              </span>
            </div>
          )}
          {operation === 'resize' && (
            <div className='image-editor-pixels output-pixels'>
              {operation === 'resize' && (
                <label>
                  <input
                    type='checkbox'
                    aria-label={t('imageEdit.keepAspect')}
                    checked={aspectLocked}
                    disabled={busy}
                    onChange={e => {
                      setAspectLocked(e.target.checked);
                      if (e.target.checked && output.width > 0 && output.height > 0)
                        setLockedAspect(output.width / output.height);
                    }}
                  />
                  {t('imageEdit.keepAspect')}
                </label>
              )}
              <label>
                {t('imageEdit.width')}
                <input
                  aria-label={t('imageEdit.outputWidth')}
                  type='number'
                  min={1}
                  max={16384}
                  value={output.width}
                  disabled={busy}
                  onChange={event => updateOutput('width', Number(event.target.value))}
                />
              </label>
              <span>×</span>
              <label>
                {t('imageEdit.height')}
                <input
                  aria-label={t('imageEdit.outputHeight')}
                  type='number'
                  min={1}
                  max={16384}
                  value={output.height}
                  disabled={busy}
                  onChange={event => updateOutput('height', Number(event.target.value))}
                />
              </label>
              <span>px</span>
              {!validOutput && <span className='invalid-dimensions'>{t('imageEdit.invalidDimensions')}</span>}
            </div>
          )}
          {MOCK_PROVIDER_ENABLED && !local && (
            <>
              <textarea
                aria-label={t('imageEdit.editInstructions')}
                placeholder={t('imageEdit.prompt')}
                value={prompt}
                disabled={busy}
                onChange={event => setPrompt(event.target.value)}
                rows={2}
              />
              <button className='image-editor-disclosure' type='button' onClick={() => setAdvanced(!advanced)}>
                {t('imageEdit.mockCapabilities')}{' '}
                <ChevronDown size={11} style={{ transform: advanced ? 'rotate(180deg)' : undefined }} />
              </button>
              {advanced && <p className='image-editor-capability'>{t('imageEdit.mockDescription')}</p>}
            </>
          )}
          <div className='image-editor-actionrow'>
            <span className={'image-editor-mode ' + (local ? 'local-mode' : 'mock-mode')}>
              {local ? <Check size={11} /> : <Sparkles size={11} />}
              {MOCK_PROVIDER_ENABLED && !local ? t('imageEdit.mockOutput') : t('imageEdit.local')}
            </span>
            <span className='image-editor-count'>
              {operation === 'split' ? t('imageEdit.splitCount', { count: grid * grid }) : '×1'}
            </span>
            <button
              className='image-editor-apply'
              type='submit'
              aria-label={
                MOCK_PROVIDER_ENABLED && !local
                  ? t('imageEdit.runMock')
                  : t('imageEdit.confirmAction', { action: t(tool.title) })
              }
              title={MOCK_PROVIDER_ENABLED && !local ? t('imageEdit.runMock') : t(tool.verb)}
              disabled={!canApply}
            >
              {busy ? <LoaderCircle size={18} className='spin' /> : local ? <Check size={18} /> : <ArrowUp size={19} />}
            </button>
          </div>
        </form>
        <div className='image-editor-footer-note'>
          {busy
            ? t('imageEdit.processing')
            : unavailable
              ? t('imageEdit.unavailable')
              : asset?.doodleLayer && ['crop', 'resize', 'split', 'transform', 'convert'].includes(operation)
                ? t('imageEdit.editableAnnotations')
                : operation !== 'doodle' && asset?.doodleLayer
                  ? t('imageEdit.compositeAnnotations')
                  : t('imageEdit.escCancel')}
        </div>
      </div>
    </section>
  );
}

function GridLines({ grid }: { grid: number }) {
  return (
    <div className='image-editor-thirds' aria-hidden='true'>
      {Array.from({ length: grid - 1 }, (_, index) => (
        <span key={'x' + index} className='vertical' style={{ left: `${((index + 1) / grid) * 100}%` }} />
      ))}
      {Array.from({ length: grid - 1 }, (_, index) => (
        <span key={'y' + index} className='horizontal' style={{ top: `${((index + 1) / grid) * 100}%` }} />
      ))}
    </div>
  );
}
