import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { app, autoUpdater as nativeUpdater, BrowserWindow, powerMonitor } from "electron";
import { autoUpdater } from "electron-updater";
import { APP_UPDATE_EVENT, type AppUpdateSnapshot } from "../../../../packages/shared/ipc/app-update";
import { AppUpdateController, UPDATE_POLL_TICK_MS } from "./app-update";

export type AppUpdates = {
  snapshot(): AppUpdateSnapshot;
  check(): Promise<AppUpdateSnapshot>;
  install(): AppUpdateSnapshot;
};

function publish(snapshot: AppUpdateSnapshot): void {
  for (const window of BrowserWindow.getAllWindows())
    if (!window.isDestroyed()) window.webContents.send(APP_UPDATE_EVENT, snapshot);
}

/**
 * The feed is bound by `Resources/app-update.yml`, written and signed by the
 * release pipeline. Development and fast test builds have none and stay disabled.
 */
export function startAppUpdates(quitForUpdate: (install: () => void, cancelled: (reason: string) => void) => void): AppUpdates {
  const reason = !app.isPackaged ? "unpackaged" : !existsSync(path.join(process.resourcesPath, "app-update.yml")) ? "no-feed" : undefined;
  if (reason) {
    const snapshot: AppUpdateSnapshot = { currentVersion: app.getVersion(), state: { kind: "disabled", reason } };
    return {
      snapshot: () => snapshot,
      check: async () => snapshot,
      install: () => { throw new Error(reason === "unpackaged" ? "开发版不支持应用内更新" : "此安装包未绑定更新通道，请从官网下载更新"); },
    };
  }
  // Packaged builds keep no main-process console; update diagnosis needs this file.
  const logDirectory = path.join(app.getPath("userData"), "logs");
  mkdirSync(logDirectory, { recursive: true });
  const logFile = path.join(logDirectory, "app-update.log");
  const write = (level: string) => (...args: unknown[]) => {
    const line = args.map(arg => arg instanceof Error ? arg.stack ?? arg.message : typeof arg === "string" ? arg : JSON.stringify(arg)).join(" ");
    appendFileSync(logFile, `${new Date().toISOString()} ${level} ${line}\n`);
    (level === "error" ? console.error : console.log)(`[app-update] ${line}`);
  };
  const log = { info: write("info"), warn: write("warn"), error: write("error"), debug: write("debug") };
  autoUpdater.logger = log;
  autoUpdater.autoDownload = false;
  // One-time bridge from the old 21.x numbering to 0.x; 0.x builds never downgrade.
  autoUpdater.allowDowngrade = Number(app.getVersion().split('.')[0]) >= 21;
  // The feed tells builds apart by this; without it electron-updater sends "electron-builder".
  autoUpdater.requestHeaders = { "User-Agent": `OpenKino/${app.getVersion()}` };
  // Lets Squirrel verify and stage the zip right after download, while the app is fully alive.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.disableDifferentialDownload = true;
  const controller = new AppUpdateController({
    updater: autoUpdater,
    native: nativeUpdater,
    currentVersion: app.getVersion(),
    journalPath: path.join(app.getPath("userData"), "update-install-attempt.json"),
    blockedVersionPath: path.join(app.getPath("userData"), "update-blocked-version"),
    now: Date.now,
    publish,
    quitForUpdate,
    log: log.info,
  });
  const poll = () => controller.poll();
  poll();
  setInterval(poll, UPDATE_POLL_TICK_MS);
  app.on("browser-window-focus", poll);
  powerMonitor.on("resume", poll);
  return controller;
}
