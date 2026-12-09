import { desktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import { LOCAL_GENERATION_RECOVERY_STAGE } from "../../../../packages/shared/models/generation-submission";
import type { DesktopLocale } from "../../../../packages/shared/ipc/desktop-language";
import { constants, lstatSync, realpathSync, promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { applyCommand, createNode } from "../../../../packages/shared/domain/domain";
import type {
  CanvasEdge,
  CanvasNode,
  Command,
  GenerationTask,
  MediaAsset,
  Project,
} from "../../../../packages/shared/ipc/types";
import {
  HISTORY_PAGE_LIMIT,
  HISTORY_SELECTION_LIMIT,
  hasUnresolvedFalRequest,
  selectionFromHistory,
  type HistoryAsset,
  type HistoryItem,
  type HistoryPage,
  type HistoryQuery,
  type HistoryRestoreRequest,
  type HistoryRestoreResult,
  type HistorySelection,
  type HistorySkipped,
  type HistorySkipReason,
} from "../../../../packages/shared/domain/history";
import { mediaURL } from "../media/media";
import { xaiHandle } from "../generation/xai";
import { recoverFalHandle } from "../generation/fal";
import { bytePlusHandle } from "../generation/byteplus";
import { ProjectStore } from "./storage";
import { remapPromptDocument } from "../../../../packages/shared/media/prompt-document";
import { placeMediaGroup } from "../../../../packages/shared/media/media-placement";

const MAX_CLOSURE = 1_000;
const MAX_APPLY_ASSETS = 5_000;
const validId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(value) &&
  !["constructor", "prototype", "__proto__"].includes(value);
const strict = (
  value: unknown,
  fields: string[],
): value is Record<string, unknown> =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
  Object.keys(value).every((key) => fields.includes(key));
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const identity = (
  selection: Pick<HistorySelection, "sourceProjectId" | "taskId" | "assetId">,
) =>
  JSON.stringify([
    selection.sourceProjectId,
    selection.taskId,
    selection.assetId ?? null,
  ]);
const canResume = (task: GenerationTask): boolean => {
  if (
    !["fal", "byteplus", "local_cli", "xai"].includes(task.config.provider) ||
    (task.kind !== "image" && task.kind !== "video" && task.kind !== "audio") ||
    task.status !== "interrupted" ||
    !task.providerRequestId
  )
    return false;
  try {
    if (task.config.provider === "local_cli") return /^[A-Za-z0-9_-]{1,256}$/.test(task.providerRequestId);
    // Pure address validation: unknown but valid fal endpoints remain resumable.
    // This never constructs a client, accesses credentials or contacts a provider.
    if (task.config.provider === "byteplus") bytePlusHandle(task.providerRequestId);
    else if (task.config.provider === "xai") { if (task.kind !== "video") return false; xaiHandle(task.providerRequestId); }
    else recoverFalHandle(task.config.model, task.providerRequestId);
    return true;
  } catch {
    return false;
  }
};
const canRetry = (project: Project, task: GenerationTask): boolean => {
  const node = project.nodes.find(item => item.id === (task.resultNodeId ?? task.nodeId));
  return ["failed", "interrupted"].includes(task.status) &&
    !hasUnresolvedFalRequest(task) &&
    !(task.config.provider === "byteplus" && task.status === "interrupted") &&
    (task.kind === "image" || task.kind === "video" || task.kind === "audio") &&
    task.config.provider !== "mock" &&
    task.inputReferences !== undefined &&
    node?.kind === task.kind && Boolean(node.config) &&
    !project.tasks.some(item => item.retryOfTaskId === task.id);
};
const statusNote = (task: GenerationTask): HistoryItem["statusNote"] => {
  const { provider } = task.config;
  if (provider === "local_cli" && task.status === "interrupted") return { code: "localInterrupted" };
  if (hasUnresolvedFalRequest(task)) return {
    code: "savedRequest",
    provider: provider === "byteplus" ? "BytePlus" : provider === "xai" ? "xAI" : provider === "vertex" ? "Google" : "fal",
  };
  if (provider === "byteplus" && task.status === "interrupted") return { code: "byteplusUnknown" };
  if (task.kind === "text" && task.status === "interrupted")
    return task.error === undefined ? { code: "textUnknown" } : { code: "diagnostic", detail: task.error };
  // Legacy Vertex tasks stay viewable; keep their billing note even though Vertex is gone.
  if (provider !== "vertex" || task.status !== "interrupted") return;
  const definitelyUnsubmitted = task.error === "Google 图片任务仍在排队，应用关闭前未发起模型请求或扣费；不会自动重新提交。" ||
    (task.error?.startsWith("Google 图片请求未提交：") && task.error.endsWith("。未发起模型请求或扣费。"));
  return { code: definitelyUnsubmitted ? "googleUnsubmitted" : "googleUnknown" };
};
const fingerprint = (
  project: Project,
  task: GenerationTask,
  assetId?: string,
) =>
  hash({
    projectId: project.id,
    taskId: task.id,
    nodeId: task.nodeId,
    kind: task.kind,
    prompt: task.prompt,
    promptDocument: task.promptDocument,
    config: {
      provider: task.config.provider,
      model: task.config.model,
      ratio: task.config.ratio,
      resolution: task.config.resolution,
      duration: task.config.duration,
      count: task.config.count,
      mode: task.config.mode,
    },
    status: task.status,
    providerRequestId: task.providerRequestId ?? null,
    referenceAssetIds: task.referenceAssetIds,
    inputReferences: task.inputReferences,
    resultAssetIds: task.resultAssetIds,
    resultText: task.resultText,
    assetId: assetId ?? null,
    asset: assetId ? (project.assets[assetId] ?? null) : null,
  });
function selections(value: unknown): HistorySelection[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > HISTORY_SELECTION_LIMIT
  )
    throw new Error("请选择 1–100 个历史结果；未发起任何生成任务");
  const seen = new Set<string>();
  return Array.from(value, (entry) => {
    if (
      !strict(entry, ["sourceProjectId", "taskId", "assetId", "fingerprint"]) ||
      !validId(entry.sourceProjectId) ||
      !validId(entry.taskId) ||
      (entry.assetId !== undefined && !validId(entry.assetId)) ||
      typeof entry.fingerprint !== "string" ||
      !/^[a-f0-9]{64}$/.test(entry.fingerprint)
    )
      throw new Error("历史选择包含无效字段，请刷新后重新选择");
    const selected = selectionFromHistory(entry as unknown as HistorySelection),
      key = identity(selected);
    if (seen.has(key)) throw new Error("历史结果不能重复选择");
    seen.add(key);
    return selected;
  });
}
function queryInput(value: HistoryQuery) {
  if (
    !strict(value, [
      "scope",
      "projectId",
      "search",
      "kind",
      "limit",
      "cursor",
    ]) ||
    !["current", "all"].includes(value.scope) ||
    !validId(value.projectId) ||
    (value.search !== undefined &&
      (typeof value.search !== "string" ||
        value.search.length > 500 ||
        value.search.includes("\0"))) ||
    (value.kind !== undefined &&
      !["all", "text", "image", "video", "audio"].includes(value.kind)) ||
    (value.limit !== undefined &&
      (!Number.isInteger(value.limit) ||
        value.limit < 1 ||
        value.limit > HISTORY_PAGE_LIMIT)) ||
    (value.cursor !== undefined &&
      (typeof value.cursor !== "string" || value.cursor.length > 1024))
  )
    throw new Error("历史查询参数无效");
  return {
    scope: value.scope,
    projectId: value.projectId,
    search: (value.search ?? "").trim().toLowerCase(),
    kind: value.kind ?? "all",
    limit: value.limit ?? 40,
    cursor: value.cursor,
  };
}
function restoreInput(value: HistoryRestoreRequest): HistoryRestoreRequest {
  if (
    !strict(value, [
      "destinationProjectId",
      "destinationRevision",
      "point",
      "selections",
    ]) ||
    !validId(value.destinationProjectId) ||
    !Number.isSafeInteger(value.destinationRevision) ||
    value.destinationRevision < 0 ||
    !strict(value.point, ["x", "y"]) ||
    ![value.point.x, value.point.y].every(
      (v) =>
        typeof v === "number" &&
        Number.isFinite(v) &&
        Math.abs(v) <= 10_000_000,
    )
  )
    throw new Error("历史恢复目标或画布位置无效");
  return {
    destinationProjectId: value.destinationProjectId,
    destinationRevision: value.destinationRevision,
    point: { x: value.point.x, y: value.point.y },
    selections: selections(value.selections),
  };
}
type Source = { project: Project; task?: GenerationTask; asset?: MediaAsset };
type FileToken = {
  asset: MediaAsset;
  file: string;
  root: string;
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
};
type Prepared = {
  selection: HistorySelection;
  source: Source;
  assets: MediaAsset[];
  files: FileToken[];
};
export interface HistoryExportResolution {
  /** Native-only values. Never return these paths to a renderer as an export request. */
  assets: MediaAsset[];
  resolved: { selection: HistorySelection; asset: MediaAsset }[];
  skipped: HistorySkipped[];
}

/** Read persisted generation history; no provider, resubmission, media decoding,
 * file copying or source-project writes are performed by this service. */
export class HistoryService {
  constructor(
    private readonly store: ProjectStore,
    private readonly readLocale: () => DesktopLocale = () => "zh-CN",
  ) {}

  /** Identity-only resolution for the existing native no-resubmit resume path. */
  async resolveResume(
    input: HistorySelection,
  ): Promise<{ sourceProjectId: string; taskId: string }> {
    const [selected] = selections([input]);
    await this.store.flush();
    return this.validateResume(selected);
  }

  /** Call directly before the native resume invocation without another await. */
  validateResume(input: HistorySelection): {
    sourceProjectId: string;
    taskId: string;
  } {
    const [selected] = selections([input]);
    let project: Project;
    try {
      project = this.store.get(selected.sourceProjectId);
    } catch {
      throw new Error("来源项目已不存在，未查询任何远端任务");
    }
    const task = project.tasks.find((item) => item.id === selected.taskId);
    if (
      !task ||
      fingerprint(project, task, selected.assetId) !== selected.fingerprint ||
      (selected.assetId !== undefined &&
        !task.resultAssetIds.includes(selected.assetId))
    )
      throw new Error("历史任务已变化，请刷新后重新选择");
    if (!canResume(task))
      throw new Error("该任务不能查询原请求恢复；未发起新的生成");
    return { sourceProjectId: project.id, taskId: task.id };
  }

  /** A paid retry is bound to the exact history card the user selected. */
  validateRetry(input: HistorySelection): {
    sourceProjectId: string;
    taskId: string;
  } {
    const [selected] = selections([input]);
    let project: Project;
    try {
      project = this.store.get(selected.sourceProjectId);
    } catch {
      throw new Error("来源项目已不存在，未提交新的付费请求");
    }
    const task = project.tasks.find(item => item.id === selected.taskId);
    if (!task ||
        fingerprint(project, task, selected.assetId) !== selected.fingerprint ||
        (selected.assetId !== undefined && !task.resultAssetIds.includes(selected.assetId)))
      throw new Error("历史任务已变化，请刷新后重新确认；未提交新的付费请求");
    if (hasUnresolvedFalRequest(task))
      throw new Error("原 fal 请求仍可查询，请先恢复原任务；未提交新的付费请求");
    if (!canRetry(project, task))
      throw new Error("该历史任务不能重试或已有重试记录；未提交新的付费请求");
    return { sourceProjectId: project.id, taskId: task.id };
  }

  private sourceReader() {
    const projects = new Map<string, Project | undefined>();
    return (selection: HistorySelection): Source | HistorySkipReason => {
      if (!projects.has(selection.sourceProjectId)) {
        try {
          projects.set(
            selection.sourceProjectId,
            this.store.get(selection.sourceProjectId),
          );
        } catch {
          projects.set(selection.sourceProjectId, undefined);
        }
      }
      const project = projects.get(selection.sourceProjectId);
      if (!project) return "missing-source";
      const task = project.tasks.find((item) => item.id === selection.taskId);
      if (!task) {
        return "missing-task";
      }
      if (
        fingerprint(project, task, selection.assetId) !== selection.fingerprint
      )
        return "stale";
      if (task.kind === "text") {
        if (selection.assetId) return "invalid-kind";
        return task.status === "succeeded" && task.resultText?.trim()
          ? { project, task }
          : "no-result";
      }
      if (!selection.assetId) return "no-result";
      if (!task.resultAssetIds.includes(selection.assetId)) return "stale";
      const asset = project.assets[selection.assetId];
      if (!asset) return "missing-asset";
      if (asset.kind !== task.kind) return "invalid-kind";
      return { project, task, asset };
    };
  }

  private closure(source: Source): MediaAsset[] | HistorySkipReason {
    const assets: MediaAsset[] = [],
      seen = new Set<string>();
    let id = source.asset?.id;
    while (id) {
      if (seen.has(id) || assets.length >= MAX_CLOSURE) return "unsafe-file";
      seen.add(id);
      const asset = source.project.assets[id];
      if (!asset || asset.id !== id) return "missing-asset";
      assets.push(asset);
      id = asset.sourceAssetId;
    }
    return assets.reverse();
  }

  private async inspectFile(
    asset: MediaAsset,
  ): Promise<FileToken | HistorySkipReason> {
    try {
      if (asset.url !== mediaURL(asset.id)) return "unsafe-file";
      const root = await fs.realpath(this.store.assetDirectory),
        file = await fs.realpath(asset.path);
      // Resolve the application's root first (macOS /var aliases /private/var),
      // then reject symbolic-link redirection inside that owned directory.
      const assetPath = path.resolve(asset.path);
      // Portable imports created by older builds may have stored the canonical
      // /private/var path while the app still opens its store through /var.
      // Accept either spelling only when it resolves to the same owned file.
      const relative = [path.resolve(this.store.assetDirectory), root]
        .map((base) => path.relative(base, assetPath))
        .find(
          (candidate) =>
            candidate &&
            !path.isAbsolute(candidate) &&
            candidate !== ".." &&
            !candidate.startsWith(".." + path.sep) &&
            file === path.resolve(root, candidate),
        );
      if (
        !relative ||
        !file.startsWith(root + path.sep)
      )
        return "unsafe-file";
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size <= 0 || stat.size > 4 * 1024 ** 3)
        return "unsafe-file";
      await fs.access(file, constants.R_OK);
      return {
        asset,
        file,
        root,
        dev: stat.dev,
        ino: stat.ino,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      };
    } catch (error) {
      return ["ENOENT", "EACCES", "EPERM"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
        ? "missing-file"
        : "unsafe-file";
    }
  }

  private sameFile(token: FileToken): HistorySkipReason | undefined {
    try {
      if (
        realpathSync(this.store.assetDirectory) !== token.root ||
        realpathSync(token.asset.path) !== token.file
      )
        return "unsafe-file";
      const stat = lstatSync(token.asset.path);
      if (
        !stat.isFile() ||
        stat.dev !== token.dev ||
        stat.ino !== token.ino ||
        stat.size !== token.size ||
        stat.mtimeMs !== token.mtimeMs
      )
        return "unsafe-file";
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT"
        ? "missing-file"
        : "unsafe-file";
    }
  }

  private async prepare(
    selected: HistorySelection[],
  ): Promise<{ prepared: Prepared[]; skipped: HistorySkipped[] }> {
    const read = this.sourceReader(),
      prepared: Prepared[] = [],
      skipped: HistorySkipped[] = [];
    const files = new Map<string, FileToken | HistorySkipReason>(),
      assetsSeen = new Set<string>();
    for (const selection of selected) {
      const source = read(selection);
      if (typeof source === "string") {
        skipped.push({ selection, reason: source });
        continue;
      }
      const assets = this.closure(source);
      if (typeof assets === "string") {
        skipped.push({ selection, reason: assets });
        continue;
      }
      if (
        assetsSeen.size + assets.filter((a) => !assetsSeen.has(a.id)).length >
        MAX_APPLY_ASSETS
      ) {
        skipped.push({ selection, reason: "unsafe-file" });
        continue;
      }
      const tokens: FileToken[] = [];
      let failed: HistorySkipReason | undefined;
      for (const asset of assets) {
        if (!files.has(asset.id))
          files.set(asset.id, await this.inspectFile(asset));
        const file = files.get(asset.id)!;
        if (typeof file === "string") {
          failed = file;
          break;
        }
        if (!isDeepStrictEqual(file.asset, asset)) {
          failed = "stale";
          break;
        }
        tokens.push(file);
      }
      if (failed) {
        skipped.push({ selection, reason: failed });
        continue;
      }
      assets.forEach((asset) => assetsSeen.add(asset.id));
      prepared.push({ selection, source, assets, files: tokens });
    }
    return { prepared, skipped };
  }

  private verifyPrepared(
    prepared: Prepared,
    read: ReturnType<HistoryService["sourceReader"]>,
  ): HistorySkipReason | undefined {
    const source = read(prepared.selection);
    if (typeof source === "string") return source;
    for (const asset of prepared.assets)
      if (!isDeepStrictEqual(asset, source.project.assets[asset.id]))
        return "stale";
    for (const token of prepared.files) {
      const reason = this.sameFile(token);
      if (reason) return reason;
    }
  }

  async query(input: HistoryQuery): Promise<HistoryPage> {
    const query = queryInput(input);
    await this.store.flush();
    // A context that no longer exists is an explicit query error, not an implicit
    // switch to whichever project happens to be active now.
    this.store.get(query.projectId);
    const projects =
      query.scope === "current"
        ? [this.store.get(query.projectId)]
        : this.store.all();
    const rows: {
      project: Project;
      task?: GenerationTask;
      taskId: string;
      createdAt: string;
      assetId?: string;
      id: string;
      fingerprint: string;
    }[] = [];
    for (const project of projects) {
      for (const task of project.tasks) {
        if (query.kind !== "all" && task.kind !== query.kind) continue;
        for (const assetId of task.resultAssetIds.length
          ? task.resultAssetIds
          : [undefined]) {
          const asset = assetId ? project.assets[assetId] : undefined;
          if (
            query.search &&
            ![
              task.prompt,
              task.resultText ?? "",
              task.config.model,
              project.name,
              asset?.name ?? "",
              task.id,
            ].some((value) => value.toLowerCase().includes(query.search))
          )
            continue;
          rows.push({
            project,
            task,
            taskId: task.id,
            createdAt: task.createdAt,
            assetId,
            id: identity({
              sourceProjectId: project.id,
              taskId: task.id,
              assetId,
            }),
            fingerprint: fingerprint(project, task, assetId),
          });
        }
      }
      if (query.kind === "all" || query.kind === "image") {
        const taskAssets = new Set(project.tasks.flatMap(task => task.resultAssetIds));
      }
    }
    rows.sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    const queryKey = hash({
      scope: query.scope,
      projectId: query.projectId,
      search: query.search,
      kind: query.kind,
      limit: query.limit,
    });
    const version = hash(
      rows.map((row) => [row.id, row.fingerprint, row.project.name]),
    );
    let offset = 0;
    if (query.cursor !== undefined) {
      let cursor: unknown;
      try {
        cursor = JSON.parse(
          Buffer.from(query.cursor, "base64url").toString("utf8"),
        );
      } catch {
        throw new Error("历史分页游标无效，请从第一页重新查询");
      }
      if (
        !strict(cursor, ["query", "version", "offset"]) ||
        cursor.query !== queryKey ||
        cursor.version !== version ||
        !Number.isSafeInteger(cursor.offset) ||
        (cursor.offset as number) < 0 ||
        (cursor.offset as number) > rows.length
      )
        throw new Error("历史记录或筛选条件已变化，请从第一页重新查询");
      offset = cursor.offset as number;
    }
    const page = rows.slice(offset, offset + query.limit),
      chosen = page.map((row) => ({
        sourceProjectId: row.project.id,
        taskId: row.taskId,
        ...(row.assetId === undefined ? {} : { assetId: row.assetId }),
        fingerprint: row.fingerprint,
      }));
    const checked = await this.prepare(chosen),
      reasons = new Map(
        checked.skipped.map((entry) => [
          identity(entry.selection),
          entry.reason,
        ]),
      );
    const available = new Set(
      checked.prepared.map((entry) => identity(entry.selection)),
    );
    const items: HistoryItem[] = page.map(
      ({ project, task, taskId, assetId, id, fingerprint }) => {
        const source = assetId ? project.assets[assetId] : undefined;
        let asset: HistoryAsset | undefined;
        if (source && available.has(id)) {
          const { id, name, kind, url, width, height, duration } = source;
          asset = {
            id,
            name,
            kind,
            url,
            ...(width === undefined ? {} : { width }),
            ...(height === undefined ? {} : { height }),
            ...(duration === undefined ? {} : { duration }),
          };
        }
        if (!task) throw new Error("历史任务不存在");
        const note = statusNote(task);
        return {
          id,
          sourceProjectId: project.id,
          sourceProjectName: project.name,
          taskId: task.id,
          nodeId: task.nodeId,
          sourceNodeId: task.nodeId,
          ...(assetId === undefined ? {} : { assetId }),
          fingerprint,
          kind: task.kind,
          ...(source ? { title: source.name } : {}),
          prompt: task.prompt,
          ...(task.promptDocument
            ? { promptDocument: structuredClone(task.promptDocument) }
            : {}),
          ...(task.inputReferences
            ? { inputReferences: structuredClone(task.inputReferences) }
            : {}),
          config: structuredClone(task.config),
          status: task.status,
          ...(task.status === "running" && task.stage === LOCAL_GENERATION_RECOVERY_STAGE ? { recoveringLocalResult: true as const } : {}),
          ...(note ? { statusNote: note } : {}),
          progress: task.progress,
          createdAt: task.createdAt,
          updatedAt: task.updatedAt,
          ...(asset ? { asset } : {}),
          ...(task.resultText === undefined
            ? {}
            : { resultText: task.resultText }),
          recoverable: available.has(id),
          ...(reasons.has(id) ? { reason: reasons.get(id)! } : {}),
          canResume: canResume(task),
          canRetry: canRetry(project, task),
        };
      },
    );
    return {
      items,
      total: rows.length,
      ...(offset + page.length < rows.length
        ? {
            nextCursor: Buffer.from(
              JSON.stringify({
                query: queryKey,
                version,
                offset: offset + page.length,
              }),
            ).toString("base64url"),
          }
        : {}),
    };
  }

  async restore(input: HistoryRestoreRequest, validate: (project: Project) => void = () => {}): Promise<HistoryRestoreResult> {
    const request = restoreInput(input);
    await this.store.flush();
    const requireDestination = () => {
      if (this.store.currentId !== request.destinationProjectId)
        throw new Error("画布已切换；未恢复任何历史结果");
      const current = this.store.get(request.destinationProjectId);
      validate(current);
      if (current.revision !== request.destinationRevision)
        throw new Error("目标画布已变更，请重新检查后恢复历史结果");
      return current;
    };
    requireDestination();
    const checked = await this.prepare(request.selections),
      skipped = [...checked.skipped];
    const appliedSelections: HistorySelection[] = [],
      nodes: CanvasNode[] = [],
      warnings: NonNullable<HistoryRestoreResult["warnings"]> = [];
    const project = await this.store.updateDocument(
      request.destinationProjectId,
      (current) => {
        requireDestination();
        const read = this.sourceReader(),
          accepted: Prepared[] = [];
        for (const entry of checked.prepared) {
          const reason = this.verifyPrepared(entry, read);
          if (reason) skipped.push({ selection: entry.selection, reason });
          else accepted.push(entry);
        }
        if (!accepted.length) return current;
        const assets = new Map<string, MediaAsset>(),
          inputEdges: CanvasEdge[] = [];
        for (const entry of accepted) {
          entry.assets.forEach((asset) => assets.set(asset.id, asset));
          if (!entry.source.task) {
            const asset = entry.source.asset!;
            const node = createNode("image");
            node.title = asset.name; node.assetId = asset.id; node.mediaOrigin = "upload";
            delete node.config; // No executable native provider config exists for this saved output.
            if (asset.width && asset.height) node.height = Math.max(1, Math.min(512, node.width * asset.height / asset.width));
            nodes.push(node); appliedSelections.push(entry.selection);
            continue;
          }
          const node = createNode(entry.source.task.kind);
          if (entry.source.task.kind === "text") {
            node.title = desktopMessage(this.readLocale(), "history.textResultTitle");
            node.text = entry.source.task.resultText!;
          } else {
            node.title = entry.source.asset!.name;
            node.assetId = entry.source.asset!.id;
          }
          node.prompt = entry.source.task.prompt;
          const edgeMap = new Map<string, string>(),
            nodeMap = new Map<string, string>();
          if (entry.source.task.kind === "text") {
            const references = entry.source.task.inputReferences;
            for (const reference of references ?? []) {
              const input =
                entry.source.project.id === current.id
                  ? current.nodes.find(
                      (source) => source.id === reference.sourceNodeId,
                    )
                  : undefined;
              const matches =
                input &&
                (reference.text !== undefined
                  ? input.kind === "text" &&
                    (input.text ?? "") === reference.text
                  : reference.assetId !== undefined &&
                    input.assetId === reference.assetId);
              if (!matches) continue;
              const edge: CanvasEdge = {
                id: `edge-${crypto.randomUUID()}`,
                source: input.id,
                target: node.id,
                role: reference.role,
              };
              inputEdges.push(edge);
              edgeMap.set(reference.edgeId, edge.id);
              nodeMap.set(input.id, input.id);
            }
            if (!references || edgeMap.size !== references.length)
              warnings.push("referencesChanged");
          }
          if (entry.source.task.promptDocument)
            node.promptDocument = remapPromptDocument(
              entry.source.task.promptDocument,
              nodeMap,
              edgeMap,
            );
          node.config = structuredClone(entry.source.task.config);
          const asset = entry.source.asset;
          if (asset?.width && asset.height)
            node.height = Math.max(
              1,
              Math.min(512, (node.width * asset.height) / asset.width),
            );
          nodes.push(node);
          appliedSelections.push(entry.selection);
        }
        const columns = Math.min(3, nodes.length),
          rows = Math.ceil(nodes.length / columns);
        const cellWidth = Math.max(...nodes.map((node) => node.width)) + 40,
          cellHeight = Math.max(...nodes.map((node) => node.height)) + 70;
        const totalWidth = columns * cellWidth - 40,
          totalHeight = rows * cellHeight - 70;
        nodes.forEach((node, index) => {
          node.x =
            request.point.x - totalWidth / 2 + (index % columns) * cellWidth;
          node.y =
            request.point.y -
            totalHeight / 2 +
            Math.floor(index / columns) * cellHeight;
        });
        const placedNodes = placeMediaGroup(nodes, current.nodes);
        const commands: Command[] = [...assets.values()].map((asset) => ({
          type: "add_asset",
          asset,
        }));
        commands.push(
          ...placedNodes.map((node): Command => ({ type: "create_node", node })),
          ...inputEdges.map((edge): Command => ({ type: "connect", edge })),
        );
        return applyCommand(current, { type: "batch", commands });
      },
    );
    return {
      project,
      nodeIds: nodes.map((node) => node.id),
      appliedSelections,
      skipped,
      ...(warnings.length ? { warnings: [...new Set(warnings)] } : {}),
    };
  }

  async resolveExportAssets(
    input: HistorySelection[],
  ): Promise<HistoryExportResolution> {
    const selected = selections(input);
    await this.store.flush();
    const checked = await this.prepare(selected),
      read = this.sourceReader(),
      skipped = [...checked.skipped];
    const assets = new Map<string, MediaAsset>(),
      resolved: HistoryExportResolution["resolved"] = [];
    for (const entry of checked.prepared) {
      const reason = this.verifyPrepared(entry, read);
      if (reason) {
        skipped.push({ selection: entry.selection, reason });
        continue;
      }
      if (entry.source.task?.kind === "text")
        throw new Error("文本历史结果不能作为媒体下载；请恢复到画布查看正文");
      const asset = structuredClone(entry.source.asset!);
      assets.set(asset.id, asset);
      resolved.push({ selection: entry.selection, asset });
    }
    return { assets: [...assets.values()], resolved, skipped };
  }
}
