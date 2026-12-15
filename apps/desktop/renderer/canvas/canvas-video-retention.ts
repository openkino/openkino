/** Keep brief pan reversals cheap without retaining every visited decoder. */
export class CanvasVideoRetention {
  private idle = new Map<object, { release: () => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private limit = 8,
    private delay = 15_000,
  ) {}

  cancel(owner: object) {
    const entry = this.idle.get(owner);
    if (entry) clearTimeout(entry.timer);
    this.idle.delete(owner);
  }

  retain(owner: object, release: () => void) {
    this.cancel(owner);
    const expire = () => {
      const entry = this.idle.get(owner);
      if (!entry) return;
      this.cancel(owner);
      entry.release();
    };
    this.idle.set(owner, { release, timer: setTimeout(expire, this.delay) });
    while (this.idle.size > this.limit) {
      const oldest = this.idle.keys().next().value!;
      const entry = this.idle.get(oldest)!;
      this.cancel(oldest);
      entry.release();
    }
  }
}

export const canvasVideoRetention = new CanvasVideoRetention();
