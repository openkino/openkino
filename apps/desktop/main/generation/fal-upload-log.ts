import { promises as fs } from "node:fs";
import path from "node:path";
import type { FalUploadDiagnostic } from "./fal";

/** Private, bounded upload diagnostics. Never receives prompts, keys or signed URLs. */
export function createFalUploadLogger(directory: string) {
  const file = path.join(directory, "fal-upload.jsonl");
  let pending = Promise.resolve();
  return (event: FalUploadDiagnostic): void => {
    const line = JSON.stringify({ time: new Date().toISOString(), ...event }) + "\n";
    pending = pending.then(async () => {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const stat = await fs.stat(file).catch(() => undefined);
      if (stat && stat.size >= 1024 * 1024) await fs.rename(file, file + ".previous");
      await fs.appendFile(file, line, { mode: 0o600 });
    }).catch(() => { /* Logging failures cannot fail paid or local work. */ });
  };
}
