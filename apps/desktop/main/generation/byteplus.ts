import { createHash, createHmac } from "node:crypto";
import { promises as fs } from "node:fs";
import { FalError, type FalHandle, type FalOutput, type FalTransport } from "./fal";
import { BYTEPLUS_VIDEO_MODEL } from "../../../../packages/shared/models/byteplus";
import type { GenerationConfig } from "../../../../packages/shared/ipc/types";
import { falUpstreamDetails } from "../../../../packages/shared/models/fal-diagnostics";

// BytePlus ModelArk AP region only. Credentials never travel to user-supplied origins.
const CONTROL = "https://ark.ap-southeast-1.byteplusapi.com/";
const DATA = "https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks";
const ID = /^[A-Za-z0-9_-]{1,256}$/;
export interface BytePlusCredential {
  accessKeyId: string; secretAccessKey: string; apiKey: string;
  endpointId: string; assetGroupId: string; projectName: string;
}
export function parseBytePlusCredential(raw: string): BytePlusCredential {
  let input: Record<string, unknown>;
  try { input = JSON.parse(raw); } catch { throw new Error("BytePlus 凭证文件不是有效 JSON"); }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("无效 BytePlus 凭证");
  for (const field of ["accessKeyId", "secretAccessKey", "apiKey", "endpointId", "assetGroupId"])
    if (typeof input[field] !== "string" || !input[field] || (input[field] as string).length > 4096 || /[\s\r\n]/.test(input[field] as string))
      throw new Error(`BytePlus 凭证缺少或包含无效字段：${field}`);
  for (const field of ["endpointId", "assetGroupId"])
    if (!ID.test(input[field] as string)) throw new Error(`BytePlus ${field} 无效`);
  const projectName = input.projectName ?? "default";
  if (typeof projectName !== "string" || !ID.test(projectName)) throw new Error("BytePlus 项目名称无效");
  return { accessKeyId: input.accessKeyId as string, secretAccessKey: input.secretAccessKey as string,
    apiKey: input.apiKey as string, endpointId: input.endpointId as string,
    assetGroupId: input.assetGroupId as string, projectName };
}
const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const hmac = (k: string | Buffer, s: string) => createHmac("sha256", k).update(s).digest();
/** Official HMAC-SHA256 protocol; fixed POST path and sorted Action/Version. */
export function bytePlusHeaders(c: BytePlusCredential, action: string, body: string, now = new Date()) {
  const date = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const digest = hash(body);
  const headers = "content-type;host;x-content-sha256;x-date";
  const canonical = `POST\n/\nAction=${action}&Version=2024-01-01\ncontent-type:application/json\nhost:ark.ap-southeast-1.byteplusapi.com\nx-content-sha256:${digest}\nx-date:${date}\n\n${headers}\n${digest}`;
  const scope = `${date.slice(0, 8)}/ap-southeast-1/ark/request`;
  const signingKey = hmac(hmac(hmac(hmac(c.secretAccessKey, date.slice(0, 8)), "ap-southeast-1"), "ark"), "request");
  const signature = hmac(signingKey, `HMAC-SHA256\n${date}\n${scope}\n${hash(canonical)}`).toString("hex");
  return { "Content-Type": "application/json", "X-Date": date, "X-Content-Sha256": digest,
    Authorization: `HMAC-SHA256 Credential=${c.accessKeyId}/${scope}, SignedHeaders=${headers}, Signature=${signature}` };
}
async function boundedJson(response: Response): Promise<any> {
  if (!response.body) throw new FalError("BytePlus 响应为空", "RESPONSE", true);
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength; if (size > 2 * 1024 * 1024) throw new Error("size"); chunks.push(part.value); }
    const raw=Buffer.concat(chunks).toString("utf8");
    try{return JSON.parse(raw);}catch{if(!response.ok)return {error:{message:raw}};throw new Error("invalid_json");}
  } catch { await reader.cancel().catch(() => {}); throw new FalError("BytePlus 响应无效或过大", "RESPONSE", true); }
}
function safeId(id: unknown): string {
  if (typeof id !== "string" || !ID.test(id)) throw new FalError("BytePlus 资产或任务 ID 无效", "RESPONSE", true);
  return id;
}
export function bytePlusHandle(id: string): FalHandle {
  safeId(id); return { requestId: id, statusUrl: `${DATA}/${id}`, responseUrl: `${DATA}/${id}`, cancelUrl: `${DATA}/${id}` };
}
export function buildBytePlusInput(prompt: string, config: GenerationConfig, urls: readonly string[], roles:readonly string[]=[]) {
  if (config.provider !== "byteplus" || config.model !== BYTEPLUS_VIDEO_MODEL ||
      urls.some(u => !/^asset:\/\/[A-Za-z0-9_-]{1,256}$/.test(u)))
    throw new Error("BytePlus 需要有效模型和已授权素材标识");
  return { content: [{ type: "text", text: prompt }, ...urls.map((url,index) => ({ type: "image_url", image_url: { url }, role: roles[index]==="first-frame"?"first_frame":roles[index]==="last-frame"?"last_frame":"reference_image" }))],
    duration: config.duration, resolution: config.resolution, ratio: config.ratio,
    generate_audio: config.parameters?.generate_audio !== false, watermark: false };
}
export class BytePlusClient implements FalTransport {
  constructor(private readonly c: BytePlusCredential, private readonly fetcher: typeof fetch = fetch) {}
  private async request(url: string, init: RequestInit, signal?: AbortSignal) {
    const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
    let response: Response;
    try { response = await this.fetcher(url, { ...init, redirect: "error", signal: active }); }
    catch { throw new FalError("BytePlus 网络中断，请核对原请求，不会自动重发", "NETWORK", init.method === "POST"); }
    const data = await boundedJson(response);
    if (!response.ok || data.ResponseMetadata?.Error || data.error) {
      const code = response.status === 403 ? "权限未开通或素材授权不足" : response.status === 401 ? "凭证无效" : "请求被供应商拒绝";
      throw new FalError(`BytePlus ${code}（HTTP ${response.status}）\n供应商原始错误：\n${falUpstreamDetails(data, [this.c.apiKey, this.c.secretAccessKey, this.c.accessKeyId])}`, response.status >= 500 ? "HTTP_5XX" : "PROVIDER", response.status >= 500);
    }
    return data;
  }
  async asset(action: "CreateAsset" | "GetAsset" | "GetAssetGroup", input: Record<string, unknown>, signal?: AbortSignal) {
    const body = JSON.stringify({ ...input, ProjectName: this.c.projectName });
    const data = await this.request(`${CONTROL}?Action=${action}&Version=2024-01-01`, { method: "POST", body, headers: bytePlusHeaders(this.c, action, body) }, signal);
    if (!data.Result || typeof data.Result !== "object") throw new FalError("BytePlus 资产响应缺少 Result", "RESPONSE", true);
    return data.Result as Record<string, unknown>;
  }
  async createAsset(url: string, signal?: AbortSignal) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("资产上传需要 HTTPS 公网图片地址");
    return safeId((await this.asset("CreateAsset", { GroupId: this.c.assetGroupId, URL: url, AssetType: "Image", Moderation: { Strategy: "Default" } }, signal)).Id);
  }
  async getAsset(id: string, signal?: AbortSignal) {
    const data = await this.asset("GetAsset", { Id: safeId(id) }, signal);
    if (data.Id !== id || data.GroupId !== this.c.assetGroupId ||
        (data.ProjectName !== undefined && data.ProjectName !== this.c.projectName) || data.AssetType !== "Image" ||
        !["Active", "Processing", "Failed"].includes(String(data.Status)))
      throw new FalError("BytePlus 资产状态或所属项目不匹配", "RESPONSE");
    return data.Status as "Active" | "Processing" | "Failed";
  }
  async submit(model: string, input: Record<string, unknown>, signal?: AbortSignal) {
    if (model !== BYTEPLUS_VIDEO_MODEL) throw new Error("BytePlus 模型不匹配");
    const data = await this.request(DATA, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.c.apiKey}` },
      body: JSON.stringify({ ...input, model: this.c.endpointId }) }, signal);
    return bytePlusHandle(safeId(data.id));
  }
  private async get(handle: FalHandle, signal?: AbortSignal) {
    const url = bytePlusHandle(handle.requestId).responseUrl;
    const data = await this.request(url, { method: "GET", headers: { Authorization: `Bearer ${this.c.apiKey}` } }, signal);
    if (data.id !== handle.requestId) throw new FalError("BytePlus 返回的任务 ID 不匹配", "RESPONSE");
    return data;
  }
  async status(handle: FalHandle, signal?: AbortSignal) {
    const data = await this.get(handle, signal);
    if (["failed", "expired", "cancelled"].includes(data.status)) throw new FalError("BytePlus 视频任务失败或已取消，请核对控制台\n供应商原始错误：\n"+falUpstreamDetails(data,[this.c.apiKey,this.c.secretAccessKey]), "PROVIDER");
    if (!["queued", "running", "succeeded"].includes(data.status)) throw new FalError("BytePlus 视频状态无效", "RESPONSE");
    return { status: data.status === "succeeded" ? "COMPLETED" as const : data.status === "queued" ? "IN_QUEUE" as const : "IN_PROGRESS" as const };
  }
  async result(handle: FalHandle, kind: "image" | "video" | "audio", signal?: AbortSignal): Promise<FalOutput[]> {
    const data = await this.get(handle, signal);
    const url = data.content?.video_url;
    if (kind !== "video" || data.status !== "succeeded" || typeof url !== "string") throw new FalError("BytePlus 视频结果尚未就绪", "RESPONSE");
    return [{ url, kind: "video", extension: ".mp4" }];
  }
  async cancel(): Promise<never> { // Avoid deleting completed upstream records; user can recover the same ID.
    throw new Error("已停止本地等待；请在 BytePlus 控制台核对远端任务");
  }
  async download(output: FalOutput, destination: string, signal?: AbortSignal) {
    const url = new URL(output.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/^ark-content-generation-ap-southeast-1\.tos-ap-southeast-1\.(volces\.com|bytepluses\.com)$/.test(url.hostname))
      throw new FalError("BytePlus 返回非受信媒体地址", "UNSAFE_URL");
    const active = signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000);
    const response = await this.fetcher(url, { method: "GET", redirect: "error", signal: active });
    if (!response.ok || !response.body) throw new FalError("BytePlus 视频下载失败", "DOWNLOAD");
    const file = await fs.open(destination, "wx", 0o600);
    let size = 0; const reader = response.body.getReader();
    try {
      for (;;) { const part = await reader.read(); if (part.done) break; active.throwIfAborted();
        size += part.value.byteLength; if (size > 500 * 1024 ** 2) throw new Error("视频文件超过 500 MB");
        await file.writeFile(part.value);
      }
      if (!size) throw new Error("视频文件为空");
      await file.sync();
    } catch (e) { await reader.cancel().catch(() => {}); await file.close(); await fs.rm(destination, { force: true }); throw e; }
    await file.close();
  }
}
export async function bytePlusFileHash(file: string) { return hash(await fs.readFile(file)); }
