import { useEffect, useInsertionEffect, useMemo, useRef, useState } from "react";
import { videoPosterURL, type VideoPosterFrame } from "../../../../packages/shared/media/video-posters";

const MAX_BYTES = 1024 * 1024;

/** Fetch once, validate the small local image, and release it with the visible node. */
export function useVideoPoster(assetId: string, assetURL: string, frame: VideoPosterFrame = "first") {
  const key = `${assetId}\n${assetURL}\n${frame}`;
  const [attempt, setAttempt] = useState(0);
  const resource = useMemo(() => ({
    status: "loading" as "loading" | "ready" | "failed",
    url: undefined as string | undefined,
  }), [key, attempt]);
  const releaseURL = () => {
    if (resource.url) URL.revokeObjectURL(resource.url);
    resource.url = undefined;
  };
  // Activity disconnects passive/layout effects while retaining its DOM. Keep
  // decoded covers valid until the asset changes or the component is deleted.
  useInsertionEffect(() => () => {
    if (resource.url) URL.revokeObjectURL(resource.url);
    resource.url = undefined;
  }, [resource]);
  const retryLocked = useRef(true);
  const latest = useRef({ key, attempt });
  latest.current = { key, attempt };
  const [, refreshClock] = useState(0);
  const [state, setState] = useState<{
    key: string;
    attempt: number;
    status: "loading" | "ready" | "failed";
    url?: string;
    retryAt?: number;
  }>({ key, attempt, status: "loading" });
  useEffect(() => {
    // A visibility change must neither reload a decoded cover nor retry a
    // failed request. Failed covers still require the explicit retry action.
    if (resource.status !== "loading") {
      retryLocked.current = resource.status !== "failed";
      return;
    }
    let active = true;
    let settled = false;
    let image: HTMLImageElement | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retryAt = 0;
    const controller = new AbortController();
    retryLocked.current = true;
    const release = () => {
      if (image) {
        image.onload = null;
        image.onerror = null;
        image.src = "";
      }
      if (resource.status !== "ready") releaseURL();
    };
    const fail = () => {
      if (!active || settled) return;
      settled = true;
      clearTimeout(timer);
      controller.abort();
      release();
      resource.status = "failed";
      retryLocked.current = false;
      setState({ key, attempt, status: "failed", retryAt });
    };
    setState({ key, attempt, status: "loading" });
    // StrictMode's abandoned mount does not initiate a duplicate native request.
    queueMicrotask(() => {
      if (!active) return;
      timer = setTimeout(fail, 40_000);
      void (async () => {
        const response = await fetch(videoPosterURL(assetId, frame), {
          signal: controller.signal,
          credentials: "omit",
          cache: "no-store",
        });
        if (!active || settled) return;
        if (!response.ok) {
          const seconds = Number(response.headers.get("Retry-After"));
          if (Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 60)
            retryAt = Date.now() + seconds * 1000;
          throw new Error("Local video poster unavailable");
        }
        const length = Number(response.headers.get("Content-Length"));
        if (
          response.headers.get("Content-Type") !== "image/jpeg" ||
          !Number.isSafeInteger(length) ||
          length < 1 ||
          length > MAX_BYTES
        )
          throw new Error("Invalid local video poster response");
        const blob = await response.blob();
        if (!active || settled) return;
        if (
          blob.type !== "image/jpeg" ||
          blob.size !== length ||
          blob.size > MAX_BYTES
        )
          throw new Error("Invalid local video poster body");
        resource.url = URL.createObjectURL(blob);
        image = new Image();
        image.onload = () => {
          if (!active || settled) return;
          settled = true;
          clearTimeout(timer);
          resource.status = "ready";
          setState({ key, attempt, status: "ready", url: resource.url });
        };
        image.onerror = fail;
        image.src = resource.url;
      })().catch(fail);
    });
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
      release();
    };
  }, [key, assetId, attempt, resource]);
  const status =
    state.key === key && state.attempt === attempt ? state.status : "loading";
  const retrySeconds =
    status === "failed"
      ? Math.max(0, Math.ceil(((state.retryAt ?? 0) - Date.now()) / 1000))
      : 0;
  useEffect(() => {
    if (status !== "failed" || !state.retryAt || state.retryAt <= Date.now())
      return;
    const timer = setInterval(() => {
      refreshClock((value) => value + 1);
      if (Date.now() >= state.retryAt!) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [status, state.retryAt]);
  const retry = () => {
    if (
      latest.current.key !== key ||
      latest.current.attempt !== attempt ||
      status !== "failed" ||
      retryLocked.current ||
      Date.now() < (state.retryAt ?? 0)
    )
      return;
    // Synchronous lock covers repeated events before React commits disabled UI.
    retryLocked.current = true;
    setAttempt((value) => value + 1);
  };
  return {
    status,
    url: status === "ready" ? state.url : undefined,
    retry,
    retrySeconds,
    isRetry: attempt > 0,
  };
}
