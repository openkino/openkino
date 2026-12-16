import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { worldToScreen } from "../../../../../packages/shared/domain/geometry";
import type { CanvasNode, Viewport } from "../../../../../packages/shared/ipc/types";
import {
  AGENT_CURSOR_PATH,
  AGENT_CURSOR_TAP,
  AGENT_CURSOR_TRAVEL_EASING,
  agentCursorArc,
  agentCursorRestAt,
  agentCursorTransform,
  agentCursorTravelMs,
  AGENT_HALO_FADE_MS,
  type Point,
} from "../../../../../packages/shared/ipc/agent-presence";
import "./agent-presence.css";

/** The running-agent light along the window edge; portaled so it survives a collapsed panel. It fades in when
 * `running` turns on and stays mounted for the fade-out after it turns off. */
export function AgentHalo({ running }: { running: boolean }) {
  const [shown, setShown] = useState(running);
  useEffect(() => {
    if (running) return setShown(true);
    const timer = setTimeout(() => setShown(false), AGENT_HALO_FADE_MS);
    return () => clearTimeout(timer);
  }, [running]);
  if (!running && !shown) return null;
  return createPortal(
    <div
      className="openkino-agent-window-border"
      data-testid="agent-window-border"
      aria-hidden="true"
      data-leaving={running ? undefined : ""}
    />,
    document.body,
  );
}

/** The OpenKino Agent cursor. It glides on an arc to `point` whenever `arrival` changes, presses once on landing,
 * then floats there; a moved point with the same arrival (the view panned) follows without travel. It fades out
 * when `visible` turns false and starts fresh on the next appearance. Transform and opacity only. */
export function AgentCursor({
  point,
  arrival,
  visible,
  className,
}: {
  point?: Point;
  arrival?: string;
  visible: boolean;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null),
    body = useRef<HTMLSpanElement>(null);
  const motion = useRef<{ at?: Point; arrival?: string; travel?: Animation }>({});
  const shown = visible && Boolean(point);
  useLayoutEffect(() => {
    const element = root.current!,
      m = motion.current;
    if (!shown) {
      m.travel?.cancel();
      m.travel = undefined;
      m.arrival = undefined;
      m.at = undefined;
      element.removeAttribute("data-agent-cursor-idle");
      return;
    }
    const to = point!;
    const arrive = (press: boolean) => {
      m.travel = undefined;
      element.setAttribute("data-agent-cursor-idle", "");
      if (press && !reduced()) body.current!.animate(...AGENT_CURSOR_TAP);
    };
    const from = m.at;
    const newArrival = m.arrival !== arrival;
    m.at = to;
    m.arrival = arrival;
    element.style.transform = agentCursorTransform(to);
    // First appearance lands in place (the fade-in carries it); a new target travels; a pan just follows.
    if (!from) return arrive(true);
    if (!newArrival && !m.travel) return;
    // Mid-travel, the new glide starts where the cursor is drawn now.
    const start = m.travel ? currentPoint(element) : from;
    m.travel?.cancel();
    const distance = Math.hypot(to.x - start.x, to.y - start.y);
    if (reduced() || distance < 1) return arrive(newArrival);
    element.removeAttribute("data-agent-cursor-idle");
    const travel = element.animate(agentCursorArc(start, to), {
      duration: agentCursorTravelMs(distance),
      easing: AGENT_CURSOR_TRAVEL_EASING,
    });
    m.travel = travel;
    travel.onfinish = () => {
      if (m.travel === travel) arrive(true);
    };
  }, [shown, point?.x, point?.y, arrival]);
  return (
    <div
      ref={root}
      aria-hidden="true"
      className={className}
      data-agent-cursor={shown ? "visible" : "hidden"}
      data-testid="agent-cursor"
    >
      <div data-agent-cursor-drift="">
        <span data-agent-cursor-body="" ref={body}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" style={{ display: "block" }}>
            <path d={AGENT_CURSOR_PATH} />
          </svg>
        </span>
      </div>
    </div>
  );
}

export interface AgentCursorTarget {
  nodeId: string;
  seq: number;
}

/** Within a running turn, the node the latest Agent write committed to: the host's studio:agent-touched signal (the one the
 * canvas follow uses), sent after a canvas_* write is saved with the visible node ids it reported. Cleared when the turn ends. */
export function useAgentCursorTarget(projectId: string | undefined, running: boolean): AgentCursorTarget | undefined {
  const [target, setTarget] = useState<AgentCursorTarget>();
  useEffect(() => {
    if (!running || !projectId) return setTarget(undefined);
    return window.studio.onAgentTouched!((touchedProjectId, nodeIds) => {
      if (touchedProjectId === projectId)
        setTarget(previous => ({ nodeId: nodeIds[0]!, seq: (previous?.seq ?? 0) + 1 }));
    });
  }, [projectId, running]);
  return running ? target : undefined;
}

/** The Agent cursor over the node an Agent write just touched, in canvas (screen) coordinates; it follows pans and zooms. */
export function CanvasAgentCursor({
  target,
  nodes,
  viewport,
}: {
  target?: AgentCursorTarget;
  nodes: CanvasNode[];
  viewport: Viewport;
}) {
  const node = target && nodes.find(candidate => candidate.id === target.nodeId);
  const [u, v] = agentCursorRestAt(target?.nodeId ?? "");
  const point = node && worldToScreen({ x: node.x + node.width * u, y: node.y + node.height * v }, viewport);
  return (
    <AgentCursor
      className="canvas-agent-cursor"
      visible={Boolean(target)}
      point={point}
      arrival={target && String(target.seq)}
    />
  );
}

function currentPoint(element: HTMLElement): Point {
  const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
  return { x: matrix.m41, y: matrix.m42 };
}

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
