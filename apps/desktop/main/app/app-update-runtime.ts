import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { app, autoUpdater as nativeUpdater, BrowserWindow, net, powerMonitor, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import {
  APP_UPDATE_EVENT,
  type AppUpdateSnapshot,
  type AppUpdateState,
} from '../../../../packages/shared/ipc/app-update';
import { AppUpdateController, UPDATE_CHECK_INTERVAL_MS, UPDATE_POLL_TICK_MS } from './app-update';
import { isAllowedDownloadUrl, OPENKINO_SITE_ORIGIN, resolveManualUpdate } from './app-update-manifest';

export type AppUpdates = {
  snapshot(): AppUpdateSnapshot;
  check(): Promise<AppUpdateSnapshot>;
  install(): AppUpdateSnapshot;
};

type UpdateLogger = {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  debug(...args: unknown[]): void;
};

function publish(snapshot: AppUpdateSnapshot): void {
  for (const window of BrowserWindow.getAllWindows())
    if (!window.isDestroyed()) window.webContents.send(APP_UPDATE_EVENT, snapshot);
}

function createUpdateLogger(): UpdateLogger {
  // Packaged builds keep no main-process console; update diagnosis needs this file.
  const logDirectory = path.join(app.getPath('userData'), 'logs');
  mkdirSync(logDirectory, { recursive: true });
  const logFile = path.join(logDirectory, 'app-update.log');
  const write =
    (level: string) =>
    (...args: unknown[]) => {
      const line = args
        .map(arg =>
          arg instanceof Error ? (arg.stack ?? arg.message) : typeof arg === 'string' ? arg : JSON.stringify(arg),
        )
        .join(' ');
      appendFileSync(logFile, `${new Date().toISOString()} ${level} ${line}\n`);
      // The update logger also mirrors its lines to the console for local diagnostics.
      // eslint-disable-next-line no-console -- intentional console mirror of the update log.
      (level === 'error' ? console.error : console.log)(`[app-update] ${line}`);
    };
  return { info: write('info'), warn: write('warn'), error: write('error'), debug: write('debug') };
}

function startManualAppUpdates(log: UpdateLogger): AppUpdates {
  const currentVersion = app.getVersion();
  const feedUrl = `${OPENKINO_SITE_ORIGIN}/api/releases/current`;
  let state: AppUpdateState = { kind: 'idle' };
  let lastCheckAt: number | undefined;
  let inflightCheck: Promise<AppUpdateSnapshot> | undefined;

  const snapshot = (): AppUpdateSnapshot => ({ currentVersion, state });
  const set = (next: AppUpdateState): AppUpdateSnapshot => {
    state = next;
    log.info(`manual state ${JSON.stringify(next)}`);
    const current = snapshot();
    publish(current);
    return current;
  };

  const check = (): Promise<AppUpdateSnapshot> => {
    if (inflightCheck) return inflightCheck;
    lastCheckAt = Date.now();
    set({ kind: 'checking' });
    inflightCheck = (async () => {
      try {
        const response = await net.fetch(feedUrl, {
          cache: 'no-store',
          headers: { 'User-Agent': `OpenKino/${currentVersion}` },
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const manifest: unknown = await response.json();
        const available = resolveManualUpdate(
          manifest,
          currentVersion,
          process.platform,
          process.arch,
          OPENKINO_SITE_ORIGIN,
        );
        if (available) {
          return set({
            kind: 'available',
            version: available.version,
            downloadUrl: available.downloadUrl,
            manualOnly: true,
          });
        }
        return set({ kind: 'up-to-date', checkedAt: new Date().toISOString() });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.error('manual check failed', error);
        return set({ kind: 'error', phase: 'check', message });
      } finally {
        inflightCheck = undefined;
      }
    })();
    return inflightCheck;
  };

  const poll = () => {
    if (state.kind === 'available' || state.kind === 'checking') return;
    if (lastCheckAt !== undefined && Date.now() - lastCheckAt < UPDATE_CHECK_INTERVAL_MS) return;
    void check();
  };

  const install = (): AppUpdateSnapshot => {
    if (state.kind !== 'available') {
      throw new Error(`没有可下载的更新（当前状态：${state.kind}）`);
    }
    if (!isAllowedDownloadUrl(state.downloadUrl, OPENKINO_SITE_ORIGIN)) {
      throw new Error(`无效的更新下载链接：${state.downloadUrl}`);
    }
    log.info(`openExternal ${state.downloadUrl}`);
    void shell.openExternal(state.downloadUrl).catch(error => {
      log.error('openExternal failed', error);
    });
    return snapshot();
  };

  poll();
  setInterval(poll, UPDATE_POLL_TICK_MS);
  app.on('browser-window-focus', poll);
  powerMonitor.on('resume', poll);
  return { snapshot, check, install };
}

/**
 * Signed release builds carry `Resources/app-update.yml` for in-app updates via
 * electron-updater. Packaged builds without that feed (Windows portable zips and
 * unsigned builds) poll `/api/releases/current` and prompt for a manual download.
 */
export function startAppUpdates(
  quitForUpdate: (install: () => void, cancelled: (reason: string) => void) => void,
): AppUpdates {
  if (!app.isPackaged) {
    const snapshot: AppUpdateSnapshot = {
      currentVersion: app.getVersion(),
      state: { kind: 'disabled', reason: 'unpackaged' },
    };
    return {
      snapshot: () => snapshot,
      check: async () => snapshot,
      install: () => {
        throw new Error('开发版不支持应用内更新');
      },
    };
  }
  const log = createUpdateLogger();
  if (!existsSync(path.join(process.resourcesPath, 'app-update.yml'))) {
    return startManualAppUpdates(log);
  }
  autoUpdater.logger = log;
  autoUpdater.autoDownload = false;
  // One-time bridge from the old 21.x numbering to 0.x; 0.x builds never downgrade.
  autoUpdater.allowDowngrade = Number(app.getVersion().split('.')[0]) >= 21;
  // The feed tells builds apart by this; without it electron-updater sends "electron-builder".
  autoUpdater.requestHeaders = { 'User-Agent': `OpenKino/${app.getVersion()}` };
  // Lets Squirrel verify and stage the zip right after download, while the app is fully alive.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.disableDifferentialDownload = true;
  const controller = new AppUpdateController({
    updater: autoUpdater,
    native: nativeUpdater,
    currentVersion: app.getVersion(),
    journalPath: path.join(app.getPath('userData'), 'update-install-attempt.json'),
    blockedVersionPath: path.join(app.getPath('userData'), 'update-blocked-version'),
    now: Date.now,
    publish,
    quitForUpdate,
    log: log.info,
  });
  const poll = () => controller.poll();
  poll();
  setInterval(poll, UPDATE_POLL_TICK_MS);
  app.on('browser-window-focus', poll);
  powerMonitor.on('resume', poll);
  return controller;
}
