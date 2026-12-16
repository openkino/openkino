import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { applyCommand } from '../../../../packages/shared/domain/domain';
import { canvasHtmlRevision, canvasNodeVersion } from './canvas-node-version';
import { canvasNodeLink } from '../../../../packages/shared/domain/canvas-link';
import type { Command, Project } from '../../../../packages/shared/ipc/types';
import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
const stamp = (p: Project) =>
  createHash('sha256')
    .update(JSON.stringify([p.nodes, p.edges, p.assets]))
    .digest('hex');
export class CanvasShortcutPlans {
  private plans = new Map<
    string,
    {
      owner: string;
      operationId: string;
      projectId: string;
      stamp: string;
      expires: number;
      command: Command;
      affectedNodeIds: string[];
      createdNodeIds: string[];
      sourceIds: string[];
    }
  >();

  release(owner: string) {
    for (const [id, p] of this.plans) if (p.owner === owner) this.plans.delete(id);
  }

  prepare(owner: string, operationId: string, project: Project, command: Command, sourceIds: string[] = []) {
    if (Buffer.byteLength(JSON.stringify(command)) > 2 * 1024 * 1024) throw new Error('计划超过 2 MiB，请缩小选择范围');
    const next = applyCommand(project, command),
      before = new Map(project.nodes.map(n => [n.id, n]));
    const changed = next.nodes.filter(n => !isDeepStrictEqual(before.get(n.id), n));
    const created = changed.filter(n => !before.has(n.id)).map(n => n.id);
    const affected = [...new Set([...sourceIds, ...changed.map(n => n.id)])];
    if (affected.length > 1000) throw new Error('预设操作超过 1000 节点，请缩小范围');
    for (const [id, p] of this.plans) if (p.expires < Date.now()) this.plans.delete(id);
    const owned = [...this.plans].filter(([, p]) => p.owner === owner);
    while (owned.length >= 8) this.plans.delete(owned.shift()![0]);
    if (this.plans.size >= 64) this.plans.delete(this.plans.keys().next().value!);
    const planId = randomUUID();
    this.plans.set(planId, {
      owner,
      operationId,
      projectId: project.id,
      stamp: stamp(project),
      expires: Date.now() + 600000,
      command: structuredClone(command),
      affectedNodeIds: affected,
      createdNodeIds: created,
      sourceIds,
    });
    return {
      planId,
      operationId,
      status: 'prepared',
      committed: false,
      projectId: project.id,
      revision: project.revision,
      affectedCount: affected.length,
      createdCount: created.length,
      changedCount: changed.length,
      changes: changed
        .slice(0, 40)
        .map(n => ({ nodeId: n.id, title: n.title, kind: n.kind, x: n.x, y: n.y, parentId: n.parentId })),
      previewComplete: changed.length <= 40,
      expiresInSeconds: 600,
      nextAction: { tool: 'canvas_manage_nodes', arguments: { action: 'apply_plan', operationId, planId } },
      note: '计划固定成员与命令；节点、连线或素材变化会拒绝提交。预览不预留内容。',
    };
  }

  get(project: Project, planId: string, operationId: string, owner?: string) {
    const p = this.plans.get(planId);
    if (
      !p ||
      p.expires < Date.now() ||
      p.projectId !== project.id ||
      p.operationId !== operationId ||
      (owner !== undefined && owner !== p.owner)
    )
      throw new ToolRecoveryError('VERSION_CONFLICT', '计划过期或不属于当前操作／连接，请重新预览');
    if (p.stamp !== stamp(project))
      throw new ToolRecoveryError('VERSION_CONFLICT', '画布内容已变化，请重新预览；未覆盖修改');
    return {
      command: p.command,
      affectedNodeIds: p.affectedNodeIds,
      createdNodeIds: p.createdNodeIds,
      deletedNodeIds: [],
      restoredNodeIds: [],
      groupId: undefined as string | undefined,
    };
  }
}

export function canvasOutputs(project: Project, ids: string[]) {
  return [...new Set(ids)].flatMap(id => {
    const node = project.nodes.find(n => n.id === id);
    return node
      ? [
          {
            nodeId: id,
            title: node.title,
            kind: node.kind,
            ...(node.html
              ? { sourceRevision: canvasHtmlRevision(node.html), size: Buffer.byteLength(node.html.source) }
              : {}),
            ...(node.assetId ? { assetId: node.assetId } : {}),
            parentId: node.parentId,
            version: canvasNodeVersion(project, node),
            deepLink: canvasNodeLink(project.id, id),
          },
        ]
      : [];
  });
}
