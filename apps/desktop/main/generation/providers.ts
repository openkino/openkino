import { hostMessage } from "../app/host-message";
import { PromptIssue } from "../../../../packages/shared/media/prompt-issue";
import { hostedReferenceMetadata } from "./hosted-reference-metadata";
import {falV7ForEndpoint} from '../../../../packages/shared/models/fal-models-v7';
import { promises as fs } from "node:fs";
import {isFalAudioEndpoint} from '../../../../packages/shared/models/fal-music';
import { prepareFalV6Reference } from './fal-v6-reference';
import {platformAudioMetadataSchema} from '../../../../packages/shared/ipc/platform-audio';
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { BytePlusClient, bytePlusHandle, parseBytePlusCredential, buildBytePlusInput } from "./byteplus";
import type { PortraitAssets } from "../media/portrait-assets";
import { inpaintFiles, inpaintInstruction, prepareInpaintMask, restoreInpaint } from "../canvas/inpaint";
import { createStackCommand } from "../../../../packages/shared/domain/stacks";
import { generationNodeTitle } from "../../../../packages/shared/media/prompt-node-title";
import { promptSnapshot } from "../../../../packages/shared/media/prompt-generation-state";
import { XaiVideoClient, xaiHandle } from "./xai";
import { ByokMediaClient, byokHandle } from "./byok-client";
import { buildByokGenerationRequest } from "./byok-generation-request";
import { requestOpenkinoQuote, type OpenkinoQuote } from "./openkino-quote";
import { redactSecrets } from "./byok-door";
import {
  BYOK_SERVICE_IDS,
  byokService,
  isByokServiceId,
  maskApiKeyHint,
  normalizeCustomBaseUrl,
  parseByokModelId,
  validateSafeBaseUrl,
  type AgentModelRoute,
  type ByokServiceId,
} from "../../../../packages/shared/ipc/byok";
import { buildXaiInput } from "../../../../packages/shared/media/direct-media";
import { generationNotSubmittedError, generationNeedsNativeConfirmation, LOCAL_GENERATION_RECOVERY_STAGE } from "../../../../packages/shared/models/generation-submission";
import { generationStages } from "../../../../packages/shared/models/generation-stage";
import { applyCommand, createNode, defaultConfig } from "../../../../packages/shared/domain/domain";
import { assertMockProviderAvailable, MOCK_PROVIDER_ENABLED, MOCK_TEXT_MODEL } from "../../../../packages/shared/models/mock-provider";
import type {
  CanvasEdge,
  CanvasNode,
  GenerationConfig,
  GenerationReference,
  GenerationTask,
  MediaAsset,
  Project,
  ProviderSettings,
} from "../../../../packages/shared/ipc/types";
import { atomicWrite, ProjectStore } from "../canvas/storage";
import { discardPublishedAsset, importAsset, probe } from "../media/media";
import { usesVideoEditing, videoEditingConfig } from "../../../../packages/shared/media/video-editing-config";
import { prepareFalAudioInput, prepareFalTimedReference, prepareFalUpscaleReference } from "./fal-reference-media";
import { FAL_VIDEO_UPSCALE_MODEL, videoUpscalePlan } from "../../../../packages/shared/media/video-upscale";
import { cleanupAbandonedCanvasVideoPlans, prepareCanvasVideoFiles, type PreparedCanvasVideo, type CanvasVideoInputSnapshot } from "../canvas/canvas-generation-plan";
import type { CanvasAgentTaskOrigin, CanvasVideoPlan } from "../../../../packages/shared/domain/canvas-generation-plan";
import { imageNodeFit } from "../../../../packages/shared/media/image-node-fit";
import {
  FalClient,
  FalError,
  recoverFalHandle,
  type FalHandle,
  type FalTransport,
} from "./fal";
import {
  buildFalInput,
  falAudioInputEndpoint,
  supportsFalDraft,
  usesFalDraft,
  FAL_DEFAULT_IMAGE_MODEL,
  FAL_DEFAULT_VIDEO_MODEL,
  FAL_SEEDANCE_25_IMAGE_MODEL,
  FAL_SEEDANCE_25_REFERENCE_MODEL,
  FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL,
  falImageReferenceMaxBytes,
  resolveFalModel,
  isMultimodalReferenceModel,
  FAL_SEEDANCE_REFERENCE_MODEL,
  type FalReference,
} from "../../../../packages/shared/models/fal-models";
import { buildFalPrompt } from "../../../../packages/shared/models/fal-prompt";
import { OPENKINO_MEDIA_UPLOAD_MAX_BYTES, openkinoModelSpec } from "../../../../packages/shared/models/openkino-models";
import { buildByokMediaInput, generationPreflightIssue, providerRequestPlan } from "../../../../packages/shared/models/generation-ui";
import { detachedImageResult } from "../../../../packages/shared/models/detached-image-result";
import { growGeneratedOutputGroups, placeGeneratedOutput } from "../../../../packages/shared/domain/canvas-output-placement";
import { textNodeHeight } from "../../../../packages/shared/media/text-layout";
import { adapterFor, type LocalCliAdapter } from "../media/local-cli-media";
import { isLocalCliProvider, localCliOf, type LocalCli } from "../../../../packages/shared/media/local-cli-media";
import { runLocalText, readLocalTextResult } from "./local-text";
import { localTextCliOf, localTextOwner, type LocalTextCli } from "../../../../packages/shared/models/text-models";
import { hasUnresolvedFalRequest } from "../../../../packages/shared/domain/history";
import { orderedReferences } from "../../../../packages/shared/domain/references";
import type { GenerationApprovals } from "../../../../packages/shared/models/generation-authorization";
import { obsoleteReferenceEdges } from "../../../../packages/shared/domain/obsolete-references";
import {
  assertPromptProviderSupport,
  promptDocumentText,
  promptDocumentsEqual,
  remapPromptDocument,
  resolvePromptReferences,
  type PromptDocument,
} from "../../../../packages/shared/media/prompt-document";

interface SecretStorage {
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}
const defaults: ProviderSettings = {
  provider: MOCK_PROVIDER_ENABLED ? "mock" : "fal",
  hasFalKey: false,
  imageModel: MOCK_PROVIDER_ENABLED ? FAL_DEFAULT_IMAGE_MODEL : defaultConfig("image").model,
  videoModel: MOCK_PROVIDER_ENABLED ? FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL : defaultConfig("video").model,
  audioModel: defaultConfig("audio").model,
};
export class SettingsStore {
  private approvals: GenerationApprovals = { nonVideo: false, video: false };
  private value: ProviderSettings = { ...defaults };
  private encryptedKey?: string;
  private encryptedXaiKey?: string;
  private encryptedByokKeys: Partial<Record<ByokServiceId, string>> = {};
  private byokKeyHints: Partial<Record<ByokServiceId, string>> = {};
  private customBaseUrl?: string;
  private route: AgentModelRoute = "platform";
  private telemetryOn = true;
  private legacyVertexCredential?: string;
  private xaiKeyRevision = 0;
  private encryptedBytePlusCredential?: string;
  private bytePlusCredentialRevision = 0;
  private byokKeyRevision = 0;
  private keyRevision = 0;
  private falKeyRevision = 0;
  private saveQueue: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly file: string,
    private readonly secrets: SecretStorage,
  ) {}
  async load(): Promise<ProviderSettings> {
    let upgradeVideoDefault = false;
    try {
      const stored = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.approvals = { nonVideo: stored.nonVideoGenerationAuthorized === true, video: stored.videoGenerationAutoApproved === true };
      upgradeVideoDefault =
        (stored.videoDefaultsVersion !== 2 && stored.videoModel === FAL_SEEDANCE_25_REFERENCE_MODEL) ||
        (stored.videoDefaultsVersion == null &&
          [FAL_DEFAULT_VIDEO_MODEL, FAL_SEEDANCE_25_IMAGE_MODEL].includes(stored.videoModel));
      this.value = {
        ...defaults,
        provider: stored.provider === "fal" ? "fal" : defaults.provider,
        imageModel:
          typeof stored.imageModel === "string"
            ? stored.imageModel
            : defaults.imageModel,
        audioModel: typeof stored.audioModel === "string" ? stored.audioModel : defaults.audioModel,
        videoModel:
          typeof stored.videoModel === "string"
            ? stored.videoModel
            : defaults.videoModel,
      };
      if (this.encryptedKey !== stored.encryptedKey) {
        this.keyRevision++;
        this.falKeyRevision++;
      }
      this.encryptedKey = stored.encryptedKey;
      if (this.encryptedXaiKey !== stored.encryptedXaiKey) { this.keyRevision++; this.xaiKeyRevision++; }
      this.encryptedXaiKey = stored.encryptedXaiKey;
      this.legacyVertexCredential = typeof stored.encryptedVertexCredential === "string" ? stored.encryptedVertexCredential : undefined;
      if (this.encryptedBytePlusCredential !== stored.encryptedBytePlusCredential) { this.keyRevision++; this.bytePlusCredentialRevision++; }
      this.encryptedBytePlusCredential = stored.encryptedBytePlusCredential;
      const nextByokKeys: Partial<Record<ByokServiceId, string>> = {};
      if (stored.encryptedByokKeys && typeof stored.encryptedByokKeys === "object") {
        for (const id of BYOK_SERVICE_IDS) {
          const enc = stored.encryptedByokKeys[id];
          if (typeof enc === "string" && enc) nextByokKeys[id] = enc;
        }
      }
      // Backward-compatible migration: legacy encryptedKey seamlessly surfaces under BYOK fal.
      if (!nextByokKeys.fal && typeof stored.encryptedKey === "string" && stored.encryptedKey) {
        nextByokKeys.fal = stored.encryptedKey;
      }
      if (JSON.stringify(this.encryptedByokKeys) !== JSON.stringify(nextByokKeys)) {
        this.keyRevision++;
        this.byokKeyRevision++;
      }
      this.encryptedByokKeys = nextByokKeys;
      const nextHints: Partial<Record<ByokServiceId, string>> = {};
      if (stored.byokKeyHints && typeof stored.byokKeyHints === "object") {
        for (const id of BYOK_SERVICE_IDS) {
          const hint = stored.byokKeyHints[id];
          if (typeof hint === "string" && hint) nextHints[id] = hint;
        }
      }
      this.byokKeyHints = nextHints;
      this.customBaseUrl = typeof stored.byokCustomBaseUrl === "string" && stored.byokCustomBaseUrl.trim()
        ? stored.byokCustomBaseUrl.trim()
        : undefined;
      this.route = stored.agentModelRoute === "platform" || isByokServiceId(stored.agentModelRoute)
        ? stored.agentModelRoute
        : "platform";
      this.telemetryOn = stored.telemetryEnabled !== false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    // One-time default change requested for the desktop. Existing node/task
    // configs are untouched; later explicit model choices persist unchanged.
    if (upgradeVideoDefault)
      await this.save({ videoModel: FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL });
    return this.get();
  }
  get(): ProviderSettings {
    const byokConfigured: Partial<Record<ByokServiceId, boolean>> = {};
    const byokKeyHints: Partial<Record<ByokServiceId, string>> = {};
    for (const id of BYOK_SERVICE_IDS) {
      const configured = Boolean(this.encryptedByokKeys[id] || (id === "fal" && this.encryptedKey));
      if (configured) {
        byokConfigured[id] = true;
        if (this.byokKeyHints[id]) byokKeyHints[id] = this.byokKeyHints[id];
      }
    }
    return {
      ...this.value,
      hasFalKey: Boolean(this.encryptedKey || this.encryptedByokKeys.fal),
      hasXaiKey: Boolean(this.encryptedXaiKey),
      hasBytePlusCredential: Boolean(this.encryptedBytePlusCredential),
      byokConfigured,
      byokKeyHints,
      ...(this.customBaseUrl ? { byokCustomBaseUrl: this.customBaseUrl } : {}),
      agentModelRoute: this.route,
      telemetryEnabled: this.telemetryOn,
    };
  }
  telemetryEnabled(): boolean {
    return this.telemetryOn;
  }
  /** The user's standing approvals: what runs without asking each time. */
  generationApprovals(): GenerationApprovals { return { ...this.approvals }; }
  /** Host only (the Settings switches): never accepted by saveSettings / renderer settings input. */
  setGenerationApproval(kind: keyof GenerationApprovals, on: boolean): Promise<GenerationApprovals> {
    const save = () => this.saveNow({}, { ...this.approvals, [kind]: on });
    const next = this.saveQueue.then(save, save);
    this.saveQueue = next;
    return next.then(() => this.generationApprovals());
  }
  save(
    input: Partial<ProviderSettings> & {
      falKey?: string;
      xaiKey?: string;
      bytePlusCredentialPath?: string;
      byokKeys?: Partial<Record<ByokServiceId, string | null>>;
    },
  ): Promise<ProviderSettings> {
    const save = () => this.saveNow(input);
    const next = this.saveQueue.then(save, save);
    this.saveQueue = next;
    return next;
  }
  private async saveNow(
    input: Partial<ProviderSettings> & {
      falKey?: string;
      xaiKey?: string;
      bytePlusCredentialPath?: string;
      byokKeys?: Partial<Record<ByokServiceId, string | null>>;
    },
    approvals: GenerationApprovals = this.approvals,
  ): Promise<ProviderSettings> {
    assertMockProviderAvailable(input.provider);
    if (
      input.provider !== undefined &&
      !["mock", "fal"].includes(input.provider)
    )
      throw new Error("无效供应商");
    const candidate = { ...this.value };
    let encryptedKey = this.encryptedKey;
    let encryptedXaiKey = this.encryptedXaiKey;
    const encryptedByokKeys: Partial<Record<ByokServiceId, string>> = { ...this.encryptedByokKeys };
    const byokKeyHints: Partial<Record<ByokServiceId, string>> = { ...this.byokKeyHints };
    let customBaseUrl = this.customBaseUrl;
    let route = this.route;
    let telemetryOn = this.telemetryOn;
    if (input.xaiKey !== undefined) {
      if (typeof input.xaiKey !== "string" || input.xaiKey.length > 4096 || /[\r\n]/.test(input.xaiKey)) throw new Error("无效 xAI API Key");
      if (!input.xaiKey.trim()) encryptedXaiKey = undefined;
      else {
        encryptedXaiKey = this.secrets.encryptString(input.xaiKey.trim()).toString("base64");
      }
    }
    let encryptedBytePlusCredential = this.encryptedBytePlusCredential;
    if (input.bytePlusCredentialPath) {
      if (typeof input.bytePlusCredentialPath !== "string" || !path.isAbsolute(input.bytePlusCredentialPath)) throw new Error("BytePlus 凭证需要绝对文件路径");
      const stat = await fs.stat(input.bytePlusCredentialPath);
      if (!stat.isFile() || stat.size > 65536) throw new Error("无效 BytePlus 凭证文件");
      const credential = parseBytePlusCredential(await fs.readFile(input.bytePlusCredentialPath, "utf8"));
      encryptedBytePlusCredential = this.secrets.encryptString(JSON.stringify(credential)).toString("base64");
    }
    for (const key of ["imageModel", "videoModel", "audioModel"] as const)
      if (input[key] !== undefined) {
        if (
          typeof input[key] !== "string" ||
          !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)+$/.test(input[key]!) ||
          input[key]!.includes("..") ||
          input[key]!.length > 200
        )
          throw new Error("模型 ID 应为 fal-ai/model-name 格式");
        candidate[key] = input[key]!;
      }
    if (input.provider) candidate.provider = input.provider;
    if (input.falKey !== undefined) {
      if (typeof input.falKey !== "string" || input.falKey.length > 4096 || /[\r\n]/.test(input.falKey))
        throw new Error("无效 API Key");
      const trimmed = input.falKey.trim();
      if (!trimmed) {
        encryptedKey = undefined;
        delete encryptedByokKeys.fal;
        delete byokKeyHints.fal;
      } else {
        encryptedKey = this.secrets.encryptString(trimmed).toString("base64");
        encryptedByokKeys.fal = encryptedKey;
        byokKeyHints.fal = maskApiKeyHint(trimmed);
      }
    }
    if (input.byokKeys !== undefined) {
      if (!input.byokKeys || typeof input.byokKeys !== "object") throw new Error("无效 BYOK 密钥输入");
      for (const [service, rawValue] of Object.entries(input.byokKeys)) {
        if (!isByokServiceId(service)) throw new Error(`未知 BYOK 服务：${service}`);
        if (rawValue === undefined) continue;
        if (rawValue === null || (typeof rawValue === "string" && !rawValue.trim())) {
          delete encryptedByokKeys[service];
          delete byokKeyHints[service];
          if (service === "fal") encryptedKey = undefined;
          continue;
        }
        if (typeof rawValue !== "string" || rawValue.length > 4096 || /[\r\n]/.test(rawValue)) {
          throw new Error(`无效 ${byokService(service).label} API Key`);
        }
        const trimmed = rawValue.trim();
        const sealed = this.secrets.encryptString(trimmed).toString("base64");
        encryptedByokKeys[service] = sealed;
        byokKeyHints[service] = maskApiKeyHint(trimmed);
        // Keep legacy encryptedKey synced so rolling back to pre-byok-v1 preserves the user's fal key.
        if (service === "fal") encryptedKey = sealed;
      }
    }
    if (input.byokCustomBaseUrl !== undefined) {
      if (typeof input.byokCustomBaseUrl !== "string" || input.byokCustomBaseUrl.length > 1024) {
        throw new Error("无效自定义接口地址");
      }
      const normalized = normalizeCustomBaseUrl(input.byokCustomBaseUrl);
      if (!normalized) {
        customBaseUrl = undefined;
      } else {
        const check = validateSafeBaseUrl(normalized);
        if (!check.ok) throw new Error(check.reason);
        customBaseUrl = normalized;
      }
    }
    if (input.agentModelRoute !== undefined) {
      if (input.agentModelRoute !== "platform" && !isByokServiceId(input.agentModelRoute)) {
        throw new Error("无效 Agent 模型路由");
      }
      route = input.agentModelRoute;
    }
    if (input.telemetryEnabled !== undefined) {
      if (typeof input.telemetryEnabled !== "boolean") {
        throw new Error("无效遥测开关");
      }
      telemetryOn = input.telemetryEnabled;
    }
    await atomicWrite(this.file, {
      provider: candidate.provider,
      imageModel: candidate.imageModel,
      videoModel: candidate.videoModel,
      audioModel: candidate.audioModel,
      videoDefaultsVersion: 2,
      nonVideoGenerationAuthorized: approvals.nonVideo,
      videoGenerationAutoApproved: approvals.video,
      encryptedKey,
      encryptedXaiKey,
      encryptedVertexCredential: this.legacyVertexCredential,
      encryptedBytePlusCredential,
      encryptedByokKeys,
      byokKeyHints,
      byokCustomBaseUrl: customBaseUrl,
      agentModelRoute: route,
      telemetryEnabled: telemetryOn,
    });
    this.value = candidate;
    this.approvals = approvals;
    if (this.encryptedKey !== encryptedKey) {
      this.keyRevision++;
      this.falKeyRevision++;
    }
    this.encryptedKey = encryptedKey;
    if (this.encryptedXaiKey !== encryptedXaiKey) { this.keyRevision++; this.xaiKeyRevision++; }
    this.encryptedXaiKey = encryptedXaiKey;
    if (this.encryptedBytePlusCredential !== encryptedBytePlusCredential) { this.keyRevision++; this.bytePlusCredentialRevision++; }
    this.encryptedBytePlusCredential = encryptedBytePlusCredential;
    if (JSON.stringify(this.encryptedByokKeys) !== JSON.stringify(encryptedByokKeys) || this.customBaseUrl !== customBaseUrl) {
      this.keyRevision++;
      this.byokKeyRevision++;
    }
    this.encryptedByokKeys = encryptedByokKeys;
    this.byokKeyHints = byokKeyHints;
    this.customBaseUrl = customBaseUrl;
    this.route = route;
    this.telemetryOn = telemetryOn;
    return this.get();
  }
  /** This method remains in the native process. Never return it through IPC. */
  private decryptCredential(value: string, label: string, recovery: string): string {
    try {
      return this.secrets.decryptString(Buffer.from(value, "base64"));
    } catch {
      // Never include the ciphertext, plaintext or a provider's raw exception.
      throw new Error(`${label}无法解密；请在「模型与本机 Agent」设置中${recovery}。已保存的凭据未被删除`);
    }
  }
  key(): string | undefined {
    const sealed = this.encryptedKey ?? this.encryptedByokKeys.fal;
    if (!sealed) return undefined;
    return this.decryptCredential(sealed, "fal Key", "重新填写 fal Key 并保存");
  }
  /** Main-process only. Decrypts one BYOK service key; never return through IPC. */
  byokKey(service: ByokServiceId): string | undefined {
    const sealed = this.encryptedByokKeys[service] ?? (service === "fal" ? this.encryptedKey : undefined);
    if (!sealed) return undefined;
    const label = `${byokService(service).label} Key`;
    return this.decryptCredential(sealed, label, `重新填写 ${label} 并保存`);
  }
  byokCustomBaseUrl(): string | undefined {
    return this.customBaseUrl;
  }
  agentModelRoute(): AgentModelRoute {
    return this.route;
  }
  /** Collects active decrypted secrets for redaction in logs/errors/feedback bundles only. */
  activeSecrets(): string[] {
    const out: string[] = [];
    const tryAdd = (sealed?: string) => {
      if (!sealed) return;
      try {
        const plain = this.secrets.decryptString(Buffer.from(sealed, "base64")).trim();
        if (plain) out.push(plain);
      } catch {
        /* Ignore unreadable credentials during redaction collection. */
      }
    };
    tryAdd(this.encryptedKey);
    tryAdd(this.encryptedXaiKey);
    for (const id of BYOK_SERVICE_IDS) tryAdd(this.encryptedByokKeys[id]);
    return [...new Set(out)];
  }
  /** Native permission identity only; not a key, hash or persistent account ID. */
  credentialVersion(provider?: "fal" | "byteplus" | "xai" | "byok"): number {
    if (provider === "xai") return this.xaiKeyRevision;
    if (provider === "byok") return this.byokKeyRevision;
    return provider === "fal"
      ? this.falKeyRevision
      : provider === "byteplus" ? this.bytePlusCredentialRevision : this.keyRevision;
  }
  xaiKey(): string {
    if (!this.encryptedXaiKey) throw new Error("请先配置 xAI API Key");
    return this.decryptCredential(this.encryptedXaiKey, "xAI Key", "重新填写 xAI Key 并保存");
  }
  bytePlusCredential() {
    if (!this.encryptedBytePlusCredential) throw new Error("请先配置 BytePlus 资产库凭证及权限");
    return parseBytePlusCredential(this.decryptCredential(this.encryptedBytePlusCredential, "BytePlus 凭据", "重新填写 BytePlus 凭证路径并保存"));
  }
}

export interface GenerationServiceOptions {
  /** Test injection for local CLI adapters; production uses electron/local-cli-media. */
  localCliAdapters?: Partial<Record<LocalCli, LocalCliAdapter>>;
  onSuccess?: (projectId: string, taskId: string) => void;
  /**
   * A job ended without a durable terminal record (e.g. ENOSPC). Generate/Resume
   * return before the job settles, so this is where its error reaches the user.
   * Without it the rejection stays unhandled.
   */
  onBackgroundFailure?: (projectId: string, taskId: string, error: unknown) => void;
  /** Native-only injection; tests use an in-memory transport, never paid APIs. */
  falClientFactory?: (key: string) => FalTransport;
  xaiClientFactory?: () => FalTransport;
  bytePlusClientFactory?: () => FalTransport;
  byokClientFactory?: (service: ByokServiceId, apiKey: string, customBaseUrl?: string) => FalTransport;
  /** Free quote transport injection; production uses the authenticated gateway. */
  openkinoQuote?: typeof requestOpenkinoQuote;
  /** Logged-in OpenKino desktop session token so openkino/* works keyless without a manual API key. */
  openkinoSessionToken?: () => string | undefined;
  portraitAssets?: Pick<PortraitAssets, "reference">;
  pollIntervalMs?: number;
  maxPollMs?: number;
  /** Mock progress interval for local tests. */
  mockStepMs?: number;
  /** Synchronous current authority, checked inside the result commit queue. */
  canApplyAgentResult?: (origin: CanvasAgentTaskOrigin) => boolean;
  /** Optional privacy-safe telemetry sink for generation lifecycle events. */
  onTelemetry?: (event: string, properties: Record<string, string | number | boolean>) => void;
}

/** Native coordinator only. This object must never be accepted from renderer IPC. */
export interface NativeGenerationRequest {
  /** Native canvas tool submission with a stable task identity. */
  canvasAgent?: boolean;
  canvasAgentOrigin?: CanvasAgentTaskOrigin;
  /** Native-only single historical task replay, explicitly approved by the user. */
  singleTaskRetry?: boolean;
  retryOfTaskId?: string;
  projectId: string;
  nodeId: string;
  taskId: string;
  baseline: Project;
  /** Native-owned historical request. Never reconstruct it from current edges.
   * A replay produces new variants, never replaces the current node's asset. */
  snapshot?: {
    kind: "image" | "video" | "audio";
    prompt: string;
    promptDocument?: PromptDocument;
    config: GenerationConfig;
    references: GenerationReference[];
  };
  allowPaid: boolean;
  paidCredentialVersion?: number;
  signal: AbortSignal;
  validateProject: (project: Project) => void;
}

/** Native evidence about this exact invocation, not an inference from a missing
 * task or an arbitrary transport error. Constructed only before worker handoff. */
export class GenerationNotSubmittedError extends Error {
  constructor(
    readonly projectId: string,
    readonly taskId: string,
    cause: unknown,
  ) {
    super(
      cause instanceof Error
        ? cause.message
        : "原生生成预检失败，本次调用未提交生成请求。",
      { cause },
    );
    this.name = "GenerationNotSubmittedError";
  }
}

interface GenerationJob {
  projectId: string;
  startedAt: number;
  controller: AbortController;
  completion: Promise<void>;
  client?: FalTransport;
  handle?: FalHandle;
  submitting: boolean;
  /** Manual generation only; replay outputs retain their existing receipts. */
  inheritInputEdges: boolean;
  forceVariant?: boolean;
  referenceSignature?: string;
  validateRequest?: () => void;
  agentOrigin?: CanvasAgentTaskOrigin | null;
  preparedVideo?: PreparedCanvasVideo;
}

export interface PreparedCanvasVideoRequest {
  planId: string;
  taskId: string;
  origin: CanvasAgentTaskOrigin;
  allowPaid: boolean;
  paidCredentialVersion?: number;
  signal: AbortSignal;
  validateProject: (project: Project) => void;
}

const generationSignature = (project: Project, nodeId: string) => {
  const node = project.nodes.find((candidate) => candidate.id === nodeId);
  return JSON.stringify({
    id: node?.id,
    kind: node?.kind,
    assetId: node?.assetId,
    prompt: node?.prompt,
    promptDocument: node?.promptDocument,
    config: node?.config,
    parentId: node?.parentId,
    locked: node?.locked,
    references: orderedReferences(project, nodeId),
  });
};
const targetFingerprint = (project: Project, nodeId: string) =>
  createHash("sha256").update(generationSignature(project, nodeId)).digest("hex");

const hasLockedAncestor = (project: Project, node: CanvasNode): boolean => {
  let current: CanvasNode | undefined = node;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current.id) || current.locked) return true;
    seen.add(current.id);
    current = current.parentId
      ? project.nodes.find((candidate) => candidate.id === current!.parentId)
      : undefined;
  }
  return false;
};

const wait = (milliseconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("cancelled"));
    const abort = () => {
      clearTimeout(timer);
      reject(new Error("cancelled"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", abort, { once: true });
  });

export class GenerationService {
  private canvasVideoPlans = new Map<string, { prepared: PreparedCanvasVideo; expires: number }>();
  private preparingVideos = 0;
  private preparationCleanup?: Promise<void>;
  private recoveryAttempts = new Map<string, { count: number; after: number }>();
  private jobs = new Map<string, GenerationJob>();
  /** One in-flight invocation per local CLI: each CLI shares one account quota. */
  private localCliSlots = new Map<LocalCli | LocalTextCli, { active: boolean; waiters: Array<{ signal: AbortSignal; resolve: (release: () => void) => void; reject: (error: Error) => void; onAbort: () => void }> }>();
  private shuttingDown = false;
  constructor(
    private readonly store: ProjectStore,
    private readonly settings: SettingsStore,
    private readonly fixtureDirectory: string,
    private readonly options: GenerationServiceOptions = {},
  ) {}
  paidCredentialVersion(): number {
    return this.settings.credentialVersion();
  }
  private requestCanvasOpenkinoQuote(sessionToken: string, model: string, input: Record<string, unknown>, signal: AbortSignal): Promise<OpenkinoQuote> {
    return (this.options.openkinoQuote ?? requestOpenkinoQuote)(sessionToken,
      buildByokGenerationRequest(model, input).body, signal, { activeSecrets: this.settings.activeSecrets() });
  }
  async prepareCanvasVideo(projectId: string, nodeId: string, signal: AbortSignal, snapshot?: CanvasVideoInputSnapshot): Promise<CanvasVideoPlan> {
    if (this.shuttingDown) throw new Error("应用正在关闭");
    await (this.preparationCleanup ??= cleanupAbandonedCanvasVideoPlans(path.join(this.store.root, "agent-video-prepared")));
    signal.throwIfAborted();
    if (this.shuttingDown) throw new Error("应用正在关闭");
    for (const [id, entry] of this.canvasVideoPlans)
      if (entry.expires < Date.now()) await this.discardCanvasVideoPlan(id);
    if (this.canvasVideoPlans.size + this.preparingVideos >= 4) throw new Error("待确认视频方案过多，请先完成或取消已有方案");
    this.preparingVideos++;
    let prepared: PreparedCanvasVideo | undefined;
    try {
      const project = this.store.get(projectId);
      const node = project.nodes.find(item => item.id === nodeId);
      if (!node || hasLockedAncestor(project, node)) throw new Error("视频节点不存在或已锁定");
      const config = snapshot?.config ?? node.config;
      let openkinoSessionToken: string | undefined;
      if (config?.provider === "byteplus") this.settings.bytePlusCredential();
      if (config?.provider === "byok") {
        const parsed = parseByokModelId(config.model);
        if (!parsed) throw new Error("BYOK 模型格式应为 <service>/<model-id>");
        openkinoSessionToken = parsed.service === "openkino" ? this.options.openkinoSessionToken?.() : undefined;
        const apiKey = parsed.service === "openkino" ? openkinoSessionToken : this.settings.byokKey(parsed.service);
        if (!apiKey) {
          throw new Error(
            parsed.service === "openkino"
              ? "请先在设置 → 模型管理中通过 Google 授权登录 OpenKino 账号。"
              : `尚未配置 ${byokService(parsed.service).label} API Key。`,
          );
        }
      }
      const fingerprint = targetFingerprint(project, nodeId);
      const credentialVersion = this.paidCredentialVersion();
      prepared = await prepareCanvasVideoFiles(project, nodeId, this.store.assetDirectory,
        path.join(this.store.root, "agent-video-prepared"), fingerprint, credentialVersion, signal,
        (model, input, activeSignal) => this.requestCanvasOpenkinoQuote(openkinoSessionToken!, model, input, activeSignal), snapshot);
      signal.throwIfAborted();
      if (this.shuttingDown || targetFingerprint(this.store.get(projectId), nodeId) !== fingerprint || this.paidCredentialVersion() !== credentialVersion)
        throw new Error("准备期间输入或凭据已变化，请重新读取后准备");
      this.canvasVideoPlans.set(prepared.summary.planId, { prepared, expires: Date.now() + 30 * 60_000 });
      return structuredClone(prepared.summary);
    } catch (error) { await prepared?.cleanup().catch(() => {}); throw error; }
    finally { this.preparingVideos--; }
  }
  /** Free preflight for native GUI confirmation; no generation is submitted. */
  async quoteCanvasVideo(projectId: string, nodeId: string, signal: AbortSignal, snapshot?: CanvasVideoInputSnapshot): Promise<CanvasVideoPlan> {
    const plan = await this.prepareCanvasVideo(projectId, nodeId, signal, snapshot);
    await this.discardCanvasVideoPlan(plan.planId);
    return plan;
  }
  async quoteCanvasGeneration(projectId: string, nodeId: string, signal: AbortSignal): Promise<OpenkinoQuote | undefined> {
    const node = this.store.get(projectId).nodes.find(item => item.id === nodeId);
    if (!node?.config || node.config.provider !== "byok" || parseByokModelId(node.config.model)?.service !== "openkino") return undefined;
    if (node.kind !== "video") return this.quoteCanvasNonVideo(projectId, nodeId, signal);
    return (await this.quoteCanvasVideo(projectId, nodeId, signal)).quote;
  }
  /** The quote and submit use the same reference bytes and provider body builder. */
  async quoteCanvasNonVideo(projectId: string, nodeId: string, signal: AbortSignal): Promise<OpenkinoQuote> {
    try {
      signal.throwIfAborted();
      const project = this.store.get(projectId);
      const node = project.nodes.find(item => item.id === nodeId);
      if (!node?.config || !["image", "audio"].includes(node.kind) || node.config.provider !== "byok" || parseByokModelId(node.config.model)?.service !== "openkino")
        throw new Error("积分报价需要 OpenKino 图片或音频节点");
      const sessionToken = this.options.openkinoSessionToken?.();
      if (!sessionToken) throw new Error("请先登录 OpenKino 账号");
      const config = structuredClone(node.config);
      const references = orderedReferences(project, nodeId);
      const prompt = node.prompt ?? "";
      if (node.promptDocument && promptDocumentText(node.promptDocument) !== prompt) throw new Error("提示词正文与引用文档不一致，未提交生成。");
      const issue = generationPreflightIssue(node.kind, config, prompt, references, project.assets, node.promptDocument);
      if (issue) throw new Error(issue);
      const fingerprint = targetFingerprint(project, nodeId), credentialVersion = this.paidCredentialVersion();
      const input = await this.prepareProviderInput(project, node.kind, config, prompt, node.promptDocument, references);
      const quote = await this.requestCanvasOpenkinoQuote(sessionToken, config.model, input, signal);
      signal.throwIfAborted();
      if (targetFingerprint(this.store.get(projectId), nodeId) !== fingerprint || this.paidCredentialVersion() !== credentialVersion)
        throw new Error("报价期间生成输入或凭据已变化，请重新确认；未提交生成。");
      return quote;
    } catch (error) { throw new GenerationNotSubmittedError(projectId, nodeId, error); }
  }
  async discardCanvasVideoPlan(planId: string): Promise<void> {
    const entry = this.canvasVideoPlans.get(planId);
    if (!entry) return;
    this.canvasVideoPlans.delete(planId);
    await entry.prepared.cleanup();
  }
  async generatePreparedCanvasVideo(request: PreparedCanvasVideoRequest): Promise<GenerationTask> {
    const entry = this.canvasVideoPlans.get(request.planId);
    if (!entry) throw new Error("视频方案不存在、已使用或已失效；禁止重复提交");
    // Claim synchronously, before file checks or any other asynchronous work.
    this.canvasVideoPlans.delete(request.planId);
    const prepared = entry.prepared, plan = prepared.summary;
    let handedOff = false;
    try {
      request.signal.throwIfAborted();
      if (entry.expires < Date.now() || !this.validOrigin(request.origin, plan.projectId) ||
          !/^[A-Za-z0-9_-]{1,256}$/.test(request.taskId)) throw new Error("视频方案身份无效或已过期");
      if (plan.provider !== "mock" && (!request.allowPaid || request.paidCredentialVersion !== plan.credentialVersion || this.paidCredentialVersion() !== plan.credentialVersion))
        throw new Error("视频方案未获本次付费授权或凭据已变化");
      const validateProject = (project: Project) => {
        request.validateProject(project);
        if (project.id !== plan.projectId || targetFingerprint(project, plan.nodeId) !== plan.fingerprint)
          throw new Error("视频输入与批准方案不一致，请重新准备并确认");
      };
      validateProject(this.store.get(plan.projectId));
      await prepared.validateFiles(request.signal);
      return await this.generateNative(plan.nodeId, request.allowPaid, {
        projectId: plan.projectId, nodeId: plan.nodeId, taskId: request.taskId,
        baseline: prepared.baseline, canvasAgent: true,
        canvasAgentOrigin: structuredClone(request.origin), signal: request.signal,
        allowPaid: request.allowPaid, paidCredentialVersion: request.paidCredentialVersion,
        validateProject,
      }, () => { handedOff = true; }, prepared);
    } catch (error) {
      if (!handedOff) throw new GenerationNotSubmittedError(plan.projectId, request.taskId, error);
      throw error;
    } finally { if (!handedOff) await prepared.cleanup().catch(() => {}); }
  }
  private originFile(projectId: string, taskId: string) {
    return path.join(this.store.root, "agent-task-origins", createHash("sha256").update(JSON.stringify([projectId, taskId])).digest("hex") + ".json");
  }
  private validOrigin(value: unknown, projectId: string): value is CanvasAgentTaskOrigin {
    const origin = value as CanvasAgentTaskOrigin | undefined;
    return Boolean(origin && typeof origin.sessionId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(origin.sessionId) && origin.projectId === projectId);
  }
  private async saveAgentOrigin(projectId: string, taskId: string, origin: CanvasAgentTaskOrigin | null, queuedChild?:GenerationTask) {
    // A replay must never change the owner of a previously admitted request.
    const existingTask=this.store.get(projectId).tasks.find(task=>task.id===taskId);
    if (existingTask && (!queuedChild||queuedChild.id!==taskId||existingTask.status!=="queued"||existingTask.providerRequestId||this.jobs.has(taskId)||JSON.stringify(existingTask)!==JSON.stringify(queuedChild)))
      throw new Error("任务身份已存在，禁止重复提交。");
    const file = this.originFile(projectId, taskId);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    let handle;
    try { handle = await fs.open(file, "wx", 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await this.readAgentOrigin(projectId, taskId);
      if (origin && existing && origin.sessionId === existing.sessionId && origin.projectId === existing.projectId) return;
      throw new Error("任务来源已存在或无法确认，禁止覆盖或重新提交。");
    }
    // A partial file after a crash fails closed when recovering; no worker is
    // handed off until the complete ownership record has reached the disk.
    try {
      await handle.writeFile(JSON.stringify({ projectId, taskId, origin }));
      await handle.sync();
    } finally { await handle.close(); }
  }
  private async readAgentOrigin(projectId: string, taskId: string): Promise<CanvasAgentTaskOrigin | null | undefined> {
    try {
      const record = JSON.parse(await fs.readFile(this.originFile(projectId, taskId), "utf8"));
      return record.projectId === projectId && record.taskId === taskId && this.validOrigin(record.origin, projectId) ? record.origin : null;
    } catch (error) {
      // Legacy Canvas IDs identify an Agent task even if provenance was not stored.
      return (error as NodeJS.ErrnoException).code === "ENOENT" && !taskId.startsWith("canvas-") ? undefined : null;
    }
  }
  private canApplyAgentResult(origin: CanvasAgentTaskOrigin | null | undefined) {
    if (origin === undefined) return true;
    if (!origin) return false;
    try { return this.options.canApplyAgentResult?.(origin) === true; } catch { return false; }
  }
  private async acquireLocalCliSlot(cli: LocalCli | LocalTextCli, signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    const slot = this.localCliSlots.get(cli) ?? { active: false, waiters: [] };
    this.localCliSlots.set(cli, slot);
    const release = () => {
      const next = slot.waiters.shift();
      if (next) {
        next.signal.removeEventListener("abort", next.onAbort);
        next.resolve(release);
      } else slot.active = false;
    };
    if (!slot.active) {
      slot.active = true;
      return release;
    }
    return new Promise((resolve, reject) => {
      const waiter = { signal, resolve, reject, onAbort: () => {
        const index = slot.waiters.indexOf(waiter);
        if (index !== -1) slot.waiters.splice(index, 1);
        reject(new Error("cancelled"));
      } };
      slot.waiters.push(waiter);
      signal.addEventListener("abort", waiter.onAbort, { once: true });
    });
  }
  private localCliAdapter(model: string): LocalCliAdapter {
    const cli = localCliOf(model)?.cli;
    if (!cli) throw new Error(`未知的本机 CLI 模型：${model}`);
    return this.options.localCliAdapters?.[cli] ?? adapterFor(cli);
  }
  private localCliTextAdapter(model: string) {
    const cli = localTextCliOf(model);
    if (!cli) throw new Error(`未知的本机文本 CLI 模型：${model}`);
    return { cli, run: (request: Parameters<typeof runLocalText>[1]) => runLocalText(cli, request), readResult: readLocalTextResult };
  }
  async generate(nodeId: string, allowPaid = false): Promise<GenerationTask> {
    const projectId = this.store.current.id;
    const previousTasks = new Set(this.store.current.tasks.map(task => task.id));
    try {
      return await this.generateNative(nodeId, allowPaid);
    } catch (error) {
      // Provider submission begins only after admission creates a task. Once
      // admission progressed, preserve the uncertain-outcome warning.
      const admitted = this.store.get(projectId).tasks.some(task =>
        !previousTasks.has(task.id) && task.nodeId === nodeId);
      if (!admitted) throw generationNotSubmittedError(error);
      throw error;
    }
  }

  private recoveringInterrupted = false;
  /** Automatic GET-only recovery, bounded per app session; never submits generation. */
  async recoverInterrupted(now = Date.now()): Promise<void> {
    if(this.shuttingDown || this.recoveringInterrupted) return;
    this.recoveringInterrupted = true;
    try {
      const candidates: { projectId: string; taskId: string }[] = [];
      for(const project of this.store.readOnlyProjects()) for(const task of project.tasks) {
        if(candidates.length + this.jobs.size >= 4) break;
        if(task.config.provider !== "fal" || task.status !== "interrupted" || task.autoRecoveryDisabled || !task.providerRequestId || this.jobs.has(task.id)) continue;
        if(!this.settings.get().hasFalKey)continue;
        const previous = this.recoveryAttempts.get(task.id);
        if(previous && (previous.count >= 3 || now < previous.after)) continue;
        candidates.push({ projectId: project.id, taskId: task.id });
      }
      for (const { projectId, taskId } of candidates) {
        if (this.shuttingDown || this.jobs.size >= 4) return;
        const previous = this.recoveryAttempts.get(taskId);
        const count = (previous?.count ?? 0) + 1;
        this.recoveryAttempts.set(taskId, { count, after: now + 30_000 * 2 ** (count - 1) });
        try { await this.resume(taskId, projectId); } catch { /* Manual recovery remains available. */ }
      }
    } finally {
      this.recoveringInterrupted = false;
    }
  }

  async retryOne(taskId: string, projectId: string, credentialVersion: number): Promise<GenerationTask> {
    if(credentialVersion !== this.paidCredentialVersion()) throw new Error("凭证已改变，请重新确认重试");
    const project = structuredClone(this.store.get(projectId));
    const original = project.tasks.find(t=>t.id===taskId);
    if(!original || !["failed","interrupted"].includes(original.status) || !["image","video","audio"].includes(original.kind) || original.config.provider === "mock")
      throw new Error("只能重试失败或中断的图片／视频／音频任务");
    if (hasUnresolvedFalRequest(original))
      throw new Error("原 fal 请求仍可查询，请先恢复原任务；未提交新的付费请求");
    if (project.tasks.some(task => task.retryOfTaskId === taskId))
      throw new Error("此历史任务已有重试记录，请查看新任务；未重复提交付费请求");
    if(!original.inputReferences) throw new Error("旧任务缺少完整输入快照，请手动核对素材后生成");
    const nodeId = original.resultNodeId ?? original.nodeId;
    const node = project.nodes.find(n=>n.id===nodeId);
    if(!node?.config) throw new Error("原节点已删除，无法重试");
    const retryTaskId = randomUUID();
    return this.generateNative(nodeId,true,{
      singleTaskRetry:true, retryOfTaskId:taskId, projectId,nodeId,taskId:retryTaskId,baseline:project,
      allowPaid:true,paidCredentialVersion:credentialVersion,
      signal:new AbortController().signal,
      validateProject: current=>{
        if(JSON.stringify(current.tasks.find(t=>t.id===taskId)) !== JSON.stringify(original)) throw new Error("原任务已变化，请重新核对后重试");
        if (current.tasks.some(task => task.retryOfTaskId === taskId && task.id !== retryTaskId))
          throw new Error("此历史任务已有重试记录，请查看新任务；未重复提交付费请求");
      },
      snapshot:{kind:original.kind as "image"|"video"|"audio",prompt:original.prompt,promptDocument:original.promptDocument,config:{...original.config,count:1},references:structuredClone(original.inputReferences)},
    });
  }

  async generateForRun(
    request: NativeGenerationRequest,
  ): Promise<GenerationTask> {
    if (
      request.baseline.id !== request.projectId ||
      !/^[A-Za-z0-9_-]{1,256}$/.test(request.taskId)
    )
      throw new Error("生成任务身份无效，未启动生成。");
    const { projectId, taskId } = request;
    let workerMaySubmit = false;
    try {
      return await this.generateNative(
        request.nodeId,
        request.allowPaid,
        {
          ...request,
          snapshot: request.snapshot
            ? structuredClone(request.snapshot)
            : undefined,
        },
        () => {
          workerMaySubmit = true;
        },
      );
    } catch (error) {
      // The latch is set before start(), even if handing off itself throws.
      // A crash has no receipt; an error after handoff is never reclassified.
      if (!workerMaySubmit)
        throw new GenerationNotSubmittedError(projectId, taskId, error);
      throw error;
    }
  }

  /** Waits for the owned native worker AND the durable task record, not progress events. */
  async waitForTask(
    taskId: string,
    projectId: string,
  ): Promise<GenerationTask> {
    const job = this.jobs.get(taskId);
    if (job && job.projectId !== projectId)
      throw new Error("任务属于其他画布。");
    if (job) await job.completion;
    await this.store.flush();
    const task = this.store
      .get(projectId)
      .tasks.find((candidate) => candidate.id === taskId);
    if (!task || ["running", "queued"].includes(task.status))
      throw new Error("任务尚未可靠保存终态。");
    return structuredClone(task);
  }

  /** Shared local preparation for provider submission and free account quotes. */
  private async prepareProviderInput(project: Project, kind: CanvasNode["kind"], config: GenerationConfig,
    prompt: string, promptDocument: PromptDocument | undefined, references: GenerationReference[], inpaintMask?: Buffer): Promise<Record<string, unknown>> {
    let requestPrompt = buildFalPrompt(
      prompt,
      references,
      config.model,
      promptDocument,
      project.assets,
    );
    const root = await fs.realpath(this.store.assetDirectory);
    const prepared: FalReference[] = [];
    const timedDuration = { video: 0, audio: 0 };
    let videoBytes = 0;
    const isOpenkinoCloud = config.provider === "byok" && parseByokModelId(config.model)?.service === "openkino";
    const okSpec = isOpenkinoCloud ? openkinoModelSpec(config.model) : undefined;
    let openkinoTotalRefBytes = 0;
    for (const reference of references) {
      if (reference.text !== undefined) continue;
      const asset = reference.assetId && project.assets[reference.assetId];
      const audioInput = falAudioInputEndpoint(kind, config);
      if (
        !asset ||
        (audioInput ? asset.kind !== "audio" : asset.kind !== "image" &&
          config.provider !== "byok" && !isMultimodalReferenceModel(config.model) && config.model !== FAL_VIDEO_UPSCALE_MODEL)
      )
        throw new Error(
          "此 fal 模型仅接受已导入的图片参考；请移除空节点或非图片连线。",
        );
      const file = await fs.realpath(asset.path);
      if (!file.startsWith(`${root}${path.sep}`))
        throw new Error("参考图必须是当前应用管理的本地资源");
      const stat = await fs.stat(file);
      if (isOpenkinoCloud) {
        if (!stat.isFile() || !stat.size || stat.size > OPENKINO_MEDIA_UPLOAD_MAX_BYTES) {
          throw new Error("参考素材超过 OpenKino 云端 64 MiB 上传限制或不是有效文件");
        }
        openkinoTotalRefBytes += stat.size;
        if (okSpec?.maxCombinedRefBytes !== undefined && openkinoTotalRefBytes > okSpec.maxCombinedRefBytes) {
          throw new Error(`参考素材总大小不能超过 ${Math.round(okSpec.maxCombinedRefBytes / (1024 * 1024))} MiB`);
        }
      }
      if(falV7ForEndpoint(config.model)&&stat.size>32*1024*1024)throw Error("当前接入参考素材须不超过32MB");
      if (config.model === FAL_VIDEO_UPSCALE_MODEL && config.mode==='超分') {
        if (asset.kind !== "video") throw new Error("超分来源必须为视频");
        prepared.push({ ...await prepareFalUpscaleReference(file, config.resolution), role: reference.role, kind: "video" as const });
        continue;
      }
      if (audioInput) {
        prepared.push({ dataUri: await prepareFalAudioInput(file, stat.size), role: reference.role, kind: "audio" as const });
        continue;
      }
      if (asset.kind === "video" || asset.kind === "audio") {
        if (!stat.isFile() || !stat.size) throw new Error("参考媒体文件无效");
        if(config.provider === "byok" || falV7ForEndpoint(config.model)){
          const bytes=await fs.readFile(file);
          const metadata=await hostedReferenceMetadata(bytes,asset.kind,path.extname(file).toLowerCase(),asset);
          prepared.push({...metadata,dataUri:`data:${metadata.mimeType};base64,${bytes.toString('base64')}`,role:reference.role,kind:asset.kind});
          continue;
        }
        if(['fal-ai/heygen/avatar4/image-to-video','kling/v4/reference-to-video'].includes(config.model)){
          const preparedMedia=await prepareFalV6Reference(file,asset.kind,stat.size,config.model.includes('avatar4'));
          prepared.push({...preparedMedia,role:reference.role,kind:asset.kind});continue;
        }
        const preparedMedia = await prepareFalTimedReference(
          file,
          asset.kind,
          stat.size,
          config.model === FAL_SEEDANCE_REFERENCE_MODEL,
          undefined,
          usesVideoEditing(config),
        );
        timedDuration[asset.kind] += preparedMedia.duration ?? 0;
        const maxDuration = config.model === FAL_SEEDANCE_REFERENCE_MODEL ? 15 : 30.2;
        if (!usesVideoEditing(config) && timedDuration[asset.kind] > maxDuration)
          throw new Error(`参考视频或音频各自总时长不能超过 ${maxDuration} 秒`);
        if (asset.kind === "video") videoBytes += stat.size;
        if (config.model === FAL_SEEDANCE_REFERENCE_MODEL && videoBytes >= 50 * 1024 ** 2)
          throw new Error("Seedance 2.0 参考视频总大小须小于 50 MB");
        prepared.push({
          dataUri: preparedMedia.dataUri,
          role: reference.role,
          kind: asset.kind,
          duration: preparedMedia.duration,
        });
        continue;
      }
      if (
        !stat.isFile() ||
        stat.size === 0 ||
        stat.size > falImageReferenceMaxBytes(config.model)
      )
        throw new Error(`fal 参考图超过当前模型的 ${falImageReferenceMaxBytes(config.model)} 字节限制`);
      // Read only application-owned assets; preserve the user's original bytes.
      const bytes: Buffer = await fs.readFile(file);
      const metadata=await sharp(bytes,{limitInputPixels:100_000_000}).metadata();
      const mimeType=metadata.format==='jpeg'?'image/jpeg':'image/'+metadata.format;
      if (bytes.length > falImageReferenceMaxBytes(config.model))
        throw new Error(`fal 参考图转换后的 PNG 超过当前模型的 ${falImageReferenceMaxBytes(config.model)} 字节限制`);
      prepared.push({
        dataUri: `data:${mimeType};base64,${bytes.toString("base64")}`,
        role: reference.role,
        ...(config.provider === "byok" || falV7ForEndpoint(config.model)?{kind:'image' as const,width:metadata.width,height:metadata.height,sizeBytes:bytes.length,mimeType}:{}),
      });
    }
    const input = config.provider === "byok"
      ? buildByokMediaInput(kind as "image" | "video" | "audio", requestPrompt, config, prepared)
      : config.provider === "xai"
        ? buildXaiInput(kind, requestPrompt, config, prepared)
        : buildFalInput(
            kind as "image" | "video" | "audio",
            requestPrompt,
            config,
            prepared,
          );
    if (inpaintMask) {
      const files = await inpaintFiles(project, config.inpaint!, this.store.assetDirectory);
      input.prompt = await inpaintInstruction(files.mask, config.inpaint!) + String(input.prompt ?? "");
      input.mask_url = `data:image/png;base64,${inpaintMask.toString("base64")}`;
      input.image_size = "auto";
    }
    // Reference files are uploaded by prepareInput before queue submission.
    // The queue JSON size limit applies to the resulting URLs, not the sum
    // of the local Base64 references. Keep individual media validation above.
    return input;
  }
  private async generateNative(
    nodeId: string,
    allowPaid: boolean,
    request?: NativeGenerationRequest,
    onWorkerHandoff?: () => void,
    preparedVideo?: PreparedCanvasVideo,
  ): Promise<GenerationTask> {
    if (this.shuttingDown) throw new Error("应用正在关闭，不能启动新任务");
    request?.signal.throwIfAborted();
    const project = request
      ? this.store.get(request.projectId)
      : this.store.current;
    if (request) {
      request.validateProject(project);
      if (
        generationSignature(project, nodeId) !==
        generationSignature(request.baseline, nodeId)
      )
        throw new Error("分组节点的原生请求快照已变化，请重新确认。");
      if (
        this.store
          .all()
          .some((p) => p.tasks.some((task) => task.id === request.taskId))
      )
        throw new Error("分组子任务身份已存在，禁止重复提交。");
    }
    const node = project.nodes.find((n) => n.id === nodeId);
    if (
      !node ||
      !["image", "video", "audio", "text"].includes(node.kind) ||
      !node.config
    )
      throw new Error("请选择一个配置完整的图片、视频、音频或文本节点");
    assertMockProviderAvailable(node.config.provider);
    if (
      node.kind === "text" &&
      (request ||
        !(MOCK_PROVIDER_ENABLED && node.config.provider === "mock" && node.config.model === MOCK_TEXT_MODEL) ||
        node.config.count !== 1)
    )
      if (!(node.config.provider === "local_cli" && localTextCliOf(node.config.model)))
        throw new Error(MOCK_PROVIDER_ENABLED
          ? "文本生成仅支持手动 Mock Text、Gemini 4 Argon 或本机 CLI，每次一个结果。"
          : "文本生成请选择本机 CLI 文本模型，每次一个结果。");
    if (
      project.tasks.some(
        (t) =>
          (t.nodeId === nodeId || t.resultNodeId === nodeId) &&
          ["running", "queued"].includes(t.status),
      )
    )
      throw new Error("此节点已有运行中的任务，请先取消");
    const snapshot = request?.snapshot;
    if (!snapshot && obsoleteReferenceEdges(project, node.id, node.promptDocument).length)
      throw new Error("发现已移除的历史引用，请在节点中保存提示词后重新生成；未提交模型请求。");
    if (
      snapshot &&
      (snapshot.kind !== node.kind || hasLockedAncestor(project, node))
    )
      throw new Error("历史任务目标类型已改变或已锁定，未提交重试。");
    const config = snapshot ? structuredClone(snapshot.config) : videoEditingConfig(project, node.id, structuredClone(node.config));
    if (snapshot) assertMockProviderAvailable(config.provider);
    if (isLocalCliProvider(config.provider)) {
      if (allowPaid !== true) throw new Error(hostMessage("localCli.needsApproval", { cli: localCliOf(config.model)?.label ?? hostMessage("localCli.localCli") }));
    }
    // Reject an unapproved paid request before model lookup or any task write.
    if (config.provider === "fal" && allowPaid !== true)
      throw new Error("真实 fal 生成需要本次付费确认；尚未提交或扣费。");
    if (config.provider === "xai" && allowPaid !== true)
      throw new Error("xAI 生成需要本次付费确认；尚未提交或扣费。");
    if (config.provider === "byok" && allowPaid !== true)
      throw new Error("BYOK 生成需要本次付费确认；尚未提交或扣费。");
    if ((config.provider === "local_cli" && node.kind === "video" || config.provider === "xai" || config.provider === "byok") && project.tasks.some(t => t.nodeId === nodeId && t.config.provider === config.provider && t.status === "interrupted"))
      throw new Error("此节点有未核对的直连请求；请先取回原请求或核对供应商用量，不会直接重新提交。");
    if (config.provider === "byteplus" && allowPaid !== true)
      throw new Error("BytePlus 视频生成需要本次付费确认；尚未提交或扣费。");
    const fanoutCount = providerRequestPlan(node.kind, config).requests;
    if (
      !Number.isInteger(fanoutCount) ||
      fanoutCount < 1
    )
      throw new Error("批量生成数量必须为正整数");
    if (fanoutCount > 1) config.count = 1;
    const prompt = snapshot?.prompt ?? node.prompt ?? "";
    const promptDocument = snapshot
      ? snapshot.promptDocument
      : node.promptDocument;
    if (promptDocument && promptDocumentText(promptDocument) !== prompt)
      throw new Error("提示词正文与引用文档不一致，未提交生成。");
    // Refuse unsupported rich semantics before reading a Key or making a client.
    assertPromptProviderSupport(config.provider, promptDocument, config.model);
    for (const mention of resolvePromptReferences(
      promptDocument,
      snapshot?.references ?? orderedReferences(project, node.id),
    ))
      if (mention.status === "unresolved") throw new PromptIssue(mention.issue);
    if (
      request && !request.singleTaskRetry &&
      config.provider === "fal" &&
      project.tasks.some(
        (task) =>
          task.nodeId === nodeId &&
          task.config.provider === "fal" &&
          task.status === "interrupted",
      )
    )
      throw new Error(
        "此节点有未核对的 fal 中断请求，请先核对原请求，分组不会再次提交。",
      );
    let client: FalTransport | undefined;
    if (config.provider === "byteplus") {
      if (node.kind !== "video") throw new Error("BytePlus 需要视频节点");
      if (request && request.paidCredentialVersion !== this.paidCredentialVersion()) throw new Error("BytePlus 凭据已变化，请重新确认；尚未提交或扣费");
      if (project.tasks.some(t => t.nodeId === nodeId && t.config.provider === "byteplus" && t.status === "interrupted")) throw new Error("此节点有未核对的 BytePlus 请求，请先恢复原请求，不能直接再次生成");
      client = this.options.bytePlusClientFactory?.() ?? new BytePlusClient(this.settings.bytePlusCredential());
    }
    if (config.provider === "xai") {
      if (request && request.paidCredentialVersion !== this.paidCredentialVersion()) throw new Error("xAI 凭据已变化，请重新确认；尚未提交或扣费。");
      client = this.options.xaiClientFactory?.() ?? new XaiVideoClient(this.settings.xaiKey());
    }
    if (config.provider === "byok") {
      if (request && request.paidCredentialVersion !== this.paidCredentialVersion()) throw new Error("BYOK 凭据已变化，请重新确认；尚未提交或扣费。");
      const parsed = parseByokModelId(config.model);
      if (!parsed) throw new Error("BYOK 模型格式应为 <service>/<model-id>");
      const sessionTok = parsed.service === "openkino" ? this.options.openkinoSessionToken?.() : undefined;
      const apiKey = parsed.service === "openkino" ? sessionTok : this.settings.byokKey(parsed.service);
      if (!apiKey) {
        throw new Error(
          parsed.service === "openkino"
            ? "请先在设置 → 模型管理中通过 Google 授权登录 OpenKino 账号。"
            : `尚未配置 ${byokService(parsed.service).label} API Key。`,
        );
      }
      const customBaseUrl = parsed.service === "openai-compatible" ? this.settings.byokCustomBaseUrl() : undefined;
      const secrets = sessionTok ? [...this.settings.activeSecrets(), sessionTok] : this.settings.activeSecrets();
      client = this.options.byokClientFactory?.(parsed.service, apiKey, customBaseUrl)
        ?? (parsed.service === "fal"
          ? (this.options.falClientFactory?.(apiKey) ?? new FalClient(apiKey))
          : new ByokMediaClient(parsed.service, apiKey, customBaseUrl, { activeSecrets: secrets }));
    }
    if (config.provider === "fal") {
      if (allowPaid !== true)
        throw new Error("真实 fal 生成需要本次付费确认；尚未提交或扣费。");
      if (
        request &&
        request.paidCredentialVersion !== this.paidCredentialVersion()
      )
        throw new Error("fal 账户凭据已变化，请重新确认分组；尚未提交或扣费。");
      if (!this.settings.get().hasFalKey)
        throw new Error(
          "尚未设置 fal API Key。",
        );
      const key = this.settings.key();
      if (!key) throw new Error("无法读取 fal API Key");
      client = this.options.falClientFactory?.(key) ?? new FalClient(key);
    }
    const credentialVersion =
      config.provider === "fal" || config.provider === "byteplus" || config.provider === "xai" || config.provider === "byok"
        ? this.settings.credentialVersion(config.provider)
        : undefined;
    const assertCredentialUnchanged = () => {
      if (
        credentialVersion !== undefined &&
        this.settings.credentialVersion(config.provider as "fal" | "byteplus" | "xai" | "byok") !== credentialVersion
      )
        throw new Error("供应商凭据已变化，本次模型请求未提交；请重新确认后生成。");
    };
    if (
      node.kind === "audio" &&
      config.provider !== "mock" &&
      !(config.provider === "byok" && Boolean(parseByokModelId(config.model))) &&
      !(config.provider === "fal" && isFalAudioEndpoint(config.model))
    )
      throw new Error("音频生成请选择 OpenKino 音频模型、BYOK 音频模型或 fal 音频 endpoint；也可导入本地音频。");
    const now = new Date().toISOString();
    // Derived edges record provenance, not a model input. Never upload them implicitly.
    const originalReferences = orderedReferences(project, node.id);
    const references = snapshot
      ? structuredClone(snapshot.references)
      : originalReferences;
    if (references.some((reference) => reference.sourceOutputIndex !== undefined && !reference.assetId))
      throw new Error("指定的输出序号尚未解析为已保存素材，未启动生成。");
    for (const reference of references) {
      if (project.nodes.find(n=>n.id===reference.sourceNodeId)?.kind === "stack" &&
          (!reference.assetId || !project.assets[reference.assetId]))
        throw new Error("引用的素材槽位为空或主素材缺失，请选择主图／主视频后再生成。");
    }
    for (const mention of resolvePromptReferences(promptDocument, references)) {
      if (mention.status === "unresolved") throw new PromptIssue(mention.issue);
      if (
        mention.reference.text !== undefined
          ? !mention.reference.text.trim()
          : !mention.reference.assetId ||
            !Object.hasOwn(project.assets, mention.reference.assetId)
      )
        throw new Error("提示词提及的参考素材尚未生成或已丢失，未提交生成。");
    }
    if (node.kind === "audio" && config.count !== 1) throw new Error("音频每次只能生成一条。");
    const inputIssue = generationPreflightIssue(
      node.kind,
      config,
      prompt,
      references,
      project.assets,
      promptDocument,
    );
    if (inputIssue) throw new Error(inputIssue);
    if (config.provider === "fal")
      config.model = resolveFalModel(
        node.kind as "image" | "video" | "audio",
        config,
        references,
      );
    if (supportsFalDraft(config)) config.draft = usesFalDraft(config);
    const task: GenerationTask = {
      id: request?.taskId ?? randomUUID(),
      nodeId,
      kind: node.kind as "image" | "video" | "audio" | "text",
      prompt,
      ...(promptDocument
        ? { promptDocument: structuredClone(promptDocument) }
        : {}),
      config,
      inputReferences: structuredClone(references),
      targetFingerprint: targetFingerprint(project, nodeId),
      referenceAssetIds: [
        ...new Set(
          [...references
            .map((r) => r.assetId)
            .filter((id): id is string => Boolean(id)), ...(config.inpaint ? [config.inpaint.sourceAssetId, config.inpaint.maskAssetId] : [])],
        ),
      ],
      status: "queued",
      progress: 0,
      createdAt: now,
      updatedAt: now,
      resultAssetIds: [],
      ...(config.provider === "byok" ? { autoRecoveryDisabled: true } : {}),
      ...(request?.retryOfTaskId ? { retryOfTaskId: request.retryOfTaskId } : {}),
    };
    let inpaintMask: Buffer | undefined;
    if (config.inpaint) {
      if (node.kind !== "image" || config.count !== 1 || (config.provider !== "mock" && (config.provider !== "fal" || !["openai/gpt-image-2", "openai/gpt-image-2/edit"].includes(config.model))) || references.filter(reference => reference.assetId)[0]?.assetId !== config.inpaint.sourceAssetId) throw new Error("局部修改必须以指定原图为首个参考，并使用 GPT Image 2 单张生成");
      const files = await inpaintFiles(project, config.inpaint, this.store.assetDirectory);
      inpaintMask = await prepareInpaintMask(files.source, files.mask, config.inpaint);
    }
    if(node.kind === "image" && fanoutCount > 1) task.batchId = task.id;
    if (snapshot) {
      // Validate the immutable request with the ordinary domain schema before
      // decoding or submitting. This pure check does not persist a queued task.
      applyCommand(project, { type: "set_task", task });
      const root = await fs.realpath(this.store.assetDirectory);
      const checked = new Set<string>();
      for (const reference of references) {
        request?.signal.throwIfAborted();
        if (reference.text !== undefined) continue;
        const asset = reference.assetId && project.assets[reference.assetId];
        if (!asset)
          throw new Error("历史引用未解析或素材已丢失，不能降级为无参考重试。");
        if (checked.has(asset.id)) continue;
        const file = await fs.realpath(asset.path);
        if (!file.startsWith(`${root}${path.sep}`))
          throw new Error("历史参考必须是应用管理的本地素材。");
        const stat = await fs.stat(file);
        if (!stat.isFile() || stat.size === 0 || stat.size > 4 * 1024 ** 3)
          throw new Error("历史参考文件无效，未提交重试。");
        if (asset.kind === "image") {
          await sharp(file, { limitInputPixels: 100_000_000 })
            .resize({
              width: 32,
              height: 32,
              fit: "inside",
              withoutEnlargement: true,
            })
            .png()
            .toBuffer();
        } else {
          const metadata = await probe(file);
          if (
            !metadata.duration ||
            (asset.kind === "video"
              ? !metadata.width || !metadata.height
              : !metadata.audio)
          )
            throw new Error("历史参考媒体不可读取，未提交重试。");
        }
        checked.add(asset.id);
      }
    }
    let input: Record<string, unknown> | undefined;
    if (preparedVideo && config.provider!=="byteplus") {
      if (!request?.canvasAgent || node.kind !== "video") throw new Error("视频准备方案只能用于本次 Agent 视频任务");
      input = preparedVideo.input;
    } else if (config.provider === "byteplus") {
      if (!this.options.portraitAssets) throw new Error("BytePlus 资产库服务未初始化");
      const urls: string[] = [];
      const roles:string[]=[];
      for (const reference of references) {
        if (reference.text !== undefined) continue;
        if (!reference.assetId) throw new Error("BytePlus 需要已登记的参考素材");
        urls.push(await this.options.portraitAssets.reference(project.id, reference.assetId));
        roles.push(reference.role);
      }
      input = buildBytePlusInput(buildFalPrompt(prompt, references, config.model, promptDocument, project.assets), config, urls,roles);
    } else if (client) {
      input = await this.prepareProviderInput(project, node.kind, config, prompt, promptDocument, references, inpaintMask);
    }
    assertCredentialUnchanged();
    const agentOrigin = request?.canvasAgent
      ? this.validOrigin(request.canvasAgentOrigin, project.id) ? structuredClone(request.canvasAgentOrigin) : null
      : undefined;
    if (request?.canvasAgent) await this.saveAgentOrigin(project.id, task.id, agentOrigin ?? null);
    const createsTextResult =
      node.kind === "text" && Boolean(node.text?.trim());
    let resultBaseline: CanvasNode | undefined;
    const videoBatch: {
      task: GenerationTask;
      node: CanvasNode;
      signature: string;
    }[] = [];
    let referenceSignature = JSON.stringify(originalReferences);
    const admit =
      createsTextResult || fanoutCount > 1
        ? this.store.updateDocument.bind(this.store)
        : this.store.update.bind(this.store);
    await admit(project.id, (p) => {
      if (this.shuttingDown) throw new Error("应用正在关闭，不能启动新任务");
      request?.signal.throwIfAborted();
      request?.validateProject(p);
      if (request?.retryOfTaskId && p.tasks.some(existing => existing.retryOfTaskId === request.retryOfTaskId))
        throw new Error("此历史任务已有重试记录，请查看新任务；未重复提交付费请求");
      if (p.tasks.some((existing) => existing.id === task.id))
        throw new Error("任务身份已存在，禁止重复提交。");
      if (
        p.tasks.some(
          (t) =>
            (t.nodeId === nodeId || t.resultNodeId === nodeId) &&
            ["running", "queued"].includes(t.status),
        )
      )
        throw new Error("此节点已有运行中的任务，请先取消");
      let live = p.nodes.find((n) => n.id === nodeId);
      if (!live) throw new Error("节点已删除");
      if ((createsTextResult || fanoutCount > 1) && hasLockedAncestor(p, live))
        throw new Error("节点或所属分组已锁定，请先解锁后生成");
      if (
        live.assetId !== node.assetId ||
        (node.kind === "text" && live.text !== node.text) ||
        live.prompt !== node.prompt ||
        !promptDocumentsEqual(live.promptDocument, node.promptDocument) ||
        JSON.stringify(live.config) !== JSON.stringify(node.config) ||
        JSON.stringify(orderedReferences(p, node.id)) !==
          JSON.stringify(originalReferences)
      )
        throw new Error("生成参数或参考图已变化，请重新确认后生成。");
      if ((live.kind === "image" || live.kind === "video" || live.kind === "audio") && !live.assetId) {
        const title = generationNodeTitle(live, task.prompt, config);
        if (title !== live.title) {
          p = applyCommand(p, { type: "patch_node", id: live.id, patch: { title } });
          live = p.nodes.find(n => n.id === nodeId)!;
        }
      }
      if (fanoutCount > 1) {
        let next = p;
        for (let index = 0; index < fanoutCount; index++) {
          // An empty source is already the first result placeholder.
          // Keep its prompt, reference bindings and batch settings untouched.
          if (index === 0 && !live.assetId) {
            const child = structuredClone(task);
            next = applyCommand(next, { type: "set_task", task: child });
            videoBatch.push({
              task: child,
              node: structuredClone(live),
              signature: JSON.stringify(originalReferences),
            });
            continue;
          }
          const output = createNode(node.kind);
          const inputEdges: CanvasEdge[] = references.map((reference) => ({
            id: randomUUID(),
            source: reference.sourceNodeId,
            target: output.id,
            role: reference.role,
            ...(reference.sourceMemberId ? { sourceMemberId: reference.sourceMemberId } : {}),
            ...(reference.sourceOutputIndex !== undefined ? { sourceOutputIndex: reference.sourceOutputIndex } : {}),
          }));
          const document = task.promptDocument
            ? remapPromptDocument(
                task.promptDocument,
                new Map(
                  references.map((reference) => [
                    reference.sourceNodeId,
                    reference.sourceNodeId,
                  ]),
                ),
                new Map(
                  references.map((reference, i) => [
                    reference.edgeId,
                    inputEdges[i].id,
                  ]),
                ),
              )
            : undefined;
          Object.assign(output, {
            title: `${generationNodeTitle(live, task.prompt, config)} · ${index + 1}/${fanoutCount}`,
            ...(live.stackId ? { stackId: live.stackId } : {}),
            prompt: task.prompt,
            ...(document ? { promptDocument: document } : {}),
            config: structuredClone(config),
            width: live.width,
            height: live.height,
            ...(live.parentId ? { parentId: live.parentId } : {}),
          });
          const { node: placed, commands } = placeGeneratedOutput(next, live, output);
          next = applyCommand(next, {
            type: "batch",
            commands: [
              ...commands,
              {
                type: "connect",
                edge: {
                  id: randomUUID(),
                  source: nodeId,
                  target: output.id,
                  role: "derived",
                },
              },
              ...inputEdges.map((edge) => ({ type: "connect" as const, edge })),
            ],
          });
          const child: GenerationTask = {
            ...structuredClone(task),
            id: index === 0 ? task.id : randomUUID(),
            resultNodeId: output.id,
            ...(document ? { promptDocument: document } : {}),
            inputReferences: orderedReferences(next, output.id),
            targetFingerprint: targetFingerprint(next, output.id),
          };
          next = applyCommand(next, { type: "set_task", task: child });
          videoBatch.push({
            task: child,
            node: placed,
            signature: JSON.stringify(child.inputReferences),
          });
        }
        return next;
      }
      if (!createsTextResult)
        return applyCommand(p, { type: "set_task", task });
      const created = createNode("text");
      const inputEdges: CanvasEdge[] = references.map((reference) => ({
        id: randomUUID(),
        source: reference.sourceNodeId,
        target: created.id,
        role: reference.role,
        ...(reference.sourceMemberId ? { sourceMemberId: reference.sourceMemberId } : {}),
      }));
      const placement = placeGeneratedOutput(p, live, {
        ...created,
        title: live.title,
        text: "",
        prompt: task.prompt,
        ...(task.promptDocument
          ? {
              promptDocument: remapPromptDocument(
                task.promptDocument,
                new Map(
                  references.map((reference) => [
                    reference.sourceNodeId,
                    reference.sourceNodeId,
                  ]),
                ),
                new Map(
                  references.map((reference, index) => [
                    reference.edgeId,
                    inputEdges[index].id,
                  ]),
                ),
              ),
            }
          : {}),
        config: structuredClone(task.config),
        width: live.width,
        height: live.height,
        ...(live.parentId ? { parentId: live.parentId } : {}),
      });
      resultBaseline = placement.node;
      task.resultNodeId = resultBaseline.id;
      // Queue and the ordinary empty Text are one document edit. Inputs are
      // inherited, never replaced by a source→result provenance edge.
      const next = applyCommand(p, {
        type: "batch",
        commands: [
          ...placement.commands,
          ...inputEdges.map((edge) => ({ type: "connect" as const, edge })),
          { type: "set_task", task },
        ],
      });
      referenceSignature = JSON.stringify(orderedReferences(next, created.id));
      return next;
    });
    const validateBeforeSubmit = () => {
      assertCredentialUnchanged();
      if (!request) return;
      if (
        config.provider === "fal" &&
        request.paidCredentialVersion !== this.paidCredentialVersion()
      )
        throw new Error("fal 账户凭据已变化，本次请求未提交。");
      const current = this.store.get(project.id);
      request.validateProject(current);
      if (
        generationSignature(current, node.id) !==
        generationSignature(project, node.id)
      )
        throw new Error("生成参数或参考图已变化，分组不会提交此请求。");
    };
    if (videoBatch.length) {
      if(agentOrigin)for(const child of videoBatch)if(child.task.id!==task.id)await this.saveAgentOrigin(project.id,child.task.id,agentOrigin,child.task);
      let remainingPrepared=videoBatch.length;
      onWorkerHandoff?.();
      for (const child of videoBatch) {
        let released=false;
        const childPrepared=preparedVideo?{...preparedVideo,cleanup:async()=>{
          if(released)return;released=true;
          if(--remainingPrepared===0)await preparedVideo.cleanup();
        }}:undefined;
        if (this.shuttingDown) {
          await this.updateTask(project.id, child.task.id, {
            status: "interrupted",
            error: "应用关闭前尚未提交此批量任务，不会自动重试。",
          });
          await childPrepared?.cleanup();
        }
        else
          this.start(
            project.id,
            child.task,
            child.node,
            config.provider === "xai" && child !== videoBatch[0]
              ? this.options.xaiClientFactory?.() ?? new XaiVideoClient(this.settings.xaiKey())
              : client,
            input,
            undefined,
            child.signature,
            request?.signal,
            validateBeforeSubmit,
            Boolean(snapshot || (request && node.assetId)),
            request===undefined,
            agentOrigin,
            childPrepared,
          );
      }
      return videoBatch[0].task;
    }
    if (this.shuttingDown || request?.signal.aborted) {
      await this.updateTask(project.id, task.id, {
        status:
          this.shuttingDown || request?.signal.reason === "shutdown"
            ? "interrupted"
            : "cancelled",
        error: "任务在提交前中断。不会自动重试或再次扣费。",
      });
      return task;
    }
    onWorkerHandoff?.();
    this.start(
      project.id,
      task,
      structuredClone(resultBaseline ?? node),
      client,
      input,
      undefined,
      referenceSignature,
      request?.signal,
      validateBeforeSubmit,
      Boolean(snapshot || (request && node.assetId)),
      request === undefined,
      agentOrigin,
      preparedVideo,
    );
    return task;
  }

  /** Only retrieves an existing request. This method must never call submit(). */
  async resume(
    taskId: string,
    projectId = this.store.currentId,
    validate?: () => void,
  ): Promise<GenerationTask> {
    validate?.();
    if (this.shuttingDown) throw new Error("应用正在关闭，不能恢复任务");
    const project = this.store.get(projectId);
    const task = project.tasks.find((t) => t.id === taskId);
    if (
      !task ||
      !(isLocalCliProvider(task.config.provider) || ["fal", "byteplus", "xai"].includes(task.config.provider)) ||
      (task.config.provider === "xai" && task.kind !== "video") ||
      !["image", "video", "audio", "text"].includes(task.kind) ||
      task.status !== "interrupted" ||
      !task.providerRequestId
    )
      throw new Error(
        "仅能恢复已保存供应商请求 ID 的中断任务；不会重新提交付费请求。",
      );
    if (this.jobs.has(taskId)) throw new Error("任务仍在退出，请稍后再恢复");
    const key = task.config.provider === "fal" ? this.settings.key() : undefined;
    if (task.config.provider === "fal"&&!key) throw new Error("请先设置原 fal 账户的 API Key");
    const client = task.config.provider === "xai" ? (this.options.xaiClientFactory?.() ?? new XaiVideoClient(this.settings.xaiKey())) : isLocalCliProvider(task.config.provider) ? undefined : task.config.provider === "byteplus" ? (this.options.bytePlusClientFactory?.() ?? new BytePlusClient(this.settings.bytePlusCredential())) : (this.options.falClientFactory?.(key!) ?? new FalClient(key!));
    const handle = task.config.provider === "xai" ? xaiHandle(task.providerRequestId) : isLocalCliProvider(task.config.provider) ? undefined : task.config.provider === "byteplus" ? bytePlusHandle(task.providerRequestId) : recoverFalHandle(task.config.model, task.providerRequestId);
    const agentOrigin = await this.readAgentOrigin(projectId, task.id);
    if (this.shuttingDown) throw new Error("应用正在关闭，不能恢复任务");
    validate?.();
    const currentTask = this.store.get(projectId).tasks.find(candidate => candidate.id === taskId);
    if (!currentTask || currentTask.status !== "interrupted" || currentTask.providerRequestId !== task.providerRequestId)
      throw new Error("原任务状态已变化，未启动恢复");
    if (this.jobs.has(taskId)) throw new Error("任务已在恢复中");
    // Reserve synchronously: two simultaneous resume calls cannot start parallel pollers.
    const live = project.nodes.find(
      (node) => node.id === (task.resultNodeId ?? task.nodeId),
    );
    // Restore only into the exact target frozen at admission. Older tasks have
    // no fingerprint and remain recoverable in History without touching a node.
    const baseline =
      live && !live.assetId && live.kind === task.kind &&
      task.targetFingerprint === targetFingerprint(project, live.id)
        ? structuredClone(live)
        : undefined;
    this.start(
      project.id,
      task,
      baseline,
      client,
      undefined,
      handle,
      baseline
        ? JSON.stringify(orderedReferences(project, baseline.id))
        : undefined,
      undefined, undefined, false, false, agentOrigin,
    );
    return task;
  }

  private emitTelemetry(
    event: string,
    properties: Record<string, string | number | boolean>,
  ): void {
    try {
      this.options.onTelemetry?.(event, properties);
    } catch {
      /* Telemetry must never affect generation execution. */
    }
  }
  private start(
    projectId: string,
    task: GenerationTask,
    baseline?: CanvasNode,
    client?: FalTransport,
    input?: Record<string, unknown>,
    handle?: FalHandle,
    referenceSignature?: string,
    parentSignal?: AbortSignal,
    validateRequest?: () => void,
    forceVariant = false,
    inheritInputEdges = false,
    agentOrigin?: CanvasAgentTaskOrigin | null,
    preparedVideo?: PreparedCanvasVideo,
  ) {
    const job: GenerationJob = {
      projectId,
      startedAt: Date.now(),
      controller: new AbortController(),
      completion: Promise.resolve(),
      client,
      handle,
      submitting: false,
      inheritInputEdges,
      forceVariant,
      referenceSignature,
      validateRequest,
      agentOrigin,
      preparedVideo,
    };
    if (task.status !== "interrupted") {
      this.emitTelemetry("generation_submitted", {
        kind: task.kind,
        provider: task.config.provider,
        model: task.config.model,
        ratio: task.config.ratio,
        resolution: task.config.resolution,
        duration: task.config.duration,
        ref_count: task.referenceAssetIds.length,
        source: agentOrigin !== undefined ? "agent" : "manual",
      });
    }
    const abort = () => job.controller.abort(parentSignal?.reason);
    if (parentSignal?.aborted) abort();
    else parentSignal?.addEventListener("abort", abort, { once: true });
    this.jobs.set(task.id, job);
    job.completion = this.run(projectId, task, baseline, job, input).finally(
      async () => {
        parentSignal?.removeEventListener("abort", abort);
        this.jobs.delete(task.id);
        await preparedVideo?.cleanup().catch(() => {});
      },
    );
    // Explicit waiters still receive the rejection through job.completion.
    job.completion.catch((error: unknown) => {
      if (!this.options.onBackgroundFailure) throw error;
      this.options.onBackgroundFailure(projectId, task.id, error);
    });
  }
  private async updateTask(
    projectId: string,
    id: string,
    patch: Partial<GenerationTask>,
  ): Promise<void> {
    await this.store.update(projectId, (p) => {
      const old = p.tasks.find((t) => t.id === id);
      if (!old) throw new Error("任务记录丢失");
      if (["succeeded", "failed", "cancelled"].includes(old.status)) return p;
      // Skip no-op polling writes: avoids 100x SSD write amplification when status/progress/stage are unchanged.
      const entries = Object.entries(patch) as [keyof GenerationTask, unknown][];
      const changed = entries.some(([key, val]) => {
        if (key === "updatedAt") return false;
        const prev = old[key];
        if (Object.is(prev, val)) return false;
        if (typeof prev === "object" && typeof val === "object" && prev !== null && val !== null) {
          return JSON.stringify(prev) !== JSON.stringify(val);
        }
        return true;
      });
      if (!changed) return p;
      return applyCommand(p, {
        type: "set_task",
        task: { ...old, ...patch, updatedAt: new Date().toISOString() },
      });
    });
  }
  private async recordTerminalTask(
    projectId: string,
    id: string,
    patch: Partial<GenerationTask>,
  ): Promise<void> {
    // A provider request may already have been accepted. Retry only the local
    // terminal record; never re-enter submit, download, or the result commit.
    // The final failure (e.g. ENOSPC) propagates: the persisted row stays
    // "running" without a live job, which startup reconciliation recovers.
    for (let attempt = 0; ; attempt++) {
      try {
        await this.updateTask(projectId, id, patch);
        return;
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
      }
    }
  }
  private async run(
    projectId: string,
    task: GenerationTask,
    baseline: CanvasNode | undefined,
    job: GenerationJob,
    input?: Record<string, unknown>,
  ): Promise<void> {
    const signal = job.controller.signal;
    const results: MediaAsset[] = [];
    const lastFrames: MediaAsset[] = [];
    let resultText: string | undefined;
    let temporary: string | undefined;
    let releaseLocalCliSlot: (() => void) | undefined;
    try {
      if (isLocalCliProvider(task.config.provider))
        releaseLocalCliSlot = await this.acquireLocalCliSlot(task.kind === "text" ? this.localCliTextAdapter(task.config.model).cli : this.localCliAdapter(task.config.model).cli, signal);
      await this.updateTask(projectId, task.id, {
        status: "running",
        error: undefined,
        stage: isLocalCliProvider(task.config.provider) && task.status === "interrupted" ? LOCAL_GENERATION_RECOVERY_STAGE : generationStages.preparing,
      });
      if (signal.aborted) throw new Error("cancelled");
      job.validateRequest?.();
      if (isLocalCliProvider(task.config.provider)) {
        const textRoute = task.kind === "text" ? this.localCliTextAdapter(task.config.model) : undefined;
        const owner = textRoute ? localTextOwner(task.config.model) : localCliOf(task.config.model)!.label;
        const directory = path.join(this.store.root, "local-cli-jobs", task.id);
        await fs.mkdir(path.dirname(directory), { recursive: true, mode: 0o700 });
        if (task.kind === "text" && textRoute) {
          const saved = task.status === "interrupted" ? await textRoute.readResult(directory) : await textRoute.run({ taskId: task.id, directory, signal,
            prompt: buildFalPrompt(task.prompt, task.inputReferences ?? [], task.config.model, task.promptDocument, this.store.get(projectId).assets),
            onStage: async stage => { await this.updateTask(projectId, task.id, { stage }); }, onIdentity: async requestId => { task.providerRequestId = requestId; await this.updateTask(projectId, task.id, { providerRequestId: requestId }); },
            beforeSubmit: () => { signal.throwIfAborted(); job.validateRequest?.(); } });
          if (task.providerRequestId && saved.requestId !== task.providerRequestId) throw new Error(`${owner} 结果与原请求身份不匹配`);
          resultText = saved.text;
        } else {
        const adapter = this.localCliAdapter(task.config.model);
        if (task.kind !== "image" && task.kind !== "video") throw new Error(`${owner} 不支持 ${task.kind} 生成`);
        const saved = task.status === "interrupted"
          ? await adapter.readResult(directory)
          : await adapter.run({
              taskId: task.id, directory, assetDirectory: this.store.assetDirectory, kind: task.kind, config: task.config,
              prompt: buildFalPrompt(task.prompt, task.inputReferences ?? [], task.config.model, task.promptDocument, this.store.get(projectId).assets),
              references: (task.inputReferences ?? []).filter(reference => reference.text === undefined).map(reference => {
                const asset = reference.assetId && this.store.get(projectId).assets[reference.assetId];
                if (!asset || asset.kind !== "image") throw new Error(`${owner} 参考图片已丢失`);
                return { path: asset.path, role: reference.role };
              }),
              signal,
              onStage: async stage => { await this.updateTask(projectId, task.id, { stage }); },
              onIdentity: async requestId => {
                task.providerRequestId = requestId;
                await this.updateTask(projectId, task.id, { providerRequestId: requestId });
              },
              beforeSubmit: () => {
                signal.throwIfAborted(); job.validateRequest?.();
                if (task.targetFingerprint !== targetFingerprint(this.store.get(projectId), task.resultNodeId ?? task.nodeId))
                  throw new Error(`准备期间节点输入已变化，${owner} 生成未提交，请重新核对。`);
              },
            });
        if (task.providerRequestId && saved.requestId !== task.providerRequestId) throw new Error(`${owner} 结果与原请求身份不匹配`);
        signal.throwIfAborted();
        const asset = await importAsset(saved.file, this.store.assetDirectory, "local_cli");
        results.push(asset);
        if (asset.kind !== task.kind) throw new Error(`${owner} 结果不是有效的${task.kind === "video" ? "视频" : "图片"}`);
        }
      } else if (job.client) {
        if (!job.handle) {
          if (!input) throw new Error("fal 请求输入丢失；不会提交");
          if (job.client.prepareInput)
            input = await job.client.prepareInput(input, signal, async stage => {
              signal.throwIfAborted();
              await this.updateTask(projectId, task.id, { stage });
            });
          await job.preparedVideo?.validateFiles(signal);
          signal.throwIfAborted();
          // Uploading references or waiting for a provider slot may outlive the
          // original click. Recheck native authority immediately before POST.
          job.validateRequest?.();
          await this.updateTask(projectId, task.id, { stage: generationStages.submitting });
          signal.throwIfAborted();
          job.validateRequest?.();
          if(job.client.preparedHandle)await this.updateTask(projectId,task.id,{providerRequestId:job.client.preparedHandle.requestId});
          job.submitting = true;
          // Exactly one POST. Do not retry this call, including on timeouts or process shutdown.
          job.handle = await job.client.submit(
            task.config.model,
            input,
            signal,
          );
          job.submitting = false;
          // Persist even when a cancellation arrives together with the submit response.
          if(task.config.provider === "fal" || task.config.provider === "byteplus" || task.kind === "video" && task.config.provider === "xai" || task.config.provider === "byok" && task.config.parameters?.draft === true)
            await this.updateTask(projectId, task.id, {
              providerRequestId: job.handle.requestId,
            });
        }
        const deadline = Date.now() + (this.options.maxPollMs ?? 30 * 60_000);
        for (;;) {
          if (signal.aborted) throw new Error("cancelled");
          const status = await job.client.status(job.handle, signal);
          if (status.status === "COMPLETED") break;
          await this.updateTask(projectId, task.id, {
            progress: status.status === "IN_QUEUE" ? 5 : 30,
            stage: status.status === "IN_QUEUE" ? generationStages.providerQueued : generationStages.providerRunning,
          });
          if (Date.now() >= deadline)
            throw new Error(
              "等待 fal 结果超时，可稍后恢复同一请求。不会自动重新提交。",
            );
          await wait(this.options.pollIntervalMs ?? 2000, signal);
        }
        await this.updateTask(projectId, task.id, { stage: generationStages.readingResult });
        if (task.kind === "text") {
          if (!job.client.textResult) throw new Error("供应商未提供文本结果读取接口；不会重新提交。");
          resultText = await job.client.textResult(signal);
          if (!resultText.trim()) throw new Error("供应商返回的文本结果为空。");
        }
        const outputs = task.kind === "text" ? [] : await job.client.result(
          job.handle,
          task.kind as "image" | "video" | "audio",
          signal,
        );
        const isLastFrame = (output: typeof outputs[number]) => task.config.provider === "byok" && task.kind === "video" && output.kind === "image" && output.role === "last-frame";
        const primaryOutputs = outputs.filter(output => !isLastFrame(output));
        const seriesMax = task.config.model === "openkino/kling-image-4" && input?.sequential_image_generation === "auto"
          ? (input.sequential_image_generation_options as { max_images: number }).max_images
          : undefined;
        const validOutputCount = seriesMax === undefined
          ? primaryOutputs.length === task.config.count
          : primaryOutputs.length >= 1 && primaryOutputs.length <= seriesMax;
        if (
          (task.kind !== "text" && task.kind !== 'audio' && !(task.config.model.includes('layerize')&&outputs.length>=1&&outputs.length<=17) && !validOutputCount) ||
          (task.kind === 'audio' && (outputs.length < 1 || outputs.length > 100)) ||
          primaryOutputs.some((o) => o.kind !== task.kind)
        )
          throw new Error(
            "fal 返回的媒体数量或类型不匹配；不会将不完整结果标记为成功。",
          );
        await this.updateTask(projectId, task.id, { progress: 90, stage: generationStages.saving });
        const draftOutput = outputs.find(output => output.draftId);
        if (task.config.draft === true && usesFalDraft(task.config) && !draftOutput)
          throw new Error("fal Draft 结果缺少草稿标识，请恢复同一请求以重新读取结果；不会自动重新提交。");
        if (task.config.provider === "fal" && supportsFalDraft(task.config) && draftOutput?.draftId) {
          task.falDraft = { id: draftOutput.draftId, model: task.config.model,
            requestId: job.handle.requestId, receivedAt: task.falDraft?.receivedAt ?? new Date().toISOString(),
            ...(draftOutput.seed !== undefined ? { seed: draftOutput.seed } : {}) };
          await this.updateTask(projectId, task.id, { falDraft: task.falDraft });
        }
        temporary = await fs.mkdtemp(
          path.join(this.store.root, "fal-download-"),
        );
        for (const [index, output] of outputs.entries()) {
          if (signal.aborted) throw new Error("cancelled");
          const audioMetadata = output.audioMetadata ? platformAudioMetadataSchema.parse(output.audioMetadata) : undefined;
          if (
            !/^\.(png|jpg|jpeg|webp|gif|avif|svg|mp4|mov|webm|mp3|wav|ogg|m4a|flac)$/.test(
              output.extension,
            )
          )
            throw new Error("fal 返回了不支持的媒体扩展名");
          const file = path.join(
            temporary,
            `result-${index}${output.extension}`,
          );
          await job.client.download(output, file, signal);
          if (signal.aborted) throw new Error("cancelled");
          let resultFile = file;
          if (task.config.inpaint) {
            const files = await inpaintFiles(this.store.get(projectId), task.config.inpaint, this.store.assetDirectory);
            resultFile = path.join(temporary, `inpaint-${index}.png`);
            await restoreInpaint(files.source, files.mask, file, resultFile, task.config.inpaint);
          }
          if (task.config.model === FAL_VIDEO_UPSCALE_MODEL && task.config.mode==='超分') {
            const sourceId = task.inputReferences?.[0]?.assetId;
            const source = sourceId && this.store.get(projectId).assets[sourceId];
            if (!source) throw new Error("超分来源素材已丢失");
            const expected = videoUpscalePlan(source, task.config.resolution);
            const actual = await probe(resultFile, signal);
            if (!actual.width || !actual.height || !actual.duration ||
                Math.abs(actual.width - expected.width) > 2 || Math.abs(actual.height - expected.height) > 2 ||
                Math.abs(actual.duration - expected.duration) > 0.25)
              throw new Error("超分结果尺寸或时长与请求不符，请检查 fal 任务；不会自动重提。");
          }
          const asset = await importAsset(
            resultFile,
            this.store.assetDirectory,
            task.config.provider === "byok" ? "byok" : task.config.provider === "xai" ? "xai" : task.config.provider === "byteplus" ? "byteplus" : "fal",
            task.config.inpaint?.sourceAssetId ?? (task.config.model === FAL_VIDEO_UPSCALE_MODEL ? task.inputReferences?.[0]?.assetId : undefined),
          );
          if (task.falDraft) asset.falDraft = structuredClone(task.falDraft);
          if (audioMetadata) asset.audioMetadata = audioMetadata;
          if (isLastFrame(output)) lastFrames.push(asset);
          else results.push(asset);
          if (asset.kind !== output.kind)
            throw new Error("下载的媒体类型与任务不匹配");
        }
      } else {
        const runMock = MOCK_PROVIDER_ENABLED ? async () => {
          for (let progress = 10; progress <= 90; progress += 20) {
            await wait(
              this.options.mockStepMs ?? (task.kind === "video" ? 650 : 350),
              signal,
            );
            await this.updateTask(projectId, task.id, { progress });
          }
          if (task.kind === "text") resultText = [
              "【MOCK】固定九分镜样本，仅验证编辑流程；未调用模型、未理解输入。",
              "[分镜1] 远景：清晨的街道，人物进入画面。",
              "[分镜2] 特写：人物看向手中的信封。",
              "[分镜3] 中景：人物沿街向前走。",
              "[分镜4] 过肩：街角出现另一位人物。",
              "[分镜5] 近景：两人停下，交换目光。",
              "[分镜6] 特写：信封被递到另一只手中。",
              "[分镜7] 全景：两人在路口分别。",
              "[分镜8] 中景：人物回头，轻轻挥手。",
              "[分镜9] 远景：街道恢复平静，画面结束。",
          ].join("\n");
          else
            for (let i = 0; i < task.config.count; i++) {
              if (signal.aborted) throw new Error("cancelled");
              let mockFile = path.join(this.fixtureDirectory, task.kind === "audio" ? "paper-boat.mp3" : task.kind === "video" ? "paper-boat.mp4" : "paper-boat.png");
              if (task.config.inpaint) {
                temporary ??= await fs.mkdtemp(path.join(this.store.root, "mock-inpaint-"));
                const files = await inpaintFiles(this.store.get(projectId), task.config.inpaint, this.store.assetDirectory);
                const restored = path.join(temporary, `inpaint-${i}.png`);
                await restoreInpaint(files.source, files.mask, mockFile, restored, task.config.inpaint);
                mockFile = restored;
              }
              results.push(
                await importAsset(
                  mockFile,
                  this.store.assetDirectory,
                  "mock",
                  task.config.inpaint?.sourceAssetId,
                ),
              );
            }
        } : undefined;
        if (!runMock || task.config.provider !== "mock") throw new Error("任务缺少可用的生成适配器");
        await runMock();
      }
      if (signal.aborted) throw new Error("cancelled");
      await this.store.updateDocument(projectId, (p) => {
        const current = p.tasks.find((t) => t.id === task.id)!;
        if (signal.aborted) throw new Error("cancelled");
        if (current.status === "cancelled") return p;
        let next = p;
        const resultAssets = [...results, ...lastFrames];
        for (const asset of resultAssets)
          next = applyCommand(next, { type: "add_asset", asset: {
            ...asset,
            ...(["image", "video", "audio"].includes(task.kind) ? { generationPrompt: promptSnapshot(task) } : {}),
          } });
        const resultNodeIds: string[] = [];
        let detachedBatchResultId: string | undefined;
        const finishTask = () => {
          if (live && !hasLockedAncestor(next, live) && this.canApplyAgentResult(job.agentOrigin)) {
            for (const asset of lastFrames) {
              const output = { ...createNode("image"), title: `${live.title} · Last frame`, assetId: asset.id,
                ...(live.parentId ? { parentId: live.parentId } : {}) };
              output.promptResultOrigin = { assetId: asset.id, ...promptSnapshot(output) };
              Object.assign(output, imageNodeFit(output, asset));
              next = applyCommand(next, { type: "batch", commands: [
                ...placeGeneratedOutput(next, live, output).commands,
                { type: "connect", edge: { id: randomUUID(), source: live.id, target: output.id, role: "derived" } },
              ] });
            }
          }
          return applyCommand(next, {
            type: "set_task",
            task: {
              ...current,
              ...(detachedBatchResultId ? { resultNodeIds: [detachedBatchResultId] } : {}),
              resultAssetIds: results.map((asset) => asset.id),
              ...((task.kind === "image" || task.kind === 'audio') && results.length > 1 &&
                resultNodeIds.length === results.length ? { resultNodeIds } : {}),
              ...(resultText === undefined ? {} : { resultText }),
              status: "succeeded",
              progress: 100,
              updatedAt: new Date().toISOString(),
            },
          });
        };
        const live = next.nodes.find(
          (n) => n.id === (task.resultNodeId ?? task.nodeId),
        );
        const fillMediaSlot = (node: CanvasNode, asset: MediaAsset) => {
          const patch = { assetId: asset.id, ...imageNodeFit(node, asset) };
          return applyCommand(next, { type: "batch", commands: [
            { type: "patch_node", id: node.id, patch },
            ...(task.resultNodeId ? growGeneratedOutputGroups(next, { ...node, ...patch }) : []),
          ] });
        };
        // A manual single-result revision changes only the displayed media.
        // The composer may already contain the user's next unsent draft.
        if (results.length === 1 && (task.kind === "image" || task.kind === "video" || task.kind === "audio") &&
          !task.batchId && !job.forceVariant && job.agentOrigin === undefined &&
          baseline?.assetId && live && !live.stackId &&
          !hasLockedAncestor(next, live) && live.assetId === baseline.assetId &&
          live.parentId === baseline.parentId &&
          !next.tasks.some(other => other.id !== task.id &&
            (other.resultNodeId ?? other.nodeId) === live.id && other.createdAt >= task.createdAt)) {
          next = applyCommand(next, { type: "patch_node", id: live.id, patch: {
            assetId: results[0].id,
            mediaVersionAssetIds: [...new Set([...(live.mediaVersionAssetIds ?? []), live.assetId!, results[0].id])],
            ...imageNodeFit(live, results[0]),
          } });
          return finishTask();
        }
        if (task.kind === "image" && results.length === 1 && job.agentOrigin === undefined &&
          !job.forceVariant && baseline && live && !hasLockedAncestor(next, live) &&
          (live.prompt !== baseline.prompt || !promptDocumentsEqual(live.promptDocument, baseline.promptDocument) ||
            JSON.stringify(live.config) !== JSON.stringify(baseline.config) ||
            JSON.stringify(orderedReferences(next, live.id)) !== job.referenceSignature)) {
          const detached = detachedImageResult(next, live, task, results[0]);
          next = applyCommand(next, detached.command);
          detachedBatchResultId = detached.output.id;
          return finishTask();
        }
        // Keep a changed composer intact, but do not hide the first paid image
        // of a manual fan-out batch in history when only its settings changed.
        const detachBatchResult = Boolean(
          task.kind === "image" && task.batchId === task.id &&
          !task.resultNodeId && job.agentOrigin === undefined && baseline && live &&
          !baseline.assetId && !live.stackId &&
          JSON.stringify(live.config) !== JSON.stringify(baseline.config),
        );
        // A video's output and its next editable prompt are independent. Fill
        // the still-empty original slot without reverting later composer edits.
        // Never replace media, resurrect deleted nodes, or beat a newer request.
        if (
          task.kind === "video" && results.length === 1 &&
          // null means an Agent origin was lost or invalid: archive its media
          // without using the manual-generation adoption path.
          !job.forceVariant && job.agentOrigin === undefined && baseline && live &&
          live.kind === "video" && !baseline.assetId && !live.assetId &&
          !hasLockedAncestor(next, live) && live.parentId === baseline.parentId &&
          !next.tasks.some((other) => other.id !== task.id &&
            (other.resultNodeId ?? other.nodeId) === live.id &&
            other.createdAt >= task.createdAt)
        ) {
          next = fillMediaSlot(live, results[0]);
          return finishTask();
        }
        // A late result never clobbers an intervening user edit or replacement.
        if (
          this.canApplyAgentResult(job.agentOrigin) &&
          baseline &&
          live &&
          !hasLockedAncestor(next, live) &&
          live.assetId === baseline.assetId &&
          (task.kind !== "text" || live.text === baseline.text) &&
          live.parentId === baseline.parentId &&
          live.prompt === baseline.prompt &&
          promptDocumentsEqual(live.promptDocument, baseline.promptDocument) &&
          (detachBatchResult || JSON.stringify(live.config) === JSON.stringify(baseline.config)) &&
          JSON.stringify(orderedReferences(next, live.id)) ===
            job.referenceSignature
        ) {
          if (task.kind === "text" && resultText !== undefined) {
            // Non-empty sources already own an admitted result node. Completion
            // fills that same node; it never recreates a deleted placeholder.
            const output = { ...live, text: resultText };
            next = applyCommand(next, { type: "batch", commands: [
              { type: "patch_node", id: live.id, patch: { text: resultText } },
              ...(task.resultNodeId ? growGeneratedOutputGroups(next, { ...output, height: textNodeHeight(output) }) : []),
            ] });
            return finishTask();
          }
          for (let index = 0; index < results.length; index++) {
            if (index === 0 && !baseline.assetId && !job.forceVariant && !detachBatchResult) {
              next = fillMediaSlot(live, results[index]);
              resultNodeIds.push(live.id);
            } else {
              const created = createNode(task.kind);
              // Continue a manual result with the exact admitted inputs, not the
              // derived provenance edge. The surrounding baseline guard ensures
              // these same sources still contain this task's media at commit.
              const references =
                (job.inheritInputEdges || detachBatchResult) &&
                JSON.stringify(task.inputReferences) === job.referenceSignature
                  ? task.inputReferences!
                  : [];
              const inputEdges: CanvasEdge[] = references.map((reference) => ({
                id: randomUUID(),
                source: reference.sourceNodeId,
                target: created.id,
                role: reference.role,
                ...(reference.sourceMemberId ? { sourceMemberId: reference.sourceMemberId } : {}),
                ...(reference.sourceOutputIndex !== undefined ? { sourceOutputIndex: reference.sourceOutputIndex } : {}),
              }));
              const output = {
                ...created,
                title: `${generationNodeTitle(live, task.prompt, task.config)} · 生成结果`,
                prompt: task.prompt,
                ...(task.promptDocument
                  ? {
                      promptDocument: remapPromptDocument(
                        task.promptDocument,
                        new Map(
                          references.map((reference) => [
                            reference.sourceNodeId,
                            reference.sourceNodeId,
                          ]),
                        ),
                        new Map(
                          references.map((reference, position) => [
                            reference.edgeId,
                            inputEdges[position].id,
                          ]),
                        ),
                      ),
                    }
                  : {}),
                config: { ...structuredClone(task.config), count: 1 },
                width: live.width,
                height: live.height,
                assetId: results[index].id,
                ...imageNodeFit({ ...live, x: created.x, y: created.y }, results[index]),
                ...(live.parentId ? { parentId: live.parentId } : {}),
              };
              const edge: CanvasEdge = {
                id: randomUUID(),
                source: live.id,
                target: output.id,
                role: "derived",
              };
              Object.assign(output, { promptResultOrigin: { assetId: results[index].id, ...promptSnapshot(output) } });
              next = applyCommand(next, {
                type: "batch",
                commands: [
                  ...placeGeneratedOutput(next, live, output).commands,
                  {
                    type: "connect",
                    edge,
                  },
                  ...inputEdges.map((inputEdge) => ({
                    type: "connect" as const,
                    edge: inputEdge,
                  })),
                ],
              });
              resultNodeIds.push(output.id);
              if (detachBatchResult && index === 0) detachedBatchResultId = output.id;
            }
          }
        }
        return finishTask();
      });
      try {
        this.options.onSuccess?.(projectId, task.id);
      } catch { /* A notification failure cannot change a saved result. */ }
      this.emitTelemetry("generation_completed", {
        kind: task.kind,
        provider: task.config.provider,
        model: task.config.model,
        duration_ms: Math.max(0, Date.now() - job.startedAt),
        output_count: task.kind === "text" ? (resultText ? 1 : 0) : results.length,
      });
    } catch (error) {
      if (!signal.aborted) {
        const errorCode =
          error instanceof FalError
            ? error.code
            : error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
              ? (error as { code: string }).code
              : error instanceof PromptIssue
                ? "PROMPT_ISSUE"
                : error instanceof Error && error.name
                  ? error.name
                  : "UNKNOWN_ERROR";
        this.emitTelemetry("generation_failed", {
          kind: task.kind,
          provider: task.config.provider,
          model: task.config.model,
          error_code: errorCode,
        });
      }
      const shutdown = signal.aborted && signal.reason === "shutdown";
      if (isLocalCliProvider(task.config.provider)) {
        await this.recordTerminalTask(projectId, task.id, {
          status: shutdown ? "interrupted" : signal.aborted ? "cancelled" : task.status === "interrupted" ? "interrupted" : "failed",
          error: `${error instanceof Error ? error.message : hostMessage("localCli.failedFallback", { cli: localCliOf(task.config.model)?.label ?? hostMessage("localCli.localCli") })}${hostMessage("localCli.noAutoResubmit")}`,
          autoRecoveryDisabled: true,
        });
        return;
      }
      if(task.config.provider === "xai" && task.kind === "image") {
        const providerLabel = "xAI";
        const outputKind = "图片";
        const notSubmitted = !job.submitting && !job.handle;
        const cancelledBeforeSubmit = signal.aborted && !shutdown && notSubmitted;
        const reason = signal.aborted
          ? shutdown ? "应用关闭中断" : "用户已取消"
          : error instanceof Error ? error.message : "未知错误";
        await this.recordTerminalTask(projectId, task.id, {
          status: cancelledBeforeSubmit ? "cancelled" : signal.aborted ? "interrupted" : "failed",
          error: notSubmitted
            ? `${providerLabel} ${outputKind}请求未提交：${reason}。未发起模型请求或扣费。`
            : `${providerLabel} ${outputKind}请求未完成：${reason}。不会自动重新提交；网络中断或取消仍可能产生费用，请核对供应商用量。`,
        });
        return;
      }
      if (job.client) {
        // A valid ID can survive a malformed submit URL response. Recover only canonical
        // queue URLs; never reuse the rejected URLs or repeat the paid POST.
        if (
          !job.handle &&
          error instanceof FalError &&
          "requestId" in error &&
          typeof error.requestId === "string"
        ) {
          try {
            job.handle = task.config.provider === "byok"
              ? byokHandle(parseByokModelId(task.config.model)?.service ?? "openkino", error.requestId)
              : task.config.provider === "xai" ? xaiHandle(error.requestId) : task.config.provider === "byteplus" ? bytePlusHandle(error.requestId) : recoverFalHandle(task.config.model, error.requestId);
          } catch {
            /* Invalid IDs remain uncertain and cannot be recovered automatically. */
          }
        }
        const uncertain =
          job.submitting &&
          (!(error instanceof FalError) || error.submissionUncertain);
        let explanation =
          error instanceof Error ? error.message : "fal 任务失败";
        if (shutdown)
          explanation = job.handle
            ? "应用已停止等待，远端任务未自动取消。可恢复此请求，不会重新提交或重复扣费。"
            : job.submitting
              ? "应用关闭时提交结果未知，远端可能已经扣费。请在 fal 控制台核对，不要直接重新生成。"
              : "任务在提交前被中断，未发起 fal 生成请求。";
        else if (signal.aborted && job.handle) {
          try {
            const outcome = await job.client.cancel(
              job.handle,
              AbortSignal.timeout(10_000),
            );
            explanation =
              outcome === "CANCELLATION_REQUESTED"
                ? "本地等待已停止，并已请求远端取消；运行中的请求可能仍完成，不能保证退款。可恢复查询原请求。"
                : outcome === "ALREADY_COMPLETED"
                  ? "停止等待时远端任务已完成；可恢复查询并下载结果，不会重新提交。"
                  : "本地等待已停止，远端未找到此请求。请在 fal 控制台核对任务与账单。";
          } catch {
            explanation =
              "本地等待已停止，但无法确认远端取消；任务可能继续并计费。可恢复查询原请求。";
          }
        } else if (uncertain)
          explanation = job.handle
            ? "fal 提交响应不完整，已保存有效请求 ID。可恢复查询原请求；不会重新提交。"
            : `fal 提交结果未知（${error instanceof FalError ? error.code : "NETWORK"}），远端可能已接受并计费，且未取得请求 ID。请在 fal 控制台核对，不要直接重新生成。`;
        else if (signal.aborted)
          explanation = "任务在提交前已取消，未发起 fal 生成请求。";
        if (uncertain && !signal.aborted && error instanceof Error)
          explanation += `\n${error.message}`;
        if (task.config.provider === "byteplus") explanation = explanation.replaceAll("fal", "BytePlus");
        if (task.config.provider === "xai") explanation = explanation.replaceAll("fal", "xAI");
        if (task.config.provider === "byok") {
          const svc = parseByokModelId(task.config.model)?.service;
          explanation = explanation.replaceAll("fal", svc ? byokService(svc).label : "BYOK");
        }
        explanation = redactSecrets(explanation, this.settings.activeSecrets());
        const authoritativeFailure =
          !signal.aborted &&
          error instanceof FalError &&
          ["PROVIDER", "HTTP_422"].includes(error.code);
        const recoverable =
          !authoritativeFailure &&
          (Boolean(job.handle) || uncertain || shutdown);
        await this.recordTerminalTask(projectId, task.id, {
          status: recoverable
            ? "interrupted"
            : signal.aborted
              ? "cancelled"
              : "failed",
          ...(signal.aborted && !shutdown ? {autoRecoveryDisabled:true} : {}),
          error: `${explanation}${job.handle ? ` 请求 ID：${job.handle.requestId}` : ""}`,
          ...(job.handle ? { providerRequestId: job.handle.requestId } : {}),
        });
        return;
      }
      await this.recordTerminalTask(projectId, task.id, {
        status: shutdown
          ? "interrupted"
          : signal.aborted
            ? "cancelled"
            : "failed",
        error: shutdown
          ? "应用关闭中断了任务。不会自动重试或再次扣费。"
          : signal.aborted
            ? "用户取消了任务"
            : (error as Error).message,
      });
    } finally {
      releaseLocalCliSlot?.();
      if(task.batchId) await this.finishImageBatch(projectId,task.batchId).catch(error=>console.warn("Image batch stacking failed",error));
      if (temporary)
        await fs
          .rm(temporary, { recursive: true, force: true })
          .catch(() => undefined);
      // Failed or cancelled partial downloads are not project assets. Remove only these owned files.
      const persisted = this.store.get(projectId).assets;
      for (const asset of [...results, ...lastFrames]) {
        if (
          !persisted[asset.id] &&
          path.dirname(asset.path) === this.store.assetDirectory
        )
          await discardPublishedAsset(this.store.assetDirectory, asset.path)
            .catch(() => undefined);
      }
    }
  }
  private async finishImageBatch(projectId: string,batchId: string): Promise<void> {
    await this.store.updateDocument(projectId,p=>{
      const batch=p.tasks.filter(t=>t.batchId===batchId);
      if(batch.length<2 || batch.some(t=>!["succeeded","failed","cancelled","interrupted"].includes(t.status)))return p;
      const members=batch.filter(t=>t.status==="succeeded").map(t=>p.nodes.find(n=>n.id===(t.resultNodeIds?.[0]??t.resultNodeId??t.nodeId)&&n.assetId===t.resultAssetIds[0])).filter((n):n is CanvasNode=>Boolean(n));
      let next=p;
      if(members.length>=2 && members.every(n=>!n.stackId && !n.locked)) {
        const plan=createStackCommand(p,members.map(n=>n.id));
        next=applyCommand(p,plan.command);
        next=applyCommand(next,{type:"patch_node",id:plan.stackId,patch:{title:members[0].title,x:members[0].x,y:members[0].y,width:members[0].width,height:members[0].height,stackInline:true,stackOrigin:"generated-batch",stackPrimaryId:members[0].id}});
      }
      return next;
    });
  }
  /** Tasks with an in-flight native job right now; persisted status may lag after a failed write. */
  liveTaskIds(): ReadonlySet<string> {
    return new Set(this.jobs.keys());
  }
  async cancel(taskId: string, projectId?: string): Promise<void> {
    const job = this.jobs.get(taskId);
    if (!job) return;
    if (projectId !== undefined && job.projectId !== projectId)
      throw new Error("任务属于其他画布，未取消。");
    job.controller.abort();
    // Let run() persist a submit response that races with cancellation before finalizing status.
    await job.completion;
  }
  async dispose(): Promise<void> {
    this.shuttingDown = true;
    const jobs = [...this.jobs.values()];
    for (const job of jobs) job.controller.abort("shutdown");
    await Promise.allSettled(jobs.map((job) => job.completion));
    await Promise.allSettled([...this.canvasVideoPlans.keys()].map(id => this.discardCanvasVideoPlan(id)));
    await this.store.flush();
  }
}
