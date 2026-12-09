import { useCallback, useEffect, useRef, useState } from "react";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { Project } from "../../../../packages/shared/ipc/types";
import {
  elementSelectionCandidates,
  updateElementSelection,
  verifyElementSelection,
  type ElementSelectionSnapshot,
} from "../../../../packages/shared/domain/element-picking";
import {
  flushProjectDraftsForElementPicker,
  hasProjectDrafts,
  registerProjectDraft,
} from "./draft-registry";

export type ElementCanvasPickRequest = {
  projectId: string;
  elementId: string;
  initialSelection: string[];
  signal: AbortSignal;
};
export type ElementCanvasPickResult = { project: Project; nodeIds: string[] };
export type ElementCanvasPicker = (
  request: ElementCanvasPickRequest,
) => Promise<ElementCanvasPickResult | null>;
export interface ElementCanvasPickerView {
  selection: string[];
  eligibleIds: string[];
  pending: boolean;
  error: string;
  onSelection: (nodeIds: string[]) => void;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}
interface PickSession {
  projectId: string;
  elementId: string;
  epoch: number;
  selection: string[];
  snapshot?: ElementSelectionSnapshot;
  pending: boolean;
  error?: CanvasPickIssue;
  settled: boolean;
  signal: AbortSignal;
  abort: () => void;
  unregister: () => void;
  resolve: (result: ElementCanvasPickResult | null) => void;
  reject: (error: Error) => void;
}
type CanvasPickIssue = "catalog.pickStale" | "catalog.pickDraft" | "catalog.pickIneligible" | "catalog.pickEmpty";

export class ElementCanvasPickPreparationError extends Error {
  constructor() {
    super("catalog.pickPrepareFailed");
  }
}

/** Owns only a read-only reference selection session, never ordinary canvas
 * selection or project mutation. Each click captures what was actually shown;
 * confirming cannot silently follow a replacement asset or revised text. */
export function useElementCanvasPicker(project: Project | undefined): {
  pick: ElementCanvasPicker;
  active: boolean;
  picker: ElementCanvasPickerView | undefined;
} {
  const t = useDesktopMessage();
  const current = useRef({ project, epoch: 0 });
  if (current.current.project?.id !== project?.id) current.current.epoch++;
  current.current.project = project;
  const mounted = useRef(true);
  const active = useRef<PickSession | undefined>(undefined);
  const [, refresh] = useState(0);
  const render = useCallback(() => {
    if (mounted.current) refresh((value) => value + 1);
  }, []);
  const finish = useCallback(
    (
      session: PickSession,
      result: ElementCanvasPickResult | null,
      error?: Error,
    ) => {
      if (session.settled) return;
      session.settled = true;
      session.signal.removeEventListener("abort", session.abort);
      session.unregister();
      if (active.current === session) active.current = undefined;
      if (error) session.reject(error);
      else session.resolve(result);
      render();
    },
    [render],
  );
  const valid = useCallback(
    (session: PickSession): boolean =>
      mounted.current &&
      !session.settled &&
      active.current === session &&
      !session.signal.aborted &&
      current.current.epoch === session.epoch &&
      current.current.project?.id === session.projectId,
    [],
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (active.current) finish(active.current, null);
    };
  }, [finish]);
  useEffect(() => {
    const session = active.current;
    if (session && !valid(session)) finish(session, null);
  });

  const pick = useCallback<ElementCanvasPicker>(
    (request) => {
      const shown = current.current.project;
      if (
        !mounted.current ||
        active.current ||
        !shown ||
        shown.id !== request.projectId ||
        request.signal.aborted
      )
        return Promise.resolve(null);
      const eligible = new Set(
        elementSelectionCandidates(shown).map((node) => node.nodeId),
      );
      const selection = [
        ...new Set(request.initialSelection.filter((id) => eligible.has(id))),
      ];
      const snapshot = updateElementSelection(undefined, shown, selection);
      let resolve!: PickSession["resolve"], reject!: PickSession["reject"];
      const promise = new Promise<ElementCanvasPickResult | null>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      const session: PickSession = {
        projectId: request.projectId,
        elementId: request.elementId,
        epoch: current.current.epoch,
        selection,
        snapshot,
        pending: true,
        settled: false,
        signal: request.signal,
        abort: () => finish(session, null),
        unregister: () => {},
        resolve,
        reject,
      };
      // Both the reentrant operation gate and Canvas read-only view are installed
      // before the first await, while ElementEditor hides its retained modal.
      active.current = session;
      request.signal.addEventListener("abort", session.abort, { once: true });
      render();
      void (async () => {
        try {
          const flushed = await flushProjectDraftsForElementPicker(
            session.projectId,
            session.elementId,
          );
          if (!valid(session)) return;
          if (!flushed)
            throw new ElementCanvasPickPreparationError();
          // The editor already guards the flush stage via its pending session.
          // Once that selective flush has finished, add a separate barrier so
          // ordinary quit/switch/undo cannot dismiss a still-open picker.
          session.unregister = registerProjectDraft(
            session.projectId,
            "element-canvas-picker:" + session.elementId,
            async () => session.settled,
          );
          const fresh = await window.studio.loadProject();
          if (!valid(session)) return;
          if (fresh.id !== session.projectId)
            throw new ElementCanvasPickPreparationError();
          try {
            if (session.snapshot) {
              verifyElementSelection(
                session.snapshot,
                current.current.project!,
              );
              verifyElementSelection(session.snapshot, fresh);
            }
          } catch {
            session.error = "catalog.pickStale";
          }
          session.pending = false;
          render();
        } catch {
          if (valid(session))
            finish(
              session,
              null,
              new ElementCanvasPickPreparationError(),
            );
        }
      })();
      return promise;
    },
    [finish, render, valid],
  );

  const session = active.current;
  const picker: ElementCanvasPickerView | undefined = session
    ? {
        selection: [...session.selection],
        eligibleIds:
          project?.id === session.projectId
            ? elementSelectionCandidates(project).map((node) => node.nodeId)
            : [],
        pending: session.pending,
        error: session.error ? t(session.error) : "",
        onSelection: (nodeIds) => {
          if (!valid(session) || session.pending) return;
          try {
            const shown = current.current.project!;
            if (
              nodeIds.length > 10_000 ||
              new Set(nodeIds).size !== nodeIds.length
            )
              throw new Error("Invalid selection");
            const snapshot = updateElementSelection(
              session.snapshot,
              shown,
              nodeIds,
            );
            session.selection = [...nodeIds];
            session.snapshot = snapshot;
            session.error = undefined;
          } catch {
            session.error = "catalog.pickIneligible";
          }
          render();
        },
        onConfirm: async () => {
          if (!valid(session) || session.pending) return;
          if (!session.selection.length) {
            session.error = "catalog.pickEmpty";
            render();
            return;
          }
          session.pending = true;
          session.error = undefined;
          render();
          try {
            if (hasProjectDrafts(session.projectId))
              throw new Error("catalog.pickDraft");
            if (!session.snapshot) throw new Error("catalog.pickStale");
            verifyElementSelection(session.snapshot, current.current.project!);
            const fresh = await window.studio.loadProject();
            if (!valid(session)) return;
            if (hasProjectDrafts(session.projectId))
              throw new Error("catalog.pickDraft");
            if (fresh.id !== session.projectId)
              throw new Error("Wrong project");
            verifyElementSelection(session.snapshot, current.current.project!);
            verifyElementSelection(session.snapshot, fresh);
            finish(session, {
              project: structuredClone(fresh),
              nodeIds: [...session.selection],
            });
          } catch (error) {
            if (valid(session))
              session.error =
                error instanceof Error && error.message === "catalog.pickDraft"
                  ? "catalog.pickDraft"
                  : "catalog.pickStale";
          } finally {
            if (valid(session)) {
              session.pending = false;
              render();
            }
          }
        },
        onCancel: () => {
          if (valid(session) && !session.pending) finish(session, null);
        },
      }
    : undefined;
  return { pick, active: Boolean(session), picker };
}
