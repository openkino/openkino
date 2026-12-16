import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { EditCard, NewEditCard } from "./CanvasEditChooser";
import { IconButton } from "./ui";

export const QUICK_OPEN_EDIT_EVENT = "openkino:quick-open-edit";
const lastKey = (projectId: string) => `openkino.lastOpenedEdit.${projectId}`;
const lastEdit = (projectId: string, edits: CanvasNode[]) =>
  edits.find(node => node.id === localStorage.getItem(lastKey(projectId))) ?? edits[0];
const remember = (projectId: string, id: string) => localStorage.setItem(lastKey(projectId), id);

type EditActions = { edits: CanvasNode[]; projectId: string; onOpen: (nodeId: string) => void; onCreate: () => void };

/** ⌘E (sent by the canvas keymap, with its own focus guards) opens the last-opened edit, else the first; with none it creates one. */
export function QuickOpenEditShortcut({ edits, projectId, onOpen, onCreate }: EditActions) {
  const activate = useRef<() => void>(undefined);
  activate.current = () => {
    const target = lastEdit(projectId, edits);
    if (!target) return onCreate();
    remember(projectId, target.id);
    onOpen(target.id);
  };
  useEffect(() => {
    const shortcut = () => activate.current!();
    window.addEventListener(QUICK_OPEN_EDIT_EVENT, shortcut);
    return () => window.removeEventListener(QUICK_OPEN_EDIT_EVENT, shortcut);
  }, []);
  return null;
}

/** The canvas rail's "剪辑" drawer: every edit on the canvas (click locates, double-click opens) and a card that creates an empty edit. */
export function EditsDrawer({
  edits,
  assets,
  projectId,
  onOpen,
  onLocate,
  onCreate,
  onClose,
}: EditActions & { assets: Project["assets"]; onLocate: (nodeId: string) => void; onClose: () => void }) {
  const t = useDesktopMessage();
  const current = lastEdit(projectId, edits)?.id;
  return (
    <aside className="drawer edits-drawer" aria-label={t("canvasRail.edits")}>
      <header>
        <strong>{t("canvasRail.edits")}</strong>
        <IconButton label={t("catalog.closeDrawer")} onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>
      <div className="drawer-scroll edits-drawer-list" role="list" aria-label={t("canvas.editChooser.canvasEdits")}>
        {edits.map(edit => (
          <EditCard
            key={edit.id}
            projectId={projectId}
            edit={edit}
            assets={assets}
            current={edit.id === current}
            onChoose={() => onLocate(edit.id)}
            onOpen={() => {
              remember(projectId, edit.id);
              onOpen(edit.id);
            }}
          />
        ))}
        <NewEditCard hint={t("canvas.editChooser.newEmpty")} onCreate={onCreate} />
      </div>
    </aside>
  );
}
