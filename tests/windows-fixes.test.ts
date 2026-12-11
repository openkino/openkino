import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isChromiumPlayableStream } from "../apps/desktop/main/media/video-playback";
import { launcherInvocation, windowsScriptHeader } from "../apps/desktop/main/app/script-launcher";
import { ChatStore } from "../apps/desktop/main/agent/chat-store";
import { createAgentChatService } from "../apps/desktop/main/agent/ipc-hub";
import { RuntimeResources } from "../apps/desktop/main/app/runtime-resources";
import { executableCandidates, readEnvPath, withCanonicalPath } from "../apps/desktop/main/app/discover-executable";
import { stageClipboardFiles } from "../apps/desktop/main/app/clipboard-resources";
import { writeFeedbackBundle } from "../apps/desktop/main/app/feedback-bundle";
import { signInScriptWindows } from "../apps/desktop/main/agent/terminal-sign-in";
import { syncSkills } from "../apps/desktop/main/agent/skill-install";
import { resolveSystemChrome } from "../apps/desktop/main/agent/agent-browser";
// @ts-ignore ESM JS module in packages/film
import { processorH264 } from "../packages/film/src/encoders.mjs";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Windows playback, launcher, encoder, and chat-store fixes", () => {
  it("excludes HEVC and 10-bit video streams from direct Chromium playback on Windows", () => {
    expect(isChromiumPlayableStream({ codec_name: "h264", pix_fmt: "yuv420p" }, "win32")).toBe(true);
    expect(isChromiumPlayableStream({ codec_name: "vp9", pix_fmt: "yuv420p" }, "win32")).toBe(true);
    expect(isChromiumPlayableStream({ codec_name: "hevc", pix_fmt: "yuv420p" }, "win32")).toBe(false);
    expect(isChromiumPlayableStream({ codec_name: "hevc", pix_fmt: "yuv420p10le" }, "win32")).toBe(false);
    expect(isChromiumPlayableStream({ codec_name: "h264", pix_fmt: "yuv420p10le" }, "win32")).toBe(false);
    expect(isChromiumPlayableStream({ codec_name: "h264", pix_fmt: "p010le" }, "win32")).toBe(false);

    // macOS keeps native HEVC / 10-bit playback
    expect(isChromiumPlayableStream({ codec_name: "hevc", pix_fmt: "yuv420p10le" }, "darwin")).toBe(true);
    expect(isChromiumPlayableStream({ codec_name: "h264", pix_fmt: "yuv420p" }, "darwin")).toBe(true);
  });

  it("sets windowsHide on non-interactive Windows launcher invocations and keeps interactive sign-in visible", () => {
    const diag = launcherInvocation("C:\\Users\\test\\openkino-mcp.cmd", ["windows"], "win32", false);
    expect(diag.file).toBe("cmd.exe");
    expect((diag.options as { windowsHide?: boolean }).windowsHide).toBe(true);

    const terminal = launcherInvocation("C:\\Users\\test\\sign-in.cmd", [], "win32", true);
    expect(terminal.file).toBe("cmd.exe");
    expect((terminal.options as { windowsHide?: boolean }).windowsHide).toBe(false);
  });

  it("falls back cleanly in packages/film processorH264 when libx264 is absent (Windows LGPL FFmpeg)", () => {
    const mfHave = new Set(["libopenh264", "h264_mf", "aac"]);
    const mfResult = processorH264(mfHave, { crf: 23, gop: 30 });
    expect(mfResult.video).toContain("h264_mf");
    expect(mfResult.video).not.toContain("libx264");

    const openh264Only = new Set(["libopenh264", "aac"]);
    const swResult = processorH264(openh264Only, { crf: 23, gop: 30 });
    expect(swResult.video).toContain("libopenh264");
    expect(swResult.video).not.toContain("libx264");

    const gplHave = new Set(["libx264", "libopenh264"]);
    const gplResult = processorH264(gplHave, { crf: 23, preset: "fast" });
    expect(gplResult.video).toContain("libx264");
  });

  it("skips vanished chat directories on ENOENT during ChatStore.listChats()", async () => {
    const root = await makeTempDir("openkino-chat-enoent-");
    const store = new ChatStore(root);
    const saved = await store.createChat("proj-1", "cloud", "default");
    const ghostDir = path.join(root, "proj-1", "ghost-chat-id");
    await fs.mkdir(ghostDir, { recursive: true });
    const listed = await store.listChats("proj-1");
    expect(listed.map(c => c.sessionId)).toEqual([saved.sessionId]);
  });

  it("isolates agentDefaults catalog probing from user project chat listings", async () => {
    const root = await makeTempDir("openkino-probe-iso-");
    const chats = new ChatStore(root);
    const seenContexts: Array<{ projectId: string; chatId: string }> = [];
    const service = createAgentChatService({
      chats,
      currentProjectId: () => "user-proj",
      createRuntime: (_projectId, source) => ({
        source,
        config: { options: [] },
        modes: { availableModes: [], currentModeId: "default" },
        prepare: async () => {
          await new Promise(r => setTimeout(r, 10));
        },
        startTurn: async () => {},
        cancel: async () => {},
        dispose: async () => {},
      }),
      turnContext: async (projectId, _references, chatId) => {
        seenContexts.push({ projectId, chatId });
        return {};
      },
    });

    await Promise.all([
      service.handlers.agentDefaults?.("claude-local"),
      service.handlers.listChats(),
    ]);

    const userChats = await chats.listChats("user-proj");
    expect(userChats).toHaveLength(0);
    expect(seenContexts.length).toBeGreaterThan(0);
    expect(seenContexts.every(c => c.projectId === "user-proj")).toBe(true);
  });

  it("returns undefined instead of throwing when RuntimeResources.installed() probes macOS-only agents on win32", async () => {
    const root = await makeTempDir("openkino-win-rr-");
    const store = new RuntimeResources({ dataRoot: root, fetch, platform: "win32" });
    await expect(store.installed("antigravity")).resolves.toBeUndefined();
    await expect(store.installed("claude")).resolves.toBeUndefined();
    await expect(store.installed("codex")).resolves.toBeUndefined();
  });
});

describe("Windows runtime hardening", () => {
  it("withCanonicalPath removes mixed-case Windows Path keys so PATH is not shadowed", () => {
    const env = { Path: "C:\\Windows\\System32", path: "C:\\legacy", FOO: "bar" } as NodeJS.ProcessEnv;
    expect(readEnvPath(env)).toBe("C:\\Windows\\System32");
    const next = withCanonicalPath(env, "C:\\openkino\\bin;C:\\Windows\\System32");
    expect(next.PATH).toBe("C:\\openkino\\bin;C:\\Windows\\System32");
    expect("Path" in next).toBe(false);
    expect("path" in next).toBe(false);
    expect(next.FOO).toBe("bar");
  });

  it("executableCandidates includes Windows ARM64 Codex vendor path and APPDATA npm dir", () => {
    const candidates = executableCandidates(
      "codex",
      "C:\\Windows\\System32",
      "win32",
      { APPDATA: "C:\\Users\\test\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local" },
      "C:\\Users\\test",
    );
    expect(candidates.some(c => c.includes("codex-win32-arm64") && c.endsWith("codex.exe"))).toBe(true);
    expect(candidates.some(c => c.includes("AppData\\Roaming\\npm") && c.endsWith("codex.exe"))).toBe(true);
    expect(candidates.some(c => c.startsWith("/opt/homebrew"))).toBe(false);
  });

  it("stageClipboardFiles sanitizes Windows-illegal filename characters", async () => {
    const dir = await makeTempDir("openkino-win-clip-");
    const src = path.join(dir, "source.png");
    await fs.writeFile(src, Buffer.from("png-bytes"));
    const staged = await stageClipboardFiles(path.join(dir, "staged"), 1, [
      { path: src, name: "Scene 1: 16:9 <Hero>*?.png" },
      { path: src, name: "trailing.dots... " },
    ]);
    expect(staged).toHaveLength(2);
    for (const file of staged) {
      const base = path.basename(file);
      expect(base).not.toMatch(/[<>:"/\\|?*]/);
      expect(base).not.toMatch(/[. ]$/);
    }
  });

  it("writeFeedbackBundle writes valid ZIP even with nested log subdirectories", async () => {
    const dir = await makeTempDir("openkino-win-fb-");
    const logsDir = path.join(dir, "logs");
    const nestedDir = path.join(logsDir, "sub", "worker");
    await fs.mkdir(nestedDir, { recursive: true });
    await fs.writeFile(path.join(logsDir, "app.log"), "hello\n");
    await fs.writeFile(path.join(nestedDir, "acp.log"), "nested\n");
    const zipPath = await writeFeedbackBundle({
      outputDirectory: path.join(dir, "out"),
      description: "Windows feedback test",
      environment: { appVersion: "0.3.20", platform: "win32", arch: "x64", electron: "35.0.0" },
      logDirectories: [logsDir],
      screenshots: [],
      now: new Date("2026-12-11T00:00:00Z"),
    });
    const bytes = await fs.readFile(zipPath);
    expect(bytes.subarray(0, 2).toString("ascii")).toBe("PK");
    expect(bytes.includes(Buffer.from("logs/sub/worker/acp.log"))).toBe(true);
  });

  it("windowsScriptHeader silences chcp stderr and signInScriptWindows writes status before exit without pause", () => {
    expect(windowsScriptHeader).toContain("chcp 65001>nul 2>nul");
    const script = signInScriptWindows(["codex.exe", "login"], "C:\\temp\\status.txt", { OPENAI_API_KEY: "x" });
    expect(script).not.toContain("\r\npause\r\n");
    expect(script).toContain("exit /b %openkino_status%");
    expect(script.indexOf("status.txt")).toBeLessThan(script.indexOf("exit /b %openkino_status%"));
  });

  it("syncSkills is idempotent across repeated runs with nested subdirectories", async () => {
    const dir = await makeTempDir("openkino-win-skills-");
    const skills = {
      "openkino-canvas": {
        "SKILL.md": Buffer.from("# Canvas\n"),
        "references/guide.md": Buffer.from("# Guide\n"),
      },
    };
    const first = await syncSkills(dir, skills);
    expect(first.written).toEqual(["openkino-canvas"]);
    expect(first.removed).toEqual([]);
    const second = await syncSkills(dir, skills);
    expect(second.written).toEqual([]);
    expect(second.removed).toEqual([]);
  });

  it("resolveSystemChrome discovers Chrome or Edge on Windows", () => {
    const env = {
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local",
    };
    const edgeOnly = resolveSystemChrome(
      "win32",
      env,
      target => target === "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    );
    expect(edgeOnly).toBe("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");

    const chromePreferred = resolveSystemChrome(
      "win32",
      env,
      target =>
        target === "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
        || target === "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    );
    expect(chromePreferred).toBe("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
  });
});
