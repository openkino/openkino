/** Serialize explicit requests; coalesce only queued user link intentions.
 * An in-flight locate finishes its existing draft/save boundary normally.
 */
export class CanvasLinkQueue {
  private tail: Promise<unknown> = Promise.resolve();

  private interactiveEpoch = 0;

  constructor(private open: (value: string, signal?: AbortSignal) => Promise<number>) {}

  request(value: string, signal?: AbortSignal): Promise<number> {
    const result = this.tail.then(() => {
      signal?.throwIfAborted();
      return this.open(value, signal);
    });
    this.tail = result.catch(() => {});
    return result;
  }

  interactive(value: string): Promise<void> {
    const epoch = ++this.interactiveEpoch;
    const result = this.tail.then(async () => {
      if (epoch === this.interactiveEpoch) await this.open(value);
    });
    this.tail = result.catch(() => {});
    return result;
  }
}
