import { useImperativeHandle, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { selectionBounds, worldToScreen } from '../../../../packages/shared/domain/geometry';
import { LAYOUT } from '../../../../packages/shared/domain/layout-rules';
import type { InsertArea, InsertIntent } from '../../../../packages/shared/domain/node-placement';
import { insertAreaSchema } from '../../../../packages/shared/ipc/insert-intent';
import type { CanvasNode, Viewport } from '../../../../packages/shared/ipc/types';
import { canEdit, CanvasOverlayRegistry, insertionLayout, worldArea } from './insertion-layout';

export type Insertion = {
  intent?: InsertIntent;
  valid: () => boolean;
  reveal: (nodes: CanvasNode[], edit?: boolean) => void;
};
export type BeginInsertion = (centered: boolean, edit?: boolean) => Insertion | undefined;
export function useCanvasInsertion(
  controller: RefObject<BeginInsertion | null> | undefined,
  root: RefObject<HTMLElement | null>,
  viewport: RefObject<Viewport>,
  publish: (v: Viewport) => void,
  scope: string,
  warn: () => void,
) {
  const extraBounds = useRef<CanvasNode[]>([]);
  const [registry] = useState(() => new CanvasOverlayRegistry());
  const stamp = useRef(0);
  const [recent, setRecent] = useState<{
    ids: string[];
    primary: Pick<CanvasNode, 'x' | 'y' | 'width' | 'height'>;
    canvasWidth: number;
    canvasHeight: number;
    layout: ReturnType<typeof insertionLayout>;
    blocked: InsertArea['block'];
    view: Viewport;
  }>();
  // Selection mounts a provisional composer. Don't move the map for it before
  // the post-commit frame has measured the final editor and overlays.
  const [pendingEditor, setPendingEditor] = useState<{ id: string; token: number }>();
  const [highlight, setHighlight] = useState<string>();
  useLayoutEffect(() => {
    const interrupt = () => {
      stamp.current++;
    };
    const events = ['pointerdown', 'wheel', 'keydown', 'beforeinput', 'compositionstart', 'blur'];
    for (const event of events) window.addEventListener(event, interrupt, event !== 'blur');
    return () => {
      interrupt();
      for (const event of events) window.removeEventListener(event, interrupt, event !== 'blur');
    };
  }, [scope]);
  useLayoutEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(undefined), 1000);
    return () => clearTimeout(t);
  }, [highlight]);
  const begin: BeginInsertion = (centered, edit = false) => {
    const canvas = root.current;
    const area = canvas && registry.snapshot(canvas);
    if (!area || (edit && !canEdit(area))) {
      warn();
      return;
    }
    const token = ++stamp.current;
    const initial = viewport.current;
    const projected = worldArea(area, initial);
    for (const node of extraBounds.current) {
      const { x, y, width, height } = node;
      const { safe } = projected;
      if (x < safe.x + safe.width && x + width > safe.x && y < safe.y + safe.height && y + height > safe.y)
        projected.block.push({ x, y, width, height });
    }
    if (!insertAreaSchema.safeParse(projected).success) {
      warn();
      return;
    }
    const valid = () =>
      stamp.current === token &&
      canvas === root.current &&
      !!canvas?.isConnected &&
      initial.x === viewport.current.x &&
      initial.y === viewport.current.y &&
      initial.zoom === viewport.current.zoom;
    return {
      intent: window.studio.canvasInsertion ? { kind: centered ? 'center' : 'point', area: projected } : undefined,
      valid,
      reveal(nodes, editing = edit) {
        if (!nodes.length || !valid()) return;
        const primary = nodes[0];
        setHighlight(primary.id);
        if (editing) setPendingEditor({ id: primary.id, token });
        requestAnimationFrame(() => {
          if (editing) setPendingEditor(p => (p?.token === token ? undefined : p));
          if (!valid()) return;
          const current = registry.snapshot(canvas);
          if (!current) {
            warn();
            return;
          }
          const panel = canvas.querySelector<HTMLElement>('.node-composer:not([data-large-editor])');
          const editorWidth =
            editing && primary.kind !== 'html'
              ? panel?.offsetWidth || (primary.kind === 'image' ? 680 : 512)
              : undefined;
          // The empty-card controls travel with the card. Measure their rise
          // above the title before fitting an editor on that same side.
          let header = Math.max(LAYOUT.title * initial.zoom, editorWidth ? 52 : 0);
          if (editorWidth) {
            const controls = canvas.querySelectorAll<HTMLElement>(
              '.selection-ui > :is(.empty-node-upload, .node-pin-only)',
            );
            const frame = canvas.getBoundingClientRect();
            const top = worldToScreen(primary, initial).y;
            for (const control of controls) {
              const rect = control.getBoundingClientRect();
              if (rect.height && frame.height) {
                header = Math.max(header, top - ((rect.top - frame.top) * canvas.clientHeight) / frame.height);
              }
            }
          }
          const fit = (box: ReturnType<typeof selectionBounds>) => {
            if (!box) return;
            const start = worldToScreen(box, initial);
            return insertionLayout(
              {
                x: start.x,
                y: start.y - header,
                width: box.width * initial.zoom,
                height: box.height * initial.zoom + header,
              },
              current,
              editorWidth,
            );
          };
          let layout = fit(selectionBounds(nodes));
          if (nodes.length > 1 && (!layout || layout.partial)) {
            const first = fit(primary);
            if (first) layout = { ...first, partial: true };
          }
          if (!valid()) return;
          const view = { ...initial, x: initial.x + (layout?.dx ?? 0), y: initial.y + (layout?.dy ?? 0) };
          if (!layout) warn();
          setRecent({
            ids: nodes.map(n => n.id),
            primary: { x: primary.x, y: primary.y, width: primary.width, height: primary.height },
            canvasWidth: canvas.clientWidth,
            canvasHeight: canvas.clientHeight,
            layout,
            blocked: current.block,
            view,
          });
          if (layout?.dx || layout?.dy) publish(view);
        });
      },
    };
  };
  useImperativeHandle(controller, () => begin);
  return {
    registry,
    extraBounds,
    begin,
    recent,
    highlight,
    pendingEditor: pendingEditor?.id,
    snapshot: () => {
      const area = root.current && registry.snapshot(root.current);
      if (!area) return undefined;
      const parsed = insertAreaSchema.safeParse(worldArea(area, viewport.current));
      return parsed.success ? parsed.data : undefined;
    },
  };
}
