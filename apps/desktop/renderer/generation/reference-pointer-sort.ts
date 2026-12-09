type Bounds = Pick<
  DOMRect,
  "left" | "right" | "top" | "bottom" | "width" | "height"
>;
type Slot = { edgeId: string; rect: Bounds };

/** Hit-test the actual clipped strip, including its gaps and end padding. A gap
 * means the insertion boundary between its neighbours, not a lost drop. */
export function referencePointerTarget(
  x: number,
  y: number,
  strip: Bounds,
  slots: Slot[],
  source: string,
): string | undefined {
  if (
    strip.width <= 0 ||
    strip.height <= 0 ||
    x < strip.left ||
    x > strip.right ||
    y < strip.top ||
    y > strip.bottom
  )
    return;
  const from = slots.findIndex((slot) => slot.edgeId === source);
  if (from < 0 || !slots.length) return;
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index];
    if (x < slot.rect.left) {
      if (index === 0) return slot.edgeId;
      return slots[from < index ? index - 1 : index].edgeId;
    }
    if (x <= slot.rect.right) return slot.edgeId;
  }
  return slots[slots.length - 1].edgeId;
}

export type ReferencePointerVisual = {
  edgeId: string;
  targetId?: string;
  left: number;
  top: number;
};

type SortCallbacks<T extends { edgeId: string }> = {
  valid: (intent: T) => boolean;
  strip: () => HTMLDivElement | null;
  change: (visual: ReferencePointerVisual | undefined) => void;
  commit: (intent: T, targetId: string) => void;
  click?: (intent: T, anchor: HTMLButtonElement, pointerType: string) => void;
};

/** Browser-native HTML dragging can swallow pointer delivery in Electron.
 * This local sort instead captures one primary pointer, and resolves targets
 * from live geometry rather than event.target (which stays the captured button).
 * The controller never mutates the document's reference order. */
export function createReferencePointerSort<T extends { edgeId: string }>(
  callbacks: SortCallbacks<T>,
) {
  let gesture:
    | {
        intent: T;
        anchor: HTMLButtonElement;
        id: number;
        startX: number;
        startY: number;
        offsetX: number;
        offsetY: number;
        x: number;
        y: number;
        active: boolean;
      }
    | undefined;
  let frame: number | undefined;
  let lastFrame = 0;
  let suppressClick = false;

  const target = () => {
    const current = gesture,
      strip = callbacks.strip();
    if (!current || !strip) return;
    return referencePointerTarget(
      current.x,
      current.y,
      strip.getBoundingClientRect(),
      [
        ...strip.querySelectorAll<HTMLButtonElement>(
          "[data-reference-edge-id]",
        ),
      ].map((anchor) => ({
        edgeId: anchor.dataset.referenceEdgeId!,
        rect: anchor.getBoundingClientRect(),
      })),
      current.intent.edgeId,
    );
  };
  const update = () => {
    if (!gesture?.active) return;
    callbacks.change({
      edgeId: gesture.intent.edgeId,
      targetId: target(),
      left: gesture.x - gesture.offsetX,
      top: gesture.y - gesture.offsetY,
    });
  };
  const scrollSpeed = () => {
    const current = gesture,
      strip = callbacks.strip();
    if (!current?.active || !strip) return 0;
    const rect = strip.getBoundingClientRect();
    if (
      current.x < rect.left ||
      current.x > rect.right ||
      current.y < rect.top ||
      current.y > rect.bottom
    )
      return 0;
    const right = rect.right - current.x,
      left = current.x - rect.left;
    if (left < 24 && strip.scrollLeft > 0) return -Math.ceil((24 - left) / 3);
    if (right < 24 && strip.scrollLeft < strip.scrollWidth - strip.clientWidth)
      return Math.ceil((24 - right) / 3);
    return 0;
  };
  const tick = (now: number) => {
    frame = undefined;
    if (!gesture || !callbacks.valid(gesture.intent)) {
      cancel();
      return;
    }
    const strip = callbacks.strip(),
      speed = scrollSpeed();
    if (!strip || !speed) {
      lastFrame = 0;
      return;
    }
    const delta = lastFrame ? Math.min(32, now - lastFrame) / (1000 / 60) : 1;
    lastFrame = now;
    const previous = strip.scrollLeft;
    strip.scrollLeft = Math.max(
      0,
      Math.min(strip.scrollWidth - strip.clientWidth, previous + speed * delta),
    );
    update();
    if (strip.scrollLeft !== previous && scrollSpeed() && frame === undefined)
      frame = requestAnimationFrame(tick);
  };
  const scheduleScroll = () => {
    if (scrollSpeed() && frame === undefined)
      frame = requestAnimationFrame(tick);
    else if (!scrollSpeed() && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
      lastFrame = 0;
    }
  };
  const detach = () => {
    document.removeEventListener("pointermove", pointerMove, true);
    document.removeEventListener("pointerup", pointerUp, true);
    document.removeEventListener("pointercancel", pointerCancel, true);
    document.removeEventListener("lostpointercapture", pointerCancel, true);
    document.removeEventListener("pointerdown", otherPointer, true);
    document.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("resize", cancel);
    window.removeEventListener("scroll", scrolled, true);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    lastFrame = 0;
  };
  const finish = () => {
    const current = gesture;
    gesture = undefined;
    detach();
    if (current) {
      try {
        if (current.anchor.hasPointerCapture?.(current.id))
          current.anchor.releasePointerCapture(current.id);
      } catch {
        /* The browser can release capture before our pointerup. */
      }
      callbacks.change(undefined);
    }
    return current;
  };
  function cancel() {
    finish();
  }
  function scrolled(event: Event) {
    const strip = callbacks.strip();
    if (
      !gesture?.active ||
      !strip ||
      !(
        event.target === window ||
        (event.target instanceof Node && event.target.contains(strip))
      )
    )
      return;
    if (!callbacks.valid(gesture.intent)) {
      cancel();
      return;
    }
    // Wheel/trackpad scrolling changes the slot under a stationary captured
    // pointer too. Keep the displayed destination and the release hit-test in
    // agreement; own edge auto-scroll is an update, not a cancellation.
    update();
    scheduleScroll();
  }
  function pointerMove(event: PointerEvent) {
    if (!gesture || event.pointerId !== gesture.id) return;
    event.stopPropagation();
    event.preventDefault();
    if (
      !callbacks.valid(gesture.intent) ||
      (event.pointerType === "mouse" && event.buttons === 0)
    ) {
      cancel();
      return;
    }
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    if (
      !gesture.active &&
      Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) >= 5
    )
      gesture.active = true;
    update();
    scheduleScroll();
  }
  function pointerUp(event: PointerEvent) {
    if (!gesture || event.pointerId !== gesture.id) return;
    event.stopPropagation();
    event.preventDefault();
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    const destination = gesture.active ? target() : undefined;
    const current = finish();
    if (current && callbacks.valid(current.intent)) {
      if (destination) callbacks.commit(current.intent, destination);
      else if (!current.active) {
        const rect = current.anchor.getBoundingClientRect();
        if (
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        )
          callbacks.click?.(current.intent, current.anchor, event.pointerType);
      }
    }
  }
  function pointerCancel(event: PointerEvent) {
    if (gesture && event.pointerId === gesture.id) {
      event.stopPropagation();
      cancel();
    }
  }
  function otherPointer() {
    // The initial pointerdown has passed document capture before start(). Any
    // subsequent down is a new interaction, even if a mouse reuses its id.
    if (gesture) cancel();
  }
  function keyDown(event: KeyboardEvent) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.stopPropagation();
        event.preventDefault();
      }
      cancel();
    }
  }
  return {
    get active() {
      return !!gesture;
    },
    cancel,
    // A handled/cancelled pointer sequence may still emit a native click.
    // Keyboard activation (detail=0) remains an independent interaction.
    consumeClick() {
      const suppressed = suppressClick;
      suppressClick = false;
      return suppressed;
    },
    validate() {
      if (gesture && !callbacks.valid(gesture.intent)) cancel();
    },
    start(event: PointerEvent, anchor: HTMLButtonElement, intent: T) {
      if (
        gesture ||
        event.button !== 0 ||
        event.buttons !== 1 ||
        event.isPrimary === false ||
        !callbacks.valid(intent)
      )
        return false;
      const rect = anchor.getBoundingClientRect();
      suppressClick = true;
      gesture = {
        intent,
        anchor,
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        active: false,
      };
      // Prevent selection and the native HTML drag takeover, but keep keyboard
      // focus attached to this reference for the acknowledged DOM move.
      event.preventDefault();
      anchor.focus({ preventScroll: true });
      try {
        anchor.setPointerCapture?.(event.pointerId);
      } catch {
        /* Document listeners still cover unavailable capture. */
      }
      document.addEventListener("pointermove", pointerMove, {
        capture: true,
        passive: false,
      });
      document.addEventListener("pointerup", pointerUp, {
        capture: true,
        passive: false,
      });
      document.addEventListener("pointercancel", pointerCancel, true);
      document.addEventListener("lostpointercapture", pointerCancel, true);
      document.addEventListener("pointerdown", otherPointer, true);
      document.addEventListener("keydown", keyDown, true);
      window.addEventListener("blur", cancel);
      window.addEventListener("resize", cancel);
      window.addEventListener("scroll", scrolled, true);
      return true;
    },
  };
}
