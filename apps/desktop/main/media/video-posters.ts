import { constants, promises as fs, type BigIntStats } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import sharp from "sharp";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import type { VideoPosterFrame } from "../../../../packages/shared/media/video-posters";
import { executable, runMedia } from "./media";

const MAX_SOURCE_BYTES = 4n * 1024n ** 3n;
const MAX_POSTER_BYTES = 1024 * 1024;
const MAX_EDGE = 640;

class PosterError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAt?: number,
  ) {
    super(message);
  }
}
const cancelled = () => new PosterError("Poster request cancelled", 499);
const identity = (stat: BigIntStats): string =>
  [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");

export interface PosterSource {
  frame?: VideoPosterFrame;
  path: string;
  identity: string;
  key: string;
}
type Decoder = (source: PosterSource, signal: AbortSignal) => Promise<Buffer>;

/**
 * Decode a single first frame from an inherited, seekable descriptor. Restricted
 * demuxers and an fd-only input protocol prevent playlists/network/external
 * references; the renderer never supplies a filename or FFmpeg arguments.
 */
export async function decodeFirstVideoPoster(
  source: PosterSource,
  signal: AbortSignal,
): Promise<Buffer> {
  if (signal.aborted) throw cancelled();
  const binary = await executable("ffmpeg");
  let tailStart = 0;
  if (source.frame === "last") {
    const metadata = JSON.parse(await runMedia("ffprobe", ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm", "-show_streams", "-show_format", "-of", "json", source.path]));
    const stream = metadata.streams?.find((s: {codec_type?: string; disposition?: {attached_pic?: number}}) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
    const duration = Number(stream?.duration ?? metadata.format?.duration);
    if (!stream || !Number.isFinite(duration) || duration <= 0) throw new PosterError("Unknown video duration", 422);
    const offset = Math.max(0, (Number(stream.start_time) || 0) - (Number(metadata.format?.start_time) || 0));
    tailStart = Math.max(0, offset + duration - 2);
  }
  const file = await fs.open(
    source.path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    if (
      identity(await file.stat({ bigint: true })) !== source.identity ||
      (await fs.realpath(source.path)) !== source.path
    )
      throw new PosterError("Video source changed", 409);
    if (signal.aborted) throw cancelled();
    const bytes = await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(
        binary,
        [
          "-hide_banner",
          "-v",
          "error",
          "-nostdin",
          "-xerror",
          "-threads",
          "1",
          "-filter_threads",
          "1",
          "-max_alloc",
          "134217728",
          "-protocol_whitelist",
          "fd",
          "-format_whitelist",
          "mov,matroska,webm",
          "-fd",
          "3",
          ...(source.frame === "last" ? ["-ss", String(tailStart)] : []),
          "-i",
          "fd:",
          "-map",
          "0:V:0",
          "-an",
          "-sn",
          "-dn",
          "-frames:v",
          "1",
          "-vf",
          `${source.frame === "cover" ? "thumbnail=n=30," : ""}scale=w='min(${MAX_EDGE},iw)':h='min(${MAX_EDGE},ih)':force_original_aspect_ratio=decrease${source.frame === "last" ? ",reverse" : ""}`,
          "-c:v",
          "mjpeg",
          "-q:v",
          "3",
          "-threads",
          "1",
          "-f",
          "image2pipe",
          "pipe:1",
        ],
        {
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe", file.fd],
        },
      );
      const chunks: Buffer[] = [];
      let size = 0;
      let failure: Error | undefined;
      const stop = (error: Error) => {
        failure ??= error;
        child.kill("SIGKILL");
      };
      const abort = () => stop(cancelled());
      const timer = setTimeout(
        () => stop(new PosterError("Video poster timed out", 504)),
        30_000,
      );
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      child.stdout!.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_POSTER_BYTES)
          stop(new PosterError("Video poster exceeds size limit", 422));
        else if (!failure) chunks.push(chunk);
      });
      // Drain diagnostics, but do not retain or expose filenames in responses.
      child.stderr!.resume();
      child.once("error", (error) => {
        failure ??= error;
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (failure) reject(failure);
        else if (code !== 0 || !size)
          reject(new PosterError("Video poster cannot be decoded", 422));
        else resolve(Buffer.concat(chunks, size));
      });
    });
    const metadata = await sharp(bytes, {
      limitInputPixels: MAX_EDGE ** 2,
    }).metadata();
    if (
      metadata.format !== "jpeg" ||
      !metadata.width ||
      !metadata.height ||
      metadata.width > MAX_EDGE ||
      metadata.height > MAX_EDGE
    )
      throw new PosterError("Invalid video poster", 422);
    return bytes;
  } finally {
    await file.close();
  }
}

interface Waiter {
  resolve: (bytes: Buffer) => void;
  reject: (error: unknown) => void;
  cleanup: () => void;
}
interface Job {
  source: PosterSource;
  asset: Pick<MediaAsset, "kind" | "path">;
  controller: AbortController;
  waiters: Set<Waiter>;
  active: boolean;
}

/** Bounded, reconstructible previews. No project writes, derivative files, or paid jobs. */
export class VideoPosterService {
  private readonly cache = new Map<string, Buffer>();
  private readonly failures = new Map<string, number>();
  private readonly jobs = new Map<string, Job>();
  private readonly queue: Job[] = [];
  private bytes = 0;
  private active = 0;
  private disposed = false;
  private readonly limits: {
    concurrency: number;
    queued: number;
    entries: number;
    bytes: number;
  };
  private readonly decode: Decoder;

  constructor(
    private readonly assetDirectory: string,
    options: Partial<{
      concurrency: number;
      queued: number;
      entries: number;
      bytes: number;
      decode: Decoder;
    }> = {},
  ) {
    this.limits = {
      concurrency: options.concurrency ?? 2,
      queued: options.queued ?? 128,
      entries: options.entries ?? 128,
      bytes: options.bytes ?? 32 * 1024 * 1024,
    };
    for (const value of Object.values(this.limits))
      if (!Number.isSafeInteger(value) || value < 1)
        throw new Error("Invalid poster service limit");
    this.decode = options.decode ?? decodeFirstVideoPoster;
  }

  stats() {
    return {
      active: this.active,
      queued: this.queue.length,
      cached: this.cache.size,
      bytes: this.bytes,
      failures: this.failures.size,
      waiting: [...this.jobs.values()].reduce(
        (count, job) => count + job.waiters.size,
        0,
      ),
    };
  }

  private async source(asset: Pick<MediaAsset, "kind" | "path">, frame: VideoPosterFrame = "first"): Promise<PosterSource> {
    if (asset.kind !== "video") throw new PosterError("Video not found", 404);
    const root = await fs.realpath(this.assetDirectory);
    const file = await fs.realpath(asset.path);
    if (!file.startsWith(root + path.sep))
      throw new PosterError("Video outside asset directory", 403);
    const stat = await fs.stat(file, { bigint: true });
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SOURCE_BYTES)
      throw new PosterError("Video source unavailable", 422);
    const signature = identity(stat);
    return {
      path: file,
      identity: signature,
      key: JSON.stringify([root, file, signature, frame]),
      frame,
    };
  }

  private remember(key: string, bytes: Buffer) {
    if (bytes.length > this.limits.bytes) return;
    const previous = this.cache.get(key);
    if (previous) this.bytes -= previous.length;
    this.cache.delete(key);
    this.cache.set(key, bytes);
    this.bytes += bytes.length;
    while (
      this.cache.size > this.limits.entries ||
      this.bytes > this.limits.bytes
    ) {
      const first = this.cache.keys().next().value!;
      this.bytes -= this.cache.get(first)!.length;
      this.cache.delete(first);
    }
  }

  private pump() {
    while (
      !this.disposed &&
      this.active < this.limits.concurrency &&
      this.queue.length
    ) {
      const job = this.queue.shift()!;
      if (!job.waiters.size || job.controller.signal.aborted) continue;
      job.active = true;
      this.active++;
      void this.run(job);
    }
  }

  private async run(job: Job) {
    let bytes: Buffer | undefined;
    let failure: unknown;
    try {
      if ((await this.source(job.asset, job.source.frame)).key !== job.source.key)
        throw new PosterError("Video source changed", 409);
      bytes = await this.decode(job.source, job.controller.signal);
      if (
        !Buffer.isBuffer(bytes) ||
        !bytes.length ||
        bytes.length > MAX_POSTER_BYTES
      )
        throw new PosterError("Video poster exceeds size limit", 422);
      if (job.controller.signal.aborted) throw cancelled();
      if ((await this.source(job.asset, job.source.frame)).key !== job.source.key)
        throw new PosterError("Video source changed", 409);
      if (job.controller.signal.aborted || this.disposed) throw cancelled();
      this.remember(job.source.key, bytes);
    } catch (error) {
      failure = error;
      if (
        !job.controller.signal.aborted &&
        !this.disposed &&
        !(error instanceof PosterError && error.status === 409)
      ) {
        const retryAt = Date.now() + 60_000;
        this.failures.delete(job.source.key);
        this.failures.set(job.source.key, retryAt);
        failure = new PosterError(
          error instanceof Error ? error.message : "Video poster unavailable",
          error instanceof PosterError ? error.status : 404,
          retryAt,
        );
        while (this.failures.size > this.limits.entries)
          this.failures.delete(this.failures.keys().next().value!);
      }
    } finally {
      for (const waiter of job.waiters) {
        waiter.cleanup();
        failure ? waiter.reject(failure) : waiter.resolve(bytes!);
      }
      job.waiters.clear();
      if (this.jobs.get(job.source.key) === job)
        this.jobs.delete(job.source.key);
      this.active--;
      this.pump();
    }
  }

  async poster(
    asset: Pick<MediaAsset, "kind" | "path">,
    signal = new AbortController().signal,
    frame: VideoPosterFrame = "first",
  ): Promise<Buffer> {
    if (this.disposed || signal.aborted) throw cancelled();
    const source = await this.source(asset, frame);
    if (this.disposed || signal.aborted) throw cancelled();
    const cached = this.cache.get(source.key);
    if (cached) {
      this.remember(source.key, cached);
      return cached;
    }
    const failedUntil = this.failures.get(source.key);
    if (failedUntil && failedUntil > Date.now())
      throw new PosterError(
        "Video poster temporarily unavailable",
        422,
        failedUntil,
      );
    this.failures.delete(source.key);
    let job = this.jobs.get(source.key);
    if (!job || job.controller.signal.aborted) {
      if (this.queue.length >= this.limits.queued)
        throw new PosterError("Video poster queue is full", 503);
      job = {
        source,
        asset: structuredClone(asset),
        controller: new AbortController(),
        waiters: new Set(),
        active: false,
      };
      this.jobs.set(source.key, job);
      this.queue.push(job);
    }
    const selected = job;
    return new Promise<Buffer>((resolve, reject) => {
      const abort = () => {
        selected.waiters.delete(waiter);
        waiter.cleanup();
        reject(cancelled());
        if (!selected.waiters.size) {
          selected.controller.abort();
          const queued = this.queue.indexOf(selected);
          if (queued >= 0) this.queue.splice(queued, 1);
          if (this.jobs.get(source.key) === selected)
            this.jobs.delete(source.key);
        }
      };
      const waiter: Waiter = {
        resolve,
        reject,
        cleanup: () => signal.removeEventListener("abort", abort),
      };
      selected.waiters.add(waiter);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      this.pump();
    });
  }

  async response(
    asset: MediaAsset | undefined,
    request: Request,
  ): Promise<Response> {
    const headers = {
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "Retry-After",
      "X-Content-Type-Options": "nosniff",
    };
    if (request.method !== "GET" && request.method !== "HEAD")
      return new Response(null, {
        status: 405,
        headers: { ...headers, Allow: "GET, HEAD" },
      });
    if (!asset) return new Response(null, { status: 404, headers });
    try {
      const frame = new URL(request.url).searchParams.get("frame");
      if (frame && frame !== "first" && frame !== "last" && frame !== "cover") return new Response(null, {status:400, headers});
      const bytes = await this.poster(asset, request.signal, (frame ?? "first") as VideoPosterFrame);
      return new Response(
        request.method === "HEAD" ? null : new Uint8Array(bytes),
        {
          headers: {
            ...headers,
            "Content-Type": "image/jpeg",
            "Content-Length": String(bytes.length),
          },
        },
      );
    } catch (error) {
      const remaining =
        error instanceof PosterError && error.retryAt
          ? Math.max(0, Math.ceil((error.retryAt - Date.now()) / 1000))
          : 0;
      return new Response(null, {
        status: error instanceof PosterError ? error.status : 404,
        headers: {
          ...headers,
          ...(remaining ? { "Retry-After": String(remaining) } : {}),
        },
      });
    }
  }

  dispose() {
    this.disposed = true;
    for (const job of this.jobs.values()) {
      job.controller.abort();
      for (const waiter of job.waiters) {
        waiter.cleanup();
        waiter.reject(cancelled());
      }
      job.waiters.clear();
    }
    this.jobs.clear();
    this.queue.length = 0;
    this.cache.clear();
    this.failures.clear();
    this.bytes = 0;
  }
}

/** Protocol boundary: only the current project may resolve IDs, never renderer paths. */
export async function videoPosterResponse(
  service: VideoPosterService,
  resolveCurrent: (id: string) => { projectId: string; asset?: MediaAsset },
  request: Request,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    if (
      url.protocol !== "studio-media:" ||
      url.hostname !== "poster" ||
      url.username ||
      url.password ||
      url.port
    )
      return new Response(null, { status: 404 });
    const id = decodeURIComponent(url.pathname.slice(1));
    const current = resolveCurrent(id);
    const source = current.asset;
    const response = await service.response(source, request);
    const latest = resolveCurrent(id);
    return latest.projectId === current.projectId &&
      latest.asset &&
      latest.asset.path === source?.path
      ? response
      : new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 404 });
  }
}
