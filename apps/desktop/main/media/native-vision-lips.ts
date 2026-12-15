import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import type { MouthObservation } from "../../../../packages/shared/media/media-analysis/lip-sync";

const point = z.tuple([z.number().finite(), z.number().finite()]);
const observation = z
  .object({
    version: z.literal(1),
    method: z.literal("apple-vision-mouth-frames-v1"),
    fps: z.number().finite().positive(),
    start: z.number().finite().nonnegative(),
    end: z.number().finite().positive(),
    samples: z.array(
      z
        .object({
          seconds: z.number().finite().nonnegative(),
          faces: z.array(
            z
              .object({
                box: z.tuple([
                  z.number().finite(),
                  z.number().finite(),
                  z.number().finite().positive(),
                  z.number().finite().positive(),
                ]),
                confidence: z.number().min(0).max(1),
                landmarkConfidence: z.number().min(0).max(1),
                yaw: z.number().finite(),
                roll: z.number().finite(),
                innerLips: z.array(point),
                outerLips: z.array(point),
                mouthWidthPixels: z.number().finite().nonnegative(),
                aperture: z.number().finite().nonnegative(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

/** Worker-only, one child and one inherited read-only fd. Cancellation waits
 * for close before releasing the descriptor; no helper or model downloads. */
export async function nativeMouthFrames(
  source: string,
  helper: string,
  start: number,
  end: number,
  signal: AbortSignal,
): Promise<MouthObservation> {
  signal.throwIfAborted();
  if (process.platform !== "darwin") throw Error("口型 Vision 测量需要 macOS 14+ 原生 helper");
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  const identity = (s: Awaited<ReturnType<typeof file.stat>>) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(":");
  try {
    const before = identity(await file.stat());
    const raw = await new Promise<unknown>((resolve, reject) => {
      const child = spawn("/usr/bin/nice", ["-n", "15", helper], { stdio: ["pipe", "pipe", "pipe", file.fd] }),
        chunks: Buffer[] = [];
      let errors = "",
        failure: Error | undefined;
      const abort = () => {
        failure = signal.reason instanceof Error ? signal.reason : Error("口型测量已取消");
        child.kill("SIGKILL");
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      child.stdin!.on("error", () => {});
      child.stdout!.on("data", chunk => chunks.push(chunk));
      child.stderr!.on("data", chunk => {
        errors = (errors + chunk.toString()).slice(-2000);
      });
      child.on("error", error => {
        failure = error;
      });
      child.on("close", code => {
        signal.removeEventListener("abort", abort);
        if (failure) return reject(failure);
        if (code !== 0) return reject(Error(`本地 Vision 口型测量失败：${errors || code}`));
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString()));
        } catch {
          reject(Error("Vision 口型响应 JSON 无效"));
        }
      });
      child.stdin!.end(
        JSON.stringify({
          action: "mouthFrames",
          start,
          end,
          mime: path.extname(source).toLowerCase() === ".mov" ? "video/quicktime" : "video/mp4",
        }),
      );
    });
    signal.throwIfAborted();
    if (before !== identity(await file.stat())) throw Error("口型测量时素材已变化");
    if (raw && typeof raw === "object" && "deferred" in raw) throw Error(`Vision 暂缓：${String(raw.deferred)}`);
    const parsed = observation.parse(raw);
    if (
      Math.abs(parsed.start - start) > 0.0001 ||
      Math.abs(parsed.end - end) > 0.0001 ||
      parsed.samples.some(
        (s, i) => s.seconds < start - 1e-5 || s.seconds >= end || (i > 0 && s.seconds <= parsed.samples[i - 1].seconds),
      )
    )
      throw Error("Vision 返回帧时间越界或不按序");
    return parsed;
  } finally {
    await file.close();
  }
}
