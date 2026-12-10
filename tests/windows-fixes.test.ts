import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isChromiumPlayableStream } from "../apps/desktop/main/media/video-playback";
import { launcherInvocation } from "../apps/desktop/main/app/script-launcher";
import { ChatStore } from "../apps/desktop/main/agent/chat-store";
import { createAgentChatService } from "../apps/desktop/main/agent/ipc-hub";
import { RuntimeResources } from "../apps/desktop/main/app/runtime-resources";
// @ts-ignore ESM JS module in packages/film
import { processorH264 } from "../packages/film/src/encoders.mjs";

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
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "openkino-chat-enoent-"));
    try {
      const store = new ChatStore(root);
      const saved = await store.createChat("proj-1", "cloud", "default");
      // Create a directory entry with no chat.json (simulating concurrent probe/cleanup race)
      const ghostDir = path.join(root, "proj-1", "ghost-chat-id");
      await fs.mkdir(ghostDir, { recursive: true });
      const listed = await store.listChats("proj-1");
      expect(listed.map(c => c.sessionId)).toEqual([saved.sessionId]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("isolates agentDefaults catalog probing from user project chat listings", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "openkino-probe-iso-"));
    try {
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
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("returns undefined instead of throwing when RuntimeResources.installed() probes macOS-only agents on win32", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "openkino-win-rr-"));
    try {
      const store = new RuntimeResources({ dataRoot: root, fetch, platform: "win32" });
      await expect(store.installed("antigravity")).resolves.toBeUndefined();
      await expect(store.installed("claude")).resolves.toBeUndefined();
      await expect(store.installed("codex")).resolves.toBeUndefined();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
