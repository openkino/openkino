import { createNode } from '../domain/domain';
import type { Project, Command } from './types';
import {
  productionPlanSchema,
  replaceProductionPlan,
  validatePlanLinks,
  type ProductionPlan,
} from '../domain/production-plan';

export function createProductionPlan(project: Project, nodeId: string, title: string, draft: ProductionPlan): Command {
  const plan = productionPlanSchema.parse(draft);
  if (plan.revision !== 0) throw Error('新计划必须从版本0开始');
  validatePlanLinks(project, plan);
  const node = {
    ...createNode('html', -project.viewport.x + 80, -project.viewport.y + 80),
    id: nodeId,
    title,
    height: 260,
    productionPlan: plan,
  };
  return { type: 'create_node', node };
}
export function archiveProductionPlan(project: Project, nodeId: string, expectedRevision: number, archived: boolean) {
  const plan = project.nodes.find(node => node.id === nodeId)?.productionPlan;
  if (!plan) throw Error('制作计划不存在');
  return replaceProductionPlan(project, nodeId, expectedRevision, { ...plan, archived });
}
export function emptyProductionPlan(scope: ProductionPlan['scope'] = { kind: 'canvas' }): ProductionPlan {
  return {
    schemaVersion: 1,
    revision: 0,
    archived: false,
    requirements: {
      brief: '',
      duration: { mode: 'fixed', frames: 900 },
      ratio: '16:9',
      language: '中文',
      assumptions: [],
      audio: 'undecided',
      delivery: ['editable'],
    },
    scope,
    shots: [],
  };
}
export function productionInventory(project: Project, scope: ProductionPlan['scope'], offset = 0, limit = 30) {
  const cutNode = scope.kind === 'cut' ? project.nodes.find(node => node.id === scope.nodeId) : undefined;
  if (scope.kind === 'cut' && !cutNode?.edit) throw Error('剪辑节点范围不存在');
  if (scope.kind === 'selection' && scope.nodeIds.some(id => !project.nodes.some(node => node.id === id)))
    throw Error('选择范围已变化，请重新选择');
  const selected = new Set(scope.kind === 'selection' ? scope.nodeIds : []);
  // Include all descendants of selected containers, including hidden/stack members.
  if (scope.kind === 'selection') {
    for (let count = -1; count !== selected.size;) {
      count = selected.size;
      for (const node of project.nodes)
        if ((node.parentId && selected.has(node.parentId)) || (node.stackId && selected.has(node.stackId)))
          selected.add(node.id);
    }
  }
  const cutAssets = new Set(
    (cutNode?.edit?.sources ?? []).flatMap(id => {
      const node = project.nodes.find(node => node.id === id);
      return node?.assetId ? [node.assetId] : [];
    }),
  );
  const nodes = project.nodes.filter(
    node =>
      node.assetId &&
      project.assets[node.assetId] &&
      (scope.kind === 'canvas' ||
        (scope.kind === 'selection' && selected.has(node.id)) ||
        (scope.kind === 'cut' && cutAssets.has(node.assetId))),
  );
  const entries = nodes.map(node => ({
    nodeId: node.id,
    title: node.title,
    assetId: node.assetId!,
    kind: project.assets[node.assetId!].kind,
    duration: project.assets[node.assetId!].duration,
    origin: 'unknown' as const,
    review: 'not_reviewed' as const,
  }));
  // Frozen cut media may outlive the original node. Inventory it explicitly.
  if (scope.kind === 'cut')
    for (const assetId of cutAssets)
      if (!entries.some(row => row.assetId === assetId) && project.assets[assetId]) {
        const asset = project.assets[assetId];
        entries.push({
          nodeId: cutNode!.id,
          title: asset.name,
          assetId,
          kind: asset.kind,
          duration: asset.duration,
          origin: 'unknown',
          review: 'not_reviewed',
        });
      }
  return {
    scope,
    total: entries.length,
    entries: entries.slice(offset, offset + limit),
    nextOffset: offset + limit < entries.length ? offset + limit : null,
    coverage: 'metadata_only',
    paid: false,
  };
}
