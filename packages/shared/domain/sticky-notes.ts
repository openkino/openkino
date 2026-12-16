import type { CanvasNode, Project } from "../ipc/types";
import { desktopMessage } from "../i18n/desktop-i18n";

export { NOTE_COLORS, type NoteColor } from "./note-colors";
export const STORY_LABELS = { sequence: "接着", cause: "导致", contrast: "对照" } as const;

export class NoteWriteError extends Error {
  constructor(readonly id: "stickyNote.missing" | "stickyNote.locked" | "stickyNote.generating") {
    super(desktopMessage("zh-CN", id));
  }
}

export function assertNoteWritable(project: Project, nodeId: string) {
  const node = project.nodes.find(item => item.id === nodeId);
  if (!node || node.kind !== "text") throw new NoteWriteError("stickyNote.missing");
  let current: CanvasNode | undefined = node;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current.id) || current.locked) throw new NoteWriteError("stickyNote.locked");
    seen.add(current.id);
    const parentId: CanvasNode["parentId"] = current.parentId;
    current = project.nodes.find(item => item.id === parentId);
  }
  if (
    project.tasks.some(
      task => ["queued", "running"].includes(task.status) && (task.nodeId === nodeId || task.resultNodeId === nodeId),
    )
  ) {
    throw new NoteWriteError("stickyNote.generating");
  }
  return node;
}
