import { spawn } from "node:child_process";
import { setPriority } from "node:os";
import type { Readable } from "node:stream";
import { executable } from "../media/media";

class PreviewError extends Error {}
function aborted(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw Object.assign(new Error("媒体预览准备已取消"), {
      name: "AbortError",
    });
}
/** Abort waits for process close, so cleanup cannot race a still-writing decoder. */
async function videoTool(
  name: "ffmpeg" | "ffprobe",
  args: string[],
  signal?: AbortSignal,
  timeoutMs = 180000,
  background = false,
) {
  aborted(signal);
  const binary = await executable(name);
  aborted(signal);
  return new Promise<{ stdout: Buffer; timestamps: string }>(
    (resolve, reject) => {
      const child = spawn(binary, args, {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe", "pipe"],
      });
      if (background && child.pid) {
        try { setPriority(child.pid, 10); } catch { /* Best effort; request/thread bounds remain enforced. */ }
      }
      const chunks: Buffer[] = [];
      let bytes = 0,
        stderrBytes = 0,
        timestamps = "",
        failure: Error | undefined,
        settled = false;
      const stop = (error: Error) => {
        failure ??= error;
        child.kill("SIGKILL");
      };
      const onAbort = () =>
        stop(
          Object.assign(new Error("媒体预览准备已取消"), {
            name: "AbortError",
          }),
        );
      const timer = setTimeout(
        () => stop(new PreviewError("视频预览解码超时")),
        timeoutMs,
      );
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) onAbort();
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve({ stdout: Buffer.concat(chunks, bytes), timestamps });
      };
      child.stdout!.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 8 * 1024 ** 2)
          stop(new PreviewError("视频预览输出超过安全上限"));
        else chunks.push(chunk);
      });
      child.stderr!.on("data", (chunk: Buffer) => {
        stderrBytes += chunk.length;
        if (stderrBytes > 512 * 1024)
          stop(new PreviewError("视频解码诊断超过安全上限"));
      });
      (child.stdio[3] as Readable).on("data", (chunk: Buffer) => {
        if (timestamps.length + chunk.length > 64 * 1024)
          stop(new PreviewError("视频时间戳输出超过安全上限"));
        else timestamps += chunk.toString();
      });
      child.once("error", () =>
        finish(failure ?? new PreviewError("无法启动本地视频解码器")),
      );
      child.once("close", (code) =>
        finish(
          failure ??
            (code === 0
              ? undefined
              : new PreviewError("视频预览解码失败，请检查素材格式")),
        ),
      );
    },
  );
}

// Shared by the bounded Canvas video reader. Existing preparation keeps its
// original timeout and sampling policy.
export { videoTool as runAgentVideoTool, PreviewError as AgentVideoPreviewError };
