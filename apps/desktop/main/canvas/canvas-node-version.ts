import { createHash } from 'node:crypto';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import { canvasNodeSnapshot } from '../../../../packages/shared/domain/canvas-node-snapshot';
import { canvasHtmlContent } from '../../../../packages/shared/domain/canvas-html';
export { canvasNodeAncestors } from '../../../../packages/shared/domain/canvas-node-snapshot';

export function canvasNodeVersion(project: Project, node: CanvasNode) {
  return createHash('sha256')
    .update(JSON.stringify(canvasNodeSnapshot(project, node)))
    .digest('hex');
}

export function canvasHtmlRevision(html: NonNullable<CanvasNode['html']>) {
  return createHash('sha256').update(canvasHtmlContent(html)).digest('hex');
}
