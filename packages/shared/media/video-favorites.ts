import type { CanvasNode, Command, Project } from '../ipc/types';
import { favoriteSummary, normalizeFavoriteTitle } from '../domain/favorite-title';
import { applyCommand } from '../domain/domain';

/** Saved video favorites are metadata; listing them never reads media files. */
export function favoriteVideos(project: Pick<Project, 'nodes' | 'assets'>) {
  return favoriteMedia(project).filter(node => node.kind === 'video');
}

function compareFavoriteOrder(a: CanvasNode, b: CanvasNode): number {
  const key = (node: CanvasNode) =>
    node.kind === 'video' ? favoriteSummary(node.title)?.split('_').map(Number) : undefined;
  const left = key(a),
    right = key(b);
  if (!left || !right) return left ? -1 : right ? 1 : 0;
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  // Stable sort preserves the existing order of versions within a group.
  return 0;
}

export function favoriteMedia(project: Pick<Project, 'nodes' | 'assets'>) {
  return project.nodes
    .filter(node =>
      node.kind === 'text'
        ? node.favoriteText && node.text?.trim()
        : node.assetId &&
          project.assets[node.assetId]?.kind === node.kind &&
          ((node.kind === 'video' && node.favoriteVideo) ||
            (node.kind === 'image' && node.favoriteImage) ||
            (node.kind === 'audio' && node.favoriteAudio)),
    )
    .sort(compareFavoriteOrder);
}
/** Explicit, undoable metadata migration. Never renumber or deduplicate versions. */
export function normalizeFavoriteVideoNamesCommand(project: Project): Command | undefined {
  const commands = favoriteVideos(project).flatMap(node => {
    const title = normalizeFavoriteTitle(node.title);
    return title === node.title ? [] : [{ type: 'patch_node' as const, id: node.id, patch: { title } }];
  });
  if (!commands.length) return undefined;
  const command: Command = { type: 'batch', commands };
  applyCommand(project, command);
  return command;
}
