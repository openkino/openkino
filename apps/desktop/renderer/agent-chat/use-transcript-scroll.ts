import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  distanceFromBottom,
  geometryOf,
  nextFollowingEnd,
  readerGestureLeavesEnd,
  shouldShowJumpToLatest,
  type ReaderGesture,
} from './autoscroll';

type Anchor = { id: string; offset: number };

/** Collect just the intersecting messages, in reading order. Keep the other
 * visible rows as fallbacks if a withdrawn turn contained the first one. */
function visibleRows(view: HTMLElement, list: HTMLElement): Anchor[] {
  const { top, bottom } = view.getBoundingClientRect();
  const rows = list.children;
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  const out: Anchor[] = [];
  for (let i = lo; i < rows.length; i++) {
    const el = rows[i] as HTMLElement;
    const r = el.getBoundingClientRect();
    if (r.top >= bottom) break;
    if (el.dataset.messageId && r.bottom > top) out.push({ id: el.dataset.messageId, offset: r.top - top });
  }
  return out;
}

export function useTranscriptScroll(sessionId: string) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [showJump, setShowJump] = useState(false);
  const actions = useRef<{ toBottom(): void; reveal(el: HTMLElement): void } | null>(null);

  useLayoutEffect(() => {
    const view = viewport.current!,
      list = content.current!;
    let following = true,
      disposed = false,
      pending = false,
      frame: number | undefined;
    let anchors: Anchor[] = [];
    let previous = geometryOf(view);
    let reveal: HTMLElement | undefined;
    const remember = () => {
      previous = geometryOf(view);
      setShowJump(shouldShowJumpToLatest(following, previous));
    };

    // A ResizeObserver runs after layout, before paint. Deferring the first
    // correction to the next animation frame paints the newly wrapped editor
    // against the previous transcript position for a frame.
    function nextPaint() {
      frame = undefined;
      if (pending) {
        pending = false;
        align();
      }
    }

    function align() {
      if (disposed) return;
      if (frame !== undefined) {
        pending = true;
        return;
      }
      if (!view.isConnected || !view.clientHeight) return;
      const top = view.getBoundingClientRect().top;
      let target = view.scrollTop;
      if (reveal && view.contains(reveal)) {
        const r = reveal.getBoundingClientRect();
        target += r.top - top - (view.clientHeight - r.height) / 2;
      } else if (following) target = Math.max(0, view.scrollHeight - view.clientHeight);
      else {
        for (const anchor of anchors) {
          const el = list.querySelector<HTMLElement>('[data-message-id="' + CSS.escape(anchor.id) + '"]');
          if (!el) continue;
          target += el.getBoundingClientRect().top - top - anchor.offset;
          break;
        }
      }
      if (Math.abs(target - view.scrollTop) > 0.5) {
        view.scrollTop = target;
        frame = requestAnimationFrame(nextPaint);
      }
      if (reveal) anchors = visibleRows(view, list);
      reveal = undefined;
      remember();
    }

    const schedule = () => {
      pending = true;
      frame ??= requestAnimationFrame(nextPaint);
    };
    const onScroll = () => {
      // A resize can clamp the top before ResizeObserver runs. Neither a
      // clamp nor our own correction is a new reading position.
      const g = geometryOf(view);
      if (
        g.scrollTop !== previous.scrollTop &&
        !(
          g.scrollTop < previous.scrollTop &&
          !distanceFromBottom(g) &&
          g.scrollHeight - g.clientHeight < previous.scrollTop
        )
      ) {
        following = nextFollowingEnd({
          following,
          geometry: g,
          previousScrollTop: previous.scrollTop,
          previousDistanceFromEnd: distanceFromBottom(previous),
        });
        anchors = following ? [] : visibleRows(view, list);
      }
      remember();
    };
    const gesture = (intent: ReaderGesture) => {
      if (!readerGestureLeavesEnd(intent, geometryOf(view))) return;
      // Let native scrolling establish the new anchor before correcting.
      reveal = undefined;
      following = false;
      anchors = [];
    };
    const wheel = (e: WheelEvent) => {
      if (e.target instanceof Node && view.contains(e.target))
        gesture({ kind: 'wheel', deltaY: e.deltaY, zoom: e.ctrlKey });
    };
    const key = (e: KeyboardEvent) => gesture({ kind: 'key', key: e.key, shift: e.shiftKey });
    actions.current = {
      toBottom() {
        following = true;
        reveal = undefined;
        anchors = [];
        schedule();
      },
      reveal(el) {
        following = false;
        reveal = el;
        schedule();
      },
    };
    const observer = new ResizeObserver(align);
    observer.observe(view);
    observer.observe(list);
    view.addEventListener('scroll', onScroll);
    window.addEventListener('wheel', wheel, { capture: true, passive: true });
    view.addEventListener('keydown', key);
    align();
    return () => {
      disposed = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer.disconnect();
      view.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', wheel, true);
      view.removeEventListener('keydown', key);
      actions.current = null;
    };
  }, [sessionId]);
  const revealMatch = useCallback((el: HTMLElement) => actions.current?.reveal(el), []);
  return { viewport, content, showJump, revealMatch, toBottom: () => actions.current?.toBottom() };
}
