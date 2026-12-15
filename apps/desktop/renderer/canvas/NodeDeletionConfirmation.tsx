import { useCallback, useEffect, useRef, useState } from "react";
import { editNodesUsing } from "../../../../packages/shared/domain/edit-node";
import { deletedNodeIds } from "../../../../packages/shared/domain/domain";
import type { Project } from "../../../../packages/shared/ipc/types";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Modal } from "./ui";
import "./node-deletion-confirmation.css";

/** Renderer-only consent. Agent commands retain their existing host authorization. */
export function useNodeDeletionConfirmation(project: Project | undefined) {
  const t = useDesktopMessage();
  const pending = useRef<{ resolve: (confirmed: boolean) => void } | null>(null);
  const [prompt, setPrompt] = useState<{ projectId: string; revision: number; count: number }>();
  const settle = useCallback((confirmed: boolean) => {
    const request = pending.current;
    pending.current = null;
    setPrompt(undefined);
    request?.resolve(confirmed);
  }, []);
  useEffect(
    () => () => {
      pending.current?.resolve(false);
      pending.current = null;
    },
    [],
  );
  useEffect(() => {
    if (prompt && (project?.id !== prompt.projectId || project.revision !== prompt.revision)) settle(false);
  }, [project?.id, project?.revision, prompt, settle]);
  const confirmDeletion = useCallback((snapshot: Project, ids: string[]): Promise<boolean> => {
    if (pending.current) return Promise.resolve(false);
    // The same closure delete_nodes removes; sources that survive are not warned about.
    const removed = deletedNodeIds(snapshot.nodes, ids);
    const count = editNodesUsing(snapshot, [...removed]).length;
    if (!count) return Promise.resolve(true);
    return new Promise(resolve => {
      pending.current = { resolve };
      setPrompt({ projectId: snapshot.id, revision: snapshot.revision, count });
    });
  }, []);
  return {
    confirmDeletion,
    pending: Boolean(prompt),
    dialog: prompt ? (
      <Modal title={t("usedMedia.deleteTitle")} onClose={() => settle(false)}>
        <div className="node-deletion-confirmation">
          <p>{t("usedMedia.deletePrompt", { count: prompt.count })}</p>
          <p className="muted">{t("usedMedia.undoHint")}</p>
          <footer className="modal-actions">
            <button type="button" className="secondary" autoFocus onClick={() => settle(false)}>
              {t("desktop.cancel")}
            </button>
            <button type="button" className="primary" onClick={() => settle(true)}>
              {t("usedMedia.confirmDelete")}
            </button>
          </footer>
        </div>
      </Modal>
    ) : null,
  };
}
