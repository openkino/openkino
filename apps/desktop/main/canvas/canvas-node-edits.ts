import { applyCommand } from '../../../../packages/shared/domain/domain';
import {
  assertPromptDocument,
  hasPromptReferences,
  promptDocumentText,
  type PromptDocument,
} from '../../../../packages/shared/media/prompt-document';
import { canvasMoveMembers } from '../../../../packages/shared/domain/canvas-layout';
import type { CanvasEdge, CanvasNode, Command, Project } from '../../../../packages/shared/ipc/types';
import { orderedReferences } from '../../../../packages/shared/domain/references';
import { createPinCommand, isPinColors } from '../../../../packages/shared/domain/pins';
import { selectBatchPrimaryCommand } from '../../../../packages/shared/domain/result-batch';
import { patchComposition, type CompositionPatch } from '../../../../packages/shared/media/composition/patch';
import { annotationIdentity, type AnnotationPayload } from '../../../../packages/shared/domain/node-annotation';

export type CanvasNodePatch = Omit<Extract<Command, { type: 'patch_node' }>['patch'], 'annotation'> & {
  /** Agent semantic annotation; the host stamps author=agent. null clears an Agent annotation. */
  annotation?: AnnotationPayload | null;
  promptParts?: PromptDocument['parts'];
  pins?: string[];
  compositionPatch?: CompositionPatch;
};
export interface NodeEditChecks {
  writable(node: CanvasNode): void;
  asset(assetId: string, kind: 'image' | 'video' | 'audio'): unknown;
}

export type CanvasReferenceSlot = {
  sourceNodeId: string;
  role: 'reference' | 'first-frame' | 'last-frame';
  sourceMemberId?: string;
  sourceOutputIndex?: number;
};
export type CanvasReferenceInput = { sourceNodeIds?: string[]; references?: CanvasReferenceSlot[] };

/** The default IDs are scratch IDs for pure validation. A caller may supply durable IDs after validation. */
export function planCanvasNodeReferences(
  project: Project,
  node: CanvasNode,
  args: CanvasReferenceInput,
  newId = (index: number) => `preflight-reference-${index}`,
) {
  if (
    !['image', 'video', 'audio', 'text'].includes(node.kind) ||
    (args.sourceNodeIds === undefined) === (args.references === undefined)
  )
    throw new Error('请为图片/视频/音频/文本节点提供 sourceNodeIds 或 references 中的一项');
  const old = project.edges.filter(edge => edge.target === node.id && edge.role !== 'derived');
  if (
    args.sourceNodeIds &&
    (old.some(edge => edge.sourceMemberId || edge.sourceOutputIndex !== undefined) ||
      new Set(old.map(edge => edge.source)).size !== old.length)
  )
    throw new Error('此节点包含固定批次或堆叠引用，请保留这些连接并在画布中调整；工具不会改写其版本绑定');
  const slots: CanvasReferenceSlot[] =
    args.references ?? args.sourceNodeIds!.map(sourceNodeId => ({ sourceNodeId, role: 'reference' }));
  const key = (edge: CanvasEdge) =>
    JSON.stringify([edge.source, edge.role, edge.sourceMemberId, edge.sourceOutputIndex]);
  const usedIds = new Set(project.edges.map(edge => edge.id));
  const lookup = (id: string) => {
    const found = project.nodes.find(n => n.id === id);
    if (!found) throw new Error(`节点不存在：${id}`);
    return found;
  };
  const edges: CanvasEdge[] = slots.map(({ sourceNodeId, ...slot }, index) => {
    const source = lookup(sourceNodeId);
    if (
      sourceNodeId === node.id ||
      !['text', 'image', 'video', 'audio', 'stack'].includes(source.kind) ||
      (slot.sourceMemberId !== undefined && slot.sourceOutputIndex !== undefined) ||
      (['image', 'text'].includes(node.kind) && slot.role !== 'reference')
    )
      throw new Error('无效引用来源、版本或角色');
    if (
      node.kind === 'audio' &&
      (!['audio', 'video'].includes(source.kind) ||
        slot.role !== 'reference' ||
        slot.sourceMemberId ||
        slot.sourceOutputIndex !== undefined)
    )
      throw new Error('音频节点只能连入音频或视频节点作为参考');
    if (slot.sourceMemberId && (source.kind !== 'stack' || lookup(slot.sourceMemberId).stackId !== source.id))
      throw new Error('固定成员不属于指定堆叠');
    if (slot.sourceOutputIndex !== undefined && !['image', 'video'].includes(source.kind))
      throw new Error('批次引用必须来自图片或视频节点');
    let id = newId(index);
    while (usedIds.has(id)) id += '-next';
    usedIds.add(id);
    const candidate: CanvasEdge = { id, source: sourceNodeId, target: node.id, ...slot };
    return { ...(old.find(edge => key(edge) === key(candidate)) ?? candidate) };
  });
  if (new Set(edges.map(key)).size !== edges.length)
    throw new Error('不支持重复的同源同角色引用；不同版本请创建复用对应素材的节点');
  const candidate = { ...project, edges: [...project.edges.filter(edge => !old.includes(edge)), ...edges] };
  const references = orderedReferences(candidate, node.id);
  for (const reference of node.kind !== 'image' || args.references ? references : [])
    if (reference.text === undefined && (!reference.assetId || !project.assets[reference.assetId]))
      throw new Error('参考素材尚未落盘或版本不可用；不接受未生成的未来输出');
  if (
    node.promptDocument?.parts.some(part => part.type === 'reference' && !edges.some(edge => edge.id === part.edgeId))
  )
    throw new Error('请先更新提示词中的内联引用，再移除连接');
  return { edges, oldEdgeIds: old.map(edge => edge.id), references };
}

/** Plan only: never mutates the snapshot, persists assets, or starts generation.
 * Single and batch tools must use this same planner before and at commit. */
export function planCanvasNodeUpdate(
  project: Project,
  node: CanvasNode,
  input: CanvasNodePatch,
  checks: NodeEditChecks,
  validate = true,
): Command[] {
  checks.writable(node);
  const { promptParts, prompt, pins, compositionPatch, annotation, ...patch } = input;
  if (compositionPatch !== undefined) {
    if (patch.composition !== undefined) throw Error('composition and compositionPatch are mutually exclusive');
    if (!node.composition) throw Error('No saved composition; save a full composition first');
    patch.composition = patchComposition(node.composition, compositionPatch);
  }
  if (!Object.keys(input).length) throw new Error('没有可执行的修改');
  if (
    node.kind !== 'text' &&
    (patch.textStyle !== undefined ||
      patch.noteColor !== undefined ||
      patch.textFormat !== undefined ||
      patch.textAppearance !== undefined)
  )
    throw new Error('便签样式仅适用于文本节点');
  if ([patch.title, patch.text, prompt].some(value => typeof value === 'string' && value.includes('\0')))
    throw new Error('节点文字包含无效字符');
  if (
    patch.config &&
    (
      [
        ['model', 300],
        ['ratio', 50],
        ['resolution', 50],
        ['mode', 100],
      ] as const
    ).some(
      ([key, max]) =>
        !patch.config![key].trim() || patch.config![key].length > max || patch.config![key].includes('\0'),
    )
  )
    throw new Error('生成配置字段无效或超出长度限制');
  const commands: Command[] = [];
  if (patch.batchPrimaryIndex !== undefined) {
    if (node.kind !== 'image' || Object.keys(input).some(key => key !== 'batchPrimaryIndex'))
      throw new Error('设置生成结果主图须单独提交 batchPrimaryIndex');
    return [selectBatchPrimaryCommand(project, node.id, patch.batchPrimaryIndex)];
  }
  if (annotation !== undefined) {
    // Same guarded command as the UI annotation editor; human annotations stay protected by the store.
    commands.push({
      type: 'set_node_annotation',
      nodeId: node.id,
      actor: 'agent',
      expected: annotationIdentity(node, project.nodes),
      annotation:
        annotation === null
          ? null
          : { ...annotation, schemaVersion: 1, author: 'agent', updatedAt: new Date().toISOString() },
    });
    if (Object.keys(input).every(key => key === 'annotation' || key === 'pins') && pins === undefined) return commands;
  }
  if (pins !== undefined) {
    if (!isPinColors(pins)) throw new Error('Pin 必须是至多 16 个不重复的小写六位颜色');
    // Translate an absolute set into the same guarded commands as the native UI.
    // The enclosing batch is atomic; no intermediate clear is persisted.
    let preview = project;
    for (const color of [null, ...pins]) {
      const command = createPinCommand(preview, node.id, color);
      commands.push(command);
      preview = applyCommand(preview, command);
    }
    if (Object.keys(input).every(key => key === 'pins' || key === 'annotation')) return commands;
  }
  for (const [field, kind] of [
    ['favoriteVideo', 'video'],
    ['favoriteImage', 'image'],
    ['favoriteAudio', 'audio'],
    ['favoriteText', 'text'],
  ] as const)
    if (patch[field] !== undefined) {
      if (node.kind !== kind) throw new Error('收藏字段与节点类型不符');
      if (patch[field]) {
        if (kind === 'text') {
          if (!(patch.text ?? node.text)?.trim()) throw new Error('文本尚无内容，不能收藏');
        } else {
          const assetId = patch.assetId ?? node.assetId;
          if (!assetId) throw new Error('素材尚未就绪，不能收藏');
          checks.asset(assetId, kind);
        }
      }
    }
  if (node.kind === 'group' || node.kind === 'stack') {
    if (Object.keys(input).some(key => !['title', 'x', 'y', 'pins', 'annotation'].includes(key)))
      throw new Error(
        node.kind === 'group'
          ? '分组支持修改名称；内容编辑请指定组内节点'
          : '堆叠支持修改名称和 x/y 位置；内容编辑请指定成员节点',
      );
    if (patch.title !== undefined) commands.push({ type: 'patch_node', id: node.id, patch: { title: patch.title } });
    if (patch.x !== undefined || patch.y !== undefined) {
      const dx = (patch.x ?? node.x) - node.x,
        dy = (patch.y ?? node.y) - node.y;
      const members = canvasMoveMembers(project, node);
      if (members.length > 1000) throw new Error('整体移动最多影响 1000 个节点');
      for (const member of members) {
        checks.writable(member);
        if (Math.abs(member.x + dx) > 100000 || Math.abs(member.y + dy) > 100000)
          throw new Error('成员移动超出坐标范围');
      }
      commands.push({
        type: 'move_nodes',
        moves: members.map(member => ({ id: member.id, x: member.x + dx, y: member.y + dy })),
      });
    }
  } else if (node.kind === 'html') {
    if (
      Object.keys(patch).some(key => !['title', 'html', 'x', 'y', 'width', 'height'].includes(key)) ||
      prompt !== undefined ||
      promptParts !== undefined
    )
      throw new Error('网页节点支持修改标题、位置、尺寸和 html 源码');
    if (Object.keys(patch).length) commands.push({ type: 'patch_node', id: node.id, patch });
  } else {
    if (!['text', 'image', 'video', 'audio'].includes(node.kind)) throw new Error('当前节点类型不支持编辑');
    if (node.kind === 'text' && patch.assetId) throw new Error('文本节点不接受媒体素材 ID');
    if (node.kind !== 'text' && patch.text !== undefined) throw new Error('媒体节点请使用 prompt 字段');
    if (patch.assetId) checks.asset(patch.assetId, node.kind as 'image' | 'video' | 'audio');
    if (promptParts && prompt !== undefined) throw new Error('prompt 与 promptParts 只能提供一项');
    if (prompt !== undefined && hasPromptReferences(node.promptDocument))
      throw new Error('已有内联引用，请使用 promptParts 保留引用；禁止静默丢失引用');
    if (promptParts) {
      const document = { version: 1 as const, parts: promptParts };
      assertPromptDocument(document);
      for (const part of document.parts)
        if (
          part.type === 'reference' &&
          !project.edges.some(
            edge =>
              edge.id === part.edgeId &&
              edge.source === part.sourceNodeId &&
              edge.target === node.id &&
              edge.role === 'reference',
          )
        )
          throw new Error('提示词引用未连接到此节点');
    }
    if (promptParts || prompt !== undefined) {
      const document = promptParts ? { version: 1 as const, parts: promptParts } : null;
      commands.push({
        type: 'set_node_prompt',
        nodeId: node.id,
        prompt: document ? promptDocumentText(document) : prompt!,
        promptDocument: document,
        expected: { prompt: node.prompt ?? null, promptDocument: node.promptDocument ?? null },
      });
    }
    if (Object.keys(patch).length) commands.push({ type: 'patch_node', id: node.id, patch });
  }
  if (!commands.length) throw new Error('没有可执行的修改');
  // Shared command validation also catches invalid resulting member geometry. A batch validates
  // all items in one pass instead (each pass clones and asserts the whole project).
  if (validate) applyCommand(project, { type: 'batch', commands });
  return commands;
}
