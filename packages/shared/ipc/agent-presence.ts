/** OpenKino's one Agent presence look, shared by the host page (window halo, canvas cursor) and the embedded
 * editor page (the same halo injected by the host, the editor's own cursor restyled by agent-presence.css). */

/** The pointer arrow both cursors draw (the editor's own cursor uses the same path). */
export const AGENT_CURSOR_PATH =
  "M4.04 4.69a.5.5 0 0 1 .65-.65l16 6.5a.5.5 0 0 1-.06.95l-6.13 1.58a2 2 0 0 0-1.43 1.43l-1.58 6.13a.5.5 0 0 1-.95.06z";

/** The halo's fade-in/out length; agent-presence.css uses the same .6s transition. */
export const AGENT_HALO_FADE_MS = 600;

/** The window halo's ring width (openkino-agent-presence.css); the editor view leaves this gap at the window edges while it shows. */
export const AGENT_HALO_WIDTH = 2;

export interface Point {
  x: number;
  y: number;
}

/** A stable resting spot inside a target (fractions of its box) that differs between targets, so the cursor never sits dead
 *  centre and two neighbouring nodes do not share a spot. */
export function agentCursorRestAt(key: string): [number, number] {
  let hash = 5381;
  for (const char of key) hash = (hash * 33 + char.codePointAt(0)!) >>> 0;
  return [0.3 + 0.4 * ((hash % 997) / 997), 0.3 + 0.4 * (((hash >>> 8) % 991) / 991)];
}

export const agentCursorTransform = ({ x, y }: Point) => `translate3d(${x}px, ${y}px, 0)`;

const ARC_STEPS = 12;

/** The path between two points: straight for short hops, otherwise a half-sine swing to the travel direction's right, at most 80px. */
export function agentCursorArc(from: Point, to: Point): Keyframe[] {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    distance = Math.hypot(dx, dy);
  const swing = distance < 24 ? 0 : Math.min(distance * 0.18, 80);
  return Array.from({ length: ARC_STEPS + 1 }, (_, index) => {
    const t = index / ARC_STEPS,
      offset = swing * Math.sin(Math.PI * t);
    return {
      transform: agentCursorTransform({
        x: from.x + dx * t - (dy / distance) * offset,
        y: from.y + dy * t + (dx / distance) * offset,
      }),
    };
  });
}

/** Longer trips take longer, growing with the square root of the distance: 300ms to 900ms. */
export const agentCursorTravelMs = (distance: number) => Math.min(900, 300 + 22 * Math.sqrt(distance));

/** The tap played when the cursor lands. */
export const AGENT_CURSOR_TAP: [Keyframe[], KeyframeAnimationOptions] = [
  [{ transform: "scale(1)" }, { offset: 0.5, transform: "translateY(1px) scale(0.88)" }, { transform: "scale(1)" }],
  { duration: 300, easing: "ease-out" },
];

/** The travel easing: a soft start and a long settle. */
export const AGENT_CURSOR_TRAVEL_EASING = "cubic-bezier(0.45, 0, 0.2, 1)";
