import { useEffect, useRef } from "react";
import { createImageFitTracker } from "../../../../packages/shared/media/image-node-fit";
import type { Project } from "../../../../packages/shared/ipc/types";
import type { Dispatch } from "../App";

export function useImageNodeFit(project: Project | undefined, dispatch: Dispatch) {
  const attempted = useRef("");
  const tracker = useRef<ReturnType<typeof createImageFitTracker> | null>(null);
  useEffect(() => {
    if (!project) return;
    tracker.current ??= createImageFitTracker(window.localStorage);
    const key = `${project.id}:${project.revision}`;
    if (attempted.current === key) return;
    tracker.current.accept(project);
    const command = tracker.current.command(project);
    if (!command) return;
    attempted.current = key;
    void dispatch(command, { projectId: project.id, revision: project.revision }).then(saved => {
      if (saved) tracker.current?.accept(saved);
    });
  }, [project, dispatch]);
}
