import { createHash, randomUUID } from 'node:crypto';
import { createNode } from '../../../../packages/shared/domain/domain';
import { mediaVersionIds } from '../../../../packages/shared/media/media-versions';
import { avoidMediaOverlap } from '../../../../packages/shared/media/media-placement';
import { imageNodeFit } from '../../../../packages/shared/media/image-node-fit';
import { LAYOUT } from '../../../../packages/shared/domain/layout-rules';
import type { CanvasNode, Command, MediaAsset, Project } from '../../../../packages/shared/ipc/types';

type Store = {
  get(id: string): Project;
  dispatch(command: Command, id?: string): Promise<Project>;
  dispatchPrepared?(
    prepare: (project: Project) => Command,
    id: string,
    validate: (project: Project) => void,
  ): Promise<Project>;
};
/** An export records the composition or timeline version it was rendered from. */
export const verifiableExportRevision = (revision: string) => /^(composition|timeline):.+/.test(revision);
export type EditOutputReceipt = { assetId: string; outputNodeId: string; version: number; duplicate: boolean };
const pending = new Map<string, Promise<unknown>>();

/** Both code renders and timeline exports use this atomic, retry-safe output path. */
export async function persistEditOutput(
  store: Store,
  input: {
    projectId: string;
    sourceEditNodeId: string;
    revision: string;
    exportId: string;
    name: string;
    newOutput?: boolean;
    loadAsset(): Promise<MediaAsset>;
    sourcePatch?: Partial<CanvasNode> | ((asset: MediaAsset, source: CanvasNode) => Partial<CanvasNode>);
    validate?(project: Project): void;
    publish?(prepare: (project: Project) => Command): Promise<Project>;
  },
): Promise<EditOutputReceipt> {
  const key = `${input.projectId}:${input.sourceEditNodeId}`;
  const previous = pending.get(key);
  const task = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(async () => {
    const project = store.get(input.projectId);
    const source = project.nodes.find(node => node.id === input.sourceEditNodeId);
    if (!source?.edit) throw new Error('成片来源不是有效的剪辑节点');
    const sourceProjectId = source.edit.projectId;
    if (!verifiableExportRevision(input.revision)) throw new Error('成片缺少可验证的来源版本');
    const receiptId = createHash('sha256').update(input.exportId).digest('hex');
    const outputs = (value: Project) =>
      value.nodes.filter(
        node =>
          node.kind === 'video' &&
          !node.edit &&
          !node.workFile &&
          node.editOutput?.sourceEditNodeId === source.id &&
          value.edges.some(edge => edge.source === source.id && edge.target === node.id && edge.role === 'derived'),
      );
    for (const output of outputs(project)) {
      const receipt = output.editOutput?.exports.find(item => item.id === receiptId);
      if (!receipt) continue;
      const versions = mediaVersionIds(project, output);
      if (!project.assets[receipt.assetId] || !versions.includes(receipt.assetId))
        throw new Error('已保存导出回执的素材缺失，请先恢复素材');
      return {
        assetId: receipt.assetId,
        outputNodeId: output.id,
        version: versions.indexOf(receipt.assetId) + 1,
        duplicate: true,
      };
    }
    const asset = await input.loadAsset();
    if (asset.kind !== 'video') throw new Error('剪辑成片必须是已保存的视频素材');
    input.validate?.(store.get(input.projectId));
    let result!: EditOutputReceipt;
    const prepare = (current: Project): Command => {
      input.validate?.(current);
      const node = current.nodes.find(item => item.id === source.id);
      if (!node?.edit || node.edit.projectId !== sourceProjectId)
        throw new Error('导出期间剪辑来源已改变，请重新确认成片来源');
      const writable = (candidate: CanvasNode) => {
        const receiptAssets = new Set(candidate.editOutput?.exports.map(item => item.assetId));
        const versions = mediaVersionIds(current, candidate);
        const protectedIds = new Set<string>();
        const ancestors = [candidate];
        while (ancestors.length) {
          const parent = ancestors.pop()!;
          if (protectedIds.has(parent.id)) continue;
          if (parent.locked) return false;
          protectedIds.add(parent.id);
          for (const id of [parent.parentId, parent.stackId]) {
            const next = current.nodes.find(item => item.id === id);
            if (next) ancestors.push(next);
          }
        }
        return (
          candidate.assetId === candidate.editOutput?.exports.at(-1)?.assetId &&
          versions.length === receiptAssets.size &&
          versions.every(id => receiptAssets.has(id))
        );
      };
      const existing = input.newOutput ? undefined : outputs(current).filter(writable).at(-1);
      const fresh = createNode('video');
      // Size first, then sit one layout gap right of the edit node (moving down only
      // when blocked) so the derived edge reads left to right.
      const fitted = {
        ...fresh,
        ...imageNodeFit(fresh, asset),
        title: input.name,
        x: node.x + node.width + LAYOUT.nodeGap,
        y: node.y,
      };
      const output =
        existing ??
        avoidMediaOverlap(
          [fitted],
          current.nodes.filter(item => !item.stackId),
          Infinity,
          true,
        )[0];
      const versions = existing ? mediaVersionIds(current, existing) : [];
      const patch = {
        ...imageNodeFit(output, asset),
        assetId: asset.id,
        mediaVersionAssetIds: [...new Set([...versions, asset.id])],
        editOutput: {
          sourceEditNodeId: node.id,
          revision: input.revision,
          exports: [
            ...(existing?.editOutput?.exports ?? []),
            { id: receiptId, assetId: asset.id, revision: input.revision },
          ],
        },
      };
      result = { assetId: asset.id, outputNodeId: output.id, version: versions.length + 1, duplicate: false };
      return {
        type: 'batch',
        commands: [
          { type: 'add_asset', asset },
          ...(existing
            ? [{ type: 'patch_node' as const, id: output.id, patch }]
            : [
                { type: 'create_node' as const, node: { ...output, ...patch } },
                {
                  type: 'connect' as const,
                  edge: { id: randomUUID(), source: node.id, target: output.id, role: 'derived' as const },
                },
              ]),
          {
            type: 'patch_node',
            id: node.id,
            patch: {
              ...(typeof input.sourcePatch === 'function' ? input.sourcePatch(asset, node) : input.sourcePatch),
              ...imageNodeFit(node, asset),
              assetId: asset.id,
              mediaVersionAssetIds: [...new Set([...mediaVersionIds(current, node), asset.id])],
            },
          },
        ],
      };
    };
    if (input.publish) await input.publish(prepare);
    else if (store.dispatchPrepared)
      await store.dispatchPrepared(prepare, input.projectId, input.validate ?? (() => {}));
    else await store.dispatch(prepare(store.get(input.projectId)), input.projectId);
    const saved = store.get(input.projectId);
    if (!saved.assets[asset.id] || saved.nodes.find(item => item.id === result.outputNodeId)?.assetId !== asset.id)
      throw new Error('成片持久化校验失败');
    return result;
  });
  pending.set(key, task);
  try {
    return await task;
  } finally {
    if (pending.get(key) === task) pending.delete(key);
  }
}
