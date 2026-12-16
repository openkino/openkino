import { syncDirectory } from '../app/durable-fs';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertProject, stripRetiredDirectorData } from '../../../../packages/shared/domain/domain';
import type { CanvasNode, MediaAsset, Project, GenerationConfig } from '../../../../packages/shared/ipc/types';
import {
  completeAssetPublications,
  discardPublishedAsset,
  importAsset,
  localMediaDemuxers,
  prepareAssetPublication,
  runMedia,
} from '../media/media';
import { remapComposition } from '../../../../packages/shared/media/composition/document';
import { parseCube } from '../generation/composition-pixels';
import { type ProjectStore, readProject, atomicWrite } from './storage';
import { fontMimeTypes, fontDataUrl } from '../media/font-assets';
import { analysisReference, readAnalysisText } from '../generation/analysis-text';

const analysisNodes = (project: Project) => [
  ...project.nodes,
  ...(project.trash?.flatMap(entry => entry.nodes) ?? []),
  ...project.templates.flatMap(entry => entry.nodes),
];

export interface PortableProjectControl {
  signal?: AbortSignal;
  validate?: () => void;
}
const checkTransfer = (control?: PortableProjectControl) => {
  control?.signal?.throwIfAborted();
  control?.validate?.();
  control?.signal?.throwIfAborted();
};

const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);

async function portableSources(source: Project, parent: string) {
  const sources = [];
  for (const asset of Object.values(source.assets)) {
    const relative = asset.path.replaceAll('\\', '/');
    if (
      path.isAbsolute(relative) ||
      path.win32.isAbsolute(asset.path) ||
      /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(relative) ||
      relative.includes('\0')
    )
      throw new Error('请选择通过本应用导出的便携项目；不接受任意绝对路径或网络地址');
    if (relative.split('/').includes('..')) throw new Error('项目资源路径越界');
    const file = await fs.realpath(path.resolve(parent, relative));
    if (!file.startsWith(parent + path.sep)) throw new Error('项目资源路径越界');
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size <= 0 || stat.size > 4 * 1024 ** 3)
      throw new Error('项目媒体为空、不是普通文件或超过 4 GiB');
    sources.push({ asset, file, stat });
  }
  return sources;
}

/** Read a stable, already-resolved package file, not a path that may be replaced by a symlink. */
async function copyStableSource(
  source: Pick<Awaited<ReturnType<typeof portableSources>>[number], 'file' | 'stat'>,
  destination: string,
  control?: PortableProjectControl,
) {
  checkTransfer(control);
  const input = await fs.open(source.file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await input.stat();
    if (
      !before.isFile() ||
      before.dev !== source.stat.dev ||
      before.ino !== source.stat.ino ||
      before.size !== source.stat.size ||
      before.mtimeMs !== source.stat.mtimeMs
    )
      throw new Error('项目源文件在导入期间发生变化');
    const output = await fs.open(destination, 'wx', 0o600);
    try {
      const buffer = Buffer.alloc(Math.min(1024 ** 2, before.size));
      let position = 0;
      while (position < before.size) {
        checkTransfer(control);
        const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, before.size - position), position);
        if (!bytesRead) throw new Error('项目源文件在导入期间被截断');
        await output.writeFile(buffer.subarray(0, bytesRead));
        position += bytesRead;
      }
      const after = await input.stat();
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs)
        throw new Error('项目源文件在导入期间发生变化');
      await output.sync();
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
}

/** Publish the JSON last, referring to a fresh immutable asset folder. A failed
 * overwrite must leave the previous portable project and its media usable. */
export async function exportPortableProject(
  project: Project,
  assetDirectory: string,
  selectedFile: string,
  control?: PortableProjectControl,
) {
  checkTransfer(control);
  assertProject(project);
  const root = await fs.realpath(assetDirectory),
    parent = await fs.realpath(path.dirname(selectedFile));
  const target = path.join(parent, path.basename(selectedFile));
  if (path.extname(target).toLowerCase() !== '.json') throw new Error('项目导出须使用 .json 文件');
  if (target === root || target.startsWith(root + path.sep)) throw new Error('不能导出到应用管理的素材目录');
  const parentIdentity = await fs.stat(parent);
  const previous = await fs.lstat(target).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (previous && (!previous.isFile() || previous.isSymbolicLink()))
    throw new Error('项目导出目标必须是普通文件，不能是符号链接');
  const folder = await fs.mkdtemp(path.join(parent, `${path.basename(target, '.json')}.assets-`));
  await fs.chmod(folder, 0o700);
  let committed = false;
  try {
    const exported = structuredClone(project);
    let bytesWritten = 0;
    const copiedAnalysis = new Set<string>();
    for (const node of analysisNodes(exported)) {
      const ref = analysisReference(node.text);
      if (!ref) continue;
      checkTransfer(control);
      const text = (await readAnalysisText(node, root))!,
        filename = `${ref.sha256}.analysis.json`;
      if (!copiedAnalysis.has(filename)) {
        const handle = await fs.open(path.join(folder, filename), 'wx', 0o600);
        try {
          await handle.writeFile(text);
          await handle.sync();
        } finally {
          await handle.close();
        }
        copiedAnalysis.add(filename);
        bytesWritten += ref.bytes;
      }
      node.text = JSON.stringify({ ...ref, file: path.posix.join(path.basename(folder), filename) }, null, 2);
    }
    for (const [index, asset] of Object.values(exported.assets).entries()) {
      checkTransfer(control);
      const file = await fs.realpath(asset.path),
        stat = await fs.stat(file);
      if (path.dirname(file) !== root || !stat.isFile() || stat.size <= 0 || stat.size > 4 * 1024 ** 3)
        throw new Error('项目素材丢失、越界或大小无效，未替换导出项目');
      const extension = path.extname(file).toLowerCase();
      await verifyLocalFormat(file);
      const filename = `${index}-${randomUUID()}${extension}`;
      await copyStableSource({ file, stat }, path.join(folder, filename), control);
      bytesWritten += stat.size;
      asset.path = path.posix.join(path.basename(folder), filename);
      asset.url = `studio-media://asset/${asset.id}`;
    }
    await syncDirectory(folder);
    checkTransfer(control);
    const currentParent = await fs.stat(parent),
      current = await fs.lstat(target).catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
    if (
      (await fs.realpath(path.dirname(selectedFile))) !== parent ||
      currentParent.dev !== parentIdentity.dev ||
      currentParent.ino !== parentIdentity.ino ||
      Boolean(current) !== Boolean(previous) ||
      (previous &&
        current &&
        ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some(
          key => current[key as keyof typeof current] !== previous[key as keyof typeof previous],
        ))
    )
      throw new Error('导出目标在保存期间发生变化，未覆盖新文件');
    // No abort/validation checks after this point: rename is the commit boundary.
    const receipt = await atomicWrite(target, exported);
    committed = true;
    return {
      status: 'exported' as const,
      path: target,
      assetFolder: folder,
      projectId: project.id,
      sourceRevision: project.revision,
      nodeCount: project.nodes.length,
      assetCount: Object.keys(project.assets).length,
      bytesWritten: bytesWritten + Buffer.byteLength(JSON.stringify(exported, null, 2)),
      ...(receipt.durabilityWarning ? { warning: receipt.durabilityWarning } : {}),
    };
  } finally {
    if (!committed) await fs.rm(folder, { recursive: true, force: true });
  }
}

async function verifyLocalFormat(file: string): Promise<void> {
  if (fontMimeTypes[path.extname(file).toLowerCase()]) {
    await fontDataUrl(file);
    return;
  }
  if (path.extname(file).toLowerCase() === '.cube') {
    parseCube(await fs.readFile(file, 'utf8'));
    return;
  }
  if (imageExtensions.has(path.extname(file).toLowerCase())) {
    const handle = await fs.open(file, 'r');
    try {
      const header = Buffer.alloc(32);
      await handle.read(header, 0, header.length, 0);
      const raster =
        header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
        (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) ||
        /^GIF8[79]a$/.test(header.subarray(0, 6).toString('ascii')) ||
        (header.subarray(0, 4).toString('ascii') === 'RIFF' && header.subarray(8, 12).toString('ascii') === 'WEBP') ||
        (header.subarray(4, 8).toString('ascii') === 'ftyp' &&
          /avif|avis/.test(header.subarray(8, 32).toString('ascii')));
      if (!raster) throw new Error('便携图片必须是受支持的本地栅格文件，不能是外部资源文档');
    } finally {
      await handle.close();
    }
    return;
  }
  // Verify the frozen staged bytes with strict demuxer/protocol limits before the
  // generic importer probes them. A disguised HLS/concat document cannot fetch URLs.
  await runMedia('ffprobe', [
    '-v',
    'error',
    '-protocol_whitelist',
    'file',
    '-format_whitelist',
    localMediaDemuxers,
    '-show_entries',
    'format=format_name',
    '-of',
    'json',
    file,
  ]);
}

function remapProject(source: Project, assets: Record<string, MediaAsset>, ids: Map<string, string>): Project {
  // Full portable imports retain node and edge identities. Prompt documents
  // bind only those identities (no asset IDs); keep their authored bytes while
  // the immutable inputReferences below remap the actual snapshot assets.
  const mapped = (id: string) => {
    const next = ids.get(id);
    if (!next) throw new Error('项目中存在没有导入映射的素材引用');
    return next;
  };
  const node = (old: CanvasNode): CanvasNode => ({
    ...old,
    ...(old.productionPlan
      ? {
          productionPlan: {
            ...old.productionPlan,
            shots: old.productionPlan.shots.map(shot => ({
              ...shot,
              sources: shot.sources.map(source => ({ ...source, assetId: mapped(source.assetId) })),
            })),
            ...(old.productionPlan.reviews
              ? {
                  reviews: old.productionPlan.reviews.map(event => ({
                    ...event,
                    input: {
                      ...event.input,
                      evidence: event.input.evidence.map(row => ({
                        ...row,
                        assetId: ids.get(row.assetId) ?? row.assetId,
                      })),
                    },
                  })),
                }
              : {}),
          },
        }
      : {}),
    ...(old.html?.assets
      ? {
          html: {
            ...old.html,
            assets: Object.fromEntries(Object.entries(old.html.assets).map(([alias, id]) => [alias, mapped(id)])),
          },
        }
      : {}),
    ...(old.composition ? { composition: remapComposition(old.composition, mapped) } : {}),
    ...(old.assetId === undefined ? {} : { assetId: mapped(old.assetId) }),
    ...(old.promptEditOrigin
      ? {
          promptEditOrigin: {
            ...old.promptEditOrigin,
            assetId: ids.get(old.promptEditOrigin.assetId) ?? old.promptEditOrigin.assetId,
          },
        }
      : {}),
    ...(old.promptResultOrigin
      ? {
          promptResultOrigin: {
            ...old.promptResultOrigin,
            assetId: ids.get(old.promptResultOrigin.assetId) ?? old.promptResultOrigin.assetId,
          },
        }
      : {}),
    ...(old.mediaVersionAssetIds ? { mediaVersionAssetIds: old.mediaVersionAssetIds.map(mapped) } : {}),
    ...(old.editOutput
      ? {
          editOutput: {
            ...old.editOutput,
            exports: old.editOutput.exports.map(receipt => ({ ...receipt, assetId: mapped(receipt.assetId) })),
          },
        }
      : {}),
    ...(old.edit?.coverAssetId ? { edit: { ...old.edit, coverAssetId: mapped(old.edit.coverAssetId) } } : {}),
    ...(old.config ? { config: config(old.config) } : {}),
  });

  function config(old: GenerationConfig): GenerationConfig {
    return {
      ...old,
      ...(old.inpaint
        ? {
            inpaint: {
              ...old.inpaint,
              sourceAssetId: mapped(old.inpaint.sourceAssetId),
              maskAssetId: mapped(old.inpaint.maskAssetId),
            },
          }
        : {}),
    };
  }

  for (const old of Object.values(source.assets)) {
    if (old.generationPrompt) assets[mapped(old.id)].generationPrompt = structuredClone(old.generationPrompt);
    if (old.renderSource)
      assets[mapped(old.id)].renderSource = {
        files: structuredClone(old.renderSource.files),
        ...(old.renderSource.assets
          ? {
              assets: Object.fromEntries(
                Object.entries(old.renderSource.assets).map(([name, id]) => [name, mapped(id)]),
              ),
            }
          : {}),
      };
    if (old.sourceAssetId) assets[mapped(old.id)].sourceAssetId = mapped(old.sourceAssetId);
    if (old.doodleLayer)
      assets[mapped(old.id)].doodleLayer = {
        ...structuredClone(old.doodleLayer),
        baseAssetId: mapped(old.doodleLayer.baseAssetId),
      };
    if (old.cutoutLayer)
      assets[mapped(old.id)].cutoutLayer = {
        ...structuredClone(old.cutoutLayer),
        baseAssetId: mapped(old.cutoutLayer.baseAssetId),
        maskAssetId: mapped(old.cutoutLayer.maskAssetId),
      };
    if (old.imageEnhancement) assets[mapped(old.id)].imageEnhancement = structuredClone(old.imageEnhancement);
  }
  return {
    ...source,
    assets,
    nodes: source.nodes.map(node),
    ...(source.trash ? { trash: source.trash.map(entry => ({ ...entry, nodes: entry.nodes.map(node) })) } : {}),
    library: source.library.map(mapped),
    ...(source.libraryEntries === undefined
      ? {}
      : {
          libraryEntries: source.libraryEntries.map(entry => ({
            ...entry,
            assetId: mapped(entry.assetId),
          })),
        }),
    elements: source.elements.map(element => ({
      ...element,
      assetIds: element.assetIds.map(mapped),
      ...(element.references === undefined
        ? {}
        : {
            references: element.references.map(reference =>
              reference.kind === 'media' ? { ...reference, assetId: mapped(reference.assetId) } : reference,
            ),
          }),
    })),
    tasks: source.tasks.map(task => ({
      ...task,
      status: task.status === 'running' || task.status === 'queued' ? 'interrupted' : task.status,
      referenceAssetIds: task.referenceAssetIds.map(mapped),
      config: config(task.config),
      ...(task.inputReferences === undefined
        ? {}
        : {
            inputReferences: task.inputReferences.map(reference => ({
              ...reference,
              ...(reference.assetId === undefined ? {} : { assetId: mapped(reference.assetId) }),
            })),
          }),
      resultAssetIds: task.resultAssetIds.map(mapped),
    })),
    templates: source.templates.map(template => ({
      ...template,
      nodes: template.nodes.map(node),
    })),
  };
}

/** Uncertain project registration must retain media; never break a project after its commit point. */
async function removeUnregistered(store: ProjectStore, assets: MediaAsset[], root: string): Promise<void> {
  const known = store.all();
  try {
    for (const filename of await fs.readdir(path.join(store.root, 'projects'))) {
      if (!filename.endsWith('.json') && !filename.endsWith('.json.bak')) continue;
      let recovered = false;
      const project = await readProject(path.join(store.root, 'projects', filename), () => {
        recovered = true;
      });
      if (recovered) return;
      known.push(project);
    }
  } catch {
    return;
  }
  const registered = new Set(known.flatMap(project => Object.keys(project.assets)));
  for (const asset of assets) {
    if (
      registered.has(asset.id) ||
      path.dirname(asset.path) !== root ||
      !path.basename(asset.path).startsWith(asset.id + '.')
    )
      continue;
    await discardPublishedAsset(root, asset.path);
  }
}

/** Installs independent media IDs and a fresh project identity, preserving catalog record IDs. */
export async function installPortableProject(
  file: string,
  store: ProjectStore,
  control?: PortableProjectControl & { activate?: boolean },
): Promise<Project> {
  checkTransfer(control);
  const source = await readProject(file);
  const parent = await fs.realpath(path.dirname(file));
  const sources = await portableSources(source, parent);
  // Keep the store's own path spelling in project JSON. On macOS the realpath
  // of /var is /private/var; mixing those aliases makes old history reject an
  // otherwise valid imported result after restart.
  const root = path.resolve(store.assetDirectory);
  await fs.realpath(root);
  const stage = await fs.mkdtemp(path.join(root, '.portable-import-'));
  const published: MediaAsset[] = [];
  const publishedAnalysis: string[] = [];
  let installed = false;
  try {
    await fs.chmod(stage, 0o700);
    const prepared: MediaAsset[] = [];
    const ids = new Map<string, string>();
    for (const [index, current] of sources.entries()) {
      checkTransfer(control);
      const input = path.join(stage, `source-${index}${path.extname(current.file).toLowerCase()}`);
      await copyStableSource(current, input, control);
      await verifyLocalFormat(input);
      const imported = await importAsset(input, path.join(stage, 'prepared'), current.asset.source);
      if (imported.kind !== current.asset.kind) throw new Error('项目素材声明类型与实际文件格式不一致');
      ids.set(current.asset.id, imported.id);
      prepared.push({
        ...imported,
        name: current.asset.name,
        createdAt: current.asset.createdAt,
      });
    }
    const assets = Object.fromEntries(
      prepared.map(asset => [asset.id, { ...asset, path: path.join(root, path.basename(asset.path)) }]),
    );
    const candidate = remapProject(source, assets, ids);
    const copiedAnalysis = new Map<string, string>();
    for (const node of analysisNodes(candidate)) {
      const ref = analysisReference(node.text);
      if (!ref) continue;
      checkTransfer(control);
      let filename = copiedAnalysis.get(ref.sha256);
      if (!filename) {
        const text = (await readAnalysisText(node, parent))!;
        filename = `${randomUUID()}.analysis.json`;
        const destination = path.join(root, filename),
          handle = await fs.open(destination, 'wx', 0o600);
        publishedAnalysis.push(destination);
        try {
          await handle.writeFile(text);
          await handle.sync();
        } finally {
          await handle.close();
        }
        copiedAnalysis.set(ref.sha256, filename);
      }
      node.text = JSON.stringify({ ...ref, file: filename }, null, 2);
    }
    stripRetiredDirectorData(candidate);
    assertProject(candidate);
    for (const asset of prepared) {
      checkTransfer(control);
      const destination = assets[asset.id];
      await prepareAssetPublication(root, destination.path);
      try {
        await fs.link(asset.path, destination.path);
      } catch (error) {
        await completeAssetPublications(root, [destination]).catch(() => undefined);
        throw error;
      }
      published.push(destination);
    }
    try {
      await syncDirectory(root);
    } catch (error) {
      if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
    checkTransfer(control);
    const result = await store.install(candidate, { activate: control?.activate });
    installed = true;
    return result;
  } catch (error) {
    await removeUnregistered(store, published, root);
    const retained = new Set(
      store.all().flatMap(project =>
        analysisNodes(project).flatMap(node => {
          const ref = analysisReference(node.text);
          return ref ? [ref.file] : [];
        }),
      ),
    );
    for (const file of publishedAnalysis) if (!retained.has(path.basename(file))) await fs.rm(file, { force: true });
    throw error;
  } finally {
    try {
      await fs.rm(stage, { recursive: true, force: true });
    } catch (error) {
      // Successful durable registration is not an import failure merely because
      // its private staging directory could not be reclaimed immediately.
      if (!installed) throw error;
      try {
        store.onWarning?.('项目已导入，但临时导入目录未能清理。原始资源和项目均已保留。');
      } catch {
        /* notification must not undo a committed import */
      }
    }
  }
}
