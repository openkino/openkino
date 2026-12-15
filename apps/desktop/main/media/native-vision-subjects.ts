import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import { subjectOptionsSchema, subjectObservationSchema } from "../../../../packages/shared/media/subject-analysis";

const nativeSubjectOptions = subjectOptionsSchema.safeExtend({
  sampleTimes: z.array(z.number().nonnegative()).min(1).max(12).optional(),
});

/** One bounded child; inherited read-only descriptor, no caller paths in protocol.
 * Cancellation joins the child before releasing the descriptor. */
export async function nativeSubjectFrames(
  source: string,
  helper: string,
  input: unknown,
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
) {
  const options = nativeSubjectOptions.parse(input);
  signal.throwIfAborted();
  if (process.platform !== "darwin") throw Error("Subject analysis requires macOS 14+ Vision");
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  const identity = (s: Awaited<ReturnType<typeof file.stat>>) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(":");
  try {
    const before = identity(await file.stat());
    onProgress?.(0, 1);
    const raw = await new Promise<unknown>((resolve, reject) => {
      const child = spawn("/usr/bin/nice", ["-n", "15", helper], { stdio: ["pipe", "pipe", "pipe", file.fd] }),
        chunks: Buffer[] = [];
      let errors = "",
        failure: Error | undefined,
        size = 0;
      const abort = () => {
        failure = signal.reason instanceof Error ? signal.reason : Error("Subject analysis cancelled");
        child.kill("SIGKILL");
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      child.stdin!.on("error", () => {});
      child.stdout!.on("data", chunk => {
        size += chunk.length;
        if (size > 128 * 1024 * 1024) {
          failure = Error("Subject response exceeds 128 MiB budget");
          child.kill("SIGKILL");
        } else chunks.push(chunk);
      });
      child.stderr!.on("data", chunk => {
        errors = (errors + chunk.toString()).slice(-2000);
      });
      child.on("error", error => {
        failure = error;
      });
      child.on("close", code => {
        signal.removeEventListener("abort", abort);
        if (failure) return reject(failure);
        if (code !== 0) return reject(Error(`Native subject analysis failed: ${errors || code}`));
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString()));
        } catch {
          reject(Error("Invalid subject JSON"));
        }
      });
      child.stdin!.end(
        JSON.stringify({
          action: "subjectFrames",
          ...options,
          mime: path.extname(source).toLowerCase() === ".mov" ? "video/quicktime" : "video/mp4",
        }),
      );
    });
    signal.throwIfAborted();
    if (before !== identity(await file.stat())) throw Error("Subject source changed during analysis");
    const result = subjectObservationSchema.parse(raw);
    if (
      Math.abs(result.start - (options.start ?? 0)) > 1e-5 ||
      (options.end !== undefined && Math.abs(result.end - options.end) > 1e-5)
    )
      throw Error("Subject response range mismatch");
    onProgress?.(1, 1);
    return result;
  } finally {
    await file.close();
  }
}
