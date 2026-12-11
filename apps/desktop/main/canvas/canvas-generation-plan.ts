import { hostedReferenceMetadata } from "../generation/hosted-reference-metadata";
import { buildXaiInput } from "../../../../packages/shared/media/direct-media";
import { constants, promises as fs } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import type { Project } from "../../../../packages/shared/ipc/types";
import type { CanvasVideoPlan } from "../../../../packages/shared/domain/canvas-generation-plan";
import { orderedReferences } from "../../../../packages/shared/domain/references";
import { buildFalPrompt } from "../../../../packages/shared/models/fal-prompt";
import { FAL_GROK_15_MODELS } from "../../../../packages/shared/models/fal-models";
import { assertMockProviderAvailable, MOCK_PROVIDER_ENABLED } from "../../../../packages/shared/models/mock-provider";
import { buildFalInput, resolveFalModel, falImageReferenceMaxBytes, FAL_SEEDANCE_25_REFERENCE_MODEL, FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL, FAL_KLING_O3_REFERENCE_MODEL, type FalReference } from "../../../../packages/shared/models/fal-models";
import { buildByokMediaInput, generationPreflightIssue, generationModel } from "../../../../packages/shared/models/generation-ui";
import { OPENKINO_MEDIA_UPLOAD_MAX_BYTES, openkinoModelSpec } from "../../../../packages/shared/models/openkino-models";
import { byokService, parseByokModelId } from "../../../../packages/shared/ipc/byok";
import { promptDocumentText } from "../../../../packages/shared/media/prompt-document";
import { obsoleteReferenceEdges } from "../../../../packages/shared/domain/obsolete-references";
import { prepareFalTimedReference, prepareFalUpscaleReference } from "../generation/fal-reference-media";
import { FAL_VIDEO_UPSCALE_MODEL } from "../../../../packages/shared/media/video-upscale";
import {platformGenerationModels} from '../../../../packages/shared/ipc/platform-generation';
import { videoEditingConfig } from '../../../../packages/shared/media/video-editing-config';
import { isLocalCliProvider, localCliOf } from '../../../../packages/shared/media/local-cli-media';

export interface PreparedCanvasVideo {
  summary: CanvasVideoPlan;
  baseline: Project;
  input: Record<string, unknown>;
  validateFiles(signal: AbortSignal): Promise<void>;
  cleanup(): Promise<void>;
}

const ownerManifest = ".canvas-video-plan.json";

/** Reclaim only our marked plans from dead processes. Unknown files and live
 * process ownership are retained, including when process checks are denied. */
export async function cleanupAbandonedCanvasVideoPlans(root: string): Promise<void> {
  let entries;
  let canonicalRoot: string;
  try {
    if (!(await fs.lstat(root)).isDirectory()) return;
    canonicalRoot = await fs.realpath(root);
    entries = await fs.readdir(canonicalRoot, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^plan-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
    const directory = path.join(canonicalRoot, entry.name), file = path.join(directory, ownerManifest);
    try {
      if (await fs.realpath(directory) !== directory) continue;
      const children = await fs.readdir(directory, { withFileTypes: true });
      if (children.some(child => !child.isFile())) continue;
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > 1024) continue;
      const owner = JSON.parse(await fs.readFile(file, "utf8"));
      if (owner.schema !== 1 || !Number.isInteger(owner.pid) || owner.pid <= 0 || owner.pid === process.pid ||
          !Number.isFinite(owner.createdAt) || owner.createdAt <= 0 || owner.createdAt > Date.now()) continue;
      try { process.kill(owner.pid, 0); continue; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue; }
      await fs.rm(directory, { recursive: true, force: true });
    } catch { /* Unrecognized, incomplete or inaccessible ownership stays untouched. */ }
  }
}

async function digest(file: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const hash = createHash("sha256");
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    // Check cancellation around bounded reads, including cancellation while
    // opening the fd. No stream error event can outlive the owning promise.
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      signal.throwIfAborted();
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally { await handle.close(); }
  signal.throwIfAborted();
  return hash.digest("hex");
}

/** Local-only preparation; the first remote upload happens after native approval. */
export async function prepareCanvasVideoFiles(
  project: Project,
  nodeId: string,
  assetDirectory: string,
  preparationRoot: string,
  fingerprint: string,
  credentialVersion: number,
  signal: AbortSignal,
): Promise<PreparedCanvasVideo> {
  const node = project.nodes.find(item => item.id === nodeId);
  if (node?.kind !== "video" || !node.config) throw new Error("请选择配置完整的视频节点");
  const config = videoEditingConfig(project, nodeId, structuredClone(node.config));
  assertMockProviderAvailable(config.provider);
  const hosted=platformGenerationModels().find(model=>model.id===config.model&&model.kind==='video');
  const upscale = config.model === FAL_VIDEO_UPSCALE_MODEL;
  const editing=config.model===FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL&&config.mode==="视频编辑";
  const registered=generationModel("video",config.model);
  if(config.provider!=="mock"&&(!registered || (isLocalCliProvider(config.provider) ? !localCliOf(config.model) : registered.provider!==config.provider) || !["fal","byteplus","local_cli","xai","byok"].includes(config.provider)))
    throw new Error("视频供应商与已接入模型不匹配");
  if(hosted&&!config.platformQuote)throw Error('请先读取平台报价并保存 platformQuote，再准备本次视频');
  const references = orderedReferences(project, nodeId);
  const model = config.provider==="mock"?FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL:["byteplus","local_cli","xai","byok"].includes(config.provider)?config.model:resolveFalModel("video",config,references);
  if (obsoleteReferenceEdges(project, nodeId, node.promptDocument).length)
    throw new Error("提示词存在失效的历史引用，请先修正");
  if (node.promptDocument && promptDocumentText(node.promptDocument) !== (node.prompt ?? ""))
    throw new Error("提示词正文与引用文档不一致");
  const issue = generationPreflightIssue("video", { ...config, model }, node.prompt ?? "", references, project.assets, node.promptDocument);
  if (issue) throw new Error(issue);
  const prompt = buildFalPrompt(node.prompt ?? "", references, model, node.promptDocument, project.assets);
  signal.throwIfAborted();
  const root = await fs.realpath(assetDirectory);
  await fs.mkdir(preparationRoot, { recursive: true, mode: 0o700 });
  const directory = await fs.mkdtemp(path.join(preparationRoot, "plan-"));
  const cleanup = () => fs.rm(directory, { recursive: true, force: true });
  try {
    await fs.writeFile(path.join(directory, ownerManifest), JSON.stringify({ schema: 1, pid: process.pid, createdAt: Date.now() }), { flag: "wx", mode: process.platform === "win32" ? 0o600 : 0o400 });
    const prepared: FalReference[] = [];
    const details: CanvasVideoPlan["references"] = [];
    const identities = new Map<string, { original: string; staged: string; hash: string }>();
    const decoded = new Map<string, { dataUri: FalReference["dataUri"]; width?: number; height?: number; duration?: number }>();
    const timed = { video: 0, audio: 0 };
    let totalBytes = 0;
    for (const reference of references) {
      signal.throwIfAborted();
      if (reference.text !== undefined) { details.push({ ...reference }); continue; }
      const asset = reference.assetId && project.assets[reference.assetId];
      if (!asset || asset.kind === "font" || asset.kind === "lut" || asset.kind === "model") throw new Error("参考素材缺失或类型不支持，不能准备视频请求");
      let identity = identities.get(asset.id);
      if (!identity) {
        const original = await fs.realpath(asset.path);
        const rel = path.relative(root, original);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("参考必须是当前应用托管的素材");
        const stat = await fs.stat(original);
        const isOpenkinoCloud = config.provider === "byok" && parseByokModelId(config.model)?.service === "openkino";
        const okSpec = isOpenkinoCloud ? openkinoModelSpec(config.model) : undefined;
        const limit = editing
          ? Infinity
          : isOpenkinoCloud
            ? OPENKINO_MEDIA_UPLOAD_MAX_BYTES
            : asset.kind === "image"
              ? falImageReferenceMaxBytes(config.model)
              : (asset.kind === "video" ? 200 : 15) * 1_000_000;
        if (!stat.isFile() || !stat.size || stat.size > limit) throw new Error("参考素材超过大小限制或不是有效文件");
        totalBytes += stat.size;
        if (okSpec?.maxCombinedRefBytes !== undefined && totalBytes > okSpec.maxCombinedRefBytes) {
          throw new Error(`参考素材总大小不能超过 ${Math.round(okSpec.maxCombinedRefBytes / (1024 * 1024))} MiB`);
        }
        if (!editing && totalBytes > 512 * 1024 ** 2) throw new Error("本次参考准备文件超过 512 MiB，请减少输入");
        const staged = path.join(directory, `${identities.size}${path.extname(original).toLowerCase()}`);
        await fs.copyFile(original, staged, constants.COPYFILE_EXCL);
        if (process.platform !== "win32") await fs.chmod(staged, 0o400);
        const frozenHash = await digest(staged, signal);
        if (await digest(original, signal) !== frozenHash) throw new Error("准备期间参考文件已变化，请重新准备");
        identity = { original, staged, hash: frozenHash };
        identities.set(asset.id, identity);
      }
      const stat = await fs.stat(identity.staged);
      let media = decoded.get(asset.id);
      if (!media) {
        if(hosted || config.provider === "byok"){
          const bytes=await fs.readFile(identity.staged);
          const metadata=await hostedReferenceMetadata(bytes,asset.kind,path.extname(identity.staged).toLowerCase(),asset);
          media={...metadata,dataUri:`data:${metadata.mimeType};base64,${bytes.toString('base64')}`};
        } else if (asset.kind === "image") {
          let bytes: Buffer=await fs.readFile(identity.staged);
          const metadata=await sharp(bytes,{limitInputPixels:100_000_000}).metadata();
          const mimeType=metadata.format==='jpeg'?'image/jpeg':'image/'+metadata.format;
          media = { width: metadata.width, height: metadata.height, dataUri: `data:${mimeType};base64,${bytes.toString("base64")}` };
        } else if (upscale) {
          const output = await prepareFalUpscaleReference(identity.staged, config.resolution, signal);
          media = output;
        } else {
          const output = await prepareFalTimedReference(identity.staged, asset.kind, stat.size, false, signal, editing);
          media = { width: asset.width, height: asset.height, duration: output.duration, dataUri: output.dataUri };
        }
        decoded.set(asset.id, media);
      }
      if (asset.kind !== "image" && !upscale && !hosted && !editing) {
        const okSpec = openkinoModelSpec(config.model);
        if (asset.kind === "video") {
          timed.video += media.duration ?? 0;
          const maxVideoSec = okSpec?.maxVideoRefSeconds ?? 30.2;
          if (timed.video > maxVideoSec + (okSpec?.maxVideoRefSeconds !== undefined ? 0.2 : 0)) {
            throw new Error(`参考视频总时长不能超过 ${maxVideoSec} 秒`);
          }
        } else if (asset.kind === "audio") {
          const clipSec = media.duration ?? 0;
          if (okSpec?.minAudioClipSeconds !== undefined && clipSec > 0 && clipSec < okSpec.minAudioClipSeconds - 0.05) {
            throw new Error(`单段参考音频时长需至少 ${okSpec.minAudioClipSeconds} 秒`);
          }
          if (okSpec?.maxAudioClipSeconds !== undefined && clipSec > okSpec.maxAudioClipSeconds + 0.2) {
            throw new Error(`单段参考音频时长不能超过 ${okSpec.maxAudioClipSeconds} 秒`);
          }
          timed.audio += clipSec;
          if (okSpec) {
            if (okSpec.maxAudioRefSeconds !== undefined && timed.audio > okSpec.maxAudioRefSeconds + 0.2) {
              throw new Error(`参考音频总时长不能超过 ${okSpec.maxAudioRefSeconds} 秒`);
            }
          } else if (timed.audio > 30.2) {
            throw new Error("参考视频或音频各自总时长不能超过 30.2 秒");
          }
        }
      }
      prepared.push({ kind: asset.kind, role: reference.role, ...media });
      details.push({ ...reference, kind: asset.kind, name: asset.name, width: media.width, height: media.height, duration: media.duration, bytes: stat.size, contentHash: identity.hash });
    }
    // BytePlus resolves reviewed asset:// identities inside generateNative,
    // after approval. Its preparation receipt contains no provider URLs.
    const input = config.provider === "local_cli"
      ? { prompt }
      : config.provider === "byok"
        ? buildByokMediaInput("video", prompt, { ...config, count: 1 }, prepared)
        : config.provider === "xai"
          ? buildXaiInput("video", prompt, { ...config, count: 1 }, prepared)
          : config.provider === "byteplus" || config.provider === "mock"
            ? { prompt, generate_audio: true }
            : buildFalInput("video", prompt, { ...config, provider: "fal", model, count: 1 }, prepared);
    const openkinoVideoSpec = config.provider === "byok" && parseByokModelId(model)?.service === "openkino"
      ? byokService("openkino").defaultVideoModels?.find(item => item.id === model)
      : undefined;
    const summary: CanvasVideoPlan = {
      planId: randomUUID(), projectId: project.id, nodeId, title: node.title, fingerprint,
      credentialVersion, provider: config.provider as CanvasVideoPlan["provider"], endpoint: config.provider === "mock" ? "mock" : model,
      prompt, config, references: details,
      generateAudio: hosted
        ? config.parameters?.generate_audio !== false && /^openkino-cloud\/(seedance|minimax)-/.test(model)
        : config.provider === "byok"
          ? config.parameters?.generate_audio !== false && /^openkino\/(happywan|magi-2|seedance-|muse-video|kling-4\.0|vidu-q3-pro)/.test(model)
          : input.generate_audio === true || FAL_GROK_15_MODELS.includes(model),
      cost: MOCK_PROVIDER_ENABLED && config.provider === "mock"
        ? "Mock，不调用付费模型"
        : openkinoVideoSpec
          ? (config.mode === "视频编辑"
              ? `预计按源视频时长计费（${openkinoVideoSpec.name} · ${config.resolution}）；仅本次，不自动重试`
              : `预计 ${Math.round(openkinoVideoSpec.creditsPerSecond * config.duration * config.count)} 积分（${openkinoVideoSpec.name} · ${config.count} 段 × ${config.duration} 秒 · ${config.resolution}）；仅本次，不自动重试`)
          : `金额未知；本次批准 ${config.count} 段视频，每段 ${config.duration} 秒、${config.resolution}，不自动重试`,
    };
    if(hosted)summary.cost=`预留 ${config.platformQuote!.credits*config.count} 积分，按实际账单结算；仅本次，不自动重试`;
    return {
      summary, baseline: structuredClone(project), input, cleanup,
      validateFiles: async (active) => {
        for (const identity of identities.values()) {
          active.throwIfAborted();
          if (await digest(identity.original, active) !== identity.hash || await digest(identity.staged, active) !== identity.hash)
            throw new Error("已批准的参考文件已变化；未提交视频请求，请重新准备并确认");
        }
      },
    };
  } catch (error) { await cleanup().catch(() => {}); throw error; }
}
