import { constants as fsConstants, promises as fs } from "node:fs";
import path from "node:path";
import type {
  DiagnosticCheckItem,
  DiagnosticsReport,
  StorageSummary,
} from "../../../../packages/shared/ipc/desktop-diagnostics";

const PROTECTED_NAMES = new Set(["projects", "assets", "credentials"]);
const PROXY_ENV_KEYS = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
] as const;

const DISK_ERROR_BYTES = 500 * 1024 * 1024;
const DISK_WARN_BYTES = 2 * 1024 * 1024 * 1024;

function isIgnorableReadError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "EACCES";
}

function isIgnorableClearError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "EBUSY" || code === "EPERM";
}

function uniqueResolvedDirs(dirs: string[]): string[] {
  return [...new Set(dirs.map((dir) => path.resolve(dir)))];
}

export async function directoryBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isIgnorableReadError(error)) return 0;
    throw error;
  }

  let total = 0;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await directoryBytes(entryPath);
    } else if (entry.isFile()) {
      try {
        const stat = await fs.lstat(entryPath);
        total += stat.size;
      } catch (error) {
        if (!isIgnorableReadError(error)) throw error;
      }
    }
  }
  return total;
}

export async function readStorageSummary(
  dataDir: string,
  cacheDirs: string[],
): Promise<StorageSummary> {
  const uniqueCacheDirs = uniqueResolvedDirs(cacheDirs);
  const [dataBytes, cacheSizes, fsStats] = await Promise.all([
    directoryBytes(dataDir),
    Promise.all(uniqueCacheDirs.map((dir) => directoryBytes(dir))),
    fs.statfs(dataDir),
  ]);
  const cacheBytes = cacheSizes.reduce((sum, size) => sum + size, 0);
  const freeBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
  const totalBytes = Number(fsStats.blocks) * Number(fsStats.bsize);
  return {
    dataDir,
    dataBytes,
    cacheBytes,
    freeBytes,
    totalBytes,
  };
}

export async function clearTempCacheDirs(
  dataDir: string,
  cacheDirs: string[],
): Promise<{ freedBytes: number; summary: StorageSummary }> {
  const resolvedDataDir = path.resolve(dataDir);
  const uniqueCacheDirs = uniqueResolvedDirs(cacheDirs);
  const before = await readStorageSummary(dataDir, uniqueCacheDirs);

  for (const dir of uniqueCacheDirs) {
    if (dir === resolvedDataDir) continue;
    if (PROTECTED_NAMES.has(path.basename(dir).toLowerCase())) continue;

    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (isIgnorableClearError(error)) continue;
      throw error;
    }

    for (const entry of entries) {
      if (PROTECTED_NAMES.has(entry.name.toLowerCase())) continue;
      const target = path.join(dir, entry.name);
      try {
        await fs.rm(target, { recursive: true, force: true });
      } catch (error) {
        if (!isIgnorableClearError(error)) throw error;
      }
    }
  }

  const summary = await readStorageSummary(dataDir, uniqueCacheDirs);
  return {
    freedBytes: Math.max(0, before.cacheBytes - summary.cacheBytes),
    summary,
  };
}

export async function runDesktopDiagnostics(opts: {
  dataDir: string;
  checkFfmpeg: () => Promise<string>;
  checkMcpBridge: () => Promise<{ ready: boolean; detail: string }>;
  secureStorageAvailable: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<DiagnosticsReport> {
  const checks: DiagnosticCheckItem[] = [];

  try {
    await fs.access(opts.dataDir, fsConstants.R_OK | fsConstants.W_OK);
    checks.push({ id: "dataDir", status: "ok", detail: opts.dataDir });
  } catch (error) {
    checks.push({
      id: "dataDir",
      status: "error",
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    const stat = await fs.statfs(opts.dataDir);
    const free = Number(stat.bavail) * Number(stat.bsize);
    const detail = `${(free / 1e9).toFixed(1)} GB free`;
    const status =
      free < DISK_ERROR_BYTES
        ? "error"
        : free < DISK_WARN_BYTES
          ? "warn"
          : "ok";
    checks.push({ id: "diskSpace", status, detail });
  } catch (error) {
    checks.push({
      id: "diskSpace",
      status: "error",
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    const raw = await opts.checkFfmpeg();
    const firstLine = (raw.split(/\r?\n/)[0] ?? "").trim().slice(0, 80);
    checks.push({
      id: "ffmpeg",
      status: "ok",
      detail: firstLine || "FFmpeg ready",
    });
  } catch (error) {
    checks.push({
      id: "ffmpeg",
      status: "error",
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    const bridge = await opts.checkMcpBridge();
    checks.push({
      id: "mcpBridge",
      status: bridge.ready ? "ok" : "warn",
      detail: bridge.detail,
    });
  } catch (error) {
    checks.push({
      id: "mcpBridge",
      status: "error",
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  checks.push({
    id: "secureStorage",
    status: opts.secureStorageAvailable ? "ok" : "warn",
    detail: opts.secureStorageAvailable
      ? "OS keychain active"
      : "Fallback local key",
  });

  const env = opts.env ?? process.env;
  const hasProxy = PROXY_ENV_KEYS.some((key) => Boolean(env[key]?.trim()));
  checks.push({
    id: "networkProxy",
    status: "ok",
    detail: hasProxy ? "Proxy configured" : "Direct connection",
  });

  return {
    checkedAt: new Date().toISOString(),
    checks,
  };
}
