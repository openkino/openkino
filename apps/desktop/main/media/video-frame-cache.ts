import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

export const VIDEO_FRAME_CACHE_LIMITS = {
  entries: 512,
  bytes: 256 * 1024 ** 2,
  entryBytes: 3 * 1024 ** 2,
} as const;
const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const frameSchema = z
  .object({
    requestedTime: z.number().finite().nonnegative(),
    actualTime: z.number().finite().nonnegative(),
    mimeType: z.literal("image/jpeg"),
    data: z.string().max(2800000),
    width: z.number().int().positive().max(1024),
    height: z.number().int().positive().max(1024),
  })
  .strict();
export type CachedVideoFrame = z.infer<typeof frameSchema>;
type Flight = {
  controller: AbortController;
  promise: Promise<CachedVideoFrame | null>;
  users: number;
};
function abort(signal?: AbortSignal) {
  signal?.throwIfAborted();
}

/** Disposable derived data, never assets/project JSON. Keys include the decoder policy. */
export class VideoFrameCache {
  private identities = new Map<string, string>();
  private probes = new Map<string, Buffer>();
  private flights = new Map<string, Flight>();
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private directory: string) {}

  async sourceDigest(file: string, identity: string, signal?: AbortSignal) {
    abort(signal);
    const found = this.identities.get(identity);
    if (found) return found;
    const hash = createHash("sha256"),
      handle = await fs.open(file, "r");
    try {
      const buffer = Buffer.alloc(1024 * 1024);
      for (;;) {
        abort(signal);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (!bytesRead) break;
        hash.update(buffer.subarray(0, bytesRead));
      }
    } finally {
      await handle.close();
    }
    abort(signal);
    const value = hash.digest("hex");
    if (this.identities.size >= 128)
      this.identities.delete(this.identities.keys().next().value!);
    this.identities.set(identity, value);
    return value;
  }
  probe(key: string) {
    const value = this.probes.get(key);
    return value && Buffer.from(value);
  }
  saveProbe(key: string, value: Buffer) {
    if (value.length > 128 * 1024) return;
    if (this.probes.size >= 64)
      this.probes.delete(this.probes.keys().next().value!);
    this.probes.set(key, Buffer.from(value));
  }
  private async read(
    key: string,
  ): Promise<CachedVideoFrame | null | undefined> {
    try {
      const file = path.join(this.directory, key + ".json"),
        stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > VIDEO_FRAME_CACHE_LIMITS.entryBytes)
        return;
      const entry = JSON.parse(await fs.readFile(file, "utf8"));
      const frame = frameSchema.nullable().parse(entry.frame);
      if (
        entry.key !== key ||
        entry.checksum !== digest(JSON.stringify(frame)) ||
        (frame && frame.actualTime < frame.requestedTime - 1e-6)
      )
        return;
      return frame;
    } catch {
      return undefined;
    } // Missing/corrupt/old cache is always recomputable.
  }
  private async write(key: string, frame: CachedVideoFrame | null) {
    const work = this.writes.then(async () => {
      const bytes = JSON.stringify({
        key,
        frame,
        checksum: digest(JSON.stringify(frame)),
      });
      if (Buffer.byteLength(bytes) > VIDEO_FRAME_CACHE_LIMITS.entryBytes)
        return;
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      const file = path.join(this.directory, key + ".json"),
        temporary = path.join(this.directory, randomUUID() + ".tmp");
      try {
        await fs.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
        await fs.rename(temporary, file);
      } finally {
        await fs.rm(temporary, { force: true });
      }
      const entries = await Promise.all(
        (await fs.readdir(this.directory))
          .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
          .map(async (name) => {
            const info = await fs.lstat(path.join(this.directory, name));
            return { name, size: info.size, time: info.mtimeMs };
          }),
      );
      entries.sort((a, b) => a.time - b.time);
      let total = entries.reduce((sum, entry) => sum + entry.size, 0),
        count = entries.length;
      for (const entry of entries) {
        if (
          total <= VIDEO_FRAME_CACHE_LIMITS.bytes &&
          count <= VIDEO_FRAME_CACHE_LIMITS.entries
        )
          break;
        await fs.rm(path.join(this.directory, entry.name), { force: true });
        total -= entry.size;
        count--;
      }
    });
    this.writes = work.catch(() => {});
    await work.catch(() => {}); // A cache disk failure must not discard a valid decoded frame.
  }
  async frame(
    parameters: unknown,
    signal: AbortSignal | undefined,
    decode: (signal: AbortSignal) => Promise<CachedVideoFrame | null>,
  ) {
    abort(signal);
    const key = digest(JSON.stringify(["ffmpeg-preview-v1", parameters]));
    const saved = await this.read(key);
    abort(signal);
    if (saved !== undefined) return { frame: saved, status: "hit" as const };
    let flight = this.flights.get(key),
      status: "decoded" | "shared" = "shared";
    if (!flight || flight.controller.signal.aborted) {
      status = "decoded";
      const controller = new AbortController();
      flight = {
        controller,
        users: 0,
        promise: Promise.resolve()
          .then(() => decode(controller.signal))
          .then(async (frame) => {
            controller.signal.throwIfAborted();
            await this.write(key, frame);
            return frame;
          }),
      };
      this.flights.set(key, flight);
      const current = flight;
      void flight.promise
        .finally(() => {
          if (this.flights.get(key) === current) this.flights.delete(key);
        })
        .catch(() => {});
    }
    const current = flight;
    current.users++;
    let release!: () => void;
    try {
      const frame = await new Promise<CachedVideoFrame | null>(
        (resolve, reject) => {
          const cancelled = () =>
            reject(
              signal?.reason ??
                Object.assign(new Error("视频预览已取消"), {
                  name: "AbortError",
                }),
            );
          release = () => signal?.removeEventListener("abort", cancelled);
          signal?.addEventListener("abort", cancelled, { once: true });
          if (signal?.aborted) cancelled();
          void current.promise.then(resolve, reject);
        },
      );
      abort(signal);
      return { frame: frame && { ...frame }, status };
    } finally {
      release();
      current.users--;
      if (!current.users) {
        current.controller.abort();
        await current.promise.catch(() => {});
      }
    }
  }
}
