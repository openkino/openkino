import { accessSync, constants, promises as fs, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import { isDeepStrictEqual } from 'node:util';
import { applyCommand, createNode, createProject, duplicateNodes } from '../../../../packages/shared/domain/domain';
import { generationFingerprint, generationModel } from '../../../../packages/shared/models/generation-ui';
import { openkinoModelSpec } from '../../../../packages/shared/models/openkino-models';
import { elementReferences, projectLibraryEntries } from '../../../../packages/shared/domain/catalog-records';
import { selectionBounds } from '../../../../packages/shared/domain/geometry';
import type {
  CanvasNode,
  Command,
  ElementRecord,
  MediaAsset,
  Project,
  TemplateRecord,
} from '../../../../packages/shared/ipc/types';
import type {
  LibraryElementAttachment,
  LibraryPlacement,
  LibraryPoint,
  LibrarySnapshot,
  CatalogMutation,
  SavedPlacementInput,
  SavedPlacementPlan,
} from '../../../../packages/shared/domain/library';
import { remapPromptDocument } from '../../../../packages/shared/media/prompt-document';
import { primaryMedia } from '../../../../packages/shared/media/media-slot';
import { orderedReferences } from '../../../../packages/shared/domain/references';
import { mediaURL } from '../media/media';
import type { ProjectStore } from './storage';
import { snapshotCanvasClipboard, type CanvasClipboard } from '../../../../packages/shared/domain/canvas-clipboard';
import { avoidMediaOverlap } from '../../../../packages/shared/media/media-placement';
import type { Bounds } from '../../../../packages/shared/domain/geometry';
import { compositionAssetIds } from '../../../../packages/shared/media/composition/document';

const validId = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(value) &&
  !['constructor', 'prototype', '__proto__'].includes(value);

function ids(value: unknown): asserts value is string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > 1000 ||
    !value.every(validId) ||
    new Set(value).size !== value.length
  )
    throw new Error('请选择 1–1000 个不重复的有效素材');
}

function point(value: LibraryPoint): void {
  if (
    !value ||
    ![value.x, value.y].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 10_000_000)
  )
    throw new Error('无效的画布放置坐标');
}

function nodeAssetIds(nodes: CanvasNode[]): string[] {
  return [
    ...new Set(
      nodes.flatMap(node => [
        ...(node.assetId ? [node.assetId] : []),
        ...(node.mediaVersionAssetIds ?? []),
        ...Object.values(node.html?.assets ?? {}),
        ...(node.editOutput?.exports.map(receipt => receipt.assetId) ?? []),
        ...(node.config?.inpaint ? [node.config.inpaint.sourceAssetId, node.config.inpaint.maskAssetId] : []),
        ...(node.composition ? compositionAssetIds(node.composition) : []),
        ...(node.productionPlan?.shots.flatMap(shot => shot.sources.map(source => source.assetId)) ?? []),
        ...(node.productionPlan?.reviews?.flatMap(event => event.input.evidence.map(row => row.assetId)) ?? []),
      ]),
    ),
  ];
}

function strictObject(value: unknown, allowed: string[], label: string): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !allowed.includes(key))
  )
    throw new Error(`${label} 含无效或不支持的字段`);
}

function mutation(input: CatalogMutation): CatalogMutation {
  strictObject(input, ['sourceProjectId', 'change'], '素材库编辑');
  if (!validId(input.sourceProjectId)) throw new Error('无效的素材来源项目');
  strictObject(input.change, ['kind', 'previous', 'next'], '素材库变更');
  const fields = {
    entry: ['id', 'name', 'assetId', 'folderId', 'description'],
    folder: ['id', 'name', 'parentId'],
    element: ['id', 'name', 'description', 'assetIds', 'references'],
    template: ['id', 'name', 'description', 'nodes', 'edges'],
  };
  if (!Object.hasOwn(fields, input.change.kind)) throw new Error('未知素材库记录类型');
  const { previous, next } = input.change;
  if (previous === null && next === null) throw new Error('素材库变更不能为空');
  for (const value of [previous, next]) {
    if (value === null) continue;
    strictObject(value, fields[input.change.kind], '素材库记录');
    if (!validId(value.id)) throw new Error('无效的素材库记录标识');
  }
  if (previous && next && previous.id !== next.id) throw new Error('编辑不能更换记录标识；复制请创建新记录');
  return structuredClone(input);
}

function recordFor(project: Project, change: CatalogMutation['change']) {
  const id = (change.previous ?? change.next)!.id;
  switch (change.kind) {
    case 'entry':
      return projectLibraryEntries(project).find(entry => entry.id === id) ?? null;
    case 'folder':
      return project.libraryFolders?.find(folder => folder.id === id) ?? null;
    case 'element':
      return project.elements.find(element => element.id === id) ?? null;
    case 'template':
      return project.templates.find(template => template.id === id) ?? null;
  }
}

function editCommand(change: CatalogMutation['change']): Command {
  switch (change.kind) {
    case 'entry':
      return change.next
        ? { type: 'save_library_entry', entry: change.next }
        : { type: 'delete_library_entry', id: change.previous!.id };
    case 'folder':
      return change.next
        ? { type: 'save_library_folder', folder: change.next }
        : { type: 'delete_library_folder', id: change.previous!.id };
    case 'element':
      return change.next
        ? { type: 'save_element', element: change.next }
        : { type: 'delete_element', id: change.previous!.id };
    case 'template':
      return change.next
        ? { type: 'save_template', template: change.next }
        : { type: 'delete_template', id: change.previous!.id };
  }
}

/** Copies immutable asset metadata and its provenance closure, parents first.
 * Iteration avoids stack overflow on malformed or excessively deep source chains.
 */
function assetClosure(requested: string[], lookup: Record<string, MediaAsset>, limit = 100_000): MediaAsset[] {
  const collected = new Map<string, MediaAsset>();
  for (const first of requested) {
    const pending: { id: string; exit?: boolean }[] = [{ id: first }];
    const visiting = new Set<string>();
    while (pending.length) {
      const { id, exit } = pending.pop()!;
      if (collected.has(id)) continue;
      if (exit) {
        visiting.delete(id);
        collected.set(id, structuredClone(lookup[id]));
        continue;
      }
      if (visiting.has(id)) throw new Error('素材来源记录存在循环，不能安全复用');
      if (!Object.hasOwn(lookup, id)) throw new Error('素材记录不完整，请重新导入缺失的原始素材');
      const asset: MediaAsset = lookup[id];
      if (asset.id !== id) throw new Error('素材标识与来源记录不一致');
      visiting.add(id);
      if (visiting.size + collected.size > limit) throw new Error('素材依赖数量超过安全限制');
      pending.push({ id, exit: true });
      const dependencies = [
        ...(asset.sourceAssetId ? [asset.sourceAssetId] : []),
        ...(asset.doodleLayer ? [asset.doodleLayer.baseAssetId] : []),
        ...(asset.cutoutLayer ? [asset.cutoutLayer.baseAssetId, asset.cutoutLayer.maskAssetId] : []),
        ...Object.values(asset.renderSource?.assets ?? {}),
      ];
      for (const dependency of dependencies.reverse()) if (!collected.has(dependency)) pending.push({ id: dependency });
    }
  }
  return [...collected.values()];
}

/** Saved templates copy document content, never historical task receipts.
 * Compare the actual projection so receipt-dependent primaries/fixed outputs
 * cannot silently become different media (or unresolved) after placement. */
function assertTemplatePlacementInputs(
  source: Project,
  template: TemplateRecord,
  projected: Project,
  nodeIds: string[],
  edgeIds: string[],
): void {
  const savedGraph = { ...source, nodes: template.nodes, edges: template.edges };
  const nodeMap = new Map(template.nodes.map((node, index) => [node.id, nodeIds[index]]));
  const edgeMap = new Map(template.edges.map((edge, index) => [edge.id, edgeIds[index]]));
  const copiedNodes = new Map(projected.nodes.map(node => [node.id, node]));
  for (const node of template.nodes) {
    const copiedId = nodeMap.get(node.id)!;
    const expected = orderedReferences(savedGraph, node.id).map(reference => ({
      ...reference,
      edgeId: edgeMap.get(reference.edgeId),
      sourceNodeId: nodeMap.get(reference.sourceNodeId),
      ...(reference.sourceMemberId ? { sourceMemberId: nodeMap.get(reference.sourceMemberId) } : {}),
    }));
    if (
      primaryMedia(savedGraph, node)?.assetId !== primaryMedia(projected, copiedNodes.get(copiedId))?.assetId ||
      !isDeepStrictEqual(expected, orderedReferences(projected, copiedId))
    )
      throw new Error('模板依赖结果批次或引用输入，当前无法原样复用；请先调整模板');
  }
}

/** Cross-project catalog backed exclusively by each project's explicitly saved records.
 * Files remain in the app-owned immutable asset directory; no provider or task is invoked.
 */
export class LibraryService {
  constructor(private readonly store: ProjectStore) {}

  private canvasClipboard?: { sequence: number; graph: CanvasClipboard; assets: MediaAsset[] };

  private copySequence = 0;

  copyCanvasNodes(sourceProjectId: string, nodeIds: string[], locale: DesktopLocale = 'zh-CN') {
    ids(nodeIds);
    const source = this.requireDestination(sourceProjectId);
    if (nodeIds.some(id => !source.nodes.some(node => node.id === id)))
      throw new Error(desktopMessage(locale, 'clipboard.sourceNodesMissing'));
    const graph = snapshotCanvasClipboard(source, nodeIds);
    const assets = assetClosure(nodeAssetIds(graph.nodes), source.assets);
    this.canvasClipboard = { sequence: ++this.copySequence, graph, assets };
    const info = this.canvasClipboardInfo()!;
    // Finder receives one file per selected media node: its primary asset, not the version/derivation closure.
    const files = graph.nodes
      .filter(node => !node.stackId)
      .flatMap(node => {
        const media = primaryMedia(source, node);
        if (!media?.assetId || !(media.kind === 'image' || media.kind === 'video' || media.kind === 'audio')) return [];
        return [{ path: source.assets[media.assetId].path, name: node.title }];
      });
    Object.defineProperty(info, 'files', {
      value: files.filter((file, index) => files.findIndex(other => other.path === file.path) === index),
    });
    Object.defineProperty(info, 'text', {
      value: graph.nodes
        .filter(node => node.kind === 'text')
        .map(node => node.text ?? '')
        .join('\n'),
    });
    return info;
  }

  canvasClipboardInfo() {
    const saved = this.canvasClipboard;
    return saved ? { sequence: saved.sequence, sourceProjectId: saved.graph.projectId } : null;
  }

  async pasteCanvasNodes(
    input: {
      projectId: string;
      sequence: number;
      point: LibraryPoint;
      occupied: Bounds[];
      parentId?: string;
      insert?: import('../../../../packages/shared/domain/node-placement').InsertIntent;
    },
    validate: () => void = () => {},
    locale: DesktopLocale = 'zh-CN',
  ): Promise<LibraryPlacement> {
    point(input.point);
    if (
      !Array.isArray(input.occupied) ||
      input.occupied.length > 100_000 ||
      input.occupied.some(
        rect =>
          !rect ||
          ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
          rect.width < 0 ||
          rect.height < 0,
      )
    )
      throw new Error(desktopMessage(locale, 'clipboard.invalidPlacement'));
    const saved = this.canvasClipboard;
    if (!saved || saved.sequence !== input.sequence) throw new Error(desktopMessage(locale, 'clipboard.nodesChanged'));
    const navigation = this.store.navigationToken;
    const check = () => {
      validate();
      this.requireDestination(input.projectId);
      if (navigation !== this.store.navigationToken)
        throw new Error(desktopMessage(locale, 'clipboard.destinationChanged'));
      try {
        this.sourceProject(saved.graph.projectId);
      } catch {
        throw new Error(desktopMessage(locale, 'clipboard.sourceProjectMissing'));
      }
    };
    check();
    if (saved.assets.length) await this.validateFiles(saved.assets);
    check();
    const source = {
      ...createProject('剪贴板'),
      nodes: saved.graph.nodes,
      edges: saved.graph.edges,
      assets: Object.fromEntries(saved.assets.map(asset => [asset.id, asset])),
    };
    const bounds = selectionBounds(source.nodes.filter(node => !node.stackId));
    if (!bounds) throw new Error(desktopMessage(locale, 'clipboard.noNodes'));
    const placement = input.insert
      ? input.point
      : avoidMediaOverlap([{ ...bounds, ...input.point }], input.occupied)[0];
    const copy = duplicateNodes(
      source,
      source.nodes.map(node => node.id),
      { x: 0, y: 0 },
    );
    if (copy.command.type !== 'batch') throw new Error(desktopMessage(locale, 'clipboard.invalidCopy'));
    for (const command of copy.command.commands) {
      if (command.type !== 'create_node') continue;
      if (input.parentId && !command.node.parentId && !command.node.stackId) command.node.parentId = input.parentId;
      command.node.x += placement.x - bounds.x;
      command.node.y += placement.y - bounds.y;
    }
    const command: Command = {
      type: 'batch',
      ...(input.insert ? { insert: input.insert } : {}),
      commands: [...saved.assets.map((asset): Command => ({ type: 'add_asset', asset })), ...copy.command.commands],
    };
    const edgeIds = copy.command.commands.flatMap(row => (row.type === 'connect' ? [row.edge.id] : []));
    const template = { id: 'clipboard', name: '剪贴板', nodes: source.nodes, edges: source.edges };
    const project = await this.store.updateDocument(input.projectId, current => {
      check();
      for (const asset of saved.assets)
        if (current.assets[asset.id] && !isDeepStrictEqual(current.assets[asset.id], asset))
          throw new Error(desktopMessage(locale, 'clipboard.assetConflict'));
      const projected = applyCommand(current, command);
      assertTemplatePlacementInputs(source, template, projected, copy.nodeIds, edgeIds);
      return projected;
    });
    return { project, nodeIds: copy.nodeIds };
  }

  private readonly savedPlacementFiles = new WeakMap<
    SavedPlacementPlan,
    ReturnType<LibraryService['savedFileIdentities']>
  >();

  private savedFileIdentities(plan: SavedPlacementPlan) {
    try {
      if (!plan.source.assets.length) return { root: '', files: [] };
      const root = realpathSync(this.store.assetDirectory);
      const files = plan.source.assets.map(asset => {
        const file = realpathSync(asset.path);
        const stat = statSync(file);
        if (
          asset.url !== mediaURL(asset.id) ||
          !file.startsWith(`${root}${path.sep}`) ||
          !stat.isFile() ||
          stat.size === 0 ||
          stat.size > 4 * 1024 ** 3
        )
          throw new Error('Invalid saved asset file');
        accessSync(file, constants.R_OK);
        return { file, dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
      });
      return { root, files };
    } catch {
      throw new Error('素材文件不可读取、不在应用资源目录或无效，请重新导入后再试');
    }
  }

  snapshot(): LibrarySnapshot {
    const snapshot: LibrarySnapshot = {
      assets: [],
      entries: [],
      folders: [],
      elements: [],
      templates: [],
      assetMap: {},
    };
    const rows = new Map<string, LibrarySnapshot['assets'][number]>();
    for (const project of this.store.all()) {
      const entries = projectLibraryEntries(project);
      const referenced = new Set(entries.map(entry => entry.assetId));
      for (const entry of entries) {
        const assetId = entry.assetId;
        snapshot.entries.push({
          entry,
          asset: project.assets[assetId],
          sourceProjectId: project.id,
          sourceProjectName: project.name,
        });
        const row = rows.get(assetId) ?? {
          asset: project.assets[assetId],
          origins: [],
        };
        if (!row.origins.some(origin => origin.id === project.id))
          row.origins.push({ id: project.id, name: project.name });
        rows.set(assetId, row);
      }
      for (const folder of project.libraryFolders ?? [])
        snapshot.folders.push({
          folder,
          sourceProjectId: project.id,
          sourceProjectName: project.name,
        });
      for (const element of project.elements) {
        snapshot.elements.push({
          sourceProjectId: project.id,
          sourceProjectName: project.name,
          element,
        });
        for (const reference of elementReferences(element))
          if (reference.kind === 'media') referenced.add(reference.assetId);
      }
      for (const template of project.templates) {
        snapshot.templates.push({
          sourceProjectId: project.id,
          sourceProjectName: project.name,
          template,
        });
        for (const assetId of nodeAssetIds(template.nodes)) referenced.add(assetId);
      }
      for (const asset of assetClosure([...referenced], project.assets)) snapshot.assetMap[asset.id] = asset;
    }
    snapshot.assets = [...rows.values()].sort(
      (a, b) => b.asset.createdAt.localeCompare(a.asset.createdAt) || a.asset.id.localeCompare(b.asset.id),
    );
    for (const row of snapshot.assets)
      row.origins.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    snapshot.entries.sort(
      (a, b) =>
        a.sourceProjectName.localeCompare(b.sourceProjectName) ||
        a.entry.name.localeCompare(b.entry.name) ||
        a.entry.id.localeCompare(b.entry.id),
    );
    snapshot.folders.sort(
      (a, b) =>
        a.sourceProjectName.localeCompare(b.sourceProjectName) ||
        a.folder.name.localeCompare(b.folder.name) ||
        a.folder.id.localeCompare(b.folder.id),
    );
    snapshot.elements.sort(
      (a, b) =>
        a.sourceProjectName.localeCompare(b.sourceProjectName) ||
        a.element.name.localeCompare(b.element.name) ||
        a.element.id.localeCompare(b.element.id),
    );
    snapshot.templates.sort(
      (a, b) =>
        a.sourceProjectName.localeCompare(b.sourceProjectName) ||
        a.template.name.localeCompare(b.template.name) ||
        a.template.id.localeCompare(b.template.id),
    );
    return structuredClone(snapshot);
  }

  private requireDestination(projectId: string): Project {
    if (!validId(projectId) || this.store.currentId !== projectId)
      throw new Error('画布已切换；请在当前项目重新选择素材。');
    return this.store.get(projectId);
  }

  private sourceProject(projectId: string): Project {
    if (!validId(projectId)) throw new Error('无效的素材来源项目');
    return this.store.get(projectId);
  }

  private allAssets(): Record<string, MediaAsset> {
    const lookup: Record<string, MediaAsset> = {};
    for (const project of this.store.all())
      for (const [id, asset] of Object.entries(project.assets)) {
        if (Object.hasOwn(lookup, id) && !isDeepStrictEqual(lookup[id], asset))
          throw new Error('本地素材标识冲突，不能安全复用');
        lookup[id] = asset;
      }
    return lookup;
  }

  private checkAssets(assets: MediaAsset[], lookup: Record<string, MediaAsset>): void {
    for (const asset of assets)
      if (!Object.hasOwn(lookup, asset.id) || !isDeepStrictEqual(lookup[asset.id], asset))
        throw new Error('素材来源在文件检查期间已变更，请重新选择');
  }

  /** Plan the existing saved-content placement without writing a project or starting a job. */
  planSavedPlacement(destination: Project, input: SavedPlacementInput, idSeed: string): SavedPlacementPlan {
    point(input.point);
    if (!validId(idSeed) || idSeed.length > 100) throw new Error('无效的宿主放置标识');
    if (!validId(input.recordId) || !['use_element', 'use_template'].includes(input.action))
      throw new Error('无效的已保存内容选择');
    if (
      ![input.expectedRevision, input.expectedSourceRevision].every(
        revision => Number.isSafeInteger(revision) && revision >= 0,
      )
    )
      throw new Error('无效的项目版本');
    this.requireDestination(destination.id);
    if (destination.revision !== input.expectedRevision) throw new Error('目标项目版本已变更，请刷新后重试');
    const source = this.sourceProject(input.sourceProjectId);
    if (source.revision !== input.expectedSourceRevision) throw new Error('来源项目版本已变更，请刷新后重试');
    const record =
      input.action === 'use_element'
        ? source.elements.find(entry => entry.id === input.recordId)
        : source.templates.find(entry => entry.id === input.recordId);
    if (!record) throw new Error('已保存内容不存在或已被移除');
    if (
      input.action === 'use_template' &&
      ((record as TemplateRecord).nodes.length > 1000 || (record as TemplateRecord).edges.length > 10_000)
    )
      throw new Error('模板放置最多支持 1000 个节点和 10000 条连线');
    // Validate the saved record itself before deriving a graph. In particular a
    // template's parent/stack/edge references must stay inside that template.
    applyCommand(
      source,
      input.action === 'use_element'
        ? { type: 'save_element', element: record as ElementRecord }
        : { type: 'save_template', template: record as TemplateRecord },
    );
    const stableId = (suffix: string) => `${idSeed}-${suffix}`;
    const commands: Command[] = [];
    let nodes: CanvasNode[];
    let assets: MediaAsset[];
    let edgeIds: string[] = [];
    let groupId: string | undefined;
    if (input.action === 'use_element') {
      const element = record as ElementRecord;
      const references = elementReferences(element);
      if (!references.length || references.length > 1000) throw new Error('主体没有可复用内容或引用数量超过安全限制');
      assets = assetClosure(
        references.flatMap(reference => (reference.kind === 'media' ? [reference.assetId] : [])),
        source.assets,
        1000,
      );
      nodes = references.map((reference, index) => {
        const asset = reference.kind === 'media' ? source.assets[reference.assetId] : undefined;
        if (asset?.kind === 'font' || asset?.kind === 'model') throw Error('字体或模型不能作为主体媒体引用');
        const node = createNode(
          asset?.kind ?? 'text',
          input.point.x + (index % 3) * 300,
          input.point.y + Math.floor(index / 3) * 560,
        );
        node.id = stableId(`node-${index}`);
        if (reference.kind === 'text') {
          node.title = reference.title;
          node.text = reference.text;
        } else {
          node.assetId = reference.assetId;
          node.title = references.length === 1 ? element.name : `${element.name} · ${index + 1}`;
          if (asset?.width && asset.height)
            node.height = Math.max(1, Math.min(512, (node.width * asset.height) / asset.width));
        }
        return node;
      });
      commands.push(...nodes.map((node): Command => ({ type: 'create_node', node })));
    } else {
      const template = record as TemplateRecord;
      if (!template.nodes.length) throw new Error('模板中没有可复用的节点');
      // A rich mention must not silently become unresolved when copying a
      // corrupt/external binding. Already-unresolved mentions remain editable.
      const templateEdges = new Map(template.edges.map(edge => [edge.id, edge]));
      for (const node of template.nodes)
        for (const part of node.promptDocument?.parts ?? []) {
          if (part.type !== 'reference') continue;
          const edge = templateEdges.get(part.edgeId);
          if (!edge || edge.source !== part.sourceNodeId || edge.target !== node.id)
            throw new Error('模板包含失效或外部提示词引用');
        }
      assets = assetClosure(nodeAssetIds(template.nodes), source.assets, 1000);
      const copy = duplicateNodes(
        { ...source, nodes: template.nodes, edges: template.edges },
        template.nodes.map(node => node.id),
        { x: 0, y: 0 },
      );
      if (copy.command.type !== 'batch') throw new Error('模板复制操作无效');
      nodes = copy.command.commands.flatMap(command => (command.type === 'create_node' ? [command.node] : []));
      const edges = copy.command.commands.flatMap(command => (command.type === 'connect' ? [command.edge] : []));
      const nodeMap = new Map(nodes.map((node, index) => [node.id, stableId(`node-${index}`)]));
      const edgeMap = new Map(edges.map((edge, index) => [edge.id, stableId(`edge-${index}`)]));
      const x = Math.min(...template.nodes.map(node => node.x));
      const y = Math.min(...template.nodes.map(node => node.y));
      for (const node of nodes) {
        node.id = nodeMap.get(node.id)!;
        node.x = node.x - x + input.point.x;
        node.y = node.y - y + input.point.y;
        if (node.parentId) node.parentId = nodeMap.get(node.parentId)!;
        if (node.stackId) node.stackId = nodeMap.get(node.stackId)!;
        if (node.stackPrimaryId) node.stackPrimaryId = nodeMap.get(node.stackPrimaryId)!;
        if (node.editOutput) {
          const sourceId = nodeMap.get(node.editOutput.sourceEditNodeId);
          if (sourceId) node.editOutput.sourceEditNodeId = sourceId;
          else delete node.editOutput;
        }
        if (node.promptDocument) node.promptDocument = remapPromptDocument(node.promptDocument, nodeMap, edgeMap);
      }
      for (const edge of edges) {
        edge.id = edgeMap.get(edge.id)!;
        edge.source = nodeMap.get(edge.source)!;
        edge.target = nodeMap.get(edge.target)!;
        if (edge.sourceMemberId) edge.sourceMemberId = nodeMap.get(edge.sourceMemberId)!;
      }
      const bounds = selectionBounds(nodes);
      if (!bounds) throw new Error('模板中没有可复用的节点');
      const group = createNode('group', bounds.x - 24, bounds.y - 45);
      group.id = stableId('group');
      group.title = template.name;
      group.width = bounds.width + 48;
      group.height = bounds.height + 70;
      groupId = group.id;
      for (const node of nodes) if (!node.parentId) node.parentId = group.id;
      nodes = [group, ...nodes];
      edgeIds = edges.map(edge => edge.id);
      commands.push({ type: 'create_node', node: group }, ...copy.command.commands);
    }
    const plan: SavedPlacementPlan = {
      input: structuredClone(input),
      destinationProjectId: destination.id,
      command: {
        type: 'batch',
        commands: [
          ...assets.map((asset): Command => ({ type: 'add_asset', asset: structuredClone(asset) })),
          ...commands,
        ],
      },
      nodeIds: nodes.map(node => node.id),
      edgeIds,
      assetIds: assets.map(asset => asset.id),
      ...(groupId ? { groupId } : {}),
      source: {
        projectId: source.id,
        revision: source.revision,
        record: structuredClone(record),
        assets: structuredClone(assets),
      },
    };
    this.revalidateSavedPlacement(plan, destination);
    return plan;
  }

  /** Synchronous guard suitable for ProjectStore's actual dispatch validator. */
  revalidateSavedPlacement(
    plan: SavedPlacementPlan,
    current = this.requireDestination(plan.destinationProjectId),
  ): void {
    const active = this.requireDestination(plan.destinationProjectId);
    if (
      current.id !== plan.destinationProjectId ||
      current.revision !== plan.input.expectedRevision ||
      active.revision !== plan.input.expectedRevision
    )
      throw new Error('目标项目版本已变更，请刷新后重试');
    const source = this.sourceProject(plan.source.projectId);
    const record =
      plan.input.action === 'use_element'
        ? source.elements.find(entry => entry.id === plan.input.recordId)
        : source.templates.find(entry => entry.id === plan.input.recordId);
    if (source.revision !== plan.source.revision || !isDeepStrictEqual(record, plan.source.record))
      throw new Error('已保存内容来源已变更，请重新选择');
    this.checkAssets(plan.source.assets, source.assets);
    for (const asset of plan.source.assets)
      if (Object.hasOwn(current.assets, asset.id) && !isDeepStrictEqual(current.assets[asset.id], asset))
        throw new Error('目标项目存在冲突素材，不能安全复用');
    const existingNodes = [...current.nodes, ...(current.trash ?? []).flatMap(entry => entry.nodes)];
    const existingEdges = [...current.edges, ...(current.trash ?? []).flatMap(entry => entry.edges)];
    if (
      existingNodes.some(node => plan.nodeIds.includes(node.id)) ||
      existingEdges.some(edge => plan.edgeIds.includes(edge.id))
    )
      throw new Error('放置标识已存在，请刷新后检查原操作结果');
    const checkedFiles = this.savedPlacementFiles.get(plan);
    if (checkedFiles && !isDeepStrictEqual(checkedFiles, this.savedFileIdentities(plan)))
      throw new Error('素材文件在检查后已变更，请重新选择');
    const projected = applyCommand(current, plan.command);
    if (plan.input.action === 'use_template')
      assertTemplatePlacementInputs(
        source,
        plan.source.record as TemplateRecord,
        projected,
        plan.nodeIds.filter(id => id !== plan.groupId),
        plan.edgeIds,
      );
  }

  /** Files are checked around approval; commit uses the synchronous metadata guard above. */
  async validateSavedPlacementFiles(plan: SavedPlacementPlan): Promise<void> {
    this.revalidateSavedPlacement(plan);
    try {
      if (plan.source.assets.length) await this.validateFiles(plan.source.assets);
    } catch {
      // Native fs errors (and even user-controlled asset names) may contain host paths.
      throw new Error('素材文件不可读取、不在应用资源目录或无效，请重新导入后再试');
    }
    const identities = this.savedFileIdentities(plan);
    const previous = this.savedPlacementFiles.get(plan);
    if (previous && !isDeepStrictEqual(previous, identities)) throw new Error('素材文件在检查后已变更，请重新选择');
    this.savedPlacementFiles.set(plan, identities);
    this.revalidateSavedPlacement(plan);
  }

  /** UI and Agent preflight share the exact command/schema/dependency validation. */
  previewEdit(input: CatalogMutation, expectedRevision?: number) {
    const request = mutation(input);
    const source = this.sourceProject(request.sourceProjectId);
    if (expectedRevision !== undefined && source.revision !== expectedRevision)
      throw new Error('素材库来源版本已变化，请刷新后再编辑');
    const { change } = request;
    if (!isDeepStrictEqual(recordFor(source, change), change.previous))
      throw new Error('素材库记录已变更，请刷新后再编辑');
    let requested: string[] = [];
    if (change.next) {
      switch (change.kind) {
        case 'entry':
          requested = [change.next.assetId];
          break;
        case 'element':
          requested = elementReferences(change.next).flatMap(reference =>
            reference.kind === 'media' ? [reference.assetId] : [],
          );
          break;
        case 'template':
          requested = nodeAssetIds(change.next.nodes);
          break;
        case 'folder':
          break;
      }
    }
    const assets = assetClosure(requested, this.allAssets());
    const command: Command = {
      type: 'batch',
      commands: [...assets.map((asset): Command => ({ type: 'add_asset', asset })), editCommand(change)],
    };
    // Validate all schema fields and dependencies before touching media files.
    const preview = applyCommand(source, command);
    return { request, source, command, assets, preview };
  }

  /** Edit the explicitly addressed source project, never the foreground canvas. */
  async edit(
    input: CatalogMutation,
    options: { expectedRevision?: number; validate?: () => void } = {},
  ): Promise<LibrarySnapshot> {
    options.validate?.();
    const { request, command, assets } = this.previewEdit(input, options.expectedRevision);
    const { change } = request;
    if (assets.length) await this.validateFiles(assets);
    options.validate?.();
    await this.store.updateDocument(request.sourceProjectId, project => {
      options.validate?.();
      if (options.expectedRevision !== undefined && project.revision !== options.expectedRevision)
        throw new Error('素材库来源版本已变化，请刷新后再编辑');
      if (!isDeepStrictEqual(recordFor(project, change), change.previous))
        throw new Error('素材库记录已变更，请刷新后再编辑');
      this.checkAssets(assets, this.allAssets());
      if (isDeepStrictEqual(change.previous, change.next)) return project;
      return applyCommand(project, command);
    });
    return this.snapshot();
  }

  private async validateFiles(assets: MediaAsset[]): Promise<void> {
    const root = await fs.realpath(this.store.assetDirectory);
    for (const asset of assets) {
      if (asset.url !== mediaURL(asset.id)) throw new Error('素材不是应用管理的本地资源');
      const file = await fs.realpath(asset.path).catch(() => {
        throw new Error(`素材文件不可读取：${asset.name}`);
      });
      if (!file.startsWith(`${root}${path.sep}`)) throw new Error('素材文件不在应用管理的资源目录中');
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size === 0 || stat.size > 4 * 1024 ** 3)
        throw new Error(`素材文件无效或超过大小限制：${asset.name}`);
      await fs.access(file, constants.R_OK);
    }
  }

  async importAssets(assetIds: string[], destinationProjectId: string): Promise<MediaAsset[]> {
    ids(assetIds);
    this.requireDestination(destinationProjectId);
    const catalog = this.snapshot();
    const explicit = new Set(catalog.assets.map(entry => entry.asset.id));
    if (assetIds.some(id => !explicit.has(id))) throw new Error('只能导入已明确保存到素材库的素材');
    const assets = assetClosure(assetIds, catalog.assetMap);
    await this.validateFiles(assets);
    // The queue checks the active project again, after any intervening asynchronous file validation.
    await this.store.updateDocument(destinationProjectId, project => {
      this.requireDestination(destinationProjectId);
      const latest = this.snapshot();
      if (assetIds.some(id => !latest.assets.some(entry => entry.asset.id === id)))
        throw new Error('素材已从素材库移除，请重新选择');
      this.checkAssets(assets, latest.assetMap);
      return applyCommand(project, {
        type: 'batch',
        commands: assets.map(asset => ({ type: 'add_asset', asset })),
      });
    });
    return assetIds.map(id => structuredClone(catalog.assetMap[id]));
  }

  async useElement(
    sourceProjectId: string,
    elementId: string,
    destinationProjectId: string,
    location: LibraryPoint,
  ): Promise<LibraryPlacement> {
    point(location);
    this.requireDestination(destinationProjectId);
    const source = this.sourceProject(sourceProjectId);
    const element = source.elements.find(record => record.id === elementId);
    if (!validId(elementId) || !element) throw new Error('元素不存在或已被移除');
    const references = elementReferences(element);
    if (!references.length) throw new Error('空元素可以保存，但没有可添加到画布的内容');
    if (references.length > 1000) throw new Error('元素引用数量超过安全限制');
    const assets = assetClosure(
      references.flatMap(reference => (reference.kind === 'media' ? [reference.assetId] : [])),
      source.assets,
    );
    if (assets.length) await this.validateFiles(assets);
    const nodes = references.map((reference, index) => {
      const asset = reference.kind === 'media' ? source.assets[reference.assetId] : undefined;
      if (asset?.kind === 'font' || asset?.kind === 'model') throw Error('字体或模型不能作为主体媒体引用');
      const node = createNode(
        asset?.kind ?? 'text',
        location.x + (index % 3) * 300,
        location.y + Math.floor(index / 3) * 560,
      );
      if (reference.kind === 'text') {
        node.title = reference.title;
        node.text = reference.text;
        return node;
      }
      node.assetId = reference.assetId;
      node.title = references.length === 1 ? element.name : `${element.name} · ${index + 1}`;
      if (asset?.width && asset.height)
        node.height = Math.max(1, Math.min(512, (node.width * asset.height) / asset.width));
      return node;
    });
    const commands: Command[] = [
      ...assets.map((asset): Command => ({ type: 'add_asset', asset })),
      ...nodes.map((node): Command => ({ type: 'create_node', node })),
    ];
    const project = await this.store.updateDocument(destinationProjectId, current => {
      this.requireDestination(destinationProjectId);
      const latest = this.sourceProject(sourceProjectId);
      if (
        !isDeepStrictEqual(
          latest.elements.find(record => record.id === elementId),
          element,
        )
      )
        throw new Error('元素来源在文件检查期间已变更，请重新选择');
      this.checkAssets(assets, latest.assets);
      return applyCommand(current, { type: 'batch', commands });
    });
    return { project, nodeIds: nodes.map(node => node.id) };
  }

  /** Import saved subjects and connect every ordered reference in one undoable write.
   * The picker snapshot and target fingerprint are rechecked after file validation,
   * so a slow cross-project read cannot bind stale media to a changed composer.
   */
  async attachElements(input: LibraryElementAttachment): Promise<LibraryPlacement> {
    strictObject(input, ['projectId', 'targetNodeId', 'point', 'expectedTargetFingerprint', 'elements'], '主体引用');
    point(input.point);
    if (!validId(input.projectId) || !validId(input.targetNodeId)) throw new Error('无效的画布或生成节点');
    if (typeof input.expectedTargetFingerprint !== 'string' || !input.expectedTargetFingerprint)
      throw new Error('生成节点状态已过期，请重新选择主体');
    if (!Array.isArray(input.elements) || !input.elements.length || input.elements.length > 20)
      throw new Error('请选择 1–20 个主体');
    const selected = input.elements.map(entry => {
      strictObject(entry, ['sourceProjectId', 'elementId', 'expectedElement'], '主体选择');
      if (!validId(entry.sourceProjectId) || !validId(entry.elementId)) throw new Error('无效的主体来源');
      strictObject(entry.expectedElement, ['id', 'name', 'description', 'assetIds', 'references'], '主体快照');
      if (entry.expectedElement.id !== entry.elementId) throw new Error('主体快照与选择不匹配');
      return {
        sourceProjectId: entry.sourceProjectId,
        elementId: entry.elementId,
        expectedElement: structuredClone(entry.expectedElement as ElementRecord),
      };
    });
    if (
      new Set(selected.map(entry => JSON.stringify([entry.sourceProjectId, entry.elementId]))).size !== selected.length
    )
      throw new Error('请勿重复选择同一个主体');

    const requireTarget = (project: Project): CanvasNode => {
      const target = project.nodes.find(node => node.id === input.targetNodeId);
      if (!target || !['image', 'video'].includes(target.kind) || !target.config)
        throw new Error('目标必须是画布上的图片或视频生成节点');
      const byId = new Map(project.nodes.map(node => [node.id, node]));
      let ancestor: CanvasNode | undefined = target;
      const seen = new Set<string>();
      while (ancestor) {
        if (ancestor.locked) throw new Error('生成节点或所属分组已锁定');
        if (seen.has(ancestor.id)) throw new Error('生成节点分组关系无效');
        seen.add(ancestor.id);
        ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined;
      }
      if (
        project.tasks.some(task => task.nodeId === target.id && (task.status === 'queued' || task.status === 'running'))
      )
        throw new Error('生成任务进行中，请等待完成后再添加主体引用');
      if (generationFingerprint(project, target.id) !== input.expectedTargetFingerprint)
        throw new Error('生成节点已变化，请重新选择主体');
      if (target.kind === 'video' && target.config.mode !== '全能参考')
        throw new Error('主体引用仅支持视频的全能参考模式，请先切换生成方式');
      const model = generationModel(target.kind, target.config.model);
      if (
        target.config.provider !== 'mock' &&
        (!model || model.provider !== target.config.provider || !model.modes.some(mode => mode === target.config!.mode))
      )
        throw new Error('当前模型不支持主体引用，请切换模型或生成方式');
      return target;
    };

    const destination = this.requireDestination(input.projectId);
    const target = requireTarget(destination);
    const contents = selected.flatMap(choice => {
      const source = this.sourceProject(choice.sourceProjectId);
      const element = source.elements.find(record => record.id === choice.elementId);
      if (!element || !isDeepStrictEqual(element, choice.expectedElement))
        throw new Error('主体已变更，请刷新主体库后重新选择');
      const references = elementReferences(element);
      return references.map((reference, referenceIndex) => ({
        element,
        reference,
        referenceIndex,
        referenceCount: references.length,
        source,
      }));
    });
    if (!contents.length) throw new Error('所选主体没有可添加的图片、视频、音频或文本');
    if (contents.length > 1000) throw new Error('主体引用数量超过安全限制');
    if (
      target.config!.provider !== 'mock' &&
      generationModel(target.kind, target.config!.model)?.references === 'none' &&
      contents.some(item => item.reference.kind === 'media')
    )
      throw new Error('当前模型不支持媒体主体引用，请切换模型');
    for (const item of contents) {
      if (item.reference.kind !== 'media') continue;
      const asset = item.source.assets[item.reference.assetId];
      if (!asset) throw new Error('主体素材记录不完整，请重新选择');
      if (target.kind === 'image' && asset.kind !== 'image') throw new Error('图片生成只接受图片主体参考');
      if (
        target.kind === 'video' &&
        target.config!.provider !== 'mock' &&
        openkinoModelSpec(target.config!.model)?.references !== 'multimodal' &&
        asset.kind !== 'image'
      )
        throw new Error('当前视频模型只接受图片参考，请切换全能参考模型');
    }
    const assets = assetClosure(
      contents.flatMap(item => (item.reference.kind === 'media' ? [item.reference.assetId] : [])),
      this.allAssets(),
    );
    if (assets.length) await this.validateFiles(assets);
    let placementY = input.point.y;
    const nodes = contents.map(({ element, reference, source, referenceIndex, referenceCount }) => {
      const asset = reference.kind === 'media' ? source.assets[reference.assetId] : undefined;
      if (asset?.kind === 'font' || asset?.kind === 'model') throw Error('字体或模型不能作为主体媒体引用');
      const node = createNode(asset?.kind ?? 'text', input.point.x, placementY);
      if (reference.kind === 'text') {
        node.title = reference.title;
        node.text = reference.text;
      } else {
        node.assetId = reference.assetId;
        node.title = referenceCount === 1 ? element.name : `${element.name} · ${referenceIndex + 1}`;
        if (asset?.width && asset.height)
          node.height = Math.max(1, Math.min(512, (node.width * asset.height) / asset.width));
      }
      placementY += node.height + 44;
      return node;
    });
    const edges = nodes.map(node => ({
      id: crypto.randomUUID(),
      source: node.id,
      target: input.targetNodeId,
      role: 'reference' as const,
    }));
    const commands: Command[] = [
      ...assets.map((asset): Command => ({ type: 'add_asset', asset })),
      ...nodes.map((node): Command => ({ type: 'create_node', node })),
      ...edges.map((edge): Command => ({ type: 'connect', edge })),
    ];
    const project = await this.store.updateDocument(input.projectId, current => {
      this.requireDestination(input.projectId);
      requireTarget(current);
      for (const choice of selected) {
        const latest = this.sourceProject(choice.sourceProjectId);
        if (
          !isDeepStrictEqual(
            latest.elements.find(record => record.id === choice.elementId),
            choice.expectedElement,
          )
        )
          throw new Error('主体来源在文件检查期间已变更，请重新选择');
      }
      this.checkAssets(assets, this.allAssets());
      return applyCommand(current, { type: 'batch', commands });
    });
    return { project, nodeIds: nodes.map(node => node.id), edgeIds: edges.map(edge => edge.id) };
  }

  async useTemplate(
    sourceProjectId: string,
    templateId: string,
    destinationProjectId: string,
    location: LibraryPoint,
  ): Promise<LibraryPlacement> {
    point(location);
    this.requireDestination(destinationProjectId);
    const source = this.sourceProject(sourceProjectId);
    const template = source.templates.find(record => record.id === templateId);
    if (!validId(templateId) || !template) throw new Error('模板不存在或已被移除');
    if (!template.nodes.length) throw new Error('模板中没有可复用的节点');
    const assets = assetClosure(nodeAssetIds(template.nodes), source.assets);
    await this.validateFiles(assets);
    let x = Infinity;
    let y = Infinity;
    for (const node of template.nodes) {
      x = Math.min(x, node.x);
      y = Math.min(y, node.y);
    }
    const copy = duplicateNodes(
      { ...source, nodes: template.nodes, edges: template.edges },
      template.nodes.map(node => node.id),
      { x: 0, y: 0 },
    );
    if (copy.command.type !== 'batch') throw new Error('模板复制操作无效');
    for (const command of copy.command.commands) {
      if (command.type !== 'create_node') continue;
      // A valid placement can cross the world origin by more than the domain's
      // per-offset limit. Validate the final coordinates in the atomic command.
      command.node.x = command.node.x - x + location.x;
      command.node.y = command.node.y - y + location.y;
    }
    const copiedNodes = copy.command.commands.flatMap(command =>
      command.type === 'create_node' ? [command.node] : [],
    );
    const bounds = selectionBounds(copiedNodes);
    if (!bounds) throw new Error('模板中没有可复用的节点');
    // Templates apply as a new group. Node positions remain absolute:
    // parentId adds ownership, not an extra coordinate transform. Match the
    // existing Canvas grouping margins: left/right 24, top 45, bottom 25.
    // Grouped nodes keep their relative layout.
    const group = createNode('group', bounds.x - 24, bounds.y - 45);
    group.title = template.name;
    group.width = bounds.width + 48;
    group.height = bounds.height + 70;
    for (const node of copiedNodes) if (!node.parentId) node.parentId = group.id;
    const placement: Command = {
      type: 'batch',
      commands: [
        ...assets.map((asset): Command => ({ type: 'add_asset', asset })),
        { type: 'create_node', node: group },
        ...copy.command.commands,
      ],
    };
    const edgeIds = copy.command.commands.flatMap(command => (command.type === 'connect' ? [command.edge.id] : []));
    assertTemplatePlacementInputs(
      source,
      template,
      applyCommand(this.requireDestination(destinationProjectId), placement),
      copy.nodeIds,
      edgeIds,
    );
    const project = await this.store.updateDocument(destinationProjectId, current => {
      this.requireDestination(destinationProjectId);
      const latest = this.sourceProject(sourceProjectId);
      if (
        !isDeepStrictEqual(
          latest.templates.find(record => record.id === templateId),
          template,
        )
      )
        throw new Error('模板来源在文件检查期间已变更，请重新选择');
      this.checkAssets(assets, latest.assets);
      const projected = applyCommand(current, placement);
      assertTemplatePlacementInputs(latest, template, projected, copy.nodeIds, edgeIds);
      return projected;
    });
    return { project, nodeIds: [group.id, ...copy.nodeIds] };
  }
}
