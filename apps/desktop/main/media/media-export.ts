import { syncDirectory } from "../app/durable-fs";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";

export type MediaExportSkipReason =
  | "duplicate-source"
  | "missing-file"
  | "unsafe-file"
  | "invalid-file"
  | "unreadable-file";
export interface MediaExportSkipped {
  assetId: string;
  reason: MediaExportSkipReason;
}
export type MediaExportWarning =
  "cleanup-failed" | "directory-sync-failed" | "backup-retained";
export interface MediaExportPlan {
  readonly format: "single" | "zip";
  readonly suggestedName: string;
  readonly sourceCount: number;
  readonly totalBytes: number;
  /** Includes aliases deduplicated to the same physical source, once per asset ID. */
  readonly acceptedAssetIds: readonly string[];
  readonly skipped: readonly Readonly<MediaExportSkipped>[];
}
export interface MediaExportLocation {
  readonly path: string;
}
export interface MediaExportDirectory { readonly path: string }
export interface MediaExportDestination {
  readonly path: string;
  readonly exists: boolean;
  readonly size?: number;
  readonly dev?: string;
  readonly ino?: string;
  readonly mtimeNs?: string;
}
export interface MediaExportProgress {
  sourceBytesRead: number;
  bytesWritten: number;
  filesRead: number;
  totalFiles: number;
  totalSourceBytes: number;
  phase: "writing" | "committed";
}
export interface MediaExportResult {
  status: "exported" | "failed" | "cancelled";
  format: "single" | "zip";
  filesExported: number;
  exportedAssetIds: string[];
  bytesWritten: number;
  path?: string;
  skipped: MediaExportSkipped[];
  warnings: MediaExportWarning[];
  error?: { code: string; message: string };
}
export class MediaExportError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "MediaExportError";
  }
}
interface Identity {
  dev: string;
  ino: string;
  size: string;
  mtimeNs: string;
  ctimeNs: string;
}
interface Directory {
  requested: string;
  canonical: string;
  identity: Identity;
}
interface Source {
  asset: MediaAsset;
  file: string;
  identity: Identity;
  entryName: string;
}
interface Prepared {
  dataRoot: Directory;
  assetRoot: Directory;
  sources: Source[];
}
interface DestinationState {
  plan: MediaExportPlan;
  parent: Directory;
  file: string;
  previous?: Identity;
}
// Native capabilities, not renderer-supplied paths or serialized metadata.
const plans = new WeakMap<MediaExportPlan, Prepared>();
const locations = new WeakMap<MediaExportLocation, Directory>();
const exportDirectories = new WeakMap<MediaExportDirectory, Directory>();
const destinations = new WeakMap<MediaExportDestination, DestinationState>();
const used = new WeakSet<MediaExportDestination>();
const destinationsInFlight = new Set<string>();
const CHUNK_BYTES = 64 * 1024;
const MAX_ASSETS = 500;
const MAX_SOURCE_BYTES = 4 * 1024 ** 3;
const extensions: Record<string, MediaAsset["kind"]> = {
  ".cube": "lut",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".gif": "image",
  ".avif": "image",
  ".mp4": "video",
  ".mov": "video",
  ".webm": "video",
  ".mp3": "audio",
  ".wav": "audio",
  ".m4a": "audio",
  ".ogg": "audio",
};
const error = (code: string, message: string) =>
  new MediaExportError(code, message);
const identify = (stat: BigIntStats): Identity => ({
  dev: String(stat.dev),
  ino: String(stat.ino),
  size: String(stat.size),
  mtimeNs: String(stat.mtimeNs),
  ctimeNs: String(stat.ctimeNs),
});
const sameFile = (a: Identity, b: Identity) =>
  a.dev === b.dev && a.ino === b.ino;
const unchanged = (a: Identity, b: Identity) =>
  sameFile(a, b) &&
  a.size === b.size &&
  a.mtimeNs === b.mtimeNs &&
  a.ctimeNs === b.ctimeNs;
const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return (
    relative === "" ||
    (!relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
};
function absolute(file: string): string {
  if (
    typeof file !== "string" ||
    !path.isAbsolute(file) ||
    /[\0\r\n]/.test(file)
  )
    throw error("UNSAFE_PATH", "导出路径无效，请重新选择文件位置。");
  return path.resolve(file);
}
async function directory(requested: string): Promise<Directory> {
  requested = absolute(requested);
  const stat = await fs.lstat(requested, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw error("UNSAFE_PATH", "目录已变化或不是可用的普通目录。");
  return {
    requested,
    canonical: await fs.realpath(requested),
    identity: identify(stat),
  };
}
async function verifyDirectory(value: Directory): Promise<void> {
  const stat = await fs.lstat(value.requested, { bigint: true });
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    !sameFile(value.identity, identify(stat)) ||
    (await fs.realpath(value.requested)) !== value.canonical
  )
    throw error(
      "DIRECTORY_CHANGED",
      "导出相关目录已变化，请重新选择文件位置。",
    );
}
/** Bind the chosen parent before rendering; target bytes are confirmed later. */
export async function prepareMediaExportLocation(
  requested: string,
): Promise<MediaExportLocation> {
  requested = absolute(requested);
  const parent = await directory(path.dirname(requested));
  await verifyDirectory(parent);
  const location: MediaExportLocation = Object.freeze({ path: requested });
  locations.set(location, parent);
  return location;
}

/** Native picker-only directory capability; cannot be recreated from a JSON path. */
export async function prepareMediaExportDirectory(requested:string,store:{root:string;assetDirectory:string}):Promise<MediaExportDirectory> {
  const selected=await directory(requested),data=await directory(store.root);
  await verifyDirectory(selected);await verifyDirectory(data);
  if(inside(data.canonical,selected.canonical))throw error("PROTECTED_DESTINATION","不能将应用内部数据目录用作交付目录。");
  const capability=Object.freeze({path:selected.requested});exportDirectories.set(capability,selected);return capability;
}

export async function prepareDirectoryExportDestination(plan:MediaExportPlan,capability:MediaExportDirectory,fileName:string):Promise<MediaExportDestination> {
  const parent=exportDirectories.get(capability);
  if(!parent)throw error("INVALID_LOCATION","交付目录授权已失效，请重新选择。");
  if(typeof fileName!=="string"||!fileName||fileName.length>160||fileName!==fileName.trim()||fileName.startsWith(".")||fileName.endsWith(".")||/[<>:"/\\|?*\x00-\x1f\x7f]/.test(fileName)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(fileName)||path.basename(fileName)!==fileName)throw error("UNSAFE_PATH","只能提供普通文件名，不能包含路径或非法文件名字符。");
  const normalize=(extension:string)=>extension.toLowerCase()===".jpeg"?".jpg":extension.toLowerCase();
  if(normalize(path.extname(fileName))!==normalize(path.extname(plan.suggestedName)))throw error("INVALID_EXTENSION","文件扩展名必须与实际导出格式一致。");
  await verifyDirectory(parent);
  const requested=path.join(parent.requested,fileName),location=Object.freeze({path:requested});locations.set(location,parent);
  const ticket=await prepareMediaExportDestination(plan,requested,location);
  if(ticket.exists)throw error("DESTINATION_EXISTS","交付文件已存在，未替换。请选择新文件名，或使用原生另存为确认替换。");
  return ticket;
}
async function verifyScope(prepared: Prepared): Promise<void> {
  await verifyDirectory(prepared.dataRoot);
  await verifyDirectory(prepared.assetRoot);
}
async function ownedPath(asset: MediaAsset, scope: Prepared): Promise<string> {
  const file = absolute(asset.path);
  const root = scope.assetRoot;
  const base = inside(root.requested, file) ? root.requested : root.canonical;
  if (!inside(base, file) || file === base)
    throw error("UNSAFE_SOURCE", "素材不是应用管理的普通文件。");
  const relative = path.relative(base, file);
  let current = root.canonical;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current, { bigint: true });
    if (stat.isSymbolicLink())
      throw error("UNSAFE_SOURCE", "素材路径包含符号链接。");
  }
  if ((await fs.realpath(file)) !== current)
    throw error("UNSAFE_SOURCE", "素材路径已变化。");
  return current;
}
async function sourceStat(file: string): Promise<Identity> {
  const stat = await fs.lstat(file, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isFile())
    throw error("UNSAFE_SOURCE", "素材不是应用管理的普通文件。");
  if (stat.size <= 0n || stat.size > BigInt(MAX_SOURCE_BYTES))
    throw error("INVALID_SOURCE", "素材为空或超过 4GB 导出上限。");
  return identify(stat);
}
async function checkSignature(
  handle: FileHandle,
  extension: string,
): Promise<void> {
  const buffer = Buffer.alloc(64);
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
  const head = buffer.subarray(0, bytesRead),
    ascii = (start: number, end: number) =>
      head.subarray(start, end).toString("ascii");
  const iso = head.length >= 16 && ascii(4, 8) === "ftyp";
  const valid =
    extension === ".png"
      ? head
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
        ascii(12, 16) === "IHDR" &&
        head.length >= 33
      : [".jpg", ".jpeg"].includes(extension)
        ? head[0] === 255 && head[1] === 216 && head[2] === 255
        : extension === ".gif"
          ? /^GIF8[79]a$/.test(ascii(0, 6))
          : extension === ".webp"
            ? ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP"
            : extension === ".avif"
              ? iso && /avif|avis/.test(ascii(8, 64))
              : [".mp4", ".m4a"].includes(extension)
                ? iso
                : extension === ".mov"
                  ? ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(
                      ascii(4, 8),
                    )
                  : extension === ".webm"
                    ? head
                        .subarray(0, 4)
                        .equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
                    : extension === ".wav"
                      ? ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE"
                      : extension === ".ogg"
                        ? ascii(0, 4) === "OggS"
                        : extension === ".mp3"
                          ? ascii(0, 3) === "ID3" ||
                            (head[0] === 255 && (head[1] & 224) === 224)
                          : false;
  if (!valid) throw error("INVALID_SOURCE", "素材文件签名与声明格式不符。");
}
function safeEntryName(
  asset: MediaAsset,
  index: number,
  usedNames: Set<string>,
): string {
  const extension = path.extname(asset.path).toLowerCase();
  const basename =
    String(asset.name ?? "")
      .replace(/\\/g, "/")
      .split("/")
      .at(-1) ?? "";
  let stem = basename
    .replace(/\.[^.]*$/, "")
    .normalize("NFKC")
    .replace(
      /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
      "_",
    )
    .replace(/^[. ]+|[. ]+$/g, "");
  if (!stem) stem = `${asset.kind}-${index + 1}`;
  // Canonicalize malformed UTF-16 before collision checks, since ZIP filenames
  // are encoded as UTF-8 and different lone surrogates encode identically.
  stem = Buffer.from(stem, "utf8").toString("utf8");
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(stem)) stem = "_" + stem;
  let shortened = "";
  for (const character of stem) {
    if (Buffer.byteLength(shortened + character) > 180) break;
    shortened += character;
  }
  let name = shortened + extension,
    suffix = 1;
  while (usedNames.has(name.toLowerCase()))
    name = `${shortened} (${++suffix})${extension}`;
  usedNames.add(name.toLowerCase());
  return name;
}
function skippedReason(failure: unknown): MediaExportSkipReason {
  if (failure instanceof MediaExportError)
    return failure.code === "INVALID_SOURCE" ? "invalid-file" : "unsafe-file";
  const code = (failure as NodeJS.ErrnoException)?.code;
  return code === "ENOENT"
    ? "missing-file"
    : ["ELOOP", "ENOTDIR"].includes(code ?? "")
      ? "unsafe-file"
      : "unreadable-file";
}
/** Native-only preparation: identity deduplication, not content/hash deduplication.
 * Signatures detect obvious invalid files; this is not full media decoding. */
export async function prepareMediaExport(
  assets: readonly MediaAsset[],
  store: { root: string; assetDirectory: string },
): Promise<MediaExportPlan> {
  if (!Array.isArray(assets) || !assets.length || assets.length > MAX_ASSETS)
    throw error("INVALID_SELECTION", "请选择 1–500 个素材再导出。");
  const scope: Prepared = {
    dataRoot: await directory(store.root),
    assetRoot: await directory(store.assetDirectory),
    sources: [],
  };
  if (!inside(scope.dataRoot.canonical, scope.assetRoot.canonical))
    throw error("UNSAFE_SOURCE", "素材目录不属于当前应用数据目录。");
  const skipped: MediaExportSkipped[] = [],
    seen = new Set<string>(),
    names = new Set<string>(),
    accepted = new Set<string>();
  for (const [index, input] of assets.entries()) {
    const asset = structuredClone(input);
    try {
      if (
        !asset ||
        typeof asset.id !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(asset.id) ||
        asset.url !== `studio-media://asset/${encodeURIComponent(asset.id)}` ||
        typeof asset.path !== "string" ||
        extensions[path.extname(asset.path).toLowerCase()] !== asset.kind
      )
        throw error("UNSAFE_SOURCE", "素材不是应用管理的媒体资源。");
      await verifyScope(scope);
      const file = await ownedPath(asset, scope),
        identity = await sourceStat(file);
      const handle = await fs.open(
        file,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        if (!unchanged(identity, identify(await handle.stat({ bigint: true }))))
          throw error("SOURCE_CHANGED", "素材在读取前已变化。");
        await checkSignature(handle, path.extname(file).toLowerCase());
        if (!unchanged(identity, identify(await handle.stat({ bigint: true }))))
          throw error("SOURCE_CHANGED", "素材在读取时已变化。");
      } finally {
        await handle.close();
      }
      const key = identity.dev + ":" + identity.ino;
      accepted.add(asset.id);
      if (seen.has(key)) {
        skipped.push({ assetId: asset.id, reason: "duplicate-source" });
        continue;
      }
      seen.add(key);
      scope.sources.push({
        asset,
        file,
        identity,
        entryName: safeEntryName(asset, index, names),
      });
    } catch (failure) {
      skipped.push({
        assetId: typeof asset?.id === "string" ? asset.id : "invalid",
        reason: skippedReason(failure),
      });
    }
  }
  if (!scope.sources.length)
    throw error(
      "NO_VALID_SOURCES",
      "没有可安全导出的本地素材；文件可能已丢失或不可读取。",
    );
  const plan: MediaExportPlan = Object.freeze({
    format: scope.sources.length === 1 ? "single" : "zip",
    suggestedName:
      scope.sources.length === 1
        ? scope.sources[0].entryName
        : "Canvas-Studio-media.zip",
    sourceCount: scope.sources.length,
    totalBytes: scope.sources.reduce(
      (sum, source) => sum + Number(source.identity.size),
      0,
    ),
    acceptedAssetIds: Object.freeze([...accepted]),
    skipped: Object.freeze(skipped.map((item) => Object.freeze(item))),
  });
  plans.set(plan, scope);
  return plan;
}
function prepared(plan: MediaExportPlan): Prepared {
  const scope = plans.get(plan);
  if (!scope) throw error("INVALID_PLAN", "导出计划已失效，请重新选择素材。");
  return scope;
}
async function targetIdentity(
  file: string,
  scope: Prepared,
): Promise<Identity | undefined> {
  let stat: BigIntStats;
  try {
    stat = await fs.lstat(file, { bigint: true });
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "ENOENT") return;
    throw failure;
  }
  if (!stat.isFile() || stat.isSymbolicLink())
    throw error("UNSAFE_DESTINATION", "目标不能是目录、符号链接或特殊文件。");
  const identity = identify(stat);
  if (scope.sources.some((source) => sameFile(source.identity, identity)))
    throw error("PROTECTED_DESTINATION", "不能覆盖源素材或源素材的硬链接。");
  // Also protects unselected assets when an external hard link aliases app data.
  if (stat.nlink > 1n)
    throw error(
      "PROTECTED_DESTINATION",
      "不能覆盖具有其它硬链接的文件，请另选文件名。",
    );
  return identity;
}
/** Capture before an explicit overwrite confirmation. Tickets stay in native
 * memory and bind both parent directory identity and exact existing file bytes. */
export async function prepareMediaExportDestination(
  plan: MediaExportPlan,
  requested: string,
  location?: MediaExportLocation,
): Promise<MediaExportDestination> {
  const scope = prepared(plan);
  await verifyScope(scope);
  requested = absolute(requested);
  const parent = location === undefined
    ? await directory(path.dirname(requested))
    : locations.get(location);
  if (!parent || (location !== undefined && location.path !== requested))
    throw error("INVALID_LOCATION", "保存位置凭证已失效，请重新选择文件位置。");
  if (location !== undefined) await verifyDirectory(parent);
  const file = path.join(parent.canonical, path.basename(requested));
  if (inside(scope.dataRoot.canonical, file))
    throw error(
      "PROTECTED_DESTINATION",
      "不能导出到应用内部数据目录，请选择其它文件夹。",
    );
  const previous = await targetIdentity(file, scope);
  const ticket: MediaExportDestination = Object.freeze({
    path: requested,
    exists: Boolean(previous),
    ...(previous
      ? {
          size: Number(previous.size),
          dev: previous.dev,
          ino: previous.ino,
          mtimeNs: previous.mtimeNs,
        }
      : {}),
  });
  destinations.set(ticket, { plan, parent, file, previous });
  return ticket;
}
async function verifyDestination(
  state: DestinationState,
  scope: Prepared,
): Promise<void> {
  await verifyScope(scope);
  await verifyDirectory(state.parent);
  const current = await targetIdentity(state.file, scope);
  if (
    state.previous
      ? !current || !unchanged(state.previous, current)
      : Boolean(current)
  )
    throw error(
      "DESTINATION_CHANGED",
      "目标文件已变化，请重新选择并确认覆盖。",
    );
}
async function verifySource(source: Source, scope: Prepared): Promise<void> {
  await verifyScope(scope);
  if (
    (await ownedPath(source.asset, scope)) !== source.file ||
    !unchanged(source.identity, await sourceStat(source.file))
  )
    throw error(
      "SOURCE_CHANGED",
      "源素材已变化，本次未发布导出文件，请重新选择素材。",
    );
}
function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw error("CANCELLED", "导出已取消，原文件未修改。");
}
function normalizedError(failure: unknown): MediaExportError {
  if (failure instanceof MediaExportError) return failure;
  const code = (failure as NodeJS.ErrnoException)?.code;
  return error(
    code === "EEXIST" ? "DESTINATION_EXISTS" : "IO_FAILED",
    code === "EEXIST"
      ? "目标文件已存在，未覆盖；请重新选择并确认。"
      : "导出文件读写失败，未发布新文件，请检查磁盘或权限后重试。",
  );
}

/** Streaming, source-preserving export. Overwrite is explicit and compare-bound.
 * This guards normal races, not a hostile same-user process replacing paths in
 * the final recheck/rename syscall interval. No OS-specific zip executable. */
export async function exportMedia(
  plan: MediaExportPlan,
  requested: string,
  options: {
    destination?: MediaExportDestination;
    allowOverwrite?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: Readonly<MediaExportProgress>) => void;
    validate?: () => void;
  } = {},
): Promise<MediaExportResult> {
  const check=()=>{checkAbort(options.signal);options.validate?.();checkAbort(options.signal);};
  const warnings = new Set<MediaExportWarning>();
  const progress: MediaExportProgress = {
    sourceBytesRead: 0,
    bytesWritten: 0,
    filesRead: 0,
    totalFiles: plan.sourceCount,
    totalSourceBytes: plan.totalBytes,
    phase: "writing",
  };
  const notify = () => {
    try {
      options.onProgress?.(Object.freeze({ ...progress }));
    } catch {
      /* Non-critical observers never alter commit outcome. */
    }
  };
  let state: DestinationState | undefined,
    scope: Prepared | undefined,
    target: string | undefined;
  let temporary: { path: string; identity: Identity } | undefined;
  let backup: { path: string; identity: Identity } | undefined;
  let handle: FileHandle | undefined,
    committed = false;
  let unverifiedTemporary = false;
  let failed: MediaExportError | undefined;
  const activeStreams = new Set<Readable>(),
    completions: Promise<unknown>[] = [];
  const cleanupFile = async (file: {
    path: string;
    identity: Identity;
  }): Promise<boolean> => {
    try {
      await verifyDirectory(state!.parent);
    } catch {
      return false;
    }
    try {
      const stat = await fs.lstat(file.path, { bigint: true });
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        !sameFile(file.identity, identify(stat))
      )
        return false;
      await fs.unlink(file.path);
      return true;
    } catch (failure) {
      return (failure as NodeJS.ErrnoException).code === "ENOENT";
    }
  };
  try {
    scope = prepared(plan);
    requested = absolute(requested);
    check();
    if (options.allowOverwrite && !options.destination)
      throw error(
        "OVERWRITE_NOT_CONFIRMED",
        "覆盖已有文件需要重新选择并明确确认。",
      );
    const ticket =
      options.destination ??
      (await prepareMediaExportDestination(plan, requested));
    state = destinations.get(ticket);
    if (
      !state ||
      state.plan !== plan ||
      ticket.path !== requested ||
      used.has(ticket)
    )
      throw error(
        "INVALID_DESTINATION",
        "目标确认已失效，请重新选择保存位置。",
      );
    if (state.previous && !options.allowOverwrite)
      throw error(
        "DESTINATION_EXISTS",
        "目标文件已存在；未经明确确认不会覆盖。",
      );
    if (destinationsInFlight.has(state.file))
      throw error("EXPORT_BUSY", "此目标已有导出正在进行，请等待完成。");
    used.add(ticket);
    destinationsInFlight.add(state.file);
    target = state.file;
    await verifyDestination(state, scope);
    for (const source of scope.sources) await verifySource(source, scope);
    check();
    const temporaryPath = path.join(
      state.parent.canonical,
      `.canvas-export-${randomUUID()}.tmp`,
    );
    handle = await fs.open(temporaryPath, "wx", 0o600);
    unverifiedTemporary = true;
    temporary = {
      path: temporaryPath,
      identity: identify(await handle.stat({ bigint: true })),
    };
    unverifiedTemporary = false;
    const ownedScope = scope;
    async function* chunks(source: Source) {
      await verifySource(source, ownedScope);
      check();
      const input = await fs.open(
        source.file,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        if (
          !unchanged(
            source.identity,
            identify(await input.stat({ bigint: true })),
          )
        )
          throw error("SOURCE_CHANGED", "源素材已变化，请重新选择素材。");
        let position = 0;
        for (;;) {
          check();
          const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
          const { bytesRead } = await input.read(
            buffer,
            0,
            CHUNK_BYTES,
            position,
          );
          if (!bytesRead) break;
          position += bytesRead;
          progress.sourceBytesRead += bytesRead;
          yield buffer.subarray(0, bytesRead);
        }
        if (
          position !== Number(source.identity.size) ||
          !unchanged(
            source.identity,
            identify(await input.stat({ bigint: true })),
          )
        )
          throw error(
            "SOURCE_CHANGED",
            "源素材在导出期间变化，本次未发布文件。",
          );
        await verifySource(source, ownedScope);
        progress.filesRead++;
        notify();
      } finally {
        await input.close();
      }
    }
    const readSource = (source: Source) => {
      const stream = Readable.from(chunks(source), {
        objectMode: false,
        highWaterMark: CHUNK_BYTES,
      });
      activeStreams.add(stream);
      const completion = finished(stream, { cleanup: true })
        .catch(() => {})
        .finally(() => activeStreams.delete(stream));
      completions.push(completion);
      return stream;
    };
    const output = handle;
    const writer = new Writable({
      highWaterMark: CHUNK_BYTES,
      write(chunk: Buffer, _encoding, callback) {
        void (async () => {
          let offset = 0;
          while (offset < chunk.length) {
            check();
            const { bytesWritten } = await output.write(
              chunk,
              offset,
              chunk.length - offset,
            );
            if (!bytesWritten)
              throw error("IO_FAILED", "导出写入未完成，请检查磁盘。");
            offset += bytesWritten;
            progress.bytesWritten += bytesWritten;
            notify();
          }
        })().then(() => callback(), callback);
      },
    });
    if (plan.format === "single") {
      await pipeline(readSource(scope.sources[0]), writer, {
        signal: options.signal,
      });
    } else {
      const zip = new ZipFile(),
        zipOutput = zip.outputStream as Readable;
      zip.on("error", (failure: Error) => zipOutput.destroy(failure));
      for (const source of scope.sources) {
        zip.addReadStreamLazy(
          source.entryName,
          {
            size: Number(source.identity.size),
            mtime: new Date(
              Number(BigInt(source.identity.mtimeNs) / 1_000_000n),
            ),
            mode: 0o100600,
            compress: false,
          },
          (callback) => {
            if (zipOutput.destroyed || options.signal?.aborted) {
              callback(error("CANCELLED", "导出已取消。"), Readable.from([]));
              return;
            }
            const stream = readSource(source);
            stream.on("error", (failure) => zipOutput.destroy(failure));
            callback(null, stream);
          },
        );
      }
      const writing = pipeline(zipOutput, writer, { signal: options.signal });
      zip.end();
      await writing;
    }
    await Promise.all(completions);
    await handle.sync();
    await handle.close();
    handle = undefined;
    for (const source of scope.sources) await verifySource(source, scope);
    check();
    await verifyDestination(state, scope);
    if (state.previous) {
      const backupPath = path.join(
        state.parent.canonical,
        `.canvas-export-${randomUUID()}.bak`,
      );
      await fs.link(state.file, backupPath);
      backup = { path: backupPath, identity: state.previous };
      // Creating our backup changes nlink and ctime, but not contents/identity.
      const current = await fs.lstat(state.file, { bigint: true });
      if (
        !current.isFile() ||
        current.isSymbolicLink() ||
        !sameFile(state.previous, identify(current)) ||
        String(current.size) !== state.previous.size ||
        String(current.mtimeNs) !== state.previous.mtimeNs
      )
        throw error("DESTINATION_CHANGED", "目标文件在发布前已变化，未覆盖。");
      await verifyDirectory(state.parent);
      check();
      await fs.rename(temporary.path, state.file);
      temporary = undefined;
      committed = true;
    } else {
      check();
      await fs.link(temporary.path, state.file);
      committed = true;
    }
    try {
      await syncDirectory(state.parent.canonical);
    } catch {
      warnings.add("directory-sync-failed");
    }
    progress.phase = "committed";
    notify();
  } catch (failure) {
    if (!committed) failed = normalizedError(failure);
  } finally {
    for (const stream of activeStreams) stream.destroy();
    await Promise.all(completions);
    if (handle) {
      try {
        await handle.close();
      } catch {
        warnings.add("cleanup-failed");
      }
    }
    if (unverifiedTemporary) warnings.add("cleanup-failed");
    if (temporary && !(await cleanupFile(temporary)))
      warnings.add("cleanup-failed");
    if (backup) {
      if (committed && warnings.has("directory-sync-failed"))
        warnings.add("backup-retained");
      else if (!(await cleanupFile(backup))) warnings.add("backup-retained");
    }
    if (target) destinationsInFlight.delete(target);
  }
  if (failed) {
    const cancelled = options.signal?.aborted || failed.code === "CANCELLED";
    return {
      status: cancelled ? "cancelled" : "failed",
      format: plan.format,
      filesExported: 0,
      exportedAssetIds: [],
      bytesWritten: 0,
      skipped: plan.skipped.map((item) => ({ ...item })),
      warnings: [...warnings],
      error: {
        code: cancelled ? "CANCELLED" : failed.code,
        message: cancelled ? "导出已取消，原文件未修改。" : failed.message,
      },
    };
  }
  return {
    status: "exported",
    format: plan.format,
    path: requested,
    filesExported: plan.sourceCount,
    exportedAssetIds: [...plan.acceptedAssetIds],
    bytesWritten: progress.bytesWritten,
    skipped: plan.skipped.map((item) => ({ ...item })),
    warnings: [...warnings],
  };
}
