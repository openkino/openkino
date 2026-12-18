import { basename, extname, isAbsolute, join } from 'node:path';
import { mkdtemp, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import { constants, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { createNode } from '../../../../packages/shared/domain/domain';
import { imageNodeFit } from '../../../../packages/shared/media/image-node-fit';
import { placeMediaGroup } from '../../../../packages/shared/media/media-placement';
import { outputPlacementSchema, placeCanvasOutputs } from '../../../../packages/shared/domain/canvas-output-placement';
import { canvasOutputs } from './canvas-shortcut-plans';
import type { CanvasImportRejection, Command, MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { importAsset, discardPublishedAsset, mediaKindOf } from '../media/media';
import { withoutGltfCompanions } from './model-assets';
import type { ProjectStore } from './storage';
import { stepNodeTarget } from '../../../../packages/shared/domain/canvas-step-runs';
import { canvasNodeVersion } from './canvas-node-version';
import { addMediaVersionCommand } from '../../../../packages/shared/media/media-versions';
import { platformAudioMetadataSchema } from '../../../../packages/shared/ipc/platform-audio';
import { effectiveMediaNode } from '../../../../packages/shared/media/media-slot';
import { compactAnalysisText } from '../generation/analysis-text';
import { modelAttributionSchema } from '../../../../packages/shared/models/model-metadata';
import { detectDocumentKind, extractDocumentText } from './document-text';
import sharp from 'sharp';
import { CANVAS_TEXT_MAX_BYTES, CANVAS_TEXT_MAX_LABEL } from '../../../../packages/shared/domain/canvas-text-limit';

const textExtensions = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.log',
  '.srt',
  '.vtt',
  '.xml',
  '.html',
  '.htm',
]);
const documentExtensions = new Set(['.doc', '.docx', '.pdf']);
const heicExtensions = new Set(['.heic', '.heif']);
const rejectedExtensions = new Set(['.zip', '.rar', '.exe', '.app', '.dmg', '.sh', '.bat', '.cmd', '.js', '.ts']);
const execFileAsync = promisify(execFile);
const commits = new WeakMap<ProjectStore, Promise<unknown>>();

async function commitImport<T>(store: ProjectStore, work: () => Promise<T>) {
  const result = (commits.get(store) ?? Promise.resolve()).then(work);
  commits.set(
    store,
    result.catch(() => {}),
  );
  return result;
}

export const isTextImportPath = (path: string) => textExtensions.has(extname(path).toLowerCase());
export async function classifyCanvasImportPaths(paths: string[]) {
  const accepted: string[] = [];
  const rejected: CanvasImportRejection[] = [];
  const expanded = await withoutGltfCompanions(paths);
  for (const file of expanded) {
    const extension = extname(file).toLowerCase();
    if (rejectedExtensions.has(extension)) {
      rejected.push({ name: basename(file), reason: 'unsupported' });
      continue;
    }
    if (documentExtensions.has(extension)) {
      const kind = detectDocumentKind(await readFile(file));
      if (!kind || `.${kind}` !== extension) {
        rejected.push({ name: basename(file), reason: 'documentMismatch' });
        continue;
      }
      accepted.push(file);
      continue;
    }
    if (heicExtensions.has(extension) || textExtensions.has(extension)) {
      accepted.push(file);
      continue;
    }
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg'].includes(extension)) {
      await stat(file);
      try {
        await sharp(file, { limitInputPixels: 100_000_000 }).metadata();
      } catch {
        rejected.push({ name: basename(file), reason: 'unreadable' });
        continue;
      }
      accepted.push(file);
      continue;
    }
    if (
      [
        '.mp4',
        '.mov',
        '.webm',
        '.mkv',
        '.nut',
        '.mp3',
        '.wav',
        '.m4a',
        '.ogg',
        '.flac',
        '.ttf',
        '.otf',
        '.woff',
        '.woff2',
        '.cube',
        '.glb',
        '.gltf',
      ].includes(extension)
    ) {
      accepted.push(file);
      continue;
    }
    rejected.push({ name: basename(file), reason: 'unsupported' });
  }
  return { accepted, rejected };
}
export async function readTextFile(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) throw new Error('文本路径必须是普通文件');
    const bytes = Buffer.alloc(CANVAS_TEXT_MAX_BYTES + 1);
    let size = 0;
    while (size < bytes.length) {
      const chunk = await handle.read(bytes, size, bytes.length - size, null);
      if (!chunk.bytesRead) break;
      size += chunk.bytesRead;
    }
    if (size > CANVAS_TEXT_MAX_BYTES) throw new Error(`文本文件超过 ${CANVAS_TEXT_MAX_LABEL} 限制，请拆分后导入`);
    const bom =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? 'utf-16le'
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? 'utf-16be'
          : 'utf-8';
    let text: string;
    try {
      text = new TextDecoder(bom, { fatal: true }).decode(bytes.subarray(0, size));
    } catch {
      throw new Error('无法解码文本，请保存为 UTF-8 或带 BOM 的 UTF-16 后导入');
    }
    if (text.includes('\0')) throw new Error('文件含二进制内容，不能作为文本导入');
    return text;
  } finally {
    await handle.close();
  }
}

async function sha256(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** An earlier render's media at the same relative path with the same bytes, so re-renders do not copy every image again. */
async function sameRenderSourceAsset(project: Project, name: string, file: string) {
  const ids = new Set(Object.values(project.assets).flatMap(asset => asset.renderSource?.assets?.[name] ?? []));
  if (!ids.size) return undefined;
  const digest = await sha256(file);
  for (const id of ids) if ((await sha256(project.assets[id].path)) === digest) return id;
  return undefined;
}

/** Every regular file under the render source folder: media become project assets, the rest is read as UTF-8 text. */
async function readRenderSource(root: string, importMedia: (name: string, file: string) => Promise<string>) {
  const files: Record<string, string> = {},
    assets: Record<string, string> = {};
  let bytes = 0;
  const walk = async (relative: string) => {
    for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(name);
        continue;
      }
      if (entry.name === '.DS_Store') continue;
      if (!entry.isFile()) throw new Error(`${name}: 源码目录只能包含普通文件和文件夹`);
      if (mediaKindOf(name)) {
        assets[name] = await importMedia(name, join(root, name));
        continue;
      }
      files[name] = await readTextFile(join(root, name)).catch(error => {
        throw new Error(`${name}: ${error.message}`);
      });
      bytes += Buffer.byteLength(files[name], 'utf8');
      if (bytes > 1_000_000)
        throw new Error('源码文本超过 1 MB；只传这支片子的源码和素材，不要带渲染引擎、node_modules 或渲染产物');
    }
  };
  await walk('');
  if (!Object.keys(files).length) throw new Error('源码目录里没有文本源码');
  return { files, ...(Object.keys(assets).length ? { assets } : {}) };
}

export const importFilesSchema = z
  .object({
    derivedFrom: z.array(stepNodeTarget).optional(),
    output: outputPlacementSchema.optional(),
    attribution: modelAttributionSchema
      .optional()
      .describe(
        'For .glb/.gltf models: where the file came from (source site, page url, author, license such as CC0 or CC-BY 4.0). Saved with the model asset; record it for every downloaded model.',
      ),
    versionOf: stepNodeTarget
      .optional()
      .describe(
        'Import the single image/video as the newest version of this existing node instead of creating a node; canvas_adopt_media_version can switch back to earlier versions. Not combined with derivedFrom, output or workFile.',
      ),
    renderSource: z
      .string()
      .min(1)
      .max(4096)
      .refine(p => isAbsolute(p) && !p.includes('\0'), '须使用本机绝对目录路径')
      .optional()
      .describe(
        'Local folder holding everything this single image/video was rendered from: code/data (film.json, scene code) plus the images/audio/fonts it references at their relative paths. Text files (up to 1 MB total) are saved with this version; media files become hidden project assets. canvas_stage_assets on the assetId returns the whole folder at the same relative paths. Leave out engines, node_modules and render outputs.',
      ),
    workFile: z
      .boolean()
      .optional()
      .describe(
        "true keeps the imported nodes as work files: saved in the project and readable by Agents, hidden from the user's canvas. Use for analysis, reports and other technical material.",
      ),
    operationId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/),
    paths: z
      .array(
        z
          .string()
          .min(1)
          .max(4096)
          .refine(p => isAbsolute(p) && !p.includes('\0'), '须使用本机绝对文件路径'),
      )
      .min(1)
      .describe(
        'Existing local media/text or numeric .cube color LUT files. Cube data is validated and copied into project assets, with a text card and assetId for composition.grade.lutAssetId; never executed.',
      ),
    x: z.number().finite().min(-100_000).max(100_000).default(0),
    y: z.number().finite().min(-100_000).max(100_000).default(0),
  })
  .strict();
export const importFilesDescription =
  'Import one or more existing local files onto the bound canvas, one node per file. Supports media including HEIC/HEIF images, project fonts/LUTs/models, editable text and HTML/HTM files up to ' +
  CANVAS_TEXT_MAX_LABEL +
  ', and DOC/DOCX/PDF documents after file-header validation. ZIP/RAR/executables and mismatched document headers are refused. Code-rendered video/image (Skill or your own render code): always pass renderSource so the code is kept in the project; to revise, read the node versions (renderSource lists files), canvas_stage_assets the shown assetId, edit a copy, re-render and import with versionOf so the same node gets the new version.';

async function convertHeic(file: string): Promise<{ path: string; name?: string; temporary?: string }> {
  if (!heicExtensions.has(extname(file).toLowerCase())) return { path: file };
  if (process.platform !== 'darwin') throw new Error('HEIC 导入仅支持 macOS');
  const temporary = await mkdtemp(join(tmpdir(), 'canvas-heic-'));
  const name = `${basename(file, extname(file))}.png`;
  const output = join(temporary, name);
  await execFileAsync('sips', ['-s', 'format', 'png', file, '--out', output]);
  return { path: output, name, temporary };
}

export async function importCanvasFiles(
  store: ProjectStore,
  projectId: string,
  input: z.infer<typeof importFilesSchema>,
  stableId: string,
  validateInput: (project: Project) => void,
  metadata?:
    | Partial<Pick<MediaAsset, 'name' | 'generationPrompt' | 'source' | 'audioMetadata' | 'webSource'>>
    | ((
        index: number,
      ) => Partial<Pick<MediaAsset, 'name' | 'generationPrompt' | 'source' | 'audioMetadata' | 'webSource'>>),
  textContents?: ReadonlyMap<string, string>,
  /** The folder the user pasted into; the new nodes belong to it. */
  parentId?: string,
  insert?: import('../../../../packages/shared/domain/node-placement').InsertIntent,
) {
  const validate = (project: Project) => {
    validateInput(project);
    if (input.versionOf) {
      const node = project.nodes.find(n => n.id === input.versionOf!.nodeId);
      if (!node || canvasNodeVersion(project, node) !== input.versionOf.expectedVersion)
        throw Error('目标节点版本已变化，请重新读取');
    }
    for (const target of input.derivedFrom ?? []) {
      const node = project.nodes.find(n => n.id === target.nodeId);
      if (!node || canvasNodeVersion(project, node) !== target.expectedVersion)
        throw Error('派生来源版本已变化，请重新读取');
    }
  };
  const assets: MediaAsset[] = [],
    sourceAssets: MediaAsset[] = [];
  const entries: (
    { kind: 'text'; name: string; text: string } | { kind: 'html'; name: string; text: string } | MediaAsset
  )[] = [];
  try {
    const classification = await classifyCanvasImportPaths(input.paths);
    const [rejected] = classification.rejected;
    if (rejected)
      throw new Error(`${rejected.name}: ${desktopMessage('zh-CN', `canvasImport.reason.${rejected.reason}`)}`);
    const single = Boolean(input.versionOf || input.renderSource);
    if (single && input.paths.length !== 1) throw new Error('versionOf / renderSource 只能配一个图片或视频文件');
    if (input.versionOf && (input.derivedFrom?.length || input.output || input.workFile))
      throw new Error('versionOf 不能和 derivedFrom、output、workFile 同用');
    const renderSource = input.renderSource
      ? await readRenderSource(input.renderSource, async (name, file) => {
          const reused = await sameRenderSourceAsset(store.get(projectId), name, file);
          if (reused) return reused;
          const asset = await importAsset(file, store.assetDirectory);
          sourceAssets.push(asset);
          return asset.id;
        })
      : undefined;
    validate(store.get(projectId));
    for (const file of await withoutGltfCompanions(input.paths)) {
      validate(store.get(projectId));
      if (isTextImportPath(file)) {
        const supplied = textContents?.get(file);
        if (/\.html?$/i.test(file))
          entries.push({ kind: 'html', name: basename(file), text: supplied ?? (await readTextFile(file)) });
        else
          entries.push({
            kind: 'text',
            name: basename(file),
            text:
              supplied === undefined
                ? await readTextFile(file)
                : await compactAnalysisText(file, supplied, store.assetDirectory),
          });
      } else if (documentExtensions.has(extname(file).toLowerCase())) {
        const document = await extractDocumentText(file);
        if (Buffer.byteLength(document.text, 'utf8') > CANVAS_TEXT_MAX_BYTES)
          throw new Error(`文本文件超过 ${CANVAS_TEXT_MAX_LABEL} 限制，请拆分后导入`);
        entries.push({ kind: 'text', name: basename(file), text: document.text });
      } else {
        const converted = await convertHeic(file);
        try {
          const asset = await importAsset(converted.path, store.assetDirectory);
          if (converted.name) asset.name = converted.name;
          assets.push(asset);
          if (metadata) Object.assign(asset, typeof metadata === 'function' ? metadata(entries.length) : metadata);
          if (renderSource) asset.renderSource = renderSource;
          if (asset.audioMetadata) asset.audioMetadata = platformAudioMetadataSchema.parse(asset.audioMetadata);
          const project = store.get(projectId),
            source = input.derivedFrom?.[0],
            node = source ? project.nodes.find(n => n.id === source.nodeId) : undefined;
          if (node) asset.sourceAssetId = effectiveMediaNode(project, node).assetId;
          if (asset.kind === 'model') {
            if (input.attribution) asset.model = { ...asset.model!, attribution: input.attribution };
          }
          entries.push(asset);
        } finally {
          if (converted.temporary) await rm(converted.temporary, { recursive: true, force: true });
        }
      }
    }
    if (single && !['image', 'video'].includes(entries[0]?.kind))
      throw new Error('versionOf / renderSource 只能配一个图片或视频文件');
    return await commitImport(store, async () => {
      const saved = await store.dispatchPrepared(
        current => {
          const sourceCommands: Command[] = sourceAssets.map(asset => ({ type: 'add_asset', asset }));
          if (input.versionOf)
            return {
              type: 'batch',
              commands: [
                ...sourceCommands,
                { type: 'add_asset', asset: assets[0] },
                addMediaVersionCommand(current, input.versionOf.nodeId, assets[0]),
              ],
            };
          let left = input.x;
          const nodes = placeMediaGroup(
            entries.map((asset, index) => {
              const node = createNode(
                asset.kind === 'font' || asset.kind === 'lut' || asset.kind === 'model' ? 'text' : asset.kind,
                left,
                input.y,
              );
              if (asset.kind === 'text') {
                node.text = asset.text;
                if (/\.(md|markdown)$/i.test(asset.name)) node.textFormat = 'markdown';
              } else if (asset.kind === 'html') node.html = { source: asset.text };
              else if (asset.kind === 'model') {
                node.assetId = asset.id;
                node.text = `模型素材：${asset.name}`;
              } else if (asset.kind === 'font')
                node.text = `Font asset: ${asset.id}\n${asset.name}\nUse this asset ID in browser.fonts with a font-family alias.`;
              else {
                Object.assign(node, imageNodeFit(node, asset));
                node.assetId = asset.id;
                if (asset.kind === 'lut') node.text = `颜色 LUT：${asset.name}\n已保存为项目素材，可用于合成调色。`;
                // Trusted platform metadata supplies the actual generation baseline.
                // Keep authored text aligned with it instead of showing a false edit.
                if (asset.generationPrompt) Object.assign(node, asset.generationPrompt);
              }
              // Generated platform assets retain their generation provenance; plain imported images and videos stay media-only.
              if ((asset.kind === 'image' || asset.kind === 'video') && !asset.generationPrompt)
                node.mediaOrigin = 'upload';
              node.x = left;
              node.y = input.y;
              node.id = `${stableId}-${index}`;
              node.title = asset.kind === 'model' ? asset.name.replace(/\.(glb|gltf)$/i, '') || asset.name : asset.name;
              if (input.workFile) node.workFile = true;
              left += node.width + 48;
              return node;
            }),
            insert ? [] : current.nodes,
          );
          const commands: Command[] = [
            ...sourceCommands,
            ...assets.map(asset => ({ type: 'add_asset' as const, asset })),
          ];
          commands.push(
            ...nodes.map(node => ({ type: 'create_node' as const, node: parentId ? { ...node, parentId } : node })),
          );
          // The same source may feed several inputs; provenance records it once.
          const derivedSources = [
            ...new Map((input.derivedFrom ?? []).map(source => [source.nodeId, source])).values(),
          ];
          for (const node of nodes)
            for (const [index, source] of derivedSources.entries())
              commands.push({
                type: 'connect',
                edge: { id: `${node.id}-derived-${index}`, source: source.nodeId, target: node.id, role: 'derived' },
              });
          if (insert) return { type: 'batch', commands, insert };
          const placedCommands = placeCanvasOutputs(current, commands, input.output, stableId);
          return { type: 'batch', commands: placedCommands };
        },
        projectId,
        validate,
      );
      const nodeIds = input.versionOf ? [input.versionOf.nodeId] : entries.map((_, index) => `${stableId}-${index}`);
      return {
        operationId: input.operationId,
        projectId,
        revision: saved.revision,
        status: 'completed',
        committed: true,
        undoable: true,
        outputs: canvasOutputs(saved, nodeIds),
        ...(input.output?.destination.kind === 'new_group' ? { groupId: `${stableId}-group` } : {}),
        nodeIds,
        assetIds: assets.map(a => a.id),
        files: entries.map((a, index) => ({
          index,
          name: a.name,
          kind: a.kind,
          nodeId: nodeIds[index],
          ...('text' in a
            ? { characters: a.text.length }
            : { assetId: a.id, width: a.width, height: a.height, duration: a.duration }),
        })),
      };
    });
  } catch (error) {
    // An onChange error may occur after commit: never delete recorded assets.
    const recorded = store.get(projectId).assets;
    const cleanup = await Promise.allSettled(
      [...sourceAssets, ...assets]
        .filter(a => !recorded[a.id])
        .map(a => discardPublishedAsset(store.assetDirectory, a.path)),
    );
    if (cleanup.some(r => r.status === 'rejected'))
      throw new AggregateError([error], '导入失败，部分未登记文件清理失败；请检查原操作回执');
    throw error;
  }
}
