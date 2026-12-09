/** Native-owned, public diagnostics only. Never include paths or environment values. */
export interface NativeBuildInfo {
  version: string;
  revision: string | null;
  dirty: boolean | null;
  builtAt: string;
}

export interface RuntimeInfo {
  appVersion: string;
  build: NativeBuildInfo | null;
  mode: "packaged" | "development";
  dataDirectory: "default" | "custom";
  renderer: "bundled" | "development-server";
  startedAt: string;
}

export interface RuntimeInfoAPI {
  getRuntimeInfo(): Promise<RuntimeInfo>;
}

/** Treat absent/legacy build metadata as unknown, never as the current checkout. */
export function isNativeBuildInfo(value: unknown): value is NativeBuildInfo {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.version === "string" &&
    candidate.version.length > 0 &&
    candidate.version.length <= 100 &&
    (candidate.revision === null ||
      (typeof candidate.revision === "string" &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidate.revision))) &&
    (candidate.dirty === null || typeof candidate.dirty === "boolean") &&
    isTimestamp(candidate.builtAt)
  );
}

export function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

export function isRuntimeInfo(value: unknown): value is RuntimeInfo {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.appVersion === "string" &&
    candidate.appVersion.length > 0 &&
    candidate.appVersion.length <= 100 &&
    (candidate.build === null || isNativeBuildInfo(candidate.build)) &&
    (candidate.mode === "packaged" || candidate.mode === "development") &&
    (candidate.dataDirectory === "default" ||
      candidate.dataDirectory === "custom") &&
    (candidate.renderer === "bundled" ||
      candidate.renderer === "development-server") &&
    isTimestamp(candidate.startedAt)
  );
}
