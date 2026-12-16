/** Keep only the latest pointer preview per paint. Final commits bypass this queue. */
export class FrameUpdate<T> {
  private frame: number | undefined;

  private pending: T | undefined;

  constructor(
    private apply: (value: T) => void,
    private request = (callback: FrameRequestCallback) => requestAnimationFrame(callback),
    private cancelRequest = (id: number) => cancelAnimationFrame(id),
  ) {}

  schedule(value: T) {
    this.pending = value;
    if (this.frame !== undefined) return;
    this.frame = this.request(() => {
      this.frame = undefined;
      const value = this.pending;
      this.pending = undefined;
      if (value !== undefined) this.apply(value);
    });
  }

  /** Publish the final value before blur, navigation, or a project save. */
  flush() {
    const value = this.pending;
    this.cancel();
    if (value !== undefined) this.apply(value);
  }

  cancel() {
    if (this.frame !== undefined) this.cancelRequest(this.frame);
    this.frame = undefined;
    this.pending = undefined;
  }
}
