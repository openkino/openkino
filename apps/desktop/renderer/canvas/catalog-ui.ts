import type { CatalogMutation, LibrarySnapshot } from "../../../../packages/shared/domain/library";
import type { LibraryFolder, TemplateRecord } from "../../../../packages/shared/ipc/types";
import { selectionBounds } from "../../../../packages/shared/domain/geometry";

export const catalogMediaKind = {
  image: "desktop.image",
  video: "desktop.video",
  audio: "desktop.audio",
  font: "catalog.font",
  lut: "catalog.lut",
  model: "desktop.media.preview.model",
} as const;

export interface FolderScope {
  sourceProjectId: string;
  folderId: string;
}
export function catalogEntries(
  catalog: LibrarySnapshot,
  scope: FolderScope | undefined,
  query: string,
  kind = "all",
) {
  const search = query.trim().toLocaleLowerCase();
  return catalog.entries.filter(
    ({ entry, asset, sourceProjectId, sourceProjectName }) =>
      (!scope ||
        (sourceProjectId === scope.sourceProjectId &&
          entry.folderId === scope.folderId)) &&
      (kind === "all" || asset.kind === kind) &&
      `${entry.name} ${sourceProjectName}`.toLocaleLowerCase().includes(search),
  );
}
export function folderTrail(
  folders: LibraryFolder[],
  folderId?: string,
): LibraryFolder[] {
  const result: LibraryFolder[] = [],
    visited = new Set<string>();
  while (folderId) {
    if (visited.has(folderId))
      throw new Error("文件夹结构存在循环，请重新加载素材库");
    visited.add(folderId);
    const folder = folders.find((item) => item.id === folderId);
    if (!folder) throw new Error("文件夹已不存在，请返回全部素材");
    result.unshift(folder);
    folderId = folder.parentId;
  }
  return result;
}
export function catalogDialogMutation(
  input: CatalogMutation,
  name: string,
  parentId?: string,
): CatalogMutation {
  const change = input.change;
  if (!change.next) return input;
  if (!name.trim()) throw new Error("请输入名称");
  if (change.kind === "entry") {
    const { folderId: _folder, ...entry } = change.next;
    return {
      ...input,
      change: {
        ...change,
        next: {
          ...entry,
          name: name.trim(),
          ...(parentId ? { folderId: parentId } : {}),
        },
      },
    };
  }
  if (change.kind === "folder") {
    const { parentId: _parent, ...folder } = change.next;
    return {
      ...input,
      change: {
        ...change,
        next: {
          ...folder,
          name: name.trim(),
          ...(parentId ? { parentId } : {}),
        },
      },
    };
  }
  throw new Error("此记录需要使用专用编辑器");
}
export function templatePreviewBounds(template: TemplateRecord) {
  const bounds = selectionBounds(template.nodes);
  return bounds
    ? {
        x: bounds.x - 24,
        y: bounds.y - 24,
        width: Math.max(1, bounds.width + 48),
        height: Math.max(1, bounds.height + 48),
      }
    : { x: 0, y: 0, width: 480, height: 260 };
}
