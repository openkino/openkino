import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { FalError, type FalTransport, type FalHandle, type FalOutput } from "./fal";
import { falUpstreamDetails } from "../../../../packages/shared/models/fal-diagnostics";
import { DIRECT_MEDIA_MODELS } from "../../../../packages/shared/media/direct-media";

const ORIGIN = "https://api.x.ai";
export function xaiHandle(requestId: string): FalHandle {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(requestId)) throw new FalError("无效 xAI 请求 ID", "INPUT");
  const url = `${ORIGIN}/v1/videos/${requestId}`;
  return { requestId, statusUrl: url, responseUrl: url, cancelUrl: "" };
}

/** API key only. https://docs.x.ai/developers/model-capabilities/video/generation
 * https://docs.x.ai/developers/model-capabilities/images/generation
 * https://docs.x.ai/developers/model-capabilities/images/editing */
export class XaiVideoClient implements FalTransport {
  private outputs = new Map<string, FalOutput[]>();
  private bytes = new Map<string, Buffer>();
  constructor(private key: string, private request: typeof fetch = async (url, options) => (await import("electron")).net.fetch(url as string, options)) {
    if (!key.trim() || /[\r\n]/.test(key)) throw new FalError("无效 xAI API Key", "AUTH");
  }
  private async json(url: string, input?: Record<string, unknown>, signal?: AbortSignal) {
    const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(8 * 60_000)]) : AbortSignal.timeout(8 * 60_000);
    const response = await this.request(url, { method: input ? "POST" : "GET", headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" }, ...(input ? { body: JSON.stringify(input) } : {}), signal: active, redirect: "error" });
    const raw = await response.text();
    let value; try { value = JSON.parse(raw); } catch { throw new FalError(falUpstreamDetails({ message: raw }, [this.key]) ?? "供应商返回错误", "PROTOCOL", Boolean(input)); }
    if (!response.ok) throw new FalError(falUpstreamDetails(value, [this.key]) ?? `xAI HTTP ${response.status}`, input && response.status < 500 && response.status !== 408 ? "PROVIDER" : `HTTP_${response.status}`, Boolean(input) && (response.status >= 500 || response.status === 408));
    return value;
  }
  async submit(model: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<FalHandle> {
    const preset = DIRECT_MEDIA_MODELS.find(p => p.provider === "xai" && p.id === model);
    if (!preset) throw new FalError("不支持的 xAI 模型", "INPUT");
    // Allow only documented wire fields; canvas config and credentials never enter the body.
    const fields = preset.kind === "video" ? ["prompt", "image", "reference_images", "reference_audios", "last_frame", "keyframes", "duration", "resolution", "aspect_ratio", "generate_audio"] : ["prompt", "n", "aspect_ratio", "resolution", "response_format", "image", "images"];
    const body = Object.fromEntries(Object.entries(input).filter(([key]) => fields.includes(key)));
    const endpoint = preset.kind === "video" ? "videos/generations" : input.image || input.images ? "images/edits" : "images/generations";
    const response = await this.json(`${ORIGIN}/v1/${endpoint}`, { ...body, model: model.slice(4) }, signal);
    if (preset.kind === "video") {
      if (typeof response.request_id !== "string") throw new FalError("xAI 未返回 request_id；请核对用量，不会自动重提", "PROTOCOL", true);
      try { return xaiHandle(response.request_id); }
      catch { throw new FalError("xAI 返回无效 request_id；请核对用量，不会自动重提", "PROTOCOL", true); }
    }
    const handle = xaiHandle(`image-${randomUUID()}`);
    if (!Array.isArray(response.data) || !response.data.length) throw new FalError(falUpstreamDetails(response, [this.key]) ?? "供应商返回错误", "PROVIDER");
    const outputs: FalOutput[] = [];
    for (const data of response.data) outputs.push(await this.capture(data, "image", signal));
    this.outputs.set(handle.requestId, outputs);
    return handle;
  }
  private async capture(data: { url?: string; b64_json?: string }, kind: "image" | "video", signal?: AbortSignal): Promise<FalOutput> {
    let bytes: Buffer;
    let type = kind === "video" ? "video/mp4" : "image/jpeg";
    if (typeof data.b64_json === "string") bytes = Buffer.from(data.b64_json, "base64");
    else {
      const url = new URL(data.url ?? "");
      if (url.protocol !== "https:" || url.username || url.password || url.port || !(url.hostname === "x.ai" || url.hostname.endsWith(".x.ai"))) throw new FalError("xAI 返回不安全的媒体地址", "UNSAFE_URL");
      // Temporary URLs are fetched immediately, without sending the API key to media storage.
      const response = await this.request(url.href, { signal, redirect: "error" });
      if (!response.ok) throw new FalError(`xAI 媒体下载失败（${response.status}）`, "DOWNLOAD");
      type = response.headers.get("content-type") ?? type;
      bytes = Buffer.from(await response.arrayBuffer());
    }
    if (!bytes.length) throw new FalError("xAI 返回空媒体", "PROTOCOL");
    const url = randomUUID();
    this.bytes.set(url, bytes);
    const extension = kind === "video" ? ".mp4" : bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71])) ? ".png" : type.includes("webp") ? ".webp" : ".jpg";
    return { url, kind, extension };
  }
  async status(handle: FalHandle, signal?: AbortSignal) {
    if (this.outputs.has(handle.requestId)) return { status: "COMPLETED" as const };
    const value = await this.json(xaiHandle(handle.requestId).statusUrl, undefined, signal);
    if (value.status === "pending") return { status: "IN_PROGRESS" as const };
    if (value.status === "failed") throw new FalError(falUpstreamDetails(value, [this.key]) ?? "供应商返回错误", "PROVIDER");
    if (value.status !== "done" || !value.video?.url) throw new FalError(falUpstreamDetails(value, [this.key]) ?? "供应商返回错误", "PROTOCOL");
    this.outputs.set(handle.requestId, [await this.capture(value.video, "video", signal)]);
    return { status: "COMPLETED" as const };
  }
  async result(handle: FalHandle, kind: FalOutput["kind"], signal?: AbortSignal): Promise<FalOutput[]> {
    if (!this.outputs.has(handle.requestId)) await this.status(handle, signal);
    const outputs = this.outputs.get(handle.requestId);
    if (!outputs?.length || outputs.some(o => o.kind !== kind)) throw new FalError("xAI 结果尚不可用；不会重新提交", "PROTOCOL");
    return outputs;
  }
  async download(output: FalOutput, destination: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const bytes = this.bytes.get(output.url);
    if (!bytes) throw new FalError("xAI 媒体已不可用；请取回原视频请求", "DOWNLOAD");
    await fs.writeFile(destination, bytes, { signal });
    this.bytes.delete(output.url);
  }
  async cancel(): Promise<never> {
    throw new FalError("xAI 未提供取消接口；仅停止本地等待，远端可能继续计费，请取回原请求", "CANCEL_UNSUPPORTED");
  }
}
