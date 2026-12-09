export interface CloseCoordinatorDependencies {
  /** Flush pending renderer edits. True means the renderer acknowledged completion. */
  prepareRenderer: () => Promise<boolean>;
  /** A false result must leave the application open. Native UI defaults to cancel. */
  confirmDiscard: () => Promise<boolean>;
  /** Flush native work and complete shutdown. Runs only after preparation or explicit consent. */
  finish: () => Promise<void>;
  reportError?: (error: Error) => void;
}

export interface CloseCoordinatorOptions {
  prepareTimeoutMs?: number;
}

/** The user chose to keep the app open (for example, to let paid tasks finish); no notice. */
export const CLOSE_CANCELLED_BY_USER = "CLOSE_CANCELLED_BY_USER";
/** Renderer preparation failed; the discard dialog already asks the user, so no extra notice. */
export const CLOSE_PREPARE_FAILED = "CLOSE_PREPARE_FAILED";

export function closeError(code: string, message: string, cause?: unknown): Error {
  return Object.assign(new Error(message, { cause }), { code });
}

/** Every close failure that cancels a quit is shown with its original message, so a quit or
 * restart-to-update never silently does nothing; only user choices and prepare failures stay quiet. */
export function createCloseErrorReporter(dependencies: {
  refuseCloseDuringFileSelection: () => boolean;
  showAgentCleanupNotice: () => Promise<unknown>;
  showCloseFailureNotice: (message: string) => Promise<unknown>;
}): (error: Error) => void {
  let noticePending = false;
  return (error) => {
    if (dependencies.refuseCloseDuringFileSelection()) return;
    const code = "code" in error ? error.code : undefined;
    if (code === CLOSE_CANCELLED_BY_USER || code === CLOSE_PREPARE_FAILED || noticePending) return;
    noticePending = true;
    void Promise.resolve()
      .then(() => code === "AGENT_PROCESS_DRAIN_FAILED"
        ? dependencies.showAgentCleanupNotice()
        : dependencies.showCloseFailureNotice(error.message))
      .catch(() => { /* Diagnostic failure must not prevent a later close retry. */ })
      .finally(() => { noticePending = false; });
  };
}

/** Coordinates window-close and app-quit without discarding pending edits implicitly.
 * It owns no Electron objects, so closing policy and failure races can be tested directly.
 */
export class CloseCoordinator {
  private readonly prepareTimeoutMs: number;
  private active?: Promise<boolean>;
  private completed = false;

  constructor(
    private readonly dependencies: CloseCoordinatorDependencies,
    options: CloseCoordinatorOptions = {},
  ) {
    this.prepareTimeoutMs = options.prepareTimeoutMs ?? 15_000;
    if (
      !Number.isSafeInteger(this.prepareTimeoutMs) ||
      this.prepareTimeoutMs < 1 ||
      this.prepareTimeoutMs > 15_000
    )
      throw new RangeError("Renderer preparation timeout must be 1–15000 ms");
  }

  request(): Promise<boolean> {
    if (this.completed) return Promise.resolve(true);
    if (this.active) return this.active;
    // Defer callbacks until active is assigned, including for a synchronously reentrant
    // close event emitted while prepareRenderer is dispatching its IPC request.
    const pending = Promise.resolve()
      .then(() => this.perform())
      .finally(() => {
        if (this.active === pending) this.active = undefined;
      });
    this.active = pending;
    return pending;
  }

  private report(error: unknown): void {
    try {
      this.dependencies.reportError?.(
        error instanceof Error ? error : new Error(String(error)),
      );
    } catch {
      // A diagnostic callback must not turn a safe refusal to close into an
      // unhandled rejection, or prevent a subsequent user-initiated retry.
    }
  }

  private async prepare(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              "Renderer did not acknowledge pending edits before the close timeout",
            ),
          ),
        this.prepareTimeoutMs,
      );
    });
    try {
      // Promise.race installs handlers on both branches. A late rejection after
      // timeout is consumed, and a late true acknowledgement cannot trigger finish.
      return (
        (await Promise.race([
          Promise.resolve().then(() => this.dependencies.prepareRenderer()),
          timeout,
        ])) === true
      );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async perform(): Promise<boolean> {
    let prepared = false;
    try {
      prepared = await this.prepare();
    } catch (error) {
      this.report(closeError(CLOSE_PREPARE_FAILED, error instanceof Error ? error.message : String(error), error));
    }
    if (!prepared) {
      try {
        if ((await this.dependencies.confirmDiscard()) !== true) return false;
      } catch (error) {
        this.report(error);
        return false;
      }
    }
    try {
      await this.dependencies.finish();
      this.completed = true;
      return true;
    } catch (error) {
      this.report(error);
      return false;
    }
  }
}
