import { JobLedger, validRequestId } from './job-ledger';
import { JobAuthority, type JobOrigin } from './job-authority';
import { referenceFormats } from '../../../../packages/shared/domain/canvas-node-snapshot';
import { canvasNodeVersion } from '../canvas/canvas-node-version';
import type { PaymentCheck } from '../../../../packages/shared/domain/canvas-tool-runtime';
import { hostMessage } from '../app/host-message';
import { PromptIssue } from '../../../../packages/shared/media/prompt-issue';
import { hostedReferenceMetadata } from './hosted-reference-metadata';
import { promises as fs } from 'node:fs';
import { platformAudioMetadataSchema } from '../../../../packages/shared/ipc/platform-audio';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { inpaintFiles, inpaintInstruction, prepareInpaintMask, restoreInpaint } from '../canvas/inpaint';
import { createStackCommand } from '../../../../packages/shared/domain/stacks';
import { generationNodeTitle } from '../../../../packages/shared/media/prompt-node-title';
import { promptSnapshot } from '../../../../packages/shared/media/prompt-generation-state';
import { OpenkinoMediaClient, openkinoResumeHandle, StagedMediaCache } from './openkino-cloud-client';
import { buildOpenkinoGenerationRequest } from './openkino-generation-request';
import { requestOpenkinoQuote, type OpenkinoQuote } from './openkino-quote';
import {
  canResumeCloudTask,
  unresolvedCloudRequest,
  generationNotSubmittedError,
  LOCAL_GENERATION_RECOVERY_STAGE,
} from '../../../../packages/shared/models/generation-submission';
import { generationStages } from '../../../../packages/shared/models/generation-stage';
import { applyCommand, createNode, defaultConfig } from '../../../../packages/shared/domain/domain';
import { isAgentSource } from '../../../../packages/shared/ipc/agent-source-options';
import {
  assertMockProviderAvailable,
  MOCK_PROVIDER_ENABLED,
  MOCK_TEXT_MODEL,
} from '../../../../packages/shared/models/mock-provider';
import type {
  CanvasEdge,
  CanvasNode,
  GenerationConfig,
  GenerationReference,
  GenerationTask,
  MediaAsset,
  Project,
  ProviderSettings,
} from '../../../../packages/shared/ipc/types';
import { atomicWrite, type ProjectStore } from '../canvas/storage';
import { discardPublishedAsset, importAsset, probe } from '../media/media';
import { videoEditingConfig } from '../../../../packages/shared/media/video-editing-config';
import {
  cleanupAbandonedCanvasVideoPlans,
  prepareCanvasVideoFiles,
  type PreparedCanvasVideo,
  type CanvasVideoInputSnapshot,
} from '../canvas/canvas-generation-plan';
import type { CanvasAgentTaskOrigin, CanvasVideoPlan } from '../../../../packages/shared/domain/canvas-generation-plan';
import { imageNodeFit } from '../../../../packages/shared/media/image-node-fit';
import { CloudError, type CloudHandle, type CloudTransport } from './cloud-transport';
import { CONTENT_REJECTED, labelCloudFailure } from './cloud-failure';
import { buildGenerationPrompt } from '../../../../packages/shared/models/generation-prompt';
import { OPENKINO_MEDIA_UPLOAD_MAX_BYTES, openkinoModelSpec } from '../../../../packages/shared/models/openkino-models';
import {
  type MediaReference,
  buildOpenkinoMediaInput,
  generationModel,
  generationPreflightIssue,
  providerRequestPlan,
} from '../../../../packages/shared/models/generation-ui';
import { detachedImageResult } from '../../../../packages/shared/models/detached-image-result';
import {
  growGeneratedOutputGroups,
  placeGeneratedOutput,
} from '../../../../packages/shared/domain/canvas-output-placement';
import { textNodeHeight } from '../../../../packages/shared/media/text-layout';
import { adapterFor, type LocalCliAdapter } from '../media/local-cli-media';
import { isLocalCliProvider, localCliOf, type LocalCli } from '../../../../packages/shared/media/local-cli-media';
import { verifyTextInputs } from '../app/renderer-commands';
import { runLocalText, readLocalTextResult, localTextStatus } from './local-text';
import { localTextCliOf, localTextOwner, type LocalTextCli } from '../../../../packages/shared/models/text-models';
import { orderedReferences } from '../../../../packages/shared/domain/references';
import type { GenerationApprovals } from '../../../../packages/shared/models/generation-authorization';
import { obsoleteReferenceEdges } from '../../../../packages/shared/domain/obsolete-references';
import {
  assertPromptProviderSupport,
  promptDocumentText,
  promptDocumentsEqual,
  remapPromptDocument,
  resolvePromptReferences,
  type PromptDocument,
} from '../../../../packages/shared/media/prompt-document';

const defaults: ProviderSettings = {
  provider: MOCK_PROVIDER_ENABLED ? 'mock' : 'openkino',
  imageModel: defaultConfig('image', true).model,
  videoModel: defaultConfig('video', true).model,
  audioModel: defaultConfig('audio', true).model,
  textModel: defaultConfig('text', true).model,
  agentSource: 'cloud',
};
export class SettingsStore {
  private approvals: GenerationApprovals = { nonVideo: false, video: false };

  private value: ProviderSettings = { ...defaults };

  private telemetryOn = true;

  private saveQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  async load(): Promise<ProviderSettings> {
    try {
      const stored = JSON.parse(await fs.readFile(this.file, 'utf8'));
      this.approvals = {
        nonVideo: stored.nonVideoGenerationAuthorized === true,
        video: stored.videoGenerationAutoApproved === true,
      };
      this.value = {
        ...defaults,
        provider: stored.provider === 'openkino' ? 'openkino' : defaults.provider,
      };
      for (const kind of ['image', 'video', 'audio', 'text'] as const) {
        const key = `${kind}Model` as const;
        if (typeof stored[key] === 'string' && generationModel(kind, stored[key])) this.value[key] = stored[key];
      }
      if (isAgentSource(stored.agentSource)) this.value.agentSource = stored.agentSource;
      if (typeof stored.agentModel === 'string' && stored.agentModel.trim() && stored.agentModel.trim().length <= 200) {
        this.value.agentModel = stored.agentModel.trim();
      }
      this.telemetryOn = stored.telemetryEnabled !== false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return this.get();
  }

  get(): ProviderSettings {
    return { ...this.value, telemetryEnabled: this.telemetryOn };
  }

  telemetryEnabled(): boolean {
    return this.telemetryOn;
  }

  /** The user's standing approvals: what runs without asking each time. */
  generationApprovals(): GenerationApprovals {
    return { ...this.approvals };
  }

  /** Host only (the Settings switches): never accepted by saveSettings / renderer settings input. */
  setGenerationApproval(kind: keyof GenerationApprovals, on: boolean): Promise<GenerationApprovals> {
    const save = () => this.saveNow({}, { ...this.approvals, [kind]: on });
    const next = this.saveQueue.then(save, save);
    this.saveQueue = next;
    return next.then(() => this.generationApprovals());
  }

  save(input: Partial<ProviderSettings>): Promise<ProviderSettings> {
    const save = () => this.saveNow(input);
    const next = this.saveQueue.then(save, save);
    this.saveQueue = next;
    return next;
  }

  private async saveNow(
    input: Partial<ProviderSettings>,
    approvals: GenerationApprovals = this.approvals,
  ): Promise<ProviderSettings> {
    assertMockProviderAvailable(input.provider);
    if (input.provider !== undefined && !['mock', 'openkino'].includes(input.provider)) throw new Error('无效供应商');
    const candidate = { ...this.value };
    let telemetryOn = this.telemetryOn;
    for (const kind of ['image', 'video', 'audio', 'text'] as const) {
      const key = `${kind}Model` as const;
      const model = input[key];
      if (model === undefined) continue;
      if (typeof model !== 'string' || !generationModel(kind, model))
        throw new Error('该模型来源已下线，请重新选择模型');
      candidate[key] = model;
    }
    if (input.agentSource !== undefined) {
      if (!isAgentSource(input.agentSource)) throw new Error('无效 Agent 来源');
      if (candidate.agentSource !== input.agentSource && input.agentModel === undefined) {
        delete candidate.agentModel;
      }
      candidate.agentSource = input.agentSource;
    }
    if (input.agentModel !== undefined) {
      if (typeof input.agentModel !== 'string' || input.agentModel.trim().length > 200) {
        throw new Error('无效 Agent 模型');
      }
      const trimmed = input.agentModel.trim();
      if (trimmed) candidate.agentModel = trimmed;
      else delete candidate.agentModel;
    }
    if (input.provider) candidate.provider = input.provider;
    if (input.telemetryEnabled !== undefined) {
      if (typeof input.telemetryEnabled !== 'boolean') {
        throw new Error('无效遥测开关');
      }
      telemetryOn = input.telemetryEnabled;
    }
    await atomicWrite(this.file, {
      provider: candidate.provider,
      imageModel: candidate.imageModel,
      videoModel: candidate.videoModel,
      audioModel: candidate.audioModel,
      textModel: candidate.textModel,
      agentSource: candidate.agentSource,
      ...(candidate.agentModel ? { agentModel: candidate.agentModel } : {}),
      nonVideoGenerationAuthorized: approvals.nonVideo,
      videoGenerationAutoApproved: approvals.video,
      telemetryEnabled: telemetryOn,
    });
    this.value = candidate;
    this.approvals = approvals;
    this.telemetryOn = telemetryOn;
    return this.get();
  }
}

export interface GenerationServiceOptions {
  /** Test injection for local CLI adapters; production uses electron/local-cli-media. */
  localCliAdapters?: Partial<Record<LocalCli, LocalCliAdapter>>;
  onSuccess?: (projectId: string, taskId: string) => void;
  onWalletChanged?: () => void;
  /**
   * A job ended without a durable terminal record (e.g. ENOSPC). Generate/Resume
   * return before the job settles, so this is where its error reaches the user.
   * Without it the rejection stays unhandled.
   */
  onBackgroundFailure?: (projectId: string, taskId: string, error: unknown) => void;
  /** Native-only injection; tests use an in-memory transport, never paid APIs. */
  openkinoClientFactory?: (sessionToken: string, options?: { stagedMediaCache: StagedMediaCache }) => CloudTransport;
  /** Free quote transport injection; production uses the authenticated gateway. */
  openkinoQuote?: typeof requestOpenkinoQuote;
  /** Shared staged reference URL cache (defaults to an instance-scoped cache). */
  stagedMediaCache?: StagedMediaCache;
  openkinoSessionToken?: () => string | undefined;
  /** Stable across token refreshes. Desktop supplies this even while signed
   * out. A standalone transport without an account API owns a single profile. */
  accountId?: () => string | undefined;
  pollIntervalMs?: number;
  maxPollMs?: number;
  /** Max consecutive transient polling errors before interrupting (default 6). */
  maxTransientPollErrors?: number;
  /** Mock progress interval for local tests. */
  mockStepMs?: number;
  /** Synchronous current authority, checked inside the result commit queue. */
  canApplyAgentResult?: (origin: CanvasAgentTaskOrigin, limitedGrant: boolean) => boolean;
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
    kind: 'image' | 'video' | 'audio';
    prompt: string;
    promptDocument?: PromptDocument;
    config: GenerationConfig;
    references: GenerationReference[];
  };
  allowPaid: boolean;
  paidCredentialVersion?: number;
  paymentCheck?: PaymentCheck;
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
    super(cause instanceof Error ? cause.message : '原生生成预检失败，本次调用未提交生成请求。', { cause });
    this.name = 'GenerationNotSubmittedError';
  }
}

interface GenerationJob {
  instance: string;
  historyOnly?: boolean;
  cancelRequested?: boolean;
  cancellation?: Promise<void>;
  stopRetrieval?: boolean;
  projectId: string;
  startedAt: number;
  controller: AbortController;
  completion: Promise<void>;
  client?: CloudTransport;
  handle?: CloudHandle;
  submitting: boolean;
  /** True once remote generation is confirmed completed (e.g. synchronous submit or completed poll). */
  remoteCompleted: boolean;
  /** True when recovering only a missing last-frame image for an already succeeded video task. */
  recoverLastFrameOnly?: boolean;
  /** Manual generation only; replay outputs retain their existing receipts. */
  inheritInputEdges: boolean;
  forceVariant?: boolean;
  referenceSignature?: string;
  textVersion?: string;
  validateRequest?: () => void;
  paymentCheck?: PaymentCheck;
  agentOrigin?: JobOrigin | null;
  preparedVideo?: PreparedCanvasVideo;
}

export interface PreparedCanvasVideoRequest {
  planId: string;
  taskId: string;
  origin: CanvasAgentTaskOrigin;
  allowPaid: boolean;
  paidCredentialVersion?: number;
  paymentCheck?: PaymentCheck;
  signal: AbortSignal;
  validateProject: (project: Project) => void;
}

const generationSignature = (project: Project, nodeId: string) => {
  const node = project.nodes.find(candidate => candidate.id === nodeId);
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
    ...referenceFormats(project, nodeId),
  });
};
const targetFingerprint = (project: Project, nodeId: string) =>
  createHash('sha256').update(generationSignature(project, nodeId)).digest('hex');

const hasLockedAncestor = (project: Project, node: CanvasNode): boolean => {
  let current: CanvasNode | undefined = node;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current.id) || current.locked) return true;
    seen.add(current.id);
    current = current.parentId ? project.nodes.find(candidate => candidate.id === current!.parentId) : undefined;
  }
  return false;
};

const isTransientPollError = (error: unknown, signal: AbortSignal): boolean => {
  if (signal.aborted) return false;
  if (error instanceof CloudError) {
    return ['HTTP_408', 'HTTP_429', 'HTTP_500', 'HTTP_502', 'HTTP_503', 'HTTP_504'].includes(error.code);
  }
  return error instanceof TypeError;
};

const wait = (milliseconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'));
    const abort = () => {
      clearTimeout(timer);
      reject(new Error('cancelled'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
  });

export class GenerationService {
  private canvasVideoPlans = new Map<string, { prepared: PreparedCanvasVideo; expires: number }>();

  private preparingVideos = 0;

  private preparationCleanup?: Promise<void>;

  private jobs = new Map<string, GenerationJob>();

  private readonly authority: JobAuthority;

  private readonly ledger: JobLedger;

  revokeAgentResults(sessionId: string | undefined, projectId: string, access: 'read' | 'none' = 'read') {
    this.authority.revoke(projectId, sessionId);
    // Losing the right to read is stronger than losing the right to bind.
    // Preserve an in-flight acknowledgement first. Do not request remote
    // cancellation or treat the end of an ordinary turn as revocation.
    if (access === 'none') {
      for (const job of this.jobs.values()) {
        if (
          !job.client ||
          !job.agentOrigin ||
          job.projectId !== projectId ||
          (sessionId !== undefined && job.agentOrigin.sessionId !== sessionId)
        )
          continue;
        job.stopRetrieval = true;
        if (!job.submitting) job.controller.abort();
      }
    }
  }

  private sameInstance(projectId: string, task: GenerationTask) {
    return !task.jobInstance || this.store.jobInstance(projectId) === task.jobInstance;
  }

  private recoveryRevision?: number;

  private nextRecoveryScan = 0;

  private readonly checkedTasks = new Set<string>();

  private readonly recovering = new Set<string>();

  private readonly stagedMediaCache: StagedMediaCache;

  /** One in-flight invocation per local CLI: each CLI shares one account quota. */
  private localCliSlots = new Map<
    LocalCli | LocalTextCli,
    {
      active: boolean;
      waiters: Array<{
        signal: AbortSignal;
        resolve: (release: () => void) => void;
        reject: (error: Error) => void;
        onAbort: () => void;
      }>;
    }
  >();

  private shuttingDown = false;

  constructor(
    private readonly store: ProjectStore,
    private readonly fixtureDirectory: string,
    private readonly options: GenerationServiceOptions = {},
  ) {
    this.authority = new JobAuthority(store.root);
    this.ledger = new JobLedger(store.root, options.accountId);
    this.stagedMediaCache = options.stagedMediaCache ?? new StagedMediaCache();
  }

  private createOpenkinoClient(sessionToken: string): CloudTransport {
    return (
      this.options.openkinoClientFactory?.(sessionToken, { stagedMediaCache: this.stagedMediaCache }) ??
      new OpenkinoMediaClient(sessionToken, { stagedMediaCache: this.stagedMediaCache })
    );
  }

  private sessionToken?: string;

  private sessionRevision = 0;

  private accountId?: string;

  private principal(instance: string) {
    const account = this.options.accountId?.();
    // A session token authenticates a request, not a durable account.
    // Only single-profile injected transports may omit the account API.
    const standalone = !this.options.accountId && this.options.openkinoClientFactory;
    if (!account && !standalone) return;
    const identity = account ? ['account', account] : ['standalone'];
    return createHash('sha256')
      .update(JSON.stringify([instance, ...identity]))
      .digest('hex');
  }

  canReadTask(task: GenerationTask): boolean {
    if (!task.jobPrincipal) return true; // Pre-existing tasks have no local account binding.
    return Boolean(
      task.jobInstance &&
      this.options.openkinoSessionToken?.() &&
      task.jobPrincipal === this.principal(task.jobInstance),
    );
  }

  projectForAccount(project: Project): Project {
    const visible = project.tasks.filter(task => this.canReadTask(task));
    return visible.length === project.tasks.length ? project : { ...project, tasks: visible };
  }

  private checkOwner(task: GenerationTask) {
    if (!this.canReadTask(task)) throw Error('Task unavailable in the current account');
  }

  paidCredentialVersion(): number {
    const token = this.options.openkinoSessionToken?.();
    const account = this.options.accountId?.();
    if (this.sessionToken !== token || this.accountId !== account) {
      this.accountId = account;
      this.sessionToken = token;
      this.sessionRevision++;
    }
    return this.sessionRevision;
  }

  private requestCanvasOpenkinoQuote(
    sessionToken: string,
    model: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<OpenkinoQuote> {
    const body = buildOpenkinoGenerationRequest(model, input).body;
    return (this.options.openkinoQuote ?? requestOpenkinoQuote)(sessionToken, body, signal, {
      stagedMediaCache: this.stagedMediaCache,
    });
  }

  async prepareCanvasVideo(
    projectId: string,
    nodeId: string,
    signal: AbortSignal,
    snapshot?: CanvasVideoInputSnapshot,
  ): Promise<CanvasVideoPlan> {
    if (this.shuttingDown) throw new Error('应用正在关闭');
    await (this.preparationCleanup ??= cleanupAbandonedCanvasVideoPlans(
      path.join(this.store.root, 'agent-video-prepared'),
    ));
    signal.throwIfAborted();
    if (this.shuttingDown) throw new Error('应用正在关闭');
    for (const [id, entry] of this.canvasVideoPlans)
      if (entry.expires < Date.now()) await this.discardCanvasVideoPlan(id);
    if (this.canvasVideoPlans.size + this.preparingVideos >= 4)
      throw new Error('待确认视频方案过多，请先完成或取消已有方案');
    this.preparingVideos++;
    let prepared: PreparedCanvasVideo | undefined;
    try {
      const project = this.store.get(projectId);
      const node = project.nodes.find(item => item.id === nodeId);
      if (!node || hasLockedAncestor(project, node)) throw new Error('视频节点不存在或已锁定');
      const config = snapshot?.config ?? node.config;
      const openkinoSessionToken = this.options.openkinoSessionToken?.();
      if (config?.provider === 'openkino' && !openkinoSessionToken) throw new Error('请先登录 OpenKino 账号');
      const fingerprint = targetFingerprint(project, nodeId);
      const credentialVersion = this.paidCredentialVersion();
      prepared = await prepareCanvasVideoFiles(
        project,
        nodeId,
        this.store.assetDirectory,
        path.join(this.store.root, 'agent-video-prepared'),
        fingerprint,
        credentialVersion,
        signal,
        (model, input, activeSignal) =>
          this.requestCanvasOpenkinoQuote(openkinoSessionToken!, model, input, activeSignal),
        snapshot,
      );
      signal.throwIfAborted();
      if (
        this.shuttingDown ||
        targetFingerprint(this.store.get(projectId), nodeId) !== fingerprint ||
        this.paidCredentialVersion() !== credentialVersion
      )
        throw new Error('准备期间输入或凭据已变化，请重新读取后准备');
      this.canvasVideoPlans.set(prepared.summary.planId, { prepared, expires: Date.now() + 30 * 60_000 });
      return structuredClone(prepared.summary);
    } catch (error) {
      await prepared?.cleanup().catch(() => {});
      throw error;
    } finally {
      this.preparingVideos--;
    }
  }

  /** Free preflight for native GUI confirmation; no generation is submitted. */
  async quoteCanvasVideo(
    projectId: string,
    nodeId: string,
    signal: AbortSignal,
    snapshot?: CanvasVideoInputSnapshot,
  ): Promise<CanvasVideoPlan> {
    const plan = await this.prepareCanvasVideo(projectId, nodeId, signal, snapshot);
    await this.discardCanvasVideoPlan(plan.planId);
    return plan;
  }

  async quoteCanvasGeneration(
    projectId: string,
    nodeId: string,
    signal: AbortSignal,
  ): Promise<OpenkinoQuote | undefined> {
    const node = this.store.get(projectId).nodes.find(item => item.id === nodeId);
    if (!node?.config || node.config.provider !== 'openkino') return undefined;
    if (node.kind !== 'video') return this.quoteCanvasNonVideo(projectId, nodeId, signal);
    return (await this.quoteCanvasVideo(projectId, nodeId, signal)).quote;
  }

  /** The quote and submit use the same reference bytes and provider body builder. */
  async quoteCanvasNonVideo(projectId: string, nodeId: string, signal: AbortSignal): Promise<OpenkinoQuote> {
    try {
      signal.throwIfAborted();
      const project = this.store.get(projectId);
      const node = project.nodes.find(item => item.id === nodeId);
      if (!node?.config || !['image', 'audio'].includes(node.kind) || node.config.provider !== 'openkino')
        throw new Error('积分报价需要 OpenKino 图片或音频节点');
      const sessionToken = this.options.openkinoSessionToken?.();
      if (!sessionToken) throw new Error('请先登录 OpenKino 账号');
      const config = structuredClone(node.config);
      const references = orderedReferences(project, nodeId);
      const prompt = node.prompt ?? '';
      if (node.promptDocument && promptDocumentText(node.promptDocument) !== prompt)
        throw new Error('提示词正文与引用文档不一致，未提交生成。');
      const issue = generationPreflightIssue(
        node.kind,
        config,
        prompt,
        references,
        project.assets,
        node.promptDocument,
      );
      if (issue) throw new Error(issue);
      const fingerprint = targetFingerprint(project, nodeId),
        credentialVersion = this.paidCredentialVersion();
      const input = await this.prepareProviderInput(
        project,
        node.kind,
        config,
        prompt,
        node.promptDocument,
        references,
      );
      const quote = await this.requestCanvasOpenkinoQuote(sessionToken, config.model, input, signal);
      signal.throwIfAborted();
      if (
        targetFingerprint(this.store.get(projectId), nodeId) !== fingerprint ||
        this.paidCredentialVersion() !== credentialVersion
      )
        throw new Error('报价期间生成输入或凭据已变化，请重新确认；未提交生成。');
      return quote;
    } catch (error) {
      throw new GenerationNotSubmittedError(projectId, nodeId, error);
    }
  }

  async discardCanvasVideoPlan(planId: string): Promise<void> {
    const entry = this.canvasVideoPlans.get(planId);
    if (!entry) return;
    this.canvasVideoPlans.delete(planId);
    await entry.prepared.cleanup();
  }

  async generatePreparedCanvasVideo(request: PreparedCanvasVideoRequest): Promise<GenerationTask> {
    const entry = this.canvasVideoPlans.get(request.planId);
    if (!entry) throw new Error('视频方案不存在、已使用或已失效；禁止重复提交');
    // Claim synchronously, before file checks or any other asynchronous work.
    this.canvasVideoPlans.delete(request.planId);
    const prepared = entry.prepared,
      plan = prepared.summary;
    let handedOff = false;
    try {
      request.signal.throwIfAborted();
      if (
        entry.expires < Date.now() ||
        !this.validOrigin(request.origin, plan.projectId) ||
        !/^[A-Za-z0-9_-]{1,256}$/.test(request.taskId)
      )
        throw new Error('视频方案身份无效或已过期');
      if (
        plan.provider !== 'mock' &&
        (!request.allowPaid ||
          request.paidCredentialVersion !== plan.credentialVersion ||
          this.paidCredentialVersion() !== plan.credentialVersion)
      )
        throw new Error('视频方案未获本次付费授权或凭据已变化');
      const validateProject = (project: Project) => {
        request.validateProject(project);
        if (project.id !== plan.projectId || targetFingerprint(project, plan.nodeId) !== plan.fingerprint)
          throw new Error('视频输入与批准方案不一致，请重新准备并确认');
      };
      validateProject(this.store.get(plan.projectId));
      await prepared.validateFiles(request.signal);
      return await this.generateNative(
        plan.nodeId,
        request.allowPaid,
        {
          projectId: plan.projectId,
          nodeId: plan.nodeId,
          taskId: request.taskId,
          baseline: prepared.baseline,
          canvasAgent: true,
          canvasAgentOrigin: structuredClone(request.origin),
          signal: request.signal,
          allowPaid: request.allowPaid,
          paidCredentialVersion: request.paidCredentialVersion,
          paymentCheck: request.paymentCheck,
          validateProject,
        },
        () => {
          handedOff = true;
        },
        prepared,
      );
    } catch (error) {
      if (!handedOff) throw new GenerationNotSubmittedError(plan.projectId, request.taskId, error);
      throw error;
    } finally {
      if (!handedOff) await prepared.cleanup().catch(() => {});
    }
  }

  private originFile(projectId: string, taskId: string) {
    return path.join(
      this.store.root,
      'agent-task-origins',
      createHash('sha256')
        .update(JSON.stringify([projectId, taskId]))
        .digest('hex') + '.json',
    );
  }

  private validOrigin(value: unknown, projectId: string): value is CanvasAgentTaskOrigin {
    const origin = value as CanvasAgentTaskOrigin | undefined;
    return Boolean(
      origin &&
      typeof origin.sessionId === 'string' &&
      /^[A-Za-z0-9_-]{1,160}$/.test(origin.sessionId) &&
      origin.projectId === projectId,
    );
  }

  private async saveAgentOrigin(
    projectId: string,
    taskId: string,
    origin: JobOrigin | null,
    queuedChild?: GenerationTask,
  ) {
    // A replay must never change the owner of a previously admitted request.
    const existingTask = this.store.get(projectId).tasks.find(task => task.id === taskId);
    if (
      existingTask &&
      (!queuedChild ||
        queuedChild.id !== taskId ||
        existingTask.status !== 'queued' ||
        existingTask.providerRequestId ||
        this.jobs.has(taskId) ||
        JSON.stringify(existingTask) !== JSON.stringify(queuedChild))
    )
      throw new Error('任务身份已存在，禁止重复提交。');
    const file = this.originFile(projectId, taskId);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    let handle;
    try {
      handle = await fs.open(file, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = await this.readAgentOrigin(projectId, taskId);
      if (origin && existing && origin.sessionId === existing.sessionId && origin.projectId === existing.projectId)
        return;
      throw new Error('任务来源已存在或无法确认，禁止覆盖或重新提交。');
    }
    // A partial file after a crash fails closed when recovering; no worker is
    // handed off until the complete ownership record has reached the disk.
    try {
      await handle.writeFile(JSON.stringify({ projectId, taskId, origin }));
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  private async readAgentOrigin(projectId: string, taskId: string): Promise<JobOrigin | null | undefined> {
    try {
      const record = JSON.parse(await fs.readFile(this.originFile(projectId, taskId), 'utf8'));
      return record.projectId === projectId && record.taskId === taskId && this.validOrigin(record.origin, projectId)
        ? record.origin
        : null;
    } catch (error) {
      // Legacy Canvas IDs identify an Agent task even if provenance was not stored.
      return (error as NodeJS.ErrnoException).code === 'ENOENT' && !taskId.startsWith('canvas-') ? undefined : null;
    }
  }

  private canApplyAgentResult(job: GenerationJob) {
    if (job.historyOnly) return false;
    const origin = job.agentOrigin;
    if (origin === undefined) return true;
    if (!origin) return false;
    try {
      const limited = origin.writeGrant !== undefined;
      if (limited && this.authority.stamp(origin, job.instance) !== origin.writeGrant) return false;
      return this.options.canApplyAgentResult?.(origin, limited) === true;
    } catch {
      return false;
    }
  }

  private async acquireLocalCliSlot(cli: LocalCli | LocalTextCli, signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    const slot = this.localCliSlots.get(cli) ?? { active: false, waiters: [] };
    this.localCliSlots.set(cli, slot);
    const release = () => {
      const next = slot.waiters.shift();
      if (next) {
        next.signal.removeEventListener('abort', next.onAbort);
        next.resolve(release);
      } else slot.active = false;
    };
    if (!slot.active) {
      slot.active = true;
      return release;
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        signal,
        resolve,
        reject,
        onAbort: () => {
          const index = slot.waiters.indexOf(waiter);
          if (index !== -1) slot.waiters.splice(index, 1);
          reject(new Error('cancelled'));
        },
      };
      slot.waiters.push(waiter);
      signal.addEventListener('abort', waiter.onAbort, { once: true });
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
    return {
      cli,
      run: (request: Parameters<typeof runLocalText>[1]) => runLocalText(cli, request),
      readResult: readLocalTextResult,
    };
  }

  async generate(nodeId: string, allowPaid = false): Promise<GenerationTask> {
    const projectId = this.store.current.id;
    const previousTasks = new Set(this.store.current.tasks.map(task => task.id));
    try {
      return await this.generateNative(nodeId, allowPaid);
    } catch (error) {
      // Provider submission begins only after admission creates a task. Once
      // admission progressed, preserve the uncertain-outcome warning.
      const admitted = this.store
        .get(projectId)
        .tasks.some(task => !previousTasks.has(task.id) && task.nodeId === nodeId);
      if (!admitted) throw generationNotSubmittedError(error);
      throw error;
    }
  }

  async retryOne(taskId: string, projectId: string, credentialVersion: number): Promise<GenerationTask> {
    if (credentialVersion !== this.paidCredentialVersion()) throw new Error('凭证已改变，请重新确认重试');
    const project = structuredClone(this.store.get(projectId));
    const original = project.tasks.find(t => t.id === taskId);
    if (original) {
      this.checkOwner(original);
      if (!this.sameInstance(projectId, original)) throw Error('Project instance changed');
      if (unresolvedCloudRequest(original)) throw Error('Check the original request before starting a new paid job');
    }
    if (
      !original ||
      !['failed', 'interrupted'].includes(original.status) ||
      !['image', 'video', 'audio'].includes(original.kind) ||
      original.config.provider === 'mock'
    )
      throw new Error('只能重试失败或中断的图片／视频／音频任务');
    if (project.tasks.some(task => task.retryOfTaskId === taskId))
      throw new Error('此历史任务已有重试记录，请查看新任务；未重复提交付费请求');
    if (!original.inputReferences) throw new Error('旧任务缺少完整输入快照，请手动核对素材后生成');
    const nodeId = original.resultNodeId ?? original.nodeId;
    const node = project.nodes.find(n => n.id === nodeId);
    if (!node?.config) throw new Error('原节点已删除，无法重试');
    const retryTaskId = randomUUID();
    return this.generateNative(nodeId, true, {
      singleTaskRetry: true,
      retryOfTaskId: taskId,
      projectId,
      nodeId,
      taskId: retryTaskId,
      baseline: project,
      allowPaid: true,
      paidCredentialVersion: credentialVersion,
      signal: new AbortController().signal,
      validateProject: current => {
        if (JSON.stringify(current.tasks.find(t => t.id === taskId)) !== JSON.stringify(original))
          throw new Error('原任务已变化，请重新核对后重试');
        if (current.tasks.some(task => task.retryOfTaskId === taskId && task.id !== retryTaskId))
          throw new Error('此历史任务已有重试记录，请查看新任务；未重复提交付费请求');
      },
      snapshot: {
        kind: original.kind as 'image' | 'video' | 'audio',
        prompt: original.prompt,
        promptDocument: original.promptDocument,
        config: { ...original.config, count: 1 },
        references: structuredClone(original.inputReferences),
      },
    });
  }

  async generateForRun(request: NativeGenerationRequest): Promise<GenerationTask> {
    if (request.baseline.id !== request.projectId || !/^[A-Za-z0-9_-]{1,256}$/.test(request.taskId))
      throw new Error('生成任务身份无效，未启动生成。');
    const { projectId, taskId } = request;
    let workerMaySubmit = false;
    try {
      return await this.generateNative(
        request.nodeId,
        request.allowPaid,
        {
          ...request,
          snapshot: request.snapshot ? structuredClone(request.snapshot) : undefined,
        },
        () => {
          workerMaySubmit = true;
        },
      );
    } catch (error) {
      // The latch is set before start(), even if handing off itself throws.
      // A crash has no receipt; an error after handoff is never reclassified.
      if (!workerMaySubmit) throw new GenerationNotSubmittedError(projectId, taskId, error);
      throw error;
    }
  }

  /** Waits for the owned native worker AND the durable task record, not progress events. */
  async waitForTask(taskId: string, projectId: string): Promise<GenerationTask> {
    const job = this.jobs.get(taskId);
    if (job && job.projectId !== projectId) throw new Error('任务属于其他画布。');
    const current = this.store.get(projectId).tasks.find(t => t.id === taskId);
    if (current) this.checkOwner(current);
    if (job) await job.completion;
    await this.store.flush();
    const task = this.store.get(projectId).tasks.find(candidate => candidate.id === taskId);
    if (!task || ['running', 'queued'].includes(task.status)) throw new Error('任务尚未可靠保存终态。');
    this.checkOwner(task);
    return structuredClone(task);
  }

  /** Shared local preparation for provider submission and free account quotes. */
  private async prepareProviderInput(
    project: Project,
    kind: CanvasNode['kind'],
    config: GenerationConfig,
    prompt: string,
    promptDocument: PromptDocument | undefined,
    references: GenerationReference[],
    inpaintMask?: Buffer,
  ): Promise<Record<string, unknown>> {
    const requestPrompt = buildGenerationPrompt(prompt, references, config.model, promptDocument, project.assets);
    const root = await fs.realpath(this.store.assetDirectory);
    const prepared: MediaReference[] = [];
    const okSpec = openkinoModelSpec(config.model);
    let openkinoTotalRefBytes = 0;
    for (const reference of references) {
      if (reference.text !== undefined) continue;
      const asset = reference.assetId && project.assets[reference.assetId];
      if (!asset) throw new Error('参考素材已丢失，未提交生成。');
      const file = await fs.realpath(asset.path);
      if (!file.startsWith(`${root}${path.sep}`)) throw new Error('参考图必须是当前应用管理的本地资源');
      const stat = await fs.stat(file);
      if (!stat.isFile() || !stat.size || stat.size > OPENKINO_MEDIA_UPLOAD_MAX_BYTES) {
        throw new Error('参考素材超过 OpenKino 云端 64 MiB 上传限制或不是有效文件');
      }
      openkinoTotalRefBytes += stat.size;
      if (okSpec?.maxCombinedRefBytes !== undefined && openkinoTotalRefBytes > okSpec.maxCombinedRefBytes) {
        throw new Error(`参考素材总大小不能超过 ${Math.round(okSpec.maxCombinedRefBytes / (1024 * 1024))} MiB`);
      }
      if (asset.kind === 'video' || asset.kind === 'audio') {
        const bytes = await fs.readFile(file);
        const metadata = await hostedReferenceMetadata(bytes, asset.kind, path.extname(file).toLowerCase(), asset);
        prepared.push({
          ...metadata,
          dataUri: `data:${metadata.mimeType};base64,${bytes.toString('base64')}`,
          role: reference.role,
          kind: asset.kind,
        });
        continue;
      }
      // Read only application-owned assets; preserve the user's original bytes.
      const bytes: Buffer = await fs.readFile(file);
      const metadata = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
      const mimeType = metadata.format === 'jpeg' ? 'image/jpeg' : 'image/' + metadata.format;
      prepared.push({
        dataUri: `data:${mimeType};base64,${bytes.toString('base64')}`,
        role: reference.role,
        kind: 'image',
        width: metadata.width,
        height: metadata.height,
        sizeBytes: bytes.length,
        mimeType,
      });
    }
    const input = buildOpenkinoMediaInput(kind as 'image' | 'video' | 'audio', requestPrompt, config, prepared);
    if (inpaintMask) {
      const files = await inpaintFiles(project, config.inpaint!, this.store.assetDirectory);
      input.prompt = (await inpaintInstruction(files.mask, config.inpaint!)) + String(input.prompt ?? '');
      input.mask_url = `data:image/png;base64,${inpaintMask.toString('base64')}`;
      input.image_size = 'auto';
    }
    return input;
  }

  private async generateNative(
    nodeId: string,
    allowPaid: boolean,
    request?: NativeGenerationRequest,
    onWorkerHandoff?: () => void,
    preparedVideo?: PreparedCanvasVideo,
  ): Promise<GenerationTask> {
    if (this.shuttingDown) throw new Error('应用正在关闭，不能启动新任务');
    const revision = this.store.backgroundWrites.revision;
    this.store.assertBackgroundWrite(revision);
    request?.signal.throwIfAborted();
    const project = request ? this.store.get(request.projectId) : this.store.current;
    this.store.hasTurnWriter(project.id);
    const instance = this.store.jobInstance(project.id);
    let claim: GenerationTask | undefined;
    if (request) {
      request.validateProject(project);
      if (generationSignature(project, nodeId) !== generationSignature(request.baseline, nodeId))
        throw new Error('分组节点的原生请求快照已变化，请重新确认。');
      const previous = project.tasks.find(task => task.id === request.taskId);
      if (previous) this.checkOwner(previous);
      if (
        previous &&
        request.canvasAgent &&
        previous.config.provider === 'openkino' &&
        previous.status === 'interrupted' &&
        previous.jobPhase === 'awaiting_authorization' &&
        previous.jobInstance === instance &&
        (previous.jobWriteRevision ?? 'initial') === revision &&
        previous.nodeId === nodeId &&
        previous.targetFingerprint === targetFingerprint(project, nodeId) &&
        !previous.providerRequestId &&
        !previous.batchId &&
        !this.jobs.has(previous.id) &&
        request.canvasAgentOrigin &&
        request.paymentCheck &&
        !(await this.ledger.read(project.id, previous))
      ) {
        const origin = await this.readAgentOrigin(project.id, previous.id);
        if (
          origin?.sessionId === request.canvasAgentOrigin.sessionId &&
          origin.writeGrant === this.authority.stamp(origin, instance)
        )
          claim = previous;
      }
      if (
        [...this.store.readOnlyProjects()].some(p =>
          p.tasks.some(t => t.id === request.taskId && !(claim && p.id === project.id)),
        )
      )
        throw new Error('分组子任务身份已存在，禁止重复提交。');
    }
    const node = project.nodes.find(n => n.id === nodeId);
    if (!node || !['image', 'video', 'audio', 'text'].includes(node.kind) || !node.config)
      throw new Error('请选择一个配置完整的图片、视频、音频或文本节点');
    assertMockProviderAvailable(node.config.provider);
    if (
      node.kind === 'text' &&
      (request ||
        !(MOCK_PROVIDER_ENABLED && node.config.provider === 'mock' && node.config.model === MOCK_TEXT_MODEL) ||
        node.config.count !== 1)
    )
      if (!(node.config.provider === 'local_cli' && localTextCliOf(node.config.model)))
        throw new Error(
          MOCK_PROVIDER_ENABLED
            ? '文本生成仅支持手动 Mock Text 或本机 CLI，每次一个结果。'
            : '文本生成请选择本机 CLI 文本模型，每次一个结果。',
        );
    if (
      project.tasks.some(
        t => (t.nodeId === nodeId || t.resultNodeId === nodeId) && ['running', 'queued'].includes(t.status),
      )
    )
      throw new Error('此节点已有运行中的任务，请先取消');
    const snapshot = request?.snapshot;
    if (!snapshot && obsoleteReferenceEdges(project, node.id, node.promptDocument).length)
      throw new Error('发现已移除的历史引用，请在节点中保存提示词后重新生成；未提交模型请求。');
    if (snapshot && (snapshot.kind !== node.kind || hasLockedAncestor(project, node)))
      throw new Error('历史任务目标类型已改变或已锁定，未提交重试。');
    const config = snapshot
      ? structuredClone(snapshot.config)
      : videoEditingConfig(project, node.id, structuredClone(node.config));
    if (snapshot) assertMockProviderAvailable(config.provider);
    if (isLocalCliProvider(config.provider)) {
      if (allowPaid !== true)
        throw new Error(
          hostMessage('localCli.needsApproval', {
            cli: localCliOf(config.model)?.label ?? hostMessage('localCli.localCli'),
          }),
        );
    }
    // Reject an unapproved paid request before model lookup or any task write.
    if (config.provider === 'openkino' && allowPaid !== true)
      throw new Error('OpenKino 生成需要本次付费确认；尚未提交或扣费。');
    if (
      config.provider === 'local_cli' &&
      node.kind === 'video' &&
      project.tasks.some(
        t => t.nodeId === nodeId && t.config.provider === config.provider && t.status === 'interrupted',
      )
    )
      throw new Error('此节点有未核对的生成请求；请先取回原请求或核对用量，不会直接重新提交。');
    const fanoutCount = providerRequestPlan(node.kind, config).requests;
    if (!Number.isInteger(fanoutCount) || fanoutCount < 1) throw new Error('批量生成数量必须为正整数');
    if (fanoutCount > 1) config.count = 1;
    const prompt = snapshot?.prompt ?? node.prompt ?? '';
    const promptDocument = snapshot ? snapshot.promptDocument : node.promptDocument;
    if (promptDocument && promptDocumentText(promptDocument) !== prompt)
      throw new Error('提示词正文与引用文档不一致，未提交生成。');
    assertPromptProviderSupport(config.provider, promptDocument, config.model);
    for (const mention of resolvePromptReferences(
      promptDocument,
      snapshot?.references ?? orderedReferences(project, node.id),
    ))
      if (mention.status === 'unresolved') throw new PromptIssue(mention.issue);
    let client: CloudTransport | undefined;
    const credentialVersion = config.provider === 'openkino' ? this.paidCredentialVersion() : undefined;
    if (config.provider === 'openkino') {
      if (request && request.paidCredentialVersion !== credentialVersion)
        throw new Error('OpenKino 账号已变化，请重新确认；尚未提交或扣费。');
      const token = this.sessionToken;
      if (!token) throw new Error('请先登录 OpenKino 账号');
      client = this.createOpenkinoClient(token);
    }
    const assertCredentialUnchanged = () => {
      if (credentialVersion !== undefined && this.paidCredentialVersion() !== credentialVersion)
        throw new Error('OpenKino 账号已变化，本次模型请求未提交，请重新确认后生成。');
    };
    const now = new Date().toISOString();
    // Derived edges record provenance, not a model input. Never upload them implicitly.
    const originalReferences = orderedReferences(project, node.id);
    const references = snapshot ? structuredClone(snapshot.references) : originalReferences;
    if (references.some(reference => reference.sourceOutputIndex !== undefined && !reference.assetId))
      throw new Error('指定的输出序号尚未解析为已保存素材，未启动生成。');
    for (const reference of references) {
      if (
        project.nodes.find(n => n.id === reference.sourceNodeId)?.kind === 'stack' &&
        (!reference.assetId || !project.assets[reference.assetId])
      )
        throw new Error('引用的素材槽位为空或主素材缺失，请选择主图／主视频后再生成。');
    }
    for (const mention of resolvePromptReferences(promptDocument, references)) {
      if (mention.status === 'unresolved') throw new PromptIssue(mention.issue);
      if (
        mention.reference.text !== undefined
          ? !mention.reference.text.trim()
          : !mention.reference.assetId || !Object.hasOwn(project.assets, mention.reference.assetId)
      )
        throw new Error('提示词提及的参考素材尚未生成或已丢失，未提交生成。');
    }
    if (node.kind === 'audio' && config.count !== 1) throw new Error('音频每次只能生成一条。');
    if (node.kind === 'text') await verifyTextInputs(config, prompt, references, localTextStatus);
    const inputIssue = generationPreflightIssue(node.kind, config, prompt, references, project.assets, promptDocument);
    if (inputIssue) throw new Error(inputIssue);
    // Keep account-owned local jobs out of the next signed-in user's activity.
    const jobPrincipal =
      config.provider === 'openkino' || this.options.accountId?.() ? this.principal(instance) : undefined;
    if (config.provider === 'openkino' && !jobPrincipal) throw Error('Account required for this request');
    const task: GenerationTask = {
      id: request?.taskId ?? randomUUID(),
      jobInstance: instance,
      ...(revision !== 'initial' ? { jobWriteRevision: revision } : {}),
      ...(jobPrincipal ? { jobPrincipal } : {}),
      ...(config.provider === 'openkino' ? { jobPhase: 'registered' as const } : {}),
      nodeId,
      kind: node.kind as 'image' | 'video' | 'audio' | 'text',
      prompt,
      ...(promptDocument ? { promptDocument: structuredClone(promptDocument) } : {}),
      config,
      inputReferences: structuredClone(references),
      targetFingerprint: targetFingerprint(project, nodeId),
      referenceAssetIds: [
        ...new Set([
          ...references.map(r => r.assetId).filter((id): id is string => Boolean(id)),
          ...(config.inpaint ? [config.inpaint.sourceAssetId, config.inpaint.maskAssetId] : []),
        ]),
      ],
      status: claim ? 'running' : 'queued',
      progress: 0,
      createdAt: claim?.createdAt ?? now,
      updatedAt: now,
      resultAssetIds: [],
      ...(request?.retryOfTaskId ? { retryOfTaskId: request.retryOfTaskId } : {}),
    };
    let inpaintMask: Buffer | undefined;
    if (config.inpaint) {
      if (
        node.kind !== 'image' ||
        config.count !== 1 ||
        (config.provider !== 'mock' && config.model !== 'openkino/gpt-image-2') ||
        references.filter(reference => reference.assetId)[0]?.assetId !== config.inpaint.sourceAssetId
      )
        throw new Error('局部修改必须以指定原图为首个参考，并使用 GPT Image 2 单张生成');
      const files = await inpaintFiles(project, config.inpaint, this.store.assetDirectory);
      inpaintMask = await prepareInpaintMask(files.source, files.mask, config.inpaint);
    }
    if (node.kind === 'image' && fanoutCount > 1) task.batchId = task.id;
    if (snapshot) {
      // Validate the immutable request with the ordinary domain schema before
      // decoding or submitting. This pure check does not persist a queued task.
      applyCommand(project, { type: 'set_task', task });
      const root = await fs.realpath(this.store.assetDirectory);
      const checked = new Set<string>();
      for (const reference of references) {
        request?.signal.throwIfAborted();
        if (reference.text !== undefined) continue;
        const asset = reference.assetId && project.assets[reference.assetId];
        if (!asset) throw new Error('历史引用未解析或素材已丢失，不能降级为无参考重试。');
        if (checked.has(asset.id)) continue;
        const file = await fs.realpath(asset.path);
        if (!file.startsWith(`${root}${path.sep}`)) throw new Error('历史参考必须是应用管理的本地素材。');
        const stat = await fs.stat(file);
        if (!stat.isFile() || stat.size === 0 || stat.size > 4 * 1024 ** 3)
          throw new Error('历史参考文件无效，未提交重试。');
        if (asset.kind === 'image') {
          await sharp(file, { limitInputPixels: 100_000_000 })
            .resize({
              width: 32,
              height: 32,
              fit: 'inside',
              withoutEnlargement: true,
            })
            .png()
            .toBuffer();
        } else {
          const metadata = await probe(file);
          if (!metadata.duration || (asset.kind === 'video' ? !metadata.width || !metadata.height : !metadata.audio))
            throw new Error('历史参考媒体不可读取，未提交重试。');
        }
        checked.add(asset.id);
      }
    }
    let input: Record<string, unknown> | undefined;
    if (preparedVideo) {
      if (!request?.canvasAgent || node.kind !== 'video') throw new Error('视频准备方案只能用于本次 Agent 视频任务');
      input = preparedVideo.input;
    } else if (client) {
      input = await this.prepareProviderInput(
        project,
        node.kind,
        config,
        prompt,
        promptDocument,
        references,
        inpaintMask,
      );
    }
    assertCredentialUnchanged();
    const agentOrigin = request?.canvasAgent
      ? this.validOrigin(request.canvasAgentOrigin, project.id)
        ? {
            ...structuredClone(request.canvasAgentOrigin),
            writeGrant: this.authority.stamp(request.canvasAgentOrigin, instance),
          }
        : null
      : undefined;
    if (request?.canvasAgent && !claim) await this.saveAgentOrigin(project.id, task.id, agentOrigin ?? null);
    const createsTextResult = node.kind === 'text' && Boolean(node.text?.trim());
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
    const prepare = (p: Project) => {
      assertCredentialUnchanged();
      if (this.store.jobInstance(project.id) !== instance) throw Error('Project instance changed before admission');
      if (this.shuttingDown) throw new Error('应用正在关闭，不能启动新任务');
      request?.signal.throwIfAborted();
      request?.validateProject(p);
      if (request?.retryOfTaskId && p.tasks.some(existing => existing.retryOfTaskId === request.retryOfTaskId))
        throw new Error('此历史任务已有重试记录，请查看新任务；未重复提交付费请求');
      const previous = p.tasks.find(t => t.id === task.id);
      if (
        claim
          ? !previous ||
            previous.jobPrincipal !== task.jobPrincipal ||
            previous.jobPhase !== 'awaiting_authorization' ||
            previous.status !== 'interrupted' ||
            previous.createdAt !== claim.createdAt ||
            previous.providerRequestId ||
            this.jobs.has(task.id) ||
            fanoutCount !== 1
          : Boolean(previous)
      )
        throw new Error('任务身份已存在，禁止重复提交。');
      if (
        p.tasks.some(
          t => (t.nodeId === nodeId || t.resultNodeId === nodeId) && ['running', 'queued'].includes(t.status),
        )
      )
        throw new Error('此节点已有运行中的任务，请先取消');
      let live = p.nodes.find(n => n.id === nodeId);
      if (!live) throw new Error('节点已删除');
      if ((createsTextResult || fanoutCount > 1) && hasLockedAncestor(p, live))
        throw new Error('节点或所属分组已锁定，请先解锁后生成');
      if (
        live.assetId !== node.assetId ||
        (node.kind === 'text' && live.text !== node.text) ||
        live.prompt !== node.prompt ||
        !promptDocumentsEqual(live.promptDocument, node.promptDocument) ||
        JSON.stringify(live.config) !== JSON.stringify(node.config) ||
        JSON.stringify(orderedReferences(p, node.id)) !== JSON.stringify(originalReferences)
      )
        throw new Error('生成参数或参考图已变化，请重新确认后生成。');
      if ((live.kind === 'image' || live.kind === 'video' || live.kind === 'audio') && !live.assetId) {
        const title = generationNodeTitle(live, task.prompt, config);
        if (title !== live.title) {
          p = applyCommand(p, { type: 'patch_node', id: live.id, patch: { title } });
          live = p.nodes.find(n => n.id === nodeId)!;
        }
      }
      if (fanoutCount > 1) {
        let next = p;
        for (let index = 0; index < fanoutCount; index++) {
          const batchSlot = { batchId: task.id, ordinal: index + 1, count: fanoutCount };
          // An empty source is already the first result placeholder.
          // Keep its prompt, reference bindings and batch settings untouched.
          if (index === 0 && !live.assetId && !snapshot) {
            const child = { ...structuredClone(task), batchSlot };
            next = applyCommand(next, { type: 'set_task', task: child });
            videoBatch.push({
              task: child,
              node: structuredClone(live),
              signature: JSON.stringify(originalReferences),
            });
            continue;
          }
          const output = createNode(node.kind);
          const inputEdges: CanvasEdge[] = references.map(reference => ({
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
                new Map(references.map(reference => [reference.sourceNodeId, reference.sourceNodeId])),
                new Map(references.map((reference, i) => [reference.edgeId, inputEdges[i].id])),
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
          const { node: placed, commands } = placeGeneratedOutput(next, videoBatch.at(-1)?.node ?? live, output);
          next = applyCommand(next, {
            type: 'batch',
            commands: [
              ...commands,
              {
                type: 'connect',
                edge: {
                  id: randomUUID(),
                  source: nodeId,
                  target: output.id,
                  role: 'derived',
                },
              },
              ...inputEdges.map(edge => ({ type: 'connect' as const, edge })),
            ],
          });
          const child: GenerationTask = {
            ...structuredClone(task),
            batchSlot,
            id: index === 0 ? task.id : randomUUID(),
            resultNodeId: output.id,
            ...(document ? { promptDocument: document } : {}),
            inputReferences: orderedReferences(next, output.id),
            targetFingerprint: targetFingerprint(next, output.id),
          };
          next = applyCommand(next, { type: 'set_task', task: child });
          videoBatch.push({
            task: child,
            node: placed,
            signature: JSON.stringify(child.inputReferences),
          });
        }
        return next;
      }
      if (!createsTextResult) return applyCommand(p, { type: 'set_task', task });
      const created = createNode('text');
      const inputEdges: CanvasEdge[] = references.map(reference => ({
        id: randomUUID(),
        source: reference.sourceNodeId,
        target: created.id,
        role: reference.role,
        ...(reference.sourceMemberId ? { sourceMemberId: reference.sourceMemberId } : {}),
      }));
      const placement = placeGeneratedOutput(p, live, {
        ...created,
        title: live.title,
        text: '',
        prompt: task.prompt,
        ...(task.promptDocument
          ? {
              promptDocument: remapPromptDocument(
                task.promptDocument,
                new Map(references.map(reference => [reference.sourceNodeId, reference.sourceNodeId])),
                new Map(references.map((reference, index) => [reference.edgeId, inputEdges[index].id])),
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
        type: 'batch',
        commands: [
          ...placement.commands,
          ...inputEdges.map(edge => ({ type: 'connect' as const, edge })),
          { type: 'set_task', task },
        ],
      });
      referenceSignature = JSON.stringify(orderedReferences(next, created.id));
      return next;
    };
    await this.store.withBackgroundWrites(project.id, revision, () => admit(project.id, prepare));
    const admittedSignature = snapshot ? undefined : generationSignature(this.store.get(project.id), node.id);
    const validateBeforeSubmit = () => {
      this.store.assertBackgroundWrite(revision);
      this.store.hasTurnWriter(project.id);
      assertCredentialUnchanged();
      if (
        this.store.jobInstance(project.id) !== instance ||
        (agentOrigin?.writeGrant && agentOrigin.writeGrant !== this.authority.stamp(agentOrigin, instance))
      )
        throw Error('Generation authority expired before submission');
      const current = this.store.get(project.id);
      if (request) {
        request.validateProject(current);
        if (generationSignature(current, node.id) !== generationSignature(project, node.id))
          throw new Error('生成参数或参考图已变化，未提交付费请求，请重新确认后生成。');
        return;
      }
      if (admittedSignature !== undefined && generationSignature(current, node.id) !== admittedSignature) {
        throw new Error('参考素材上传期间提示词或参考图已变化，未提交付费请求，请重新确认后生成。');
      }
    };
    if (videoBatch.length) {
      if (agentOrigin)
        for (const child of videoBatch)
          if (child.task.id !== task.id) await this.saveAgentOrigin(project.id, child.task.id, agentOrigin, child.task);
      let remainingPrepared = videoBatch.length;
      onWorkerHandoff?.();
      for (const child of videoBatch) {
        let released = false;
        const childPrepared = preparedVideo
          ? {
              ...preparedVideo,
              cleanup: async () => {
                if (released) return;
                released = true;
                if (--remainingPrepared === 0) await preparedVideo.cleanup();
              },
            }
          : undefined;
        if (this.shuttingDown) {
          await this.updateTask(project.id, child.task.id, {
            status: 'interrupted',
            error: '应用关闭前尚未提交此批量任务，不会自动重试。',
          });
          await childPrepared?.cleanup();
        } else
          this.start(
            project.id,
            child.task,
            child.node,
            client,
            input,
            undefined,
            child.signature,
            request?.signal,
            validateBeforeSubmit,
            // This child already owns an empty output card. The original
            // media, if any, stays on the source and must not force another copy.
            !child.task.resultNodeId && Boolean(snapshot || (request && node.assetId)),
            request === undefined,
            agentOrigin,
            childPrepared,
            false,
            request?.paymentCheck,
          );
      }
      return videoBatch[0].task;
    }
    if (this.shuttingDown || request?.signal.aborted) {
      await this.updateTask(project.id, task.id, {
        status: this.shuttingDown || request?.signal.reason === 'shutdown' ? 'interrupted' : 'cancelled',
        error: '任务在提交前中断。不会自动重试或再次扣费。',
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
      false,
      request?.paymentCheck,
    );
    return task;
  }

  // Startup, sign-in and reconnect scan the same persisted receipts. A slow
  // connectivity check also covers gateways/CDNs recovering without a link change.
  async checkCloudRecovery(online: boolean, now = Date.now()): Promise<void> {
    if (this.shuttingDown) return;
    const revision = this.paidCredentialVersion();
    if (!online || !this.sessionToken) {
      this.recoveryRevision = undefined;
      return;
    }
    if (revision !== this.recoveryRevision) {
      this.checkedTasks.clear();
      this.recoveryRevision = revision;
    } else if (now < this.nextRecoveryScan) return;
    this.nextRecoveryScan = now + 60_000;
    for (const project of this.store.readOnlyProjects()) {
      for (const task of project.tasks) {
        if (!this.canReadTask(task) || !this.sameInstance(project.id, task) || this.jobs.has(task.id)) continue;
        if (
          task.status === 'interrupted' &&
          (task.jobPhase === 'submit_unknown' || task.jobPhase === 'awaiting_authorization') &&
          !task.providerRequestId
        ) {
          try {
            const recovered = await this.reconcileOriginal(project.id, task, revision);
            if (!recovered) continue;
          } catch (error) {
            console.warn('Original request still unconfirmed', task.id, error);
            continue;
          }
        } else if (!canResumeCloudTask(task)) continue;
        if (task.autoRecoveryDisabled || this.jobs.has(task.id) || this.checkedTasks.has(task.id)) continue;
        if (this.recovering.size >= 3) {
          this.nextRecoveryScan = now;
          return;
        }
        if (this.shuttingDown || revision !== this.paidCredentialVersion()) return;
        this.checkedTasks.add(task.id);
        this.recovering.add(task.id);
        try {
          await this.resume(task.id, project.id, () => {
            if (revision !== this.paidCredentialVersion()) throw new Error('账号已切换，停止恢复原任务');
          });
        } catch (error) {
          this.recovering.delete(task.id);
          console.warn('Could not resume saved cloud task', task.id, error);
        }
      }
    }
  }

  private async reconcileOriginal(projectId: string, task: GenerationTask, revision: number) {
    const entry = await this.ledger.read(projectId, task);
    if (!entry || this.shuttingDown || revision !== this.paidCredentialVersion()) return false;
    const client = this.createOpenkinoClient(this.sessionToken!);
    const handle = entry.requestId
      ? { requestId: entry.requestId }
      : await client.lookup?.(task.id, AbortSignal.timeout(15000));
    if (!this.sameInstance(projectId, task) || this.shuttingDown || revision !== this.paidCredentialVersion())
      return false;
    if (!handle || !validRequestId(handle.requestId)) {
      if (task.jobPhase !== 'submit_unknown') await this.updateTask(projectId, task.id, { jobPhase: 'submit_unknown' });
      return false;
    }
    if (!entry.requestId) await this.ledger.record(projectId, task, handle.requestId);
    if (!this.sameInstance(projectId, task) || revision !== this.paidCredentialVersion()) return false;
    await this.updateTask(projectId, task.id, {
      providerRequestId: handle.requestId,
      jobPhase: entry.cancelPending ? 'cancel_pending' : 'accepted',
    });
    return true;
  }

  /** Only retrieves an existing request. This method must never call submit(). */
  async resume(taskId: string, projectId = this.store.currentId, validate?: () => void): Promise<GenerationTask> {
    validate?.();
    if (this.shuttingDown) throw new Error('应用正在关闭，不能恢复任务');
    const project = this.store.get(projectId);
    const task = project.tasks.find(t => t.id === taskId);
    if (task) this.checkOwner(task);
    if (task && !this.sameInstance(projectId, task)) throw Error('This task belongs to an earlier project instance.');
    const joining = () => {
      const existing = this.jobs.get(taskId);
      if (!existing || existing.projectId !== projectId || existing.instance !== this.store.jobInstance(projectId))
        return;
      const current = this.store.get(projectId).tasks.find(t => t.id === taskId);
      if (
        current?.config.provider === 'openkino' &&
        current.providerRequestId &&
        current.providerRequestId === existing.handle?.requestId
      )
        return current;
      return undefined;
    };
    const active = joining();
    if (active) return active;
    const isMissingLastFrameRecovery = Boolean(
      task &&
      task.config.provider === 'openkino' &&
      task.kind === 'video' &&
      task.status === 'succeeded' &&
      task.missingLastFrame === true &&
      task.providerRequestId,
    );
    const isResumableProvider = Boolean(
      task && (isLocalCliProvider(task.config.provider) || task.config.provider === 'openkino'),
    );
    const isResumableKind = Boolean(
      task &&
      (task.config.provider === 'openkino'
        ? ['image', 'video', 'audio'].includes(task.kind)
        : ['image', 'video', 'audio', 'text'].includes(task.kind)),
    );
    if (
      !task ||
      !isResumableProvider ||
      !isResumableKind ||
      !task.providerRequestId ||
      (!isMissingLastFrameRecovery && task.status !== 'interrupted')
    )
      throw new Error('仅能恢复已保存供应商请求 ID 的中断任务（或缺失尾帧的视频任务）；不会重新提交付费请求。');
    if (this.jobs.has(taskId)) throw new Error('任务仍在运行或退出中，请稍后再恢复');
    let client: CloudTransport | undefined;
    let handle: CloudHandle | undefined;
    if (task.config.provider === 'openkino') {
      const token = this.options.openkinoSessionToken?.();
      if (!token) throw new Error('请先登录 OpenKino 账号以取回原任务结果');
      client = this.createOpenkinoClient(token);
      handle = openkinoResumeHandle(
        task.providerRequestId,
        task.kind as 'image' | 'video' | 'audio',
        task.config.model,
      );
    }
    if (task.config.provider === 'openkino' && task.jobInstance && !(await this.ledger.read(projectId, task)))
      throw Error('Original request evidence unavailable');
    const agentOrigin = await this.readAgentOrigin(projectId, task.id);
    if (this.shuttingDown) throw new Error('应用正在关闭，不能恢复任务');
    validate?.();
    if (!this.sameInstance(projectId, task)) throw Error('This task belongs to an earlier project instance.');
    this.checkOwner(task);
    const concurrent = joining();
    if (concurrent) return concurrent;
    const currentTask = this.store.get(projectId).tasks.find(candidate => candidate.id === taskId);
    const expectedStatus = isMissingLastFrameRecovery ? 'succeeded' : 'interrupted';
    if (
      !currentTask ||
      currentTask.status !== expectedStatus ||
      currentTask.providerRequestId !== task.providerRequestId ||
      (isMissingLastFrameRecovery && currentTask.missingLastFrame !== true)
    )
      throw new Error('原任务状态已变化，未启动恢复');
    if (this.jobs.has(taskId)) throw new Error('任务已在恢复中');
    // Reserve synchronously: two simultaneous resume calls cannot start parallel pollers.
    const live = project.nodes.find(node => node.id === (task.resultNodeId ?? task.nodeId));
    // Restore only into the exact target frozen at admission. Deleted nodes or older
    // tasks without a matching fingerprint still recover cleanly into project History.
    const baseline =
      !isMissingLastFrameRecovery &&
      live &&
      !live.assetId &&
      live.kind === task.kind &&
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
      baseline ? JSON.stringify(orderedReferences(project, baseline.id)) : undefined,
      undefined,
      undefined,
      false,
      false,
      agentOrigin,
      undefined,
      isMissingLastFrameRecovery,
    );
    return task;
  }

  isTaskActive(taskId: string): boolean {
    return this.jobs.has(taskId);
  }

  private notifyWalletChanged(): void {
    try {
      this.options.onWalletChanged?.();
    } catch {
      /* A wallet refresh failure cannot interrupt generation or cleanup. */
    }
  }

  private emitTelemetry(event: string, properties: Record<string, string | number | boolean>): void {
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
    client?: CloudTransport,
    input?: Record<string, unknown>,
    handle?: CloudHandle,
    referenceSignature?: string,
    parentSignal?: AbortSignal,
    validateRequest?: () => void,
    forceVariant = false,
    inheritInputEdges = false,
    agentOrigin?: JobOrigin | null,
    preparedVideo?: PreparedCanvasVideo,
    recoverLastFrameOnly = false,
    paymentCheck?: PaymentCheck,
  ) {
    if (!this.sameInstance(projectId, task)) throw Error('Project changed before generation');
    const job: GenerationJob = {
      instance: this.store.jobInstance(projectId),
      projectId,
      startedAt: Date.now(),
      controller: new AbortController(),
      completion: Promise.resolve(),
      client,
      handle,
      submitting: false,
      remoteCompleted: Boolean(handle?.remoteCompleted),
      recoverLastFrameOnly,
      inheritInputEdges,
      forceVariant,
      referenceSignature,
      textVersion:
        task.kind === 'text' && baseline ? canvasNodeVersion(this.store.get(projectId), baseline) : undefined,
      validateRequest,
      paymentCheck,
      agentOrigin,
      preparedVideo,
    };
    if (task.status !== 'interrupted' && !recoverLastFrameOnly) {
      this.emitTelemetry('generation_submitted', {
        kind: task.kind,
        provider: task.config.provider,
        model: task.config.model,
        ratio: task.config.ratio,
        resolution: task.config.resolution,
        duration: task.config.duration,
        ref_count: task.referenceAssetIds.length,
        source: agentOrigin !== undefined ? 'agent' : 'manual',
      });
    }
    // A turn can stop the unsent request. Once POST starts, its reply and
    // all later retrieval belong to the task, not the observer's signal.
    const abort = () => {
      if (!job.submitting && !job.handle) job.controller.abort(parentSignal?.reason);
    };
    if (parentSignal?.aborted) abort();
    else parentSignal?.addEventListener('abort', abort, { once: true });
    this.jobs.set(task.id, job);
    job.completion = this.run(projectId, task, baseline, job, input).finally(async () => {
      parentSignal?.removeEventListener('abort', abort);
      this.jobs.delete(task.id);
      this.recovering.delete(task.id);
      await preparedVideo?.cleanup().catch(() => {});
    });
    // Explicit waiters still receive the rejection through job.completion.
    job.completion.catch((error: unknown) => {
      if (!this.options.onBackgroundFailure) throw error;
      this.options.onBackgroundFailure(projectId, task.id, error);
    });
  }

  private async updateTask(projectId: string, id: string, patch: Partial<GenerationTask>): Promise<void> {
    const job = this.jobs.get(id);
    if (job && (job.projectId !== projectId || job.instance !== this.store.jobInstance(projectId)))
      throw Error('Project changed before task update');
    await this.store.recordTaskProgress(projectId, id, patch);
  }

  private async recordTerminalTask(projectId: string, id: string, patch: Partial<GenerationTask>): Promise<void> {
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
        await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
      }
    }
  }

  /** Replace the originating turn's ambient write guard only for this
   * one terminal transaction. A grant may be revoked while staging its
   * primary file. Fall back to an archive-only transaction in that case. */
  private async publishResult(job: GenerationJob, task: GenerationTask, build: (p: Project) => Project) {
    const { projectId } = job;
    let lost = false;
    const commit = () =>
      this.store.withTurnWrites(
        projectId,
        () => {
          this.checkOwner(task);
          if (this.store.jobInstance(projectId) !== job.instance)
            throw Error('Project changed before result publication');
          if (
            !job.historyOnly &&
            (!this.store.permitsBackgroundWrite(task.jobWriteRevision ?? 'initial') || !this.canApplyAgentResult(job))
          ) {
            lost = true;
            throw Error('Generation result write grant expired');
          }
        },
        () =>
          this.store.updateDocument(projectId, p => {
            const current = p.tasks.find(t => t.id === task.id);
            if (!current || current.createdAt !== task.createdAt || !this.sameInstance(projectId, current))
              throw Error('Generation was replaced');
            return build(p);
          }),
      );
    try {
      return await commit();
    } catch (error) {
      if (!lost) throw error;
      job.historyOnly = true;
      return commit();
    }
  }

  private placeLastFrame(project: Project, task: GenerationTask, asset: MediaAsset, job: GenerationJob): Project {
    const live = project.nodes.find(node => node.id === (task.resultNodeId ?? task.nodeId));
    if (
      !live?.assetId ||
      !task.resultAssetIds.includes(live.assetId) ||
      hasLockedAncestor(project, live) ||
      !this.canApplyAgentResult(job)
    ) {
      return applyCommand(project, { type: 'save_to_library', assetId: asset.id });
    }
    const output = {
      ...createNode('image'),
      title: `${live.title} · Last frame`,
      assetId: asset.id,
      ...(live.parentId ? { parentId: live.parentId } : {}),
    };
    output.promptResultOrigin = { assetId: asset.id, ...promptSnapshot(output) };
    Object.assign(output, imageNodeFit(output, asset));
    return applyCommand(project, {
      type: 'batch',
      commands: [
        ...placeGeneratedOutput(project, live, output).commands,
        { type: 'connect', edge: { id: randomUUID(), source: live.id, target: output.id, role: 'derived' } },
      ],
    });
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
    const resultLabels: Array<string | undefined> = [];
    const lastFrames: MediaAsset[] = [];
    let missingLastFrameError: string | undefined;
    let resultText: string | undefined;
    let temporary: string | undefined;
    let releaseLocalCliSlot: (() => void) | undefined;
    try {
      this.checkOwner(task);
      if (job.recoverLastFrameOnly) {
        if (!job.client || !job.handle) throw new Error('尾帧补取缺少远端任务信息');
        const outputs = await job.client.result(job.handle, 'video', signal, { onlyRole: 'last-frame' });
        const frameOutput = outputs.find(o => o.kind === 'image' && o.role === 'last-frame');
        if (!frameOutput) throw new Error('远端结果未包含可补取的尾帧图片');
        if (!/^\.(png|jpg|jpeg|webp|gif|avif|svg)$/.test(frameOutput.extension)) {
          throw new Error('OpenKino 返回了不支持的尾帧图片扩展名');
        }
        temporary = await fs.mkdtemp(path.join(this.store.root, 'openkino-lastframe-'));
        const file = path.join(temporary, `last-frame${frameOutput.extension}`);
        await job.client.download(frameOutput, file, signal);
        if (signal.aborted) throw new Error('cancelled');
        const asset = await importAsset(file, this.store.assetDirectory, 'openkino');
        if (asset.kind !== 'image') throw new Error('补取的尾帧不是有效图片');
        lastFrames.push(asset);
        await this.publishResult(job, task, p => {
          const current = p.tasks.find(t => t.id === task.id);
          if (!current || current.status !== 'succeeded' || current.missingLastFrame !== true) return p;
          let next = applyCommand(p, {
            type: 'add_asset',
            asset: { ...asset, generationPrompt: promptSnapshot(task) },
          });
          next = this.placeLastFrame(next, current, asset, job);
          const updatedTask: GenerationTask = {
            ...current,
            updatedAt: new Date().toISOString(),
          };
          delete updatedTask.missingLastFrame;
          delete updatedTask.error;
          return applyCommand(next, { type: 'set_task', task: updatedTask });
        });
        try {
          this.options.onSuccess?.(projectId, task.id);
        } catch {
          /* A notification failure cannot change a saved result. */
        }
        return;
      }
      if (isLocalCliProvider(task.config.provider))
        releaseLocalCliSlot = await this.acquireLocalCliSlot(
          task.kind === 'text'
            ? this.localCliTextAdapter(task.config.model).cli
            : this.localCliAdapter(task.config.model).cli,
          signal,
        );
      await this.updateTask(projectId, task.id, {
        status: 'running',
        error: undefined,
        stage:
          task.status !== 'interrupted'
            ? generationStages.preparing
            : job.handle
              ? generationStages.recovering
              : LOCAL_GENERATION_RECOVERY_STAGE,
      });
      if (signal.aborted) throw new Error('cancelled');
      job.validateRequest?.();
      if (isLocalCliProvider(task.config.provider)) {
        const textRoute = task.kind === 'text' ? this.localCliTextAdapter(task.config.model) : undefined;
        const owner = textRoute ? localTextOwner(task.config.model) : localCliOf(task.config.model)!.label;
        const directory = path.join(this.store.root, 'local-cli-jobs', task.id);
        await fs.mkdir(path.dirname(directory), { recursive: true, mode: 0o700 });
        if (task.kind === 'text' && textRoute) {
          const saved =
            task.status === 'interrupted'
              ? await textRoute.readResult(directory)
              : await textRoute.run({
                  taskId: task.id,
                  directory,
                  signal,
                  prompt: buildGenerationPrompt(
                    task.prompt,
                    task.inputReferences ?? [],
                    task.config.model,
                    task.promptDocument,
                    this.store.get(projectId).assets,
                  ),
                  onStage: async stage => {
                    await this.updateTask(projectId, task.id, { stage });
                  },
                  onIdentity: async requestId => {
                    task.providerRequestId = requestId;
                    await this.updateTask(projectId, task.id, { providerRequestId: requestId });
                  },
                  beforeSubmit: () => {
                    signal.throwIfAborted();
                    job.validateRequest?.();
                    job.paymentCheck?.check();
                  },
                });
          if (task.providerRequestId && saved.requestId !== task.providerRequestId)
            throw new Error(`${owner} 结果与原请求身份不匹配`);
          resultText = saved.text;
        } else {
          const adapter = this.localCliAdapter(task.config.model);
          if (task.kind !== 'image' && task.kind !== 'video') throw new Error(`${owner} 不支持 ${task.kind} 生成`);
          const saved =
            task.status === 'interrupted'
              ? await adapter.readResult(directory)
              : await adapter.run({
                  taskId: task.id,
                  directory,
                  assetDirectory: this.store.assetDirectory,
                  kind: task.kind,
                  config: task.config,
                  prompt: buildGenerationPrompt(
                    task.prompt,
                    task.inputReferences ?? [],
                    task.config.model,
                    task.promptDocument,
                    this.store.get(projectId).assets,
                  ),
                  references: (task.inputReferences ?? [])
                    .filter(reference => reference.text === undefined)
                    .map(reference => {
                      const asset = reference.assetId && this.store.get(projectId).assets[reference.assetId];
                      if (!asset || asset.kind !== 'image') throw new Error(`${owner} 参考图片已丢失`);
                      return { path: asset.path, role: reference.role };
                    }),
                  signal,
                  onStage: async stage => {
                    await this.updateTask(projectId, task.id, { stage });
                  },
                  onIdentity: async requestId => {
                    task.providerRequestId = requestId;
                    await this.updateTask(projectId, task.id, { providerRequestId: requestId });
                  },
                  beforeSubmit: () => {
                    signal.throwIfAborted();
                    job.validateRequest?.();
                    job.paymentCheck?.check();
                    if (
                      task.targetFingerprint !==
                      targetFingerprint(this.store.get(projectId), task.resultNodeId ?? task.nodeId)
                    )
                      throw new Error(`准备期间节点输入已变化，${owner} 生成未提交，请重新核对。`);
                  },
                });
          if (task.providerRequestId && saved.requestId !== task.providerRequestId)
            throw new Error(`${owner} 结果与原请求身份不匹配`);
          signal.throwIfAborted();
          const asset = await importAsset(saved.file, this.store.assetDirectory, 'local_cli');
          results.push(asset);
          if (asset.kind !== task.kind)
            throw new Error(`${owner} 结果不是有效的${task.kind === 'video' ? '视频' : '图片'}`);
        }
      } else if (job.client) {
        if (!job.handle) {
          if (!input) throw new Error('OpenKino 请求输入丢失；不会提交');
          await job.preparedVideo?.validateFiles(signal);
          signal.throwIfAborted();
          job.validateRequest?.();
          let submitInput = input;
          if (job.client.prepare) {
            await this.updateTask(projectId, task.id, { stage: generationStages.uploading });
            submitInput = await job.client.prepare(task.config.model, input, signal);
          }
          // Uploading references may outlive the original click or approval.
          // Recheck files, node input fingerprint, and credentials immediately before POST.
          await job.preparedVideo?.validateFiles(signal);
          signal.throwIfAborted();
          job.validateRequest?.();
          await this.updateTask(projectId, task.id, { stage: generationStages.submitting });
          signal.throwIfAborted();
          job.validateRequest?.();
          // Transport setup can yield even after the upload. Refresh the quote
          // after that last wait and validate again in the actual POST call.
          const authorize = async () => {
            if (job.paymentCheck) await job.paymentCheck.refresh();
            signal.throwIfAborted();
            job.validateRequest?.();
          };
          const beforeSend = () => {
            signal.throwIfAborted();
            job.validateRequest?.();
            job.paymentCheck?.check();
            job.submitting = true;
          };
          const transportChecks = job.client instanceof OpenkinoMediaClient;
          if (!transportChecks) await authorize();
          // Record the durable barrier in the job owner before transport
          // handoff, even if a provider does not forward optional callbacks.
          await this.ledger.seal(projectId, task);
          await this.updateTask(projectId, task.id, { jobPhase: 'submit_unknown' });
          signal.throwIfAborted();
          job.validateRequest?.();
          if (!transportChecks) beforeSend();
          // Exactly one POST, carrying task.id as Idempotency-Key. Do not auto-resubmit.
          job.handle = await job.client.submit(task.config.model, submitInput, signal, {
            idempotencyKey: task.id,
            alreadyPrepared: Boolean(job.client.prepare),
            ...(transportChecks ? { authorize, beforeSend } : {}),
          });
          job.submitting = false;
          await this.ledger.record(projectId, task, job.handle.requestId);
          if (job.handle.remoteCompleted) {
            job.remoteCompleted = true;
          }
          // Persist real platform request ID immediately for every cloud task so crashes/disconnects remain recoverable.
          await this.updateTask(projectId, task.id, {
            providerRequestId: job.handle.requestId,
            jobPhase: 'accepted',
          });
          if (!job.remoteCompleted) this.notifyWalletChanged();
          if (job.cancelRequested || job.stopRetrieval) job.controller.abort();
          signal.throwIfAborted();
        }
        if (!job.remoteCompleted) {
          const deadline = Date.now() + (this.options.maxPollMs ?? 30 * 60_000);
          const maxTransientPollErrors = this.options.maxTransientPollErrors ?? 6;
          let consecutiveTransientErrors = 0;
          for (;;) {
            if (signal.aborted) throw new Error('cancelled');
            let status: { status: 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' };
            try {
              this.checkOwner(task);
              status = await job.client.status(job.handle, signal);
              this.checkOwner(task);
              consecutiveTransientErrors = 0;
            } catch (pollError) {
              if (!isTransientPollError(pollError, signal)) throw pollError;
              consecutiveTransientErrors += 1;
              if (consecutiveTransientErrors > maxTransientPollErrors || Date.now() >= deadline) {
                throw pollError;
              }
              const baseDelay = this.options.pollIntervalMs ?? 2000;
              const backoffMs = Math.min(30_000, baseDelay * Math.min(16, 2 ** (consecutiveTransientErrors - 1)));
              await wait(backoffMs, signal);
              continue;
            }
            if (status.status === 'CANCELLED') {
              await this.recordTerminalTask(projectId, task.id, { status: 'cancelled', jobPhase: 'cancelled' });
              return;
            }
            if (status.status === 'COMPLETED') {
              job.remoteCompleted = true;
              break;
            }
            if (task.jobPhase === 'cancel_pending') {
              await this.recordTerminalTask(projectId, task.id, {
                status: 'interrupted',
                jobPhase: 'cancel_pending',
                error: 'Cancellation not yet confirmed.',
              });
              this.checkedTasks.delete(task.id);
              return;
            }
            await this.updateTask(projectId, task.id, {
              progress: status.status === 'IN_QUEUE' ? 5 : 30,
              stage: status.status === 'IN_QUEUE' ? generationStages.providerQueued : generationStages.providerRunning,
            });
            if (Date.now() >= deadline)
              throw new CloudError('等待 OpenKino 结果超时，将继续查询原任务，不会重新提交。', 'POLL_TIMEOUT');
            await wait(this.options.pollIntervalMs ?? 2000, signal);
          }
        }
        await this.updateTask(projectId, task.id, { stage: generationStages.readingResult });
        this.checkOwner(task);
        const saved = new Map<number, MediaAsset>();
        const requestId = job.handle.requestId;
        const outputs = await job.client.result(job.handle, task.kind as 'image' | 'video' | 'audio', signal, {
          savedPrimary: async index => {
            const asset = await this.ledger.asset(projectId, task, requestId, index, this.store.assetDirectory);
            this.checkOwner(task);
            if (!asset) return;
            saved.set(index, asset);
            return { url: asset.url, extension: path.extname(asset.path) };
          },
        });
        this.checkOwner(task);
        const isLastFrame = (output: (typeof outputs)[number]) =>
          task.config.provider === 'openkino' &&
          task.kind === 'video' &&
          output.kind === 'image' &&
          output.role === 'last-frame';
        const primaryOutputs = outputs.filter(output => !isLastFrame(output));
        const lastFrameOutputs = outputs.filter(output => isLastFrame(output));
        const klingParams = task.config.parameters;
        const klingSeriesEnabled =
          task.config.model === 'openkino/kling-image-4' &&
          (input?.sequential_image_generation === 'auto' || klingParams?.sequential_image_generation === 'auto');
        const rawSeriesMax =
          (input?.sequential_image_generation_options as { max_images?: number } | undefined)?.max_images ??
          (typeof klingParams?.sequential_max_images === 'number'
            ? klingParams.sequential_max_images
            : (klingParams?.sequential_image_generation_options as { max_images?: number } | undefined)?.max_images);
        const seriesMax = klingSeriesEnabled
          ? typeof rawSeriesMax === 'number' && Number.isFinite(rawSeriesMax) && rawSeriesMax >= 1
            ? rawSeriesMax
            : 9
          : undefined;
        const validOutputCount =
          seriesMax === undefined
            ? primaryOutputs.length === task.config.count
            : primaryOutputs.length >= 1 && primaryOutputs.length <= seriesMax;
        if (
          (task.kind !== 'text' &&
            task.kind !== 'audio' &&
            !(task.config.model.includes('layerize') && primaryOutputs.length >= 1 && primaryOutputs.length <= 17) &&
            !validOutputCount) ||
          (task.kind === 'audio' && (primaryOutputs.length < 1 || primaryOutputs.length > 100)) ||
          primaryOutputs.some(o => o.kind !== task.kind)
        )
          throw new Error('OpenKino 返回的媒体数量或类型不匹配；不会将不完整结果标记为成功。');
        await this.updateTask(projectId, task.id, { progress: 90, stage: generationStages.saving });
        temporary = await fs.mkdtemp(path.join(this.store.root, 'openkino-download-'));
        for (const [index, output] of primaryOutputs.entries()) {
          if (signal.aborted) throw new Error('cancelled');
          const audioMetadata = output.audioMetadata
            ? platformAudioMetadataSchema.parse(output.audioMetadata)
            : undefined;
          if (!/^\.(png|jpg|jpeg|webp|gif|avif|svg|mp4|mov|webm|mp3|wav|ogg|opus|pcm|m4a|flac)$/.test(output.extension))
            throw new Error('OpenKino 返回了不支持的媒体扩展名');
          this.checkOwner(task);
          const registered =
            saved.get(index) ??
            (await this.ledger.asset(projectId, task, job.handle.requestId, index, this.store.assetDirectory));
          if (registered) {
            if (audioMetadata) registered.audioMetadata = audioMetadata;
            results.push(registered);
            resultLabels.push(output.label);
            continue;
          }
          const file = path.join(temporary, `result-${index}${output.extension}`);
          await job.client.download(output, file, signal);
          if (signal.aborted) throw new Error('cancelled');
          let resultFile = file;
          if (task.config.inpaint) {
            const files = await inpaintFiles(this.store.get(projectId), task.config.inpaint, this.store.assetDirectory);
            resultFile = path.join(temporary, `inpaint-${index}.png`);
            await restoreInpaint(files.source, files.mask, file, resultFile, task.config.inpaint);
          }
          const asset = await importAsset(
            resultFile,
            this.store.assetDirectory,
            'openkino',
            task.config.inpaint?.sourceAssetId,
            task.jobInstance
              ? (staged, asset) => this.ledger.stage(projectId, task, job.handle!.requestId, index, staged, asset)
              : undefined,
          );
          if (audioMetadata) asset.audioMetadata = audioMetadata;
          results.push(asset);
          resultLabels.push(output.label);
          if (asset.kind !== output.kind) throw new Error('下载的媒体类型与任务不匹配');
        }
        // Save primary video even if optional last-frame fetch/import fails; record missingLastFrame for separate recovery.
        for (const [index, output] of lastFrameOutputs.entries()) {
          if (signal.aborted) throw new Error('cancelled');
          if (output.downloadError) {
            missingLastFrameError = `主视频已保存，尾帧取回失败，可按原任务单独补取（${output.downloadError}）。`;
            continue;
          }
          try {
            if (!/^\.(png|jpg|jpeg|webp|gif|avif|svg)$/.test(output.extension)) {
              throw new Error('OpenKino 返回了不支持的尾帧图片扩展名');
            }
            const file = path.join(temporary, `last-frame-${index}${output.extension}`);
            await job.client.download(output, file, signal);
            if (signal.aborted) throw new Error('cancelled');
            const asset = await importAsset(file, this.store.assetDirectory, 'openkino');
            if (asset.kind !== 'image') throw new Error('下载的尾帧不是有效图片');
            lastFrames.push(asset);
          } catch (frameError) {
            if (signal.aborted) throw frameError;
            const detail = frameError instanceof Error ? frameError.message : String(frameError);
            missingLastFrameError = `主视频已保存，尾帧取回失败，可按原任务单独补取（${detail}）。`;
          }
        }
      } else {
        const runMock = MOCK_PROVIDER_ENABLED
          ? async () => {
              for (let progress = 10; progress <= 90; progress += 20) {
                await wait(this.options.mockStepMs ?? (task.kind === 'video' ? 650 : 350), signal);
                await this.updateTask(projectId, task.id, { progress });
              }
              if (task.kind === 'text')
                resultText = [
                  '【MOCK】固定九分镜样本，仅验证编辑流程；未调用模型、未理解输入。',
                  '[分镜1] 远景：清晨的街道，人物进入画面。',
                  '[分镜2] 特写：人物看向手中的信封。',
                  '[分镜3] 中景：人物沿街向前走。',
                  '[分镜4] 过肩：街角出现另一位人物。',
                  '[分镜5] 近景：两人停下，交换目光。',
                  '[分镜6] 特写：信封被递到另一只手中。',
                  '[分镜7] 全景：两人在路口分别。',
                  '[分镜8] 中景：人物回头，轻轻挥手。',
                  '[分镜9] 远景：街道恢复平静，画面结束。',
                ].join('\n');
              else
                for (let i = 0; i < task.config.count; i++) {
                  if (signal.aborted) throw new Error('cancelled');
                  let mockFile = path.join(
                    this.fixtureDirectory,
                    task.kind === 'audio'
                      ? 'paper-boat.mp3'
                      : task.kind === 'video'
                        ? 'paper-boat.mp4'
                        : 'paper-boat.png',
                  );
                  if (task.config.inpaint) {
                    temporary ??= await fs.mkdtemp(path.join(this.store.root, 'mock-inpaint-'));
                    const files = await inpaintFiles(
                      this.store.get(projectId),
                      task.config.inpaint,
                      this.store.assetDirectory,
                    );
                    const restored = path.join(temporary, `inpaint-${i}.png`);
                    await restoreInpaint(files.source, files.mask, mockFile, restored, task.config.inpaint);
                    mockFile = restored;
                  }
                  results.push(
                    await importAsset(mockFile, this.store.assetDirectory, 'mock', task.config.inpaint?.sourceAssetId),
                  );
                }
            }
          : undefined;
        if (!runMock || task.config.provider !== 'mock') throw new Error('任务缺少可用的生成适配器');
        await runMock();
      }
      if (signal.aborted) throw new Error('cancelled');
      await this.publishResult(job, task, p => {
        const current = p.tasks.find(t => t.id === task.id)!;
        if (signal.aborted) throw new Error('cancelled');
        if (current.status === 'cancelled') return p;
        let next = p;
        const resultAssets = [...results, ...lastFrames];
        for (const asset of resultAssets)
          next = applyCommand(next, {
            type: 'add_asset',
            asset: {
              ...asset,
              ...(['image', 'video', 'audio'].includes(task.kind) ? { generationPrompt: promptSnapshot(task) } : {}),
            },
          });
        const resultNodeIds: string[] = [];
        let detachedBatchResultId: string | undefined;
        const finishTask = (writeConflict?: GenerationTask['writeConflict']) => {
          const finishedTask: GenerationTask = {
            ...current,
            ...(job.handle && !current.providerRequestId ? { providerRequestId: job.handle.requestId } : {}),
            ...(detachedBatchResultId ? { resultNodeIds: [detachedBatchResultId] } : {}),
            resultAssetIds: results.map(asset => asset.id),
            ...((task.kind === 'image' || task.kind === 'audio') &&
            results.length > 1 &&
            resultNodeIds.length === results.length
              ? { resultNodeIds }
              : {}),
            ...(resultText === undefined ? {} : { resultText }),
            ...(writeConflict ? { writeConflict } : {}),
            ...(missingLastFrameError ? { missingLastFrame: true, error: missingLastFrameError } : {}),
            status: 'succeeded',
            ...(job.client ? { jobPhase: 'completed' as const } : {}),
            ...(job.agentOrigin ? { agentDeliveryPending: true as const } : {}),
            progress: 100,
            updatedAt: new Date().toISOString(),
          };
          // The live provider phase is no longer current once the result is durable.
          delete finishedTask.stage;
          for (const frame of lastFrames) next = this.placeLastFrame(next, finishedTask, frame, job);
          if (!missingLastFrameError) {
            delete finishedTask.missingLastFrame;
            delete finishedTask.error;
          }
          return applyCommand(next, {
            type: 'set_task',
            task: finishedTask,
          });
        };
        const live = next.nodes.find(n => n.id === (task.resultNodeId ?? task.nodeId));
        if (job.historyOnly)
          return finishTask(
            this.store.permitsBackgroundWrite(task.jobWriteRevision ?? 'initial')
              ? 'VERSION_CONFLICT'
              : 'BACKGROUND_PAUSED',
          );
        if (
          job.agentOrigin !== undefined &&
          live &&
          !task.resultNodeId &&
          task.targetFingerprint !== targetFingerprint(p, live.id)
        )
          return finishTask('VERSION_CONFLICT');
        if (task.kind === 'text') {
          if (live && this.store.hasActiveTextDraft(projectId, live.id)) return finishTask('DRAFT_CONFLICT');
          if (!live || !job.textVersion || canvasNodeVersion(next, live) !== job.textVersion)
            return finishTask('VERSION_CONFLICT');
        }
        const fillMediaSlot = (node: CanvasNode, asset: MediaAsset) => {
          const patch = { assetId: asset.id, ...(task.batchSlot ? {} : imageNodeFit(node, asset)) };
          return applyCommand(next, {
            type: 'batch',
            commands: [
              { type: 'patch_node', id: node.id, patch },
              ...(task.resultNodeId ? growGeneratedOutputGroups(next, { ...node, ...patch }) : []),
            ],
          });
        };
        // A manual single-result revision changes only the displayed media.
        // The composer may already contain the user's next unsent draft.
        if (
          results.length === 1 &&
          (task.kind === 'image' || task.kind === 'video' || task.kind === 'audio') &&
          !task.batchId &&
          !job.forceVariant &&
          job.agentOrigin === undefined &&
          baseline?.assetId &&
          live &&
          !live.stackId &&
          !hasLockedAncestor(next, live) &&
          live.assetId === baseline.assetId &&
          live.parentId === baseline.parentId &&
          !next.tasks.some(
            other =>
              other.id !== task.id &&
              (other.resultNodeId ?? other.nodeId) === live.id &&
              other.createdAt >= task.createdAt,
          )
        ) {
          next = applyCommand(next, {
            type: 'patch_node',
            id: live.id,
            patch: {
              assetId: results[0].id,
              mediaVersionAssetIds: [...new Set([...(live.mediaVersionAssetIds ?? []), live.assetId, results[0].id])],
              ...imageNodeFit(live, results[0]),
            },
          });
          return finishTask();
        }
        if (
          task.kind === 'image' &&
          results.length === 1 &&
          job.agentOrigin === undefined &&
          !job.forceVariant &&
          baseline &&
          live &&
          !hasLockedAncestor(next, live) &&
          (live.prompt !== baseline.prompt ||
            !promptDocumentsEqual(live.promptDocument, baseline.promptDocument) ||
            JSON.stringify(live.config) !== JSON.stringify(baseline.config) ||
            JSON.stringify(orderedReferences(next, live.id)) !== job.referenceSignature)
        ) {
          const detached = detachedImageResult(next, live, task, results[0]);
          next = applyCommand(next, detached.command);
          detachedBatchResultId = detached.output.id;
          return finishTask();
        }
        // Keep a changed composer intact, but do not hide the first paid image
        // of a manual fan-out batch in history when only its settings changed.
        const detachBatchResult = Boolean(
          task.kind === 'image' &&
          task.batchId === task.id &&
          !task.resultNodeId &&
          job.agentOrigin === undefined &&
          baseline &&
          live &&
          !baseline.assetId &&
          !live.stackId &&
          JSON.stringify(live.config) !== JSON.stringify(baseline.config),
        );
        // A video's output and its next editable prompt are independent. Fill
        // the still-empty original slot without reverting later composer edits.
        // Never replace media, resurrect deleted nodes, or beat a newer request.
        if (
          task.kind === 'video' &&
          results.length === 1 &&
          // null means an Agent origin was lost or invalid: archive its media
          // without using the manual-generation adoption path.
          !job.forceVariant &&
          job.agentOrigin === undefined &&
          baseline &&
          live &&
          live.kind === 'video' &&
          !baseline.assetId &&
          !live.assetId &&
          !hasLockedAncestor(next, live) &&
          live.parentId === baseline.parentId &&
          !next.tasks.some(
            other =>
              other.id !== task.id &&
              (other.resultNodeId ?? other.nodeId) === live.id &&
              other.createdAt >= task.createdAt,
          )
        ) {
          next = fillMediaSlot(live, results[0]);
          return finishTask();
        }
        // A late result never clobbers an intervening user edit or replacement.
        if (
          this.canApplyAgentResult(job) &&
          baseline &&
          live &&
          !hasLockedAncestor(next, live) &&
          live.assetId === baseline.assetId &&
          (task.kind !== 'text' || live.text === baseline.text) &&
          live.parentId === baseline.parentId &&
          live.prompt === baseline.prompt &&
          promptDocumentsEqual(live.promptDocument, baseline.promptDocument) &&
          (detachBatchResult || JSON.stringify(live.config) === JSON.stringify(baseline.config)) &&
          JSON.stringify(orderedReferences(next, live.id)) === job.referenceSignature
        ) {
          if (task.kind === 'text' && resultText !== undefined) {
            // Non-empty sources already own an admitted result node. Completion
            // fills that same node; it never recreates a deleted placeholder.
            const output = { ...live, text: resultText };
            next = applyCommand(next, {
              type: 'batch',
              commands: [
                { type: 'patch_node', id: live.id, patch: { text: resultText } },
                ...(task.resultNodeId
                  ? growGeneratedOutputGroups(next, { ...output, height: textNodeHeight(output) })
                  : []),
              ],
            });
            return finishTask();
          }
          for (let index = 0; index < results.length; index++) {
            if (index === 0 && !baseline.assetId && !job.forceVariant && !detachBatchResult) {
              next = fillMediaSlot(live, results[index]);
              if (results.length > 1 && resultLabels[0]) {
                next = applyCommand(next, {
                  type: 'patch_node',
                  id: live.id,
                  patch: { title: `${generationNodeTitle(live, task.prompt, task.config)} · ${resultLabels[0]}` },
                });
              }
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
              const inputEdges: CanvasEdge[] = references.map(reference => ({
                id: randomUUID(),
                source: reference.sourceNodeId,
                target: created.id,
                role: reference.role,
                ...(reference.sourceMemberId ? { sourceMemberId: reference.sourceMemberId } : {}),
                ...(reference.sourceOutputIndex !== undefined
                  ? { sourceOutputIndex: reference.sourceOutputIndex }
                  : {}),
              }));
              const outputLabel = resultLabels[index];
              const output = {
                ...created,
                title: `${generationNodeTitle(live, task.prompt, task.config)} · ${outputLabel ?? '生成结果'}`,
                prompt: task.prompt,
                ...(task.promptDocument
                  ? {
                      promptDocument: remapPromptDocument(
                        task.promptDocument,
                        new Map(references.map(reference => [reference.sourceNodeId, reference.sourceNodeId])),
                        new Map(references.map((reference, position) => [reference.edgeId, inputEdges[position].id])),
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
                role: 'derived',
              };
              Object.assign(output, { promptResultOrigin: { assetId: results[index].id, ...promptSnapshot(output) } });
              next = applyCommand(next, {
                type: 'batch',
                commands: [
                  ...placeGeneratedOutput(next, live, output).commands,
                  {
                    type: 'connect',
                    edge,
                  },
                  ...inputEdges.map(inputEdge => ({
                    type: 'connect' as const,
                    edge: inputEdge,
                  })),
                ],
              });
              resultNodeIds.push(output.id);
              if (detachBatchResult && index === 0) detachedBatchResultId = output.id;
            }
          }
        }
        // A reserved batch slot may have become locked while its job ran.
        // Keep the downloaded asset in history and expose the failed write-back.
        return finishTask(
          task.kind === 'text' || ((job.agentOrigin !== undefined || task.batchSlot) && !resultNodeIds.length)
            ? 'VERSION_CONFLICT'
            : undefined,
        );
      });
      if (missingLastFrameError) this.checkedTasks.delete(task.id);
      try {
        this.options.onSuccess?.(projectId, task.id);
      } catch {
        /* A notification failure cannot change a saved result. */
      }
      this.emitTelemetry('generation_completed', {
        kind: task.kind,
        provider: task.config.provider,
        model: task.config.model,
        duration_ms: Math.max(0, Date.now() - job.startedAt),
        output_count: task.kind === 'text' ? (resultText ? 1 : 0) : results.length,
      });
    } catch (error) {
      if (!signal.aborted) {
        const errorCode =
          error instanceof CloudError
            ? error.code
            : error &&
                typeof error === 'object' &&
                'code' in error &&
                typeof (error as { code?: unknown }).code === 'string'
              ? (error as { code: string }).code
              : error instanceof PromptIssue
                ? 'PROMPT_ISSUE'
                : error instanceof Error && error.name
                  ? error.name
                  : 'UNKNOWN_ERROR';
        this.emitTelemetry('generation_failed', {
          kind: task.kind,
          provider: task.config.provider,
          model: task.config.model,
          error_code: errorCode,
        });
      }
      const shutdown = signal.aborted && signal.reason === 'shutdown';
      if (isLocalCliProvider(task.config.provider)) {
        await this.recordTerminalTask(projectId, task.id, {
          status: shutdown
            ? 'interrupted'
            : signal.aborted
              ? 'cancelled'
              : task.status === 'interrupted'
                ? 'interrupted'
                : 'failed',
          error: `${error instanceof Error ? error.message : hostMessage('localCli.failedFallback', { cli: localCliOf(task.config.model)?.label ?? hostMessage('localCli.localCli') })}${hostMessage('localCli.noAutoResubmit')}`,
          autoRecoveryDisabled: true,
        });
        return;
      }
      const transient =
        isTransientPollError(error, signal) ||
        (error instanceof CloudError && ['DOWNLOAD', 'POLL_TIMEOUT', 'IN_PROGRESS'].includes(error.code));
      if (job.handle && transient) this.checkedTasks.delete(task.id);
      if (job.recoverLastFrameOnly) {
        if (this.recovering.has(task.id) && (transient || signal.aborted || error instanceof CloudError)) {
          console.warn('Could not retrieve saved video last frame', task.id, error);
          return;
        }
        // Keep the already-succeeded primary video task intact; caller/onBackgroundFailure handles the error.
        throw error;
      }
      if (job.client) {
        const uploadFailed = !job.handle && !job.submitting && error instanceof CloudError && error.code === 'UPLOAD';
        const uncertain = job.submitting && (!(error instanceof CloudError) || error.submissionUncertain);
        const rawDetail = error instanceof Error ? error.message : 'OpenKino 任务失败';
        // Say whether the content was refused or OpenKino's own tooling/API failed, so nobody rewrites a prompt for a route bug.
        let explanation = labelCloudFailure(error, rawDetail);
        if (uploadFailed) {
          explanation = rawDetail;
        } else if (job.remoteCompleted && job.handle) {
          explanation = shutdown
            ? '远端已完成，待取回（应用关闭时下载中断，下次可从历史记录直接取回，不会重新生成或重复扣费）。'
            : signal.aborted
              ? '远端已完成，待取回（已停止本地下载，可从历史记录按原任务直接取回，不会重新生成或重复扣费）。'
              : `远端已完成，待取回（结果下载失败：${rawDetail}；可按原任务直接取回，不会重新生成或重复扣费）。`;
        } else if (shutdown)
          explanation = job.handle
            ? '应用已停止等待，远端任务未自动取消。可从历史记录按原任务取回，不会重新提交或重复扣费。'
            : job.submitting
              ? '应用关闭时提交结果未知，远端可能已经扣费。请核对 OpenKino 用量，不要直接重新生成。'
              : '任务在提交前被中断，未发起 OpenKino 生成请求。';
        else if (signal.aborted && job.handle)
          explanation = '本地等待已停止，远端任务可能继续并计费，可从历史记录按原任务查询取回。';
        else if (uncertain)
          explanation = `OpenKino 提交结果未知（${error instanceof CloudError ? error.code : 'NETWORK'}），远端可能已接受并计费，请核对用量，不要直接重新生成。`;
        else if (signal.aborted) explanation = '任务在提交前已取消，未发起 OpenKino 生成请求。';
        if (uncertain && !signal.aborted && error instanceof Error) explanation += `\n${error.message}`;
        const authoritativeFailure =
          !signal.aborted &&
          error instanceof CloudError &&
          (error.code === 'PROVIDER' ||
            error.code === CONTENT_REJECTED ||
            error.code === 'UPLOAD' ||
            (!job.handle && error.code === 'HTTP_422'));
        const cancelPending =
          (job.cancelRequested || task.jobPhase === 'cancel_pending') && Boolean(job.handle) && !job.remoteCompleted;
        const recoverable =
          cancelPending || (!uploadFailed && !authoritativeFailure && (Boolean(job.handle) || uncertain || shutdown));
        await this.recordTerminalTask(projectId, task.id, {
          status: recoverable ? 'interrupted' : signal.aborted ? 'cancelled' : 'failed',
          jobPhase: cancelPending
            ? 'cancel_pending'
            : recoverable
              ? job.handle
                ? 'accepted'
                : uncertain
                  ? 'submit_unknown'
                  : 'awaiting_authorization'
              : signal.aborted
                ? 'cancelled'
                : 'failed',
          ...(signal.aborted && !shutdown ? { autoRecoveryDisabled: !(cancelPending && job.client.cancel) } : {}),
          error: cancelPending
            ? 'Cancellation not yet confirmed. Check the original request.'
            : `${explanation}${job.handle ? ` 请求 ID：${job.handle.requestId}` : ''}`,
          ...(job.handle ? { providerRequestId: job.handle.requestId } : {}),
        });
        return;
      }
      await this.recordTerminalTask(projectId, task.id, {
        status: shutdown ? 'interrupted' : signal.aborted ? 'cancelled' : 'failed',
        error: shutdown
          ? '应用关闭中断了任务。不会自动重试或再次扣费。'
          : signal.aborted
            ? '用户取消了任务'
            : (error as Error).message,
      });
    } finally {
      releaseLocalCliSlot?.();
      if (task.config.provider === 'openkino') this.notifyWalletChanged();
      // A submitted slot stays where the user left it. Legacy requests retain
      // their historical stacking behavior.
      if (task.batchId && !task.batchSlot)
        await this.finishImageBatch(job, task).catch(error => console.warn('Image batch stacking failed', error));
      if (temporary) await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined);
      // Failed or cancelled partial downloads are not project assets. Remove only these owned files.
      const persisted = this.store.get(projectId).assets;
      for (const asset of [...results, ...lastFrames]) {
        if (!persisted[asset.id] && path.dirname(asset.path) === this.store.assetDirectory)
          await discardPublishedAsset(this.store.assetDirectory, asset.path).catch(() => undefined);
      }
    }
  }

  private async finishImageBatch(job: GenerationJob, task: GenerationTask): Promise<void> {
    const batchId = task.batchId;
    await this.publishResult(job, task, p => {
      if (job.historyOnly) return p;
      const batch = p.tasks.filter(t => t.batchId === batchId);
      if (batch.length < 2 || batch.some(t => !['succeeded', 'failed', 'cancelled', 'interrupted'].includes(t.status)))
        return p;
      const members = batch
        .filter(t => t.status === 'succeeded')
        .map(t =>
          p.nodes.find(
            n => n.id === (t.resultNodeIds?.[0] ?? t.resultNodeId ?? t.nodeId) && n.assetId === t.resultAssetIds[0],
          ),
        )
        .filter((n): n is CanvasNode => Boolean(n));
      let next = p;
      if (members.length >= 2 && members.every(n => !n.stackId && !n.locked)) {
        const plan = createStackCommand(
          p,
          members.map(n => n.id),
        );
        next = applyCommand(p, plan.command);
        next = applyCommand(next, {
          type: 'patch_node',
          id: plan.stackId,
          patch: {
            title: members[0].title,
            x: members[0].x,
            y: members[0].y,
            width: members[0].width,
            height: members[0].height,
            stackInline: true,
            stackOrigin: 'generated-batch',
            stackPrimaryId: members[0].id,
          },
        });
      }
      return next;
    });
  }

  /** Tasks with an in-flight native job right now; persisted status may lag after a failed write. */
  liveTaskIds(): ReadonlySet<string> {
    return new Set(this.jobs.keys());
  }

  canCancelTask(projectId: string, task: GenerationTask) {
    const job = this.jobs.get(task.id);
    return (
      !!job &&
      job.projectId === projectId &&
      job.instance === this.store.jobInstance(projectId) &&
      !job.cancelRequested &&
      !job.controller.signal.aborted &&
      (task.status === 'running' || task.status === 'queued') &&
      this.canReadTask(task)
    );
  }

  async cancel(taskId: string, projectId?: string): Promise<void> {
    const job = this.jobs.get(taskId);
    if (!job) return;
    if (projectId !== undefined && job.projectId !== projectId) throw new Error('任务属于其他画布，未取消。');
    const task = this.store.get(job.projectId).tasks.find(t => t.id === taskId);
    if (!task || job.instance !== this.store.jobInstance(job.projectId))
      throw Error('Task unavailable in this project');
    this.checkOwner(task);
    if (job.cancellation) return job.cancellation;
    job.cancelRequested = true;
    // Do not turn a POST whose acknowledgement is in flight into a false
    // pre-submit cancellation. The worker checks this flag on receipt.
    if (!job.submitting) job.controller.abort();
    job.cancellation = this.cancelOriginal(taskId, job);
    return job.cancellation;
  }

  private async cancelOriginal(taskId: string, job: GenerationJob) {
    await job.completion;
    if (!job.client?.cancel || !job.handle || job.remoteCompleted || this.shuttingDown) return;
    const { projectId, handle } = job;
    const current = () => this.store.jobInstance(projectId) === job.instance;
    if (!current()) return;
    const task = this.store.get(projectId).tasks.find(t => t.id === taskId);
    if (
      !task ||
      task.status !== 'interrupted' ||
      task.jobPhase !== 'cancel_pending' ||
      task.providerRequestId !== handle.requestId
    )
      return;
    const revision = this.paidCredentialVersion();
    const entry = await this.ledger.read(projectId, task);
    if (!entry || entry.cancelPending || !current() || !this.canReadTask(task)) return;
    await this.ledger.record(projectId, task, handle.requestId, true);
    const validate = () => {
      if (this.shuttingDown || !current() || revision !== this.paidCredentialVersion())
        throw Error('Original account or project changed');
    };
    validate();
    // The acknowledgement can be lost or race completion. Always retrieve
    // the original status, including when the cancel request throws.
    try {
      await job.client.cancel(handle, AbortSignal.timeout(15000));
    } catch {
      /* remains pending */
    }
    validate();
    await this.resume(taskId, projectId, validate);
    await this.waitForTask(taskId, projectId);
  }

  async dispose(): Promise<void> {
    this.shuttingDown = true;
    const jobs = [...this.jobs.values()];
    for (const job of jobs) job.controller.abort('shutdown');
    await Promise.allSettled(jobs.map(job => job.completion));
    await Promise.allSettled([...this.canvasVideoPlans.keys()].map(id => this.discardCanvasVideoPlan(id)));
    await this.store.flush();
  }
}
