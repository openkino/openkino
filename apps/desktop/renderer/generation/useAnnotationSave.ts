import { useEffect, useRef, useState } from "react";
import type {
  AnnotationSaveInfo,
  AnnotationSaveResult,
  AnnotationSaveSource,
  AnnotationSaveStatus,
} from "../../../../packages/shared/media/image-annotation-save";
import type { DoodleMark } from "../../../../packages/shared/media/image-doodle";

/** UI state only; durable admission, cancellation and receipts live in main. */
export function useAnnotationSave(source: AnnotationSaveSource, enabled: boolean) {
  const [info, setInfo] = useState<AnnotationSaveInfo>(),
    [pending, setPending] = useState<AnnotationSaveStatus>(),
    [loading, setLoading] = useState(enabled),
    [processing, setProcessing] = useState(false),
    [error, setError] = useState(""),
    [cancelRequested, setCancelRequested] = useState(false);
  const current = useRef<AnnotationSaveStatus | undefined>(undefined),
    running = useRef(false),
    mounted = useRef(false),
    generation = useRef(0);
  const assign = (value: AnnotationSaveStatus | undefined) => {
    const identity = value
      ? { projectId: value.projectId, nodeId: value.nodeId, operationId: value.operationId }
      : undefined;
    current.current = identity;
    if (mounted.current) setPending(identity);
  };
  const refresh = async () => {
    const token = ++generation.current;
    if (mounted.current) {
      setLoading(true);
      setError("");
    }
    try {
      const next = await window.studio.prepareImageAnnotation(source);
      if (!mounted.current || token !== generation.current) return;
      setInfo(next);
      assign(next.pendingSave);
      if (next.pendingSave) setError(next.pendingSave.result.message ?? "上次标注保存尚待核对；没有自动重新保存。");
    } catch (cause) {
      if (mounted.current && token === generation.current) {
        setInfo(undefined);
        setError(String(cause));
      }
    } finally {
      if (mounted.current && token === generation.current) setLoading(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    if (enabled) void refresh();
    return () => {
      mounted.current = false;
      generation.current++;
      if (running.current && current.current)
        void window.studio.cancelImageAnnotationSave(current.current).catch(() => {});
    };
  }, [enabled, source.projectId, source.nodeId, source.assetId]);
  const acknowledge = async () => {
    const request = current.current;
    if (!request) return;
    await window.studio.acknowledgeImageAnnotationSave(request);
    assign(undefined);
    if (mounted.current) setCancelRequested(false);
  };
  const settle = async (result: AnnotationSaveResult) => {
    if (result.state === "failed") {
      // A failed shared receipt explicitly means no project commit. Only that
      // confirmation permits a later, user-triggered save with a fresh ID.
      try {
        await acknowledge();
      } catch (cause) {
        if (mounted.current) setError(`未能确认保存记录：${String(cause)}`);
        return result;
      }
    }
    if (mounted.current && result.state !== "completed")
      setError(result.message ?? "保存状态未确认，请核对原操作；没有自动重做。");
    return result;
  };
  const save = async (marks: DoodleMark[], operationId = crypto.randomUUID()): Promise<AnnotationSaveResult> => {
    if (!enabled || !info || loading || running.current || current.current)
      throw Error("标注保存尚未就绪，请先核对上一次操作");
    const request = { projectId: source.projectId, nodeId: source.nodeId, operationId };
    assign(request);
    running.current = true;
    if (mounted.current) {
      setProcessing(true);
      setError("");
      setCancelRequested(false);
    }
    try {
      return await settle(
        await window.studio.commitImageAnnotation({
          ...source,
          expectedVersion: info.expectedVersion,
          operationId: request.operationId,
          marks,
        }),
      );
    } catch (cause) {
      const result = { state: "uncertain" as const, message: String(cause) };
      if (mounted.current) setError(`保存响应未确认：${String(cause)}；请核对原操作，不要重复保存。`);
      return result;
    } finally {
      running.current = false;
      if (mounted.current) setProcessing(false);
    }
  };
  const query = async (): Promise<AnnotationSaveResult> => {
    if (!current.current) throw Error("没有待核对的标注保存");
    return settle(await window.studio.imageAnnotationSaveStatus(current.current));
  };
  const cancel = async () => {
    if (!current.current) return;
    try {
      const result = await window.studio.cancelImageAnnotationSave(current.current);
      if (mounted.current) {
        setCancelRequested(result.cancelled);
        if (!result.cancelled) setError("处理可能已结束，请核对保存状态；没有自动重做。");
      }
    } catch (cause) {
      if (mounted.current) setError(String(cause));
    }
  };
  return {
    loading,
    processing,
    error,
    pending,
    cancelRequested,
    canSave: !enabled || Boolean(info && !loading && !pending && !processing),
    save,
    query,
    cancel,
    acknowledge,
    refresh,
  };
}
