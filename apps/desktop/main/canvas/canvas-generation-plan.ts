import { hostedReferenceMetadata } from '../generation/hosted-reference-metadata';
import { explainGenerationQuote } from '../../../../packages/shared/models/quote-explanation';
import { constants, promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  GenerationConfig,
  GenerationQuote,
  GenerationReference,
  Project,
} from '../../../../packages/shared/ipc/types';
import type { CanvasVideoPlan } from '../../../../packages/shared/domain/canvas-generation-plan';
import { orderedReferences } from '../../../../packages/shared/domain/references';
import { buildGenerationPrompt } from '../../../../packages/shared/models/generation-prompt';
import { assertMockProviderAvailable, MOCK_PROVIDER_ENABLED } from '../../../../packages/shared/models/mock-provider';
import {
  buildOpenkinoMediaInput,
  generationPreflightIssue,
  type MediaReference,
} from '../../../../packages/shared/models/generation-ui';
import { OPENKINO_MEDIA_UPLOAD_MAX_BYTES, openkinoModelSpec } from '../../../../packages/shared/models/openkino-models';
import { promptDocumentText } from '../../../../packages/shared/media/prompt-document';
import { obsoleteReferenceEdges } from '../../../../packages/shared/domain/obsolete-references';
import { videoEditingConfig } from '../../../../packages/shared/media/video-editing-config';
import type { QuoteGeneration } from '../generation/openkino-quote';

export interface CanvasVideoInputSnapshot {
  prompt: string;
  promptDocument?: Project['nodes'][number]['promptDocument'];
  config: GenerationConfig;
  references: GenerationReference[];
}

export interface PreparedCanvasVideo {
  summary: CanvasVideoPlan;
  baseline: Project;
  input: Record<string, unknown>;
  validateFiles(signal: AbortSignal): Promise<void>;
  cleanup(): Promise<void>;
}

const ownerManifest = '.canvas-video-plan.json';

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
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^plan-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
    const directory = path.join(canonicalRoot, entry.name),
      file = path.join(directory, ownerManifest);
    try {
      if ((await fs.realpath(directory)) !== directory) continue;
      const children = await fs.readdir(directory, { withFileTypes: true });
      if (children.some(child => !child.isFile())) continue;
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > 1024) continue;
      const owner = JSON.parse(await fs.readFile(file, 'utf8'));
      if (
        owner.schema !== 1 ||
        !Number.isInteger(owner.pid) ||
        owner.pid <= 0 ||
        owner.pid === process.pid ||
        !Number.isFinite(owner.createdAt) ||
        owner.createdAt <= 0 ||
        owner.createdAt > Date.now()
      )
        continue;
      try {
        process.kill(owner.pid, 0);
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue;
      }
      await fs.rm(directory, { recursive: true, force: true });
    } catch {
      /* Unrecognized, incomplete or inaccessible ownership stays untouched. */
    }
  }
}

async function digest(file: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const hash = createHash('sha256');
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
  } finally {
    await handle.close();
  }
  signal.throwIfAborted();
  return hash.digest('hex');
}

/** The gateway quote's per-second breakdown (and the automatic-duration reservation), for the approval text. */
function quoteNote(quote: GenerationQuote, config: GenerationConfig): string {
  const detail = explainGenerationQuote(quote, 'video', config, 'zh-CN')?.detail;
  return detail ? `。${detail}` : '';
}

/** A free gateway quote receives the prepared generation body, including
 * reference bytes. Paid generation starts only after native approval. */
export async function prepareCanvasVideoFiles(
  project: Project,
  nodeId: string,
  assetDirectory: string,
  preparationRoot: string,
  fingerprint: string,
  credentialVersion: number,
  signal: AbortSignal,
  quoteGeneration: QuoteGeneration,
  snapshot?: CanvasVideoInputSnapshot,
): Promise<PreparedCanvasVideo> {
  const node = project.nodes.find(item => item.id === nodeId);
  if (node?.kind !== 'video' || !node.config) throw new Error('请选择配置完整的视频节点');
  const config = snapshot
    ? structuredClone(snapshot.config)
    : videoEditingConfig(project, nodeId, structuredClone(node.config));
  const promptDocument = snapshot ? snapshot.promptDocument : node.promptDocument;
  const sourcePrompt = snapshot ? snapshot.prompt : (node.prompt ?? '');
  assertMockProviderAvailable(config.provider);
  const references = snapshot ? structuredClone(snapshot.references) : orderedReferences(project, nodeId);
  const model = config.model;
  if (!snapshot && obsoleteReferenceEdges(project, nodeId, promptDocument).length)
    throw new Error('提示词存在失效的历史引用，请先修正');
  if (promptDocument && promptDocumentText(promptDocument) !== sourcePrompt)
    throw new Error('提示词正文与引用文档不一致');
  const issue = generationPreflightIssue(
    'video',
    { ...config, model },
    sourcePrompt,
    references,
    project.assets,
    promptDocument,
  );
  if (issue) throw new Error(issue);
  const prompt = buildGenerationPrompt(sourcePrompt, references, model, promptDocument, project.assets);
  signal.throwIfAborted();
  const root = await fs.realpath(assetDirectory);
  await fs.mkdir(preparationRoot, { recursive: true, mode: 0o700 });
  const directory = await fs.mkdtemp(path.join(preparationRoot, 'plan-'));
  const cleanup = () => fs.rm(directory, { recursive: true, force: true });
  try {
    await fs.writeFile(
      path.join(directory, ownerManifest),
      JSON.stringify({ schema: 1, pid: process.pid, createdAt: Date.now() }),
      { flag: 'wx', mode: process.platform === 'win32' ? 0o600 : 0o400 },
    );
    const prepared: MediaReference[] = [];
    const details: CanvasVideoPlan['references'] = [];
    const identities = new Map<string, { original: string; staged: string; hash: string }>();
    const decoded = new Map<
      string,
      { dataUri: MediaReference['dataUri']; width?: number; height?: number; duration?: number }
    >();
    const timed = { video: 0, audio: 0 };
    let totalBytes = 0;
    for (const reference of references) {
      signal.throwIfAborted();
      if (reference.text !== undefined) {
        details.push({ ...reference });
        continue;
      }
      const asset = reference.assetId && project.assets[reference.assetId];
      if (!asset || asset.kind === 'font' || asset.kind === 'lut' || asset.kind === 'model')
        throw new Error('参考素材缺失或类型不支持，不能准备视频请求');
      let identity = identities.get(asset.id);
      if (!identity) {
        const original = await fs.realpath(asset.path);
        const rel = path.relative(root, original);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('参考必须是当前应用托管的素材');
        const stat = await fs.stat(original);
        const okSpec = openkinoModelSpec(config.model);
        const limit = OPENKINO_MEDIA_UPLOAD_MAX_BYTES;
        if (!stat.isFile() || !stat.size || stat.size > limit) throw new Error('参考素材超过大小限制或不是有效文件');
        totalBytes += stat.size;
        if (okSpec?.maxCombinedRefBytes !== undefined && totalBytes > okSpec.maxCombinedRefBytes) {
          throw new Error(`参考素材总大小不能超过 ${Math.round(okSpec.maxCombinedRefBytes / (1024 * 1024))} MiB`);
        }
        if (totalBytes > 512 * 1024 ** 2) throw new Error('本次参考准备文件超过 512 MiB，请减少输入');
        const staged = path.join(directory, `${identities.size}${path.extname(original).toLowerCase()}`);
        await fs.copyFile(original, staged, constants.COPYFILE_EXCL);
        if (process.platform !== 'win32') await fs.chmod(staged, 0o400);
        const frozenHash = await digest(staged, signal);
        if ((await digest(original, signal)) !== frozenHash) throw new Error('准备期间参考文件已变化，请重新准备');
        identity = { original, staged, hash: frozenHash };
        identities.set(asset.id, identity);
      }
      const stat = await fs.stat(identity.staged);
      let media = decoded.get(asset.id);
      if (!media) {
        const bytes = await fs.readFile(identity.staged);
        const metadata = await hostedReferenceMetadata(
          bytes,
          asset.kind,
          path.extname(identity.staged).toLowerCase(),
          asset,
        );
        media = { ...metadata, dataUri: `data:${metadata.mimeType};base64,${bytes.toString('base64')}` };
        decoded.set(asset.id, media);
      }
      if (asset.kind !== 'image') {
        const okSpec = openkinoModelSpec(config.model);
        if (asset.kind === 'video') {
          timed.video += media.duration ?? 0;
          const maxVideoSec = okSpec?.maxVideoRefSeconds ?? 30.2;
          if (
            model !== 'openkino/seed-dubbing' &&
            timed.video > maxVideoSec + (okSpec?.maxVideoRefSeconds !== undefined ? 0.2 : 0)
          ) {
            throw new Error(`参考视频总时长不能超过 ${maxVideoSec} 秒`);
          }
        } else if (asset.kind === 'audio') {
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
            throw new Error('参考视频或音频各自总时长不能超过 30.2 秒');
          }
        }
      }
      prepared.push({ kind: asset.kind, role: reference.role, ...media });
      details.push({
        ...reference,
        kind: asset.kind,
        name: asset.name,
        width: media.width,
        height: media.height,
        duration: media.duration,
        bytes: stat.size,
        contentHash: identity.hash,
      });
    }
    const input =
      config.provider === 'openkino'
        ? buildOpenkinoMediaInput('video', prompt, { ...config, count: 1 }, prepared)
        : { prompt, generate_audio: config.provider === 'mock' };
    const quote = config.provider === 'openkino' ? await quoteGeneration(model, input, signal) : undefined;
    const summary: CanvasVideoPlan = {
      planId: randomUUID(),
      projectId: project.id,
      nodeId,
      title: node.title,
      fingerprint,
      credentialVersion,
      provider: config.provider,
      endpoint: config.provider === 'mock' ? 'mock' : model,
      prompt,
      config,
      references: details,
      ...(quote ? { quote, quoteCredits: quote.credits } : {}),
      generateAudio:
        config.provider === 'openkino'
          ? config.parameters?.generate_audio !== false &&
            /^openkino\/(seed-dubbing|happywan|magi-2|seedance-|muse-video|kling-4\.0|vidu-q3-pro|minimax-h3(?:-max)?$)/.test(
              model,
            )
          : input.generate_audio === true,
      cost:
        MOCK_PROVIDER_ENABLED && config.provider === 'mock'
          ? 'Mock，不调用付费模型'
          : quote
            ? `每段 ${quote.credits} 积分，共 ${config.count} 段（网关报价，按实际账单结算）；仅本次，不自动重试${quoteNote(
                quote,
                config,
              )}`
            : `金额未知；本次批准 ${config.count} 段视频，每段 ${config.duration} 秒、${config.resolution}，不自动重试`,
    };
    return {
      summary,
      baseline: structuredClone(project),
      input,
      cleanup,
      validateFiles: async active => {
        for (const identity of identities.values()) {
          active.throwIfAborted();
          if (
            (await digest(identity.original, active)) !== identity.hash ||
            (await digest(identity.staged, active)) !== identity.hash
          )
            throw new Error('已批准的参考文件已变化；未提交视频请求，请重新准备并确认');
        }
      },
    };
  } catch (error) {
    await cleanup().catch(() => {});
    throw error;
  }
}
