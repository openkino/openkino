// The desktop app's FilmHost: Studio in the bundled standalone Node runtime (never an Electron utilityProcess,
// because hardened builds disable RunAsNode and Studio's export worker forks via process.execPath).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import path from "node:path";
import { app } from "electron";
import { bundledNodeExecutable } from "../app/bundled-node";
import { FilmHost, type FilmStudioFork } from "./film-host";
import { mediaBinDirectories } from "../media/media";

// Studio spawns ffmpeg/ffprobe by name: the app's own media/bin comes first on its PATH, since an app opened from
// Finder or the Windows Start menu has no Homebrew or user PATH to find them on.
// Windows keeps it as `Path`; a spread copy keeps that key beside a new `PATH`, so it is replaced, not added.
function studioEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"));
  return { ...env, PATH: [...mediaBinDirectories(), process.env.PATH].filter(Boolean).join(path.delimiter) };
}

export function createElectronFilmHost(dataRoot: string): FilmHost {
  let activeChild: ChildProcess | null = null;
  const electronFork: FilmStudioFork = (entry, env) => {
    const child = spawn(bundledNodeExecutable(), [entry], {
      env: { ...studioEnv(), ...env },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      windowsHide: true,
    });
    activeChild = child;
    child.once("exit", () => {
      if (activeChild === child) activeChild = null;
    });
    return {
      send: message => child.send(message as object),
      onMessage: listener => child.on("message", listener),
      onExit: listener => child.on("exit", listener),
    };
  };
  const host = new FilmHost({
    fork: electronFork,
    // Standalone Node cannot execute scripts inside app.asar; load the unpacked entry in packaged builds.
    entry: path.join(__dirname, "film-studio-process.mjs").replace(/\.asar([\\/])/, ".asar.unpacked$1"),
    packageDir: app.isPackaged
      ? path.join(process.resourcesPath, "film")
      : path.join(app.getAppPath(), "packages", "film"),
    homeDir: path.join(dataRoot, "film-studio"),
    // The headless shell ships with the app (scripts/stage-film-browser.mjs); dev runs use the same staged copy.
    browsersDir: app.isPackaged
      ? path.join(process.resourcesPath, "film-browsers")
      : path.join(app.getAppPath(), "release", "film-browsers"),
    fontDirs: [path.join(app.getAppPath(), "assets", "fonts"), path.join(dataRoot, "fonts")],
  });
  app.once("will-quit", () => {
    void host.stop().catch(() => undefined);
  });
  process.once("exit", () => {
    if (activeChild?.pid && process.platform === "win32") {
      try {
        spawnSync("taskkill", ["/pid", String(activeChild.pid), "/T", "/F"], { windowsHide: true });
      } catch {}
    } else {
      activeChild?.kill();
    }
  });
  return host;
}
