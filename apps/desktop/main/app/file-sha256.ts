import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

/** Streams the file through the hash: media can exceed the 2 GiB readFile limit. */
export async function sha256File(file: string, signal?: AbortSignal) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

// Edit media is re-verified on every project read; a 2.4 GB clip took ~3 s each time.
const known = new Map<string, string>();

/** sha256File, remembered while the file keeps its size and modification time. */
export async function cachedSha256File(file: string) {
  const info = await stat(file);
  const key = `${file}\0${info.size}\0${info.mtimeMs}`;
  const hit = known.get(key);
  if (hit) return hit;
  const digest = await sha256File(file);
  known.set(key, digest);
  return digest;
}
