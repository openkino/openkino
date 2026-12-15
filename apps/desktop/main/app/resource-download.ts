import { createWriteStream, promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface ResourceSource {
  url: string;
  bytes: number;
  sha256: string;
}
/** Writes an unadmitted temporary file. The caller owns atomic admission and cleanup. */
export async function downloadVerifiedFile(
  source: ResourceSource,
  file: string,
  options: {
    fetch: typeof fetch;
    signal: AbortSignal;
    progress(bytes: number): void;
    verifying(): void;
  },
) {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(60 * 60 * 1000)]);
  const response = await options.fetch(source.url, { signal });
  if (!response.ok || !response.body) throw Error(`资源下载失败（HTTP ${response.status}）`);
  const length = response.headers.get("content-length");
  if (length && Number(length) !== source.bytes) throw Error("资源下载大小与固定清单不符");
  const hash = createHash("sha256");
  let bytes = 0;
  const progress = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > source.bytes) return callback(Error("资源下载超过固定大小"));
      hash.update(chunk);
      options.progress(bytes);
      callback(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
    progress,
    createWriteStream(file, { flags: "wx" }),
    { signal },
  );
  signal.throwIfAborted();
  options.verifying();
  if (bytes !== source.bytes || hash.digest("hex") !== source.sha256) throw Error("资源 SHA256 校验失败");
  const handle = await fs.open(file, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
  signal.throwIfAborted();
}
