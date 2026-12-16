import { z } from 'zod';
import type { CanvasNode } from '../ipc/types';
import { CANVAS_TEXT_MAX_BYTES } from './canvas-text-limit';

const clean = (max: number) =>
  z
    .string()
    .max(max)
    .refine(s => !s.includes('\0'), '标注不能包含 NUL');
const assetId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const containerSnapshotSchema = z
  .object({
    primaryId: assetId.nullable(),
    members: z
      .array(
        z
          .object({
            nodeId: assetId,
            kind: z.string().max(20),
            assetId: assetId.nullable(),
            text: clean(CANVAS_TEXT_MAX_BYTES).optional(),
            primaryId: assetId.nullable(),
          })
          .strict(),
      )
      .max(2000),
  })
  .strict();
export function containerAnnotationSnapshot(node: CanvasNode, nodes: readonly CanvasNode[]) {
  const children = new Map<string, CanvasNode[]>();
  for (const n of nodes)
    for (const id of new Set([n.parentId, n.stackId].filter((x): x is string => !!x))) {
      const list = children.get(id) ?? [];
      list.push(n);
      children.set(id, list);
    }
  const found = new Map<string, CanvasNode>(),
    pending = [...(children.get(node.id) ?? [])];
  while (pending.length) {
    const n = pending.pop()!;
    if (n.id === node.id || found.has(n.id)) continue;
    found.set(n.id, n);
    pending.push(...(children.get(n.id) ?? []));
  }
  return {
    primaryId: node.stackPrimaryId ?? null,
    members: [...found.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(n => ({
        nodeId: n.id,
        kind: n.kind,
        assetId: n.assetId ?? null,
        ...(n.kind === 'text' ? { text: n.text ?? '' } : {}),
        primaryId: n.stackPrimaryId ?? null,
      })),
  };
}
export const annotationEvidenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('metadata') }).strict(),
  z.object({ kind: z.literal('container'), snapshot: containerSnapshotSchema }).strict(),
  z.object({ kind: z.literal('image'), assetId }).strict(),
  z
    .object({
      kind: z.literal('video'),
      assetId,
      sampledTimes: z.array(z.number().finite().min(0).max(86400)).min(1).max(16),
    })
    .strict(),
  z.object({ kind: z.literal('text'), text: clean(CANVAS_TEXT_MAX_BYTES) }).strict(),
]);
export const annotationPayloadSchema = z
  .object({
    category: clean(100).optional(),
    tags: z
      .array(
        clean(80)
          .min(1)
          .refine(s => s === s.trim(), '标签不能含首尾空格'),
      )
      .max(32)
      .refine(tags => new Set(tags.map(s => s.normalize('NFC').toLowerCase())).size === tags.length, '标签不能重复'),
    purpose: clean(500).optional(),
    usageStatus: z.enum(['active', 'candidate', 'disabled']),
    description: clean(4000).optional(),
    evidence: annotationEvidenceSchema,
    analysisVersion: clean(80).min(1).optional(),
  })
  .strict();
export const nodeAnnotationSchema = annotationPayloadSchema
  .extend({
    schemaVersion: z.literal(1),
    author: z.enum(['human', 'agent']),
    updatedAt: z.iso.datetime(),
  })
  .strict();
export type NodeAnnotation = z.infer<typeof nodeAnnotationSchema>;
export type AnnotationPayload = z.infer<typeof annotationPayloadSchema>;

export function annotationStatus(node: CanvasNode, nodes?: readonly CanvasNode[]): 'missing' | 'current' | 'stale' {
  const evidence = node.annotation?.evidence;
  if (!evidence) return 'missing';
  if (evidence.kind === 'metadata') return 'current';
  if (evidence.kind === 'container')
    return nodes &&
      ['group', 'stack'].includes(node.kind) &&
      JSON.stringify(containerAnnotationSnapshot(node, nodes)) === JSON.stringify(evidence.snapshot)
      ? 'current'
      : 'stale';
  if (evidence.kind === 'text')
    return node.kind === 'text' && (node.text ?? '') === evidence.text ? 'current' : 'stale';
  return node.kind === evidence.kind && node.assetId === evidence.assetId ? 'current' : 'stale';
}

/** Layout, title, configuration and relations deliberately do not affect this CAS identity. */
export function annotationIdentity(node: CanvasNode, nodes?: readonly CanvasNode[]) {
  return {
    annotation: node.annotation ?? null,
    assetId: node.assetId ?? null,
    text: node.kind === 'text' ? (node.text ?? '') : null,
    ...(['group', 'stack'].includes(node.kind)
      ? { container: nodes ? containerAnnotationSnapshot(node, nodes) : undefined }
      : {}),
  };
}

export function annotationProjection(node: CanvasNode, nodes?: readonly CanvasNode[]) {
  const status = annotationStatus(node, nodes),
    a = status === 'current' ? node.annotation : undefined;
  return {
    annotationStatus: status,
    category: a?.category,
    tags: a?.tags,
    annotationTags: a?.tags.join('\n'),
    description: a?.description,
    purpose: a?.purpose,
    usageStatus: a?.usageStatus,
  };
}
