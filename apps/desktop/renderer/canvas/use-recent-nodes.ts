import { useCallback, useEffect, useRef, useState } from 'react';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';

const LIMIT = 500;
const key = (id: string) => `openkino:recent-nodes:v1:${id}`;
type Entry = { id: string; at: number };

function read(project: Project): Entry[] {
  try {
    const raw = localStorage.getItem(key(project.id));
    const saved: unknown = JSON.parse(raw || '[]');
    if (Array.isArray(saved))
      return saved.filter((e): e is Entry => e && typeof e.id === 'string' && Number.isFinite(e.at)).slice(0, LIMIT);
  } catch {
    /* Local UI history is optional when storage is unavailable. */
  }
  return [];
}

function content(node: CanvasNode) {
  const { x, y, width, height, ...rest } = node;
  return JSON.stringify(rest);
}

/** Local UI history; never writes interaction metadata into project documents. */
export function useRecentNodes(project: Project | undefined) {
  const current = useRef(project);
  current.current = project;
  const previous = useRef<Project | undefined>(undefined);
  const history = useRef<{ projectId: string; entries: Entry[] } | undefined>(undefined);
  const [view, setView] = useState<{ projectId: string; ids: string[] }>();
  const publish = useCallback((p: Project, entries: Entry[]) => {
    const live = new Set(p.nodes.map(n => n.id));
    const seen = new Set<string>();
    const next = entries
      .filter(e => {
        if (!live.has(e.id) || seen.has(e.id)) return false;
        seen.add(e.id);
        return true;
      })
      .slice(0, LIMIT);
    history.current = { projectId: p.id, entries: next };
    setView({ projectId: p.id, ids: next.map(e => e.id) });
    try {
      localStorage.setItem(key(p.id), JSON.stringify(next));
    } catch {
      /* Retain in memory. */
    }
  }, []);
  const touch = useCallback(
    (ids: string[]) => {
      const p = current.current;
      if (!p || !ids.length) return;
      const entries = history.current?.projectId === p.id ? history.current.entries : read(p);
      const at = Math.max(Date.now(), (entries[0]?.at ?? 0) + 1);
      publish(p, [...ids.map(id => ({ id, at })), ...entries]);
    },
    [publish],
  );
  useEffect(() => {
    if (!project) return;
    const before = previous.current;
    previous.current = project;
    if (!before || before.id !== project.id) {
      // Existing generation history is evidence of activity; old clicks are not inferred.
      const generated = [...project.tasks]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .flatMap(t =>
          [...(t.resultNodeIds ?? []).slice().reverse(), t.resultNodeId, t.nodeId]
            .filter((id): id is string => !!id)
            .map(id => ({ id, at: Date.parse(t.updatedAt) || 0 })),
        );
      publish(
        project,
        [...read(project), ...generated].sort((a, b) => b.at - a.at),
      );
      return;
    }
    const oldNodes = new Map(before.nodes.map(n => [n.id, n]));
    const edited = project.nodes
      .filter(n => !oldNodes.has(n.id) || content(n) !== content(oldNodes.get(n.id)!))
      .map(n => n.id)
      .reverse();
    const oldTasks = new Map(before.tasks.map(t => [t.id, t]));
    const generated = project.tasks
      .filter(t => {
        const old = oldTasks.get(t.id);
        return (
          !old ||
          old.status !== t.status ||
          old.resultNodeId !== t.resultNodeId ||
          JSON.stringify(old.resultNodeIds) !== JSON.stringify(t.resultNodeIds)
        );
      })
      .flatMap(t =>
        [...(t.resultNodeIds ?? []).slice().reverse(), t.resultNodeId, t.nodeId].filter((id): id is string => !!id),
      );
    if (edited.length || generated.length) touch([...edited, ...generated]);
    else if (before.nodes.length !== project.nodes.length) publish(project, history.current?.entries ?? []);
  }, [project, publish, touch]);
  return { recentNodeIds: view?.projectId === project?.id ? (view?.ids ?? []) : [], touchRecentNodes: touch };
}
