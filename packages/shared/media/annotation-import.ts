import { z } from 'zod';
import {
  annotationIdentity,
  annotationPayloadSchema,
  containerAnnotationSnapshot,
  containerSnapshotSchema,
} from '../domain/node-annotation';
import type { Command, Project } from '../ipc/types';
const row = z.object({
  nodeId: z.string().min(1).max(160),
  assetId: z.string().nullable().optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  description: z.string().optional(),
  usageStatus: z.string().optional(),
  textRecord: z.string().optional(),
  containerSnapshot: containerSnapshotSchema.optional(),
  evidence: z.object({ actualTimes: z.array(z.number()).optional(), basis: z.string().optional() }).optional(),
});
const document = z.object({ schemaVersion: z.literal(1), projectId: z.string(), nodes: z.array(row).max(2000) });
export type AnnotationImportStatus =
  | 'duplicateNode'
  | 'missingNode'
  | 'locked'
  | 'manual'
  | 'assetConflict'
  | 'textConflict'
  | 'containerConflict'
  | 'missingEvidence'
  | 'invalid'
  | 'videoTimesChanged'
  | 'ready';
export interface AnnotationImportRow {
  nodeId: string;
  title: string;
  assetId: string | null;
  usageStatus: 'candidate' | 'disabled';
  status: AnnotationImportStatus;
  command?: Command;
}
export function previewAnnotationImport(input: unknown, project: Project): AnnotationImportRow[] {
  const data = document.parse(input);
  if (data.projectId !== project.id) throw new Error('索引属于其他项目，不能导入当前画布');
  const counts = new Map<string, number>();
  for (const r of data.nodes) counts.set(r.nodeId, (counts.get(r.nodeId) ?? 0) + 1);
  return data.nodes.map(r => {
    const n = project.nodes.find(n => n.id === r.nodeId),
      title = n?.title ?? r.nodeId;
    const usageStatus =
      /^(停用|作废)/.test(title) || r.usageStatus === 'disabled_by_current_title' || r.usageStatus === 'disabled'
        ? ('disabled' as const)
        : ('candidate' as const);
    const summary = { nodeId: r.nodeId, title, assetId: r.assetId ?? null, usageStatus };
    const blocked = (status: AnnotationImportStatus): AnnotationImportRow => ({ ...summary, status });
    if (counts.get(r.nodeId)! > 1) return blocked('duplicateNode');
    if (!n) return blocked('missingNode');
    const visited = new Set<string>(),
      ancestors = [n];
    while (ancestors.length) {
      const owner = ancestors.pop()!;
      if (visited.has(owner.id)) continue;
      visited.add(owner.id);
      if (owner.locked) return blocked('locked');
      for (const id of [owner.parentId, owner.stackId]) {
        const parent = project.nodes.find(n => n.id === id);
        if (parent) ancestors.push(parent);
      }
    }
    if (n.annotation?.author === 'human') return blocked('manual');
    if ((n.assetId ?? null) !== (r.assetId ?? null)) return blocked('assetConflict');
    if (n.kind === 'text' && r.textRecord !== (n.text ?? '')) return blocked('textConflict');
    if (
      ['group', 'stack'].includes(n.kind) &&
      JSON.stringify(r.containerSnapshot) !== JSON.stringify(containerAnnotationSnapshot(n, project.nodes))
    )
      return blocked('containerConflict');
    const evidence =
      n.assetId && (n.kind === 'image' || n.kind === 'video')
        ? n.kind === 'image'
          ? { kind: 'image' as const, assetId: n.assetId }
          : { kind: 'video' as const, assetId: n.assetId, sampledTimes: r.evidence?.actualTimes ?? [] }
        : n.kind === 'text'
          ? { kind: 'text' as const, text: n.text ?? '' }
          : ['group', 'stack'].includes(n.kind)
            ? { kind: 'container' as const, snapshot: containerAnnotationSnapshot(n, project.nodes) }
            : { kind: 'metadata' as const };
    if ((n.kind === 'image' || n.kind === 'video') && (!n.assetId || r.evidence?.basis !== 'observed_media'))
      return blocked('missingEvidence');
    const payload = annotationPayloadSchema.safeParse({
      category: r.category,
      tags: r.tags ?? [],
      description: r.description,
      usageStatus,
      evidence,
    });
    if (!payload.success) return blocked('invalid');
    if (
      evidence.kind === 'video' &&
      (project.assets[evidence.assetId]?.duration === undefined ||
        evidence.sampledTimes.some(t => t >= project.assets[evidence.assetId].duration!))
    )
      return blocked('videoTimesChanged');
    return {
      ...summary,
      status: 'ready',
      command: {
        type: 'set_node_annotation',
        nodeId: n.id,
        actor: 'agent',
        expected: annotationIdentity(n, project.nodes),
        annotation: { ...payload.data, schemaVersion: 1, author: 'agent', updatedAt: new Date().toISOString() },
      },
    };
  });
}
