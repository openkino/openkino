import { useEffect, useRef, useState, type CSSProperties } from "react";
import "./agent-cursors.css";

/* One named cursor per connected external Agent: each tool call that names a target flies it there on an
 * arc, it bobs while it waits, and it fades once that Agent has been quiet for a while. The overlay
 * only reads rects through `anchor`; it never takes pointer input. The canvas anchors on nodes, the
 * editor (packages/film, which imports this file) on timeline clips. */
const FLIGHT_MS = 650;
const LINGER_MS = 12_000;
const FADE_MS = 600;
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const out = (x: number) => 1 - (1 - x) ** 3;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

export type Point = { x: number; y: number };
/** One tool call of an Agent: `target` is what it works on (a node id, a clip id), absent for none. */
export type AgentCursorEvent = { bindingId: string; clientName?: string; target?: string };
type Cursor = {
  key: string;
  name: string;
  color: string;
  target: string;
  from: Point;
  to: Point;
  arc: number;
  flightAt: number;
  appearedAt: number;
  lastAt: number;
};

/** Golden-ratio hues (saturation .68, brightness .97 in HSB) so cursors that appear together stay apart. */
function cursorColor(index: number) {
  const hue = (index * 0.618033988749895) % 1;
  const value = 0.97,
    lightness = value * (1 - 0.68 / 2);
  const saturation = (value - lightness) / Math.min(lightness, 1 - lightness);
  return `hsl(${Math.round(hue * 360)} ${Math.round(saturation * 100)}% ${Math.round(lightness * 100)}%)`;
}

/** Where on an element the cursor rests: inside it, clear of its title. */
export function restingPoint(element: Element | null | undefined): Point | undefined {
  const rect = element?.getBoundingClientRect();
  // an element of a page that is not showing (Home, the canvas under the editor) has no box
  return rect && rect.width > 0 ? { x: rect.left + rect.width * 0.62, y: rect.top + rect.height * 0.58 } : undefined;
}

/** `subscribe` delivers this page's activity; `anchor` places a target on screen; `unnamed` names an Agent without a client name. */
export function AgentCursors({
  subscribe,
  anchor,
  unnamed,
}: {
  subscribe: (listener: (event: AgentCursorEvent) => void) => () => void;
  anchor: (target: string) => Point | undefined;
  unnamed: string;
}) {
  const latest = useRef({ anchor, unnamed });
  latest.current = { anchor, unnamed };
  const cursors = useRef(new Map<string, Cursor>());
  const elements = useRef(new Map<string, HTMLDivElement>());
  const [keys, setKeys] = useState<{ key: string; name: string; color: string }[]>([]);
  const frame = useRef(0);
  const seen = useRef(0);

  useEffect(() => {
    const live = cursors.current;
    const sync = () => setKeys([...live.values()].map(({ key, name, color }) => ({ key, name, color })));
    const tick = (now: number) => {
      for (const cursor of live.values()) {
        const target = latest.current.anchor(cursor.target);
        if (target) cursor.to = target;
        const p = clamp((now - cursor.flightAt) / FLIGHT_MS);
        const e = inOut(p);
        const dx = cursor.to.x - cursor.from.x,
          dy = cursor.to.y - cursor.from.y;
        // quadratic bezier: the control point sits off the straight line by `arc` of its length
        const control = {
          x: (cursor.from.x + cursor.to.x) / 2 - dy * cursor.arc,
          y: (cursor.from.y + cursor.to.y) / 2 + dx * cursor.arc,
        };
        const x = (1 - e) ** 2 * cursor.from.x + 2 * (1 - e) * e * control.x + e ** 2 * cursor.to.x;
        const y =
          (1 - e) ** 2 * cursor.from.y +
          2 * (1 - e) * e * control.y +
          e ** 2 * cursor.to.y +
          (p === 1 ? Math.sin((now / 1000) * 2.2) * 2 : 0);
        const idle = now - cursor.lastAt - LINGER_MS;
        const opacity = out(clamp((now - cursor.appearedAt) / 250)) * (idle > 0 ? 1 - out(clamp(idle / FADE_MS)) : 1);
        if (idle > FADE_MS) {
          live.delete(cursor.key);
          sync();
          continue;
        }
        const element = elements.current.get(cursor.key);
        if (element) {
          element.style.transform = `translate3d(${x - 2}px, ${y - 2}px, 0)`;
          element.style.opacity = String(target ? opacity : 0);
        }
      }
      frame.current = live.size ? requestAnimationFrame(tick) : 0;
    };
    const unsubscribe = subscribe(event => {
      const now = performance.now();
      const existing = live.get(event.bindingId);
      const target = event.target;
      if (existing) existing.lastAt = now;
      const to = target && latest.current.anchor(target);
      if (!to) return;
      if (existing && existing.target !== target) {
        const p = clamp((now - existing.flightAt) / FLIGHT_MS);
        Object.assign(existing, {
          target,
          from: p === 1 ? existing.to : existing.from,
          to,
          arc: -existing.arc,
          flightAt: now,
        });
      } else if (!existing) {
        live.set(event.bindingId, {
          key: event.bindingId,
          name: event.clientName || latest.current.unnamed,
          color: cursorColor(seen.current++),
          target,
          from: { x: to.x + 90, y: to.y + 70 },
          to,
          arc: 0.16,
          flightAt: now,
          appearedAt: now,
          lastAt: now,
        });
        sync();
      }
      if (!frame.current) frame.current = requestAnimationFrame(tick);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      live.clear();
    };
  }, [subscribe]);

  return (
    <div className="agent-cursors" aria-hidden="true">
      {keys.map(({ key, name, color }) => (
        <div
          key={key}
          className="agent-cursor"
          style={{ "--cursor": color } as CSSProperties}
          ref={element => {
            if (element) elements.current.set(key, element);
            else elements.current.delete(key);
          }}
        >
          <svg width="18" height="23" viewBox="0 0 18 23">
            <path d="M2 2 L2 18.5 L6.2 14.6 L9 20.6 L11.7 19.4 L8.9 13.5 L14.6 13.3 Z" />
          </svg>
          <span>{name}</span>
        </div>
      ))}
    </div>
  );
}
