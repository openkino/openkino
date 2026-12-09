/** Only actual shutdown closes this gate. Asking the renderer to prepare, or
 * waiting for a discard decision, must not interrupt its existing async saves.
 */
const mediaMethods = new Set([
  "nativeIndex",
  "findSimilarImages",
  "openDesktop",
  "updateDesktop",
  "openProject",
  "exportProject",
  "newProject",
  "deleteProject",
  "restoreProject",
  "selectProject",
  "importMedia",
  "importPaths",
  "pickImportFiles",
  "importFiles",
  "pasteClipboardResource",
  "prepareClipboardAttachments",
  "pasteCanvasNodes",
  "recoverPendingAsset",
  "editImage",
  "previewCutout",
  "inspectCutout",
  "prepareImageEnhance",
  "commitImageEnhance",
  "runImageBatch",
  "commitCutout",
  "captureFrame",
  "captureVisibleFrame",
  "trimVideo",
  "trimAudio",
  "extractAudio",
  "analyzeVideoShots",
  "renderVideoShots",
  "importLibraryAssets",
  "useLibraryElement",
  "attachLibraryElements",
  "useLibraryTemplate",
  "editLibrary",
  "exportAssets",
  "copyImage",
  "restoreHistory",
  "downloadHistory",
]);
const startsWork = new Set([
  "startAnnotationAnalysis",
  "importAnnotations",
  "portraitAssetStatus", "registerPortraitAsset", "reconcilePortraitAsset",
  ...mediaMethods,
  "generate",
  "generateVariant",
  "retryTask",
  "resumeTask",
  "resumeHistoryTask",
]);

export class NativeOperations {
  private finishingValue = false;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly invocations = new Set<Promise<unknown>>();
  private readonly windowWork = new Set<Promise<unknown>>();
  private recovery?: Promise<void>;
  private recoveryKey?: unknown;
  private fileDialogs = 0;
  private confirmations = 0;

  get awaitingConfirmation(): boolean {
    return this.confirmations > 0;
  }

  /** Used by non-destructive window close checks; never cancels these operations. */
  get hasPendingWork(): boolean { return this.pending.size > 0 || this.windowWork.size > 0; }

  /** Track work confirmations, never shutdown's own consent dialogs. */
  async confirm<T>(open: () => Promise<T>): Promise<T> {
    if (this.finishingValue || this.recovering)
      throw new Error("应用正在退出或恢复，不能打开操作确认。");
    this.confirmations++;
    try {
      return await open();
    } finally {
      this.confirmations--;
    }
  }

  get choosingFile(): boolean {
    return this.fileDialogs > 0;
  }

  /** A picker awaiting human input must not enter the shutdown drain. */
  async chooseFile<T>(open: () => Promise<T>): Promise<T> {
    if (this.finishingValue || this.recovering)
      throw new Error("应用正在退出或恢复，不能打开文件选择。");
    this.fileDialogs++;
    try {
      return await open();
    } finally {
      this.fileDialogs--;
    }
  }

  get finishing(): boolean {
    return this.finishingValue;
  }
  get recovering(): boolean {
    return this.recovery !== undefined;
  }

  /** Preserve synchronous results/errors and the caller's original Promise. */
  run<T>(name: string, handler: () => T): T {
    if (this.finishingValue && startsWork.has(name))
      throw new Error("应用正在保存并退出，不能启动新的操作。");
    if (this.recovering && startsWork.has(name))
      throw new Error("界面正在安全恢复，不能启动新的操作。");
    const result = handler();
    // Read-only polling and close acknowledgements must not prevent an idle
    // window closing. Actual saves and admissions remain protected.
    if ((startsWork.has(name) || name === "dispatch") && result instanceof Promise) {
      this.windowWork.add(result);
      void result.then(() => this.windowWork.delete(result), () => this.windowWork.delete(result));
    }
    if (mediaMethods.has(name) && result instanceof Promise) {
      this.pending.add(result);
      void result.then(
        () => this.pending.delete(result),
        () => this.pending.delete(result),
      );
    }
    // Reloading must not overtake an already-entered native save or admission
    // dialog. Background services remain alive; they are not resubmitted here.
    if (name !== "recoverRenderer" && result instanceof Promise) {
      this.invocations.add(result);
      void result.then(
        () => this.invocations.delete(result),
        () => this.invocations.delete(result),
      );
    }
    return result;
  }

  async waitForPending(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  /** Called only by CloseCoordinator.finish, after acknowledgement or consent.
   * Failure/cancel keeps the window usable, including a subsequent close retry.
   */
  async finish(operation: () => Promise<void>): Promise<void> {
    if (this.recovery) await this.waitForRecovery();
    if (this.choosingFile)
      throw new Error("请先完成或取消文件选择，再退出。");
    if (this.awaitingConfirmation)
      throw new Error("请先完成或取消当前操作确认，再退出。");
    this.finishingValue = true;
    try {
      await operation();
    } catch (error) {
      this.finishingValue = false;
      throw error;
    }
  }

  reset(): void {
    this.finishingValue = false;
  }

  /** User-requested renderer recovery is distinct from shutdown: do not dispose,
   * cancel, restart or recreate providers/agents. Coalesce duplicate requests.
   * The native caller owns the fixed trusted document and persistence flush. */
  recover(operation: () => Promise<void>, key?: unknown): Promise<void> {
    if (this.finishingValue)
      return Promise.reject(new Error("应用正在退出，无法恢复界面。"));
    if (this.recovery) return this.recoveryKey === key ? this.recovery : Promise.reject(new Error("另一个窗口正在恢复，请等待其完成。"));
    if (this.choosingFile || this.awaitingConfirmation)
      return Promise.reject(new Error("请先完成或取消当前原生窗口，再恢复界面。"));
    const pending = Promise.resolve()
      .then(async () => {
        while (this.invocations.size)
          await Promise.allSettled([...this.invocations]);
        if (this.finishingValue)
          throw new Error("应用正在退出，无法恢复界面。");
        await operation();
      })
      .finally(() => {
        if (this.recovery === pending) { this.recovery = undefined; this.recoveryKey = undefined; }
      });
    this.recovery = pending;
    this.recoveryKey = key;
    return pending;
  }

  /** Close preparation starts only after a recovery settles, even on failure. */
  async waitForRecovery(): Promise<void> {
    if (this.recovery) await this.recovery.catch(() => {});
  }
}
