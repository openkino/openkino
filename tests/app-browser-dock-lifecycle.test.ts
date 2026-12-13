import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const { state, FakeView, fakeSession } = vi.hoisted(() => {
  const { EventEmitter: EE } = require("node:events") as typeof import("node:events");
  const s = { views: [] as any[], nextId: 1 };

  class FWC extends EE {
    id = s.nextId++;
    destroyed = false;
    zoom = 1;
    url = "";
    windowOpenHandler: ((details: { url: string }) => { action: "deny" | "allow" }) | null = null;
    navigationHistory = { canGoBack: () => false, canGoForward: () => false };
    isDestroyed() { return this.destroyed; }
    getZoomFactor() { return this.zoom; }
    setZoomFactor(z: number) { this.zoom = z; }
    getURL() { return this.url; }
    getUserAgent() { return "Mozilla/5.0 OpenKino/0.1.1 Chrome/152.0.0.0 Electron/44.9.3 Safari/537.36"; }
    setUserAgent() {}
    setWebRTCIPHandlingPolicy() {}
    setWindowOpenHandler(fn: (details: { url: string }) => { action: "deny" | "allow" }) { this.windowOpenHandler = fn; }
    async loadURL(u: string) { this.url = u; this.emit("did-finish-load"); }
    close() { this.destroyed = true; this.emit("destroyed"); }
    focus() {}
    stop() {}
    reload() {}
  }

  class FV {
    webContents = new FWC();
    visible = false;
    bounds = { x: 0, y: 0, width: 0, height: 0 };
    bg = "";
    constructor() { s.views.push(this); }
    setBackgroundColor(c: string) { this.bg = c; }
    setVisible(v: boolean) { this.visible = v; }
    setBounds(b: { x: number; y: number; width: number; height: number }) { this.bounds = b; }
  }

  const fsess = Object.assign(new EE(), {
    getUserAgent: () => "Mozilla/5.0 OpenKino/0.1.1 Chrome/152.0.0.0 Electron/44.9.3 Safari/537.36",
    setUserAgent: () => {},
    setPermissionRequestHandler: () => {},
    setPermissionCheckHandler: () => {},
    setDevicePermissionHandler: () => {},
    setCertificateVerifyProc: () => {},
    webRequest: { onBeforeRequest: () => {}, onBeforeSendHeaders: () => {} },
  });

  return { state: s, FakeView: FV, fakeSession: fsess };
});

vi.mock("electron", () => ({
  WebContentsView: FakeView,
  app: Object.assign(new EventEmitter(), { isPackaged: false, getPath: () => tmpdir() }),
  session: { fromPartition: () => fakeSession },
  BrowserWindow: { getFocusedWindow: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
  clipboard: { writeText: () => {} },
  dialog: { showMessageBox: async () => ({ response: 0, checkboxChecked: false }) },
  shell: { openExternal: async () => {} },
  systemPreferences: { getMediaAccessStatus: () => "granted" },
}));

import { createAppBrowser } from "../apps/desktop/main/agent/app-browser";

describe("built-in browser floating dock lifecycle & zoom sync", () => {
  it("syncs dock child zoom factor on host zoom changes and hides floating dock when closeProject removes the active project", () => {
    state.views = [];
    const dir = mkdtempSync(join(tmpdir(), "openkino-dock-lifecycle-"));
    try {
      const children: any[] = [];
      const win = {
        isDestroyed: () => false,
        getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
        webContents: { isDestroyed: () => false, zoom: 1, getZoomFactor() { return this.zoom; } },
        contentView: {
          addChildView(v: any) { if (!children.includes(v)) children.push(v); },
          removeChildView(v: any) { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); },
        },
      };

      const browser = createAppBrowser({
        dataDir: dir,
        ownOrigins: () => [],
        tell: () => {},
        importDownload: async () => [],
      });

      const tabId = browser.open("proj-1", win as never, "https://example.com/");
      expect(tabId).toBeTruthy();
      const bounds = { x: 10, y: 60, width: 1000, height: 600 };
      browser.place(win as never, "proj-1", bounds, { raise: true, floatingAgentDock: true });

      const dock = state.views.find(v => v.webContents.url.startsWith("data:text/html"));
      expect(dock).toBeTruthy();
      expect(dock!.visible).toBe(true);
      expect(dock!.webContents.zoom).toBe(1);

      // Zoom 0.75 and 1.5 MUST keep dock child webContents zoom synced with scaled bounds
      win.webContents.zoom = 0.75;
      browser.place(win as never, "proj-1", bounds, { raise: true, floatingAgentDock: true });
      expect(dock!.webContents.zoom).toBe(0.75);
      expect(dock!.bounds.width).toBe(Math.round(16 * 0.75));

      win.webContents.zoom = 1.5;
      browser.place(win as never, "proj-1", bounds, { raise: true, floatingAgentDock: true });
      expect(dock!.webContents.zoom).toBe(1.5);
      expect(dock!.bounds.width).toBe(Math.round(16 * 1.5));

      // Closing the active project MUST hide the floating dock immediately
      browser.closeProject("proj-1");
      expect(dock!.visible).toBe(false);

      browser.closeAll();
      expect(dock!.webContents.isDestroyed()).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
