import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
import { X, Undo2, Redo2, LoaderCircle, Check } from "lucide-react";
import type { CanvasNode, MediaAsset, Project } from "../../../../packages/shared/ipc/types";
import type { CutoutPreview, CutoutStroke, CutoutDetail } from "../../../../packages/shared/media/image-cutout";
import { registerProjectDraft } from "./draft-registry";
import { Modal, uid } from "./ui";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";
import type { DesktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import { stepRunErrorMessage } from "../../../../packages/shared/domain/step-run-errors";
import "./image-cutout.css";

interface Props {
  project: Project;
  node: CanvasNode;
  onClose: () => void;
  onCreated?: (ids: string[]) => void;
  notify: (message: DesktopMessage) => void;
}
interface Parameters {
  selected: number[];
  strokes: CutoutStroke[];
  refinement: { edgeShift: number; feather: number; decontaminate: number; preserveTexture: boolean };
}
const parameters = (preview: CutoutPreview): Parameters => ({
  selected: preview.selected,
  strokes: preview.strokes,
  refinement: { edgeShift: 0, feather: 0, decontaminate: 0, preserveTexture: false, ...preview.refinement },
});
const key = (value: Parameters) => JSON.stringify(value);
export function ImageCutoutEditor({ project, node, onClose, onCreated, notify }: Props) {
  const t = useDesktopMessage();
  const [source] = useState(() => ({
    projectId: project.id,
    nodeId: node.id,
    asset: project.assets[node.assetId!] as MediaAsset,
  }));
  const [preview, setPreview] = useState<CutoutPreview>();
  const previewRef = useRef<CutoutPreview | undefined>(undefined);
  const [params, setParams] = useState<Parameters>();
  const desired = useRef<Parameters | undefined>(undefined),
    initial = useRef<Parameters | undefined>(undefined);
  const [busy, setBusy] = useState(true),
    [saving, setSaving] = useState(false),
    [error, setError] = useState<string | DesktopMessage>("");
  const [uncertain, setUncertain] = useState(false),
    operation = useRef<string | undefined>(undefined);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [mode, setMode] = useState<"keep" | "remove">("remove"),
    [size, setSize] = useState(40),
    [hardness, setHardness] = useState(1);
  const [sizeText, setSizeText] = useState("40"),
    [edgeTexts, setEdgeTexts] = useState({ edgeShift: "0", feather: "0", decontaminate: "0" });
  const [background, setBackground] = useState("checker"),
    [view, setView] = useState("result"),
    [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ x: 0.5, y: 0.5 }),
    [detail, setDetail] = useState<{ key: string; value: CutoutDetail }>(),
    [detailError, setDetailError] = useState("");
  const detailQueue = useRef(Promise.resolve()),
    detailRequest = useRef(0);
  const [drawing, setDrawing] = useState<CutoutStroke>();
  const drag = useRef<CutoutStroke | undefined>(undefined);
  const [undo, setUndo] = useState<Parameters[]>([]),
    [redo, setRedo] = useState<Parameters[]>([]);
  const stage = useRef<HTMLElement | null>(null),
    [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 40 && element.clientHeight > 40)
        setStageSize({ width: element.clientWidth - 40, height: element.clientHeight - 40 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const mounted = useRef(false),
    running = useRef(false),
    rendered = useRef("");
  const generation = useRef(0);
  const draftRelease = useRef<(() => void) | undefined>(undefined);
  const dialog = useRef<HTMLDivElement | null>(null);
  const changed = Boolean(params && initial.current && key(params) !== key(initial.current));
  const sourceValid =
    project.id === source.projectId &&
    project.nodes.some(n => n.id === source.nodeId && n.assetId === source.asset.id) &&
    JSON.stringify(project.assets[source.asset.id]) === JSON.stringify(source.asset);
  const sourceValidRef = useRef(sourceValid);
  sourceValidRef.current = sourceValid;
  const region = preview
    ? (() => {
        const width = Math.min(1200, preview.width, Math.max(1, Math.floor(stageSize.width))),
          height = Math.min(1200, preview.height, Math.max(1, Math.floor(stageSize.height)));
        return {
          left: Math.max(0, Math.min(preview.width - width, Math.round(center.x * preview.width - width / 2))),
          top: Math.max(0, Math.min(preview.height - height, Math.round(center.y * preview.height - height / 2))),
          width,
          height,
        };
      })()
    : undefined;
  const detailKey =
    zoom === 0 && preview && region ? JSON.stringify([preview.previewId, preview.previewVersion, region, view]) : "";
  const detailReady = Boolean(detailKey && detail?.key === detailKey);
  useEffect(() => {
    const request = ++detailRequest.current;
    drag.current = undefined;
    setDrawing(undefined);
    setDetailError("");
    if (!detailKey || !preview || !region) return;
    const current = preview,
      area = region;
    detailQueue.current = detailQueue.current.then(async () => {
      if (!mounted.current || detailRequest.current !== request) return;
      try {
        const value = await window.studio.inspectCutout({
          projectId: source.projectId,
          nodeId: source.nodeId,
          assetId: source.asset.id,
          expectedVersion: current.expectedVersion,
          previewId: current.previewId,
          previewVersion: current.previewVersion,
          region: area,
          view: view as CutoutDetail["view"],
          background: "transparent",
        });
        if (mounted.current && detailRequest.current === request) setDetail({ key: detailKey, value });
      } catch (e) {
        if (mounted.current && detailRequest.current === request) setDetailError(String(e));
      }
    });
    return () => {
      if (detailRequest.current === request) detailRequest.current++;
    };
  }, [detailKey]);
  useEffect(() => {
    mounted.current = true;
    dialog.current?.focus();
    const ownGeneration = ++generation.current;
    void window.studio
      .previewCutout({ projectId: source.projectId, nodeId: source.nodeId, assetId: source.asset.id })
      .then(result => {
        if (!mounted.current || generation.current !== ownGeneration) return;
        const next = parameters(result);
        previewRef.current = result;
        desired.current = next;
        initial.current = next;
        rendered.current = key(next);
        setParams(next);
        setEdgeTexts({
          edgeShift: String(next.refinement.edgeShift),
          feather: String(next.refinement.feather),
          decontaminate: String(next.refinement.decontaminate),
        });
        setPreview(result);
        setError("");
      })
      .catch(e => {
        if (mounted.current && generation.current === ownGeneration) setError(String(e));
      })
      .finally(() => {
        if (mounted.current && generation.current === ownGeneration) setBusy(false);
      });
    return () => {
      mounted.current = false;
      draftRelease.current?.();
      void window.studio.closeCutout().catch(() => {});
    };
  }, [source]);
  useEffect(() => {
    if (saving) return;
    draftRelease.current = registerProjectDraft(
      source.projectId,
      `cutout:${source.nodeId}`,
      async () => !changed && !busy,
    );
    return () => {
      draftRelease.current?.();
      draftRelease.current = undefined;
    };
  }, [source, changed, busy, saving]);
  const render = async () => {
    if (running.current || !previewRef.current || !desired.current) return;
    running.current = true;
    setBusy(true);
    try {
      while (mounted.current && desired.current && rendered.current !== key(desired.current)) {
        const wanted = desired.current,
          wantedKey = key(wanted),
          current = previewRef.current;
        const result = await window.studio.previewCutout({
          projectId: source.projectId,
          nodeId: source.nodeId,
          assetId: source.asset.id,
          previewId: current.previewId,
          edit: {
            operation: "cutout",
            instances: wanted.selected,
            strokes: wanted.strokes,
            refinement: wanted.refinement,
          },
        });
        if (!mounted.current) return;
        previewRef.current = result;
        rendered.current = wantedKey;
        setPreview(result);
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (!params || !previewRef.current || rendered.current === key(params)) return;
    const timer = setTimeout(() => {
      void render();
    }, 120);
    return () => clearTimeout(timer);
  }, [params]);
  const change = (next: Parameters, history = true, syncNumbers = true) => {
    if (!params || saving || uncertain) return;
    if (history) {
      setUndo(old => [...old, params].slice(-50));
      setRedo([]);
    }
    desired.current = next;
    setParams(next);
    if (syncNumbers)
      setEdgeTexts({
        edgeShift: String(next.refinement.edgeShift),
        feather: String(next.refinement.feather),
        decontaminate: String(next.refinement.decontaminate),
      });
    setError("");
  };
  const validNumber = (text: string, min: number, max: number, integer = false) =>
    text.trim() !== "" &&
    Number.isFinite(Number(text)) &&
    Number(text) >= min &&
    Number(text) <= max &&
    (!integer || Number.isInteger(Number(text)));
  const numberError = !validNumber(sizeText, 1, 250)
    ? t("imageCutout.invalidSize")
    : !validNumber(edgeTexts.edgeShift, -8, 8, true)
      ? t("imageCutout.invalidShift")
      : !validNumber(edgeTexts.feather, 0, 8)
        ? t("imageCutout.invalidFeather")
        : !validNumber(edgeTexts.decontaminate, 0, 1)
          ? t("imageCutout.invalidSpill")
          : "";
  const stepNumber = (
    event: KeyboardEvent<HTMLInputElement>,
    text: string,
    min: number,
    max: number,
    step: number,
    set: (value: string) => void,
  ) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const base = validNumber(text, min, max) ? Number(text) : min;
    set(
      String(Math.max(min, Math.min(max, Math.round((base + (event.key === "ArrowUp" ? step : -step)) * 1e6) / 1e6))),
    );
  };
  const history = (direction: "undo" | "redo") => {
    if (!params) return;
    const from = direction === "undo" ? undo : redo;
    if (!from.length) return;
    const next = from[from.length - 1];
    if (direction === "undo") {
      setUndo(from.slice(0, -1));
      setRedo(old => [...old, params]);
    } else {
      setRedo(from.slice(0, -1));
      setUndo(old => [...old, params]);
    }
    change(next, false);
  };
  const close = () => {
    if (saving) return;
    if (changed) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect(),
      x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    return zoom === 0 && region && preview
      ? {
          x: ((region.left + x * region.width) / preview.width) * 1000,
          y: ((region.top + y * region.height) / preview.height) * 1000,
        }
      : { x: x * 1000, y: y * 1000 };
  };
  const down = (event: PointerEvent<SVGSVGElement>) => {
    if (
      event.button !== 0 ||
      !params ||
      saving ||
      numberError ||
      view === "original" ||
      !sourceValid ||
      uncertain ||
      (zoom === 0 && (!detailReady || busy || rendered.current !== key(params)))
    )
      return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: uid(), mode, size, hardness, points: [point(event)] };
    setDrawing(drag.current);
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    const p = point(event),
      last = drag.current.points.at(-1)!;
    if (Math.abs(p.x - last.x) + Math.abs(p.y - last.y) < 0.5 || drag.current.points.length >= 10000) return;
    drag.current = { ...drag.current, points: [...drag.current.points, p] };
    setDrawing(drag.current);
  };
  const up = () => {
    if (drag.current && params) {
      const stroke = drag.current;
      drag.current = undefined;
      setDrawing(undefined);
      change({ ...params, strokes: [...params.strokes, stroke] });
    }
  };
  const apply = async () => {
    const current = previewRef.current;
    if (
      !current ||
      !params ||
      busy ||
      saving ||
      error ||
      numberError ||
      !sourceValidRef.current ||
      rendered.current !== key(params)
    )
      return;
    setSaving(true);
    draftRelease.current?.();
    draftRelease.current = undefined;
    operation.current ??= uid();
    try {
      const result = await window.studio.commitCutout({
        projectId: source.projectId,
        nodeId: source.nodeId,
        expectedVersion: current.expectedVersion,
        operationId: operation.current,
        previewId: current.previewId,
        previewVersion: current.previewVersion,
      });
      if (result.state !== "completed") {
        setError(result.message ?? { id: "imageCutout.saveUncertain" });
        setUncertain(result.state !== "failed");
        if (result.state === "failed") operation.current = undefined;
        return;
      }
      notify({ id: "imageCutout.saved" });
      onCreated?.(result.nodeIds ?? []);
      onClose();
    } catch (e) {
      setError(String(e));
      setUncertain(true);
    } finally {
      if (mounted.current) setSaving(false);
    }
  };
  const checkStatus = async () => {
    if (!operation.current) return;
    setSaving(true);
    try {
      const result = await window.studio.cutoutStatus({ projectId: source.projectId, operationId: operation.current });
      if (result.state === "completed") {
        notify({ id: "imageCutout.confirmedSaved" });
        onCreated?.(result.nodeIds ?? []);
        onClose();
      } else if (result.state === "failed") {
        setUncertain(false);
        operation.current = undefined;
        setError(result.message ?? { id: "imageCutout.saveFailed" });
      } else
        setError(
          result.state === "not_found" ? { id: "imageCutout.saveNotFound" } : { id: "imageCutout.stillUncertain" },
        );
    } catch (e) {
      setError(String(e));
    } finally {
      if (mounted.current) setSaving(false);
    }
  };
  const original = project.assets[source.asset.cutoutLayer?.baseAssetId ?? source.asset.id] ?? source.asset;
  const pending = Boolean(params && rendered.current !== key(params));
  const fit = preview ? Math.min(stageSize.width / preview.width, stageSize.height / preview.height) : 1;
  const pan = (dx: number, dy: number) => {
    if (!preview || !region) return;
    setCenter({
      x:
        (Math.max(0, Math.min(preview.width - region.width, region.left + dx * region.width * 0.75)) +
          region.width / 2) /
        preview.width,
      y:
        (Math.max(0, Math.min(preview.height - region.height, region.top + dy * region.height * 0.75)) +
          region.height / 2) /
        preview.height,
    });
  };
  return (
    <>
      <div
        ref={dialog}
        tabIndex={-1}
        className="cutout-editor"
        role="dialog"
        aria-modal="true"
        aria-label={t("imageCutout.title")}
        onKeyDown={e => {
          if (e.key === "Tab") {
            const controls = [
              ...e.currentTarget.querySelectorAll<HTMLElement>(
                "button:not(:disabled),input:not(:disabled),select:not(:disabled)",
              ),
            ];
            if (
              controls.length &&
              ((e.shiftKey && (document.activeElement === controls[0] || document.activeElement === dialog.current)) ||
                (!e.shiftKey && document.activeElement === controls.at(-1)))
            ) {
              e.preventDefault();
              (e.shiftKey ? controls.at(-1) : controls[0])?.focus();
            }
          }
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
          if (
            (e.metaKey || e.ctrlKey) &&
            (e.key.toLowerCase() === "z" || (!e.shiftKey && !e.altKey && e.key.toLowerCase() === "y")) &&
            !(e.target instanceof HTMLInputElement)
          ) {
            e.preventDefault();
            history(e.key.toLowerCase() === "y" || e.shiftKey ? "redo" : "undo");
          }
        }}
      >
        <header>
          <div>
            <strong>{t("imageCutout.title")}</strong>
            <span>{t("imageCutout.local")}</span>
          </div>
          <button aria-label={t("imageCutout.close")} disabled={saving} onClick={close}>
            <X size={18} />
          </button>
        </header>
        <div className="cutout-workspace">
          <section
            ref={stage}
            style={zoom === 0 ? { overflow: "hidden" } : undefined}
            className={`cutout-stage cutout-bg-${background}`}
            aria-label={t("imageCutout.preview")}
          >
            {preview && (zoom !== 0 || detailReady) ? (
              <div
                className="cutout-image"
                style={{
                  width: zoom === 0 ? region!.width : preview.width * fit * zoom,
                  height: zoom === 0 ? region!.height : preview.height * fit * zoom,
                }}
              >
                <img
                  alt={
                    view === "mask"
                      ? t("imageCutout.maskImage")
                      : view === "original"
                        ? t("imageCutout.originalImage")
                        : t("imageCutout.resultImage")
                  }
                  draggable={false}
                  src={resolveMediaUrl(
                    zoom === 0
                      ? detail!.value.dataURL
                      : view === "original"
                        ? original.url
                        : view === "mask"
                          ? preview.maskDataURL
                          : preview.dataURL,
                  )}
                />
                <svg
                  aria-label={t("imageCutout.maskCanvas")}
                  viewBox={
                    zoom === 0
                      ? `0 0 ${region!.width} ${region!.height}`
                      : `0 0 1000 ${(1000 * preview.height) / preview.width}`
                  }
                  preserveAspectRatio="none"
                  onPointerDown={down}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={() => {
                    drag.current = undefined;
                    setDrawing(undefined);
                  }}
                >
                  {drawing && (
                    <path
                      d={drawing.points
                        .map(
                          (p, i) =>
                            `${i ? "L" : "M"}${zoom === 0 ? (p.x * preview.width) / 1000 - region!.left : p.x} ${zoom === 0 ? (p.y * preview.height) / 1000 - region!.top : (p.y * preview.height) / preview.width}`,
                        )
                        .join(" ")}
                      fill="none"
                      stroke={drawing.mode === "keep" ? "#4fdf91" : "#ff815f"}
                      opacity=".6"
                      strokeWidth={
                        (drawing.size * Math.min(preview.width, preview.height)) / (zoom === 0 ? 1000 : preview.width)
                      }
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                </svg>
              </div>
            ) : (
              <div className="cutout-empty">
                {zoom === 0 && preview ? (
                  detailError ? (
                    stepRunErrorMessage(detailError)
                  ) : (
                    t("imageCutout.readingPixels")
                  )
                ) : busy ? (
                  <>
                    <LoaderCircle size={24} />
                    {t("imageCutout.detecting")}
                  </>
                ) : (
                  t("imageCutout.previewFailed")
                )}
              </div>
            )}
            {preview && busy && (
              <div className="cutout-status" role="status">
                {t("imageCutout.updating")}
              </div>
            )}
          </section>
          <aside>
            <p>{t("imageCutout.help")}</p>
            <fieldset disabled={!params || saving || uncertain}>
              <legend>{t("imageCutout.keepSubjects")}</legend>
              <div className="cutout-instances">
                {preview?.instances.map(id => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={params?.selected.includes(id) ?? false}
                      onChange={e => {
                        if (!params) return;
                        const selected = e.target.checked
                          ? [...params.selected, id]
                          : params.selected.filter(v => v !== id);
                        if (selected.length) change({ ...params, selected });
                      }}
                    />
                    {t("imageCutout.subject", { id })}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset disabled={!params || saving || uncertain}>
              <legend>{t("imageCutout.refine")}</legend>
              <div className="cutout-actions">
                <button aria-pressed={mode === "keep"} onClick={() => setMode("keep")}>
                  {t("imageCutout.keep")}
                </button>
                <button aria-pressed={mode === "remove"} onClick={() => setMode("remove")}>
                  {t("imageCutout.remove")}
                </button>
              </div>
              <label>
                {t("imageCutout.size")}
                <input
                  className="cutout-number"
                  aria-label={t("imageCutout.size")}
                  type="text"
                  inputMode="decimal"
                  value={sizeText}
                  aria-invalid={!validNumber(sizeText, 1, 250)}
                  onKeyDown={e =>
                    stepNumber(e, sizeText, 1, 250, 1, value => {
                      setSizeText(value);
                      setSize(Number(value));
                    })
                  }
                  onChange={e => {
                    setSizeText(e.target.value);
                    if (validNumber(e.target.value, 1, 250)) setSize(Number(e.target.value));
                  }}
                />
              </label>
              <label>
                {t("imageCutout.hardness")}
                <input
                  aria-label={t("imageCutout.hardness")}
                  type="range"
                  min="0"
                  max="1"
                  step=".05"
                  value={hardness}
                  onChange={e => setHardness(Number(e.target.value))}
                />
              </label>
              <div className="cutout-actions">
                <button aria-label={t("imageCutout.undoLabel")} disabled={!undo.length} onClick={() => history("undo")}>
                  <Undo2 size={15} />
                  {t("imageCutout.undo")}
                </button>
                <button aria-label={t("imageCutout.redoLabel")} disabled={!redo.length} onClick={() => history("redo")}>
                  <Redo2 size={15} />
                  {t("imageCutout.redo")}
                </button>
              </div>
              <button disabled={!params?.strokes.length} onClick={() => params && change({ ...params, strokes: [] })}>
                {t("imageCutout.clear")}
              </button>
              <small>{t("imageCutout.strokes", { count: params?.strokes.length ?? 0 })}</small>
            </fieldset>
            <fieldset disabled={!params || saving || uncertain}>
              <legend>{t("imageCutout.edge")}</legend>
              {(
                [
                  ["edgeShift", t("imageCutout.edgeShift"), -8, 8, 1],
                  ["feather", t("imageCutout.feather"), 0, 8, 0.5],
                  ["decontaminate", t("imageCutout.decontaminate"), 0, 1, 0.05],
                ] as const
              ).map(([name, label, min, max, step]) => {
                const update = (text: string) => {
                  setEdgeTexts(old => ({ ...old, [name]: text }));
                  if (params && validNumber(text, min, max, name === "edgeShift"))
                    change({ ...params, refinement: { ...params.refinement, [name]: Number(text) } }, true, false);
                };
                return (
                  <label key={name}>
                    {label}
                    <input
                      className="cutout-number"
                      aria-label={label}
                      type="text"
                      inputMode="decimal"
                      value={edgeTexts[name]}
                      aria-invalid={!validNumber(edgeTexts[name], min, max, name === "edgeShift")}
                      onKeyDown={e => stepNumber(e, edgeTexts[name], min, max, step, update)}
                      onChange={e => update(e.target.value)}
                    />
                  </label>
                );
              })}
              <label>
                <input
                  type="checkbox"
                  aria-label={t("imageCutout.texture")}
                  checked={params?.refinement.preserveTexture ?? false}
                  onChange={e =>
                    params &&
                    change({ ...params, refinement: { ...params.refinement, preserveTexture: e.target.checked } })
                  }
                />
                {t("imageCutout.textureLabel")}
              </label>
              <small>{t("imageCutout.edgeHelp")}</small>
            </fieldset>
            <fieldset disabled={saving}>
              <legend>{t("imageCutout.view")}</legend>
              <label>
                {t("imageCutout.previewMode")}
                <Select
                  size="sm"
                  disabled={saving}
                  aria-label={t("imageCutout.previewMode")}
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "result", label: t("imageCutout.result") },
                    { value: "original", label: t("imageCutout.original") },
                    { value: "mask", label: t("imageCutout.mask") },
                  ]}
                />
              </label>
              <label>
                {t("imageCutout.background")}
                <Select
                  size="sm"
                  disabled={saving}
                  aria-label={t("imageCutout.previewBackground")}
                  value={background}
                  onChange={setBackground}
                  options={[
                    { value: "checker", label: t("imageCutout.checker") },
                    { value: "white", label: t("imageCutout.white") },
                    { value: "dark", label: t("imageCutout.dark") },
                  ]}
                />
              </label>
              <label>
                {t("imageCutout.zoom")}
                <Select
                  size="sm"
                  disabled={saving}
                  aria-label={t("imageCutout.zoom")}
                  value={String(zoom)}
                  onChange={v => setZoom(Number(v))}
                  options={[
                    { value: "1", label: t("imageCutout.fit") },
                    { value: "2", label: t("imageCutout.zoom2") },
                    { value: "4", label: t("imageCutout.zoom4") },
                    { value: "0", label: t("imageCutout.pixelZoom") },
                  ]}
                />
              </label>
              {zoom === 0 && preview && region && (
                <>
                  <small>{t("imageCutout.detailRegion", region)}</small>
                  <div className="cutout-actions">
                    <button aria-label={t("imageCutout.left")} disabled={!region.left} onClick={() => pan(-1, 0)}>
                      ←
                    </button>
                    <button aria-label={t("imageCutout.up")} disabled={!region.top} onClick={() => pan(0, -1)}>
                      ↑
                    </button>
                    <button
                      aria-label={t("imageCutout.down")}
                      disabled={region.top + region.height >= preview.height}
                      onClick={() => pan(0, 1)}
                    >
                      ↓
                    </button>
                    <button
                      aria-label={t("imageCutout.right")}
                      disabled={region.left + region.width >= preview.width}
                      onClick={() => pan(1, 0)}
                    >
                      →
                    </button>
                  </div>
                  <button onClick={() => setCenter({ x: 0.5, y: 0.5 })}>{t("imageCutout.center")}</button>
                </>
              )}
            </fieldset>
          </aside>
        </div>
        <footer>
          <div>
            {!sourceValid ? (
              <span role="alert">{t("imageCutout.sourceChanged")}</span>
            ) : error || numberError || detailError ? (
              <span role="alert">
                {typeof error === "object"
                  ? t(error.id, error.values)
                  : error
                    ? stepRunErrorMessage(error)
                    : numberError || stepRunErrorMessage(detailError)}
              </span>
            ) : (
              <span>
                {preview
                  ? t("imageCutout.unsavedPreview", { width: preview.width, height: preview.height })
                  : t("imageCutout.preparing")}
                {pending && ` · ${t("imageCutout.pending")}`}
              </span>
            )}
          </div>
          {uncertain && (
            <button disabled={saving} onClick={() => void checkStatus()}>
              {t("imageCutout.checkSave")}
            </button>
          )}
          <button
            className="cutout-save"
            disabled={
              !preview ||
              busy ||
              pending ||
              saving ||
              Boolean(error || numberError) ||
              (zoom === 0 && !detailReady) ||
              !sourceValid ||
              uncertain ||
              Boolean(source.asset.cutoutLayer && !changed)
            }
            onClick={() => void apply()}
          >
            {saving ? <LoaderCircle size={16} /> : <Check size={16} />}
            {t("imageCutout.save")}
          </button>
        </footer>
      </div>
      {discardOpen && (
        <Modal title={t("imageCutout.discardTitle")} onClose={() => setDiscardOpen(false)}>
          <div className="node-deletion-confirmation">
            <p>{t("imageCutout.discardHelp")}</p>
            <footer>
              <button type="button" className="secondary" autoFocus onClick={() => setDiscardOpen(false)}>
                {t("imageCutout.continueEditing")}
              </button>
              <button type="button" className="primary" onClick={onClose}>
                {t("imageCutout.discardClose")}
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}
