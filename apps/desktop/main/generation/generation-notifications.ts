/** Coalesce nearby completions without exposing prompts or media on the lock screen. */
export class GenerationNotifications {
  private seen = new Set<string>();

  private pending = new Map<string, { count: number; timer: ReturnType<typeof setTimeout> }>();

  constructor(private deliver: (count: number) => void) {}

  completed(projectId: string, taskId: string): void {
    const id = `${projectId}:${taskId}`;
    if (this.seen.has(id)) return;
    this.seen.add(id);
    const pending = this.pending.get(projectId);
    if (pending) {
      pending.count++;
      return;
    }
    const entry = {
      count: 1,
      timer: setTimeout(() => {
        this.pending.delete(projectId);
        try {
          this.deliver(entry.count);
        } catch {
          /* Notifications must not fail generation. */
        }
      }, 2000),
    };
    this.pending.set(projectId, entry);
  }
}
