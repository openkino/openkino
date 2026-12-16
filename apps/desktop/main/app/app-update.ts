import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type {
  AppUpdateInstallOutcome,
  AppUpdateSnapshot,
  AppUpdateState,
} from '../../../../packages/shared/ipc/app-update';

export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const UPDATE_POLL_TICK_MS = 15 * 60 * 1000;

type Listener = (...args: any[]) => void;
/** The electron-updater surface the controller drives (MacUpdater in production). */
export type Updater = {
  on(event: string, listener: Listener): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
};
/** Electron's native Squirrel.Mac updater: `update-downloaded` means signature-verified and staged. */
export type NativeUpdater = { on(event: 'update-downloaded', listener: Listener): unknown };

export type AppUpdateDependencies = {
  updater: Updater;
  native: NativeUpdater;
  currentVersion: string;
  journalPath: string;
  /** Persists a version whose restart-to-update left the old version running. */
  blockedVersionPath: string;
  now: () => number;
  publish: (snapshot: AppUpdateSnapshot) => void;
  /** Run the normal close flow (unsaved prompts, drain jobs, flush) and end with `install` instead of a plain quit.
   * Throws when the close flow cannot start; `cancelled` reports why a started close flow kept the app open. */
  quitForUpdate: (install: () => void, cancelled: (reason: string) => void) => void;
  log: (message: string) => void;
};

type InstallAttempt = { fromVersion: string; targetVersion: string; initiatedAt: string };

/** Reads and removes the attempt written before the last restart-to-update. */
export function consumeInstallOutcome(
  journalPath: string,
  runningVersion: string,
): AppUpdateInstallOutcome | undefined {
  let raw: string;
  try {
    raw = readFileSync(journalPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  rmSync(journalPath);
  const attempt = JSON.parse(raw) as InstallAttempt;
  const outcome =
    runningVersion === attempt.targetVersion
      ? 'installed'
      : runningVersion === attempt.fromVersion
        ? 'still-old'
        : 'other-version';
  return { outcome, ...attempt, runningVersion };
}

function readBlockedVersion(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class AppUpdateController {
  private state: AppUpdateState = { kind: 'idle' };

  private lastCheckAt?: number;

  private readonly lastInstall?: AppUpdateInstallOutcome;

  /** A version whose restart-to-update left the old version running is never auto-installed again. */
  private readonly failedVersion?: string;

  constructor(private readonly deps: AppUpdateDependencies) {
    this.lastInstall = consumeInstallOutcome(deps.journalPath, deps.currentVersion);
    if (this.lastInstall?.outcome === 'still-old')
      writeFileSync(deps.blockedVersionPath, this.lastInstall.targetVersion);
    this.failedVersion = readBlockedVersion(deps.blockedVersionPath);
    // Running the blocked version means it was installed by hand; the block has served its purpose.
    if (this.failedVersion === deps.currentVersion) {
      rmSync(deps.blockedVersionPath);
      this.failedVersion = undefined;
    }
    const { updater } = deps;
    updater.on('update-available', (info: { version: string }) => this.available(info.version));
    updater.on('update-not-available', () => {
      if (this.state.kind === 'checking')
        this.set({ kind: 'up-to-date', checkedAt: new Date(deps.now()).toISOString() });
    });
    updater.on('download-progress', (progress: { percent: number }) => {
      if (this.state.kind === 'downloading') this.set({ ...this.state, percent: Math.round(progress.percent) });
    });
    updater.on('update-downloaded', (info: { version: string }) => {
      if (this.state.kind !== 'downloading') return;
      // On macOS, electron-updater delegates final staging to Squirrel (deps.native).
      // On Windows/Linux, NsisUpdater/AppImageUpdater emits update-downloaded directly and deps.native never fires.
      this.set({ kind: process.platform === 'darwin' ? 'staging' : 'ready', version: info.version });
    });
    deps.native.on('update-downloaded', () => {
      if (this.state.kind === 'staging') this.set({ kind: 'ready', version: this.state.version });
    });
    // Squirrel reports staging/install failures only as events; check/download failures also reject their promises.
    updater.on('error', (error: unknown) => {
      if (this.state.kind === 'staging') this.fail('download', error, this.state.version);
      else if (this.state.kind === 'installing') this.fail('install', error, this.state.version);
    });
  }

  snapshot(): AppUpdateSnapshot {
    return {
      currentVersion: this.deps.currentVersion,
      state: this.state,
      ...(this.lastInstall ? { lastInstall: this.lastInstall } : {}),
    };
  }

  async check(): Promise<AppUpdateSnapshot> {
    if (['checking', 'downloading', 'staging', 'ready', 'installing'].includes(this.state.kind)) return this.snapshot();
    this.lastCheckAt = this.deps.now();
    this.set({ kind: 'checking' });
    try {
      await this.deps.updater.checkForUpdates();
    } catch (error) {
      if (this.state.kind === 'checking') this.fail('check', error);
    }
    return this.snapshot();
  }

  /** Startup, focus, resume and the 15-minute tick all funnel here; at most one check per hour. */
  poll(): void {
    if (this.lastCheckAt !== undefined && this.deps.now() - this.lastCheckAt < UPDATE_CHECK_INTERVAL_MS) return;
    void this.check();
  }

  install(): AppUpdateSnapshot {
    if (this.state.kind !== 'ready') throw new Error(`没有可安装的更新（当前状态：${this.state.kind}）`);
    const version = this.state.version;
    this.writeAttempt({
      fromVersion: this.deps.currentVersion,
      targetVersion: version,
      initiatedAt: new Date(this.deps.now()).toISOString(),
    });
    this.set({ kind: 'installing', version });
    const cancelled = (reason: string) => {
      this.deps.log(`restart-to-update ${version} cancelled: ${reason}`);
      rmSync(this.deps.journalPath);
      if (this.state.kind === 'installing') this.set({ kind: 'ready', version });
    };
    try {
      this.deps.quitForUpdate(() => {
        this.deps.log(`quitAndInstall ${version}`);
        this.deps.updater.quitAndInstall();
      }, cancelled);
    } catch (error) {
      cancelled(message(error));
      throw error;
    }
    return this.snapshot();
  }

  private available(version: string): void {
    if (this.state.kind !== 'checking') return;
    if (version === this.failedVersion) {
      this.fail(
        'install',
        new Error(`上次重启后仍是 ${this.deps.currentVersion}，${version} 未能自动安装；请从官网下载安装包手动更新。`),
        version,
      );
      return;
    }
    this.set({ kind: 'downloading', version, percent: 0 });
    this.deps.updater.downloadUpdate().catch(error => {
      if (this.state.kind === 'downloading') this.fail('download', error, version);
    });
  }

  private writeAttempt(attempt: InstallAttempt): void {
    const temporary = `${this.deps.journalPath}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(attempt) + '\n', { mode: 0o600 });
    renameSync(temporary, this.deps.journalPath);
  }

  private fail(phase: 'check' | 'download' | 'install', error: unknown, version?: string): void {
    console.error(`[app-update] ${phase} failed`, error);
    this.set({ kind: 'error', phase, message: message(error), ...(version ? { version } : {}) });
  }

  private set(state: AppUpdateState): void {
    this.deps.log(`state ${JSON.stringify(state)}`);
    this.state = state;
    this.deps.publish(this.snapshot());
  }
}
