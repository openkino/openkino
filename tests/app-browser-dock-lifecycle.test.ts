import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { state, FakeView, fakeSession } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events');
  const s = { views: [] as any[], nextId: 1 };

  class FWC extends EE {
    id = s.nextId++;

    destroyed = false;

    zoom = 1;

    url = '';

    windowOpenHandler: ((details: { url: string }) => { action: 'deny' | 'allow' }) | null = null;

    navigationHistory = { canGoBack: () => false, canGoForward: () => false };

    isDestroyed() {
      return this.destroyed;
    }

    getZoomFactor() {
      return this.zoom;
    }

    setZoomFactor(z: number) {
      this.zoom = z;
    }

    getURL() {
      return this.url;
    }

    getUserAgent() {
      return 'Mozilla/5.0 OpenKino/0.1.1 Chrome/152.0.0.0 Electron/44.9.3 Safari/537.36';
    }

    setUserAgent() {}

    setWebRTCIPHandlingPolicy() {}

    setWindowOpenHandler(fn: (details: { url: string }) => { action: 'deny' | 'allow' }) {
      this.windowOpenHandler = fn;
    }

    async loadURL(u: string) {
      this.url = u;
      this.emit('did-finish-load');
    }

    close() {
      this.destroyed = true;
      this.emit('destroyed');
    }

    focus() {}

    stop() {}

    reload() {}
  }

  class FV {
    webContents = new FWC();

    visible = false;

    bounds = { x: 0, y: 0, width: 0, height: 0 };

    bg = '';

    constructor() {
      s.views.push(this);
    }

    setBackgroundColor(c: string) {
      this.bg = c;
    }

    setVisible(v: boolean) {
      this.visible = v;
    }

    setBounds(b: { x: number; y: number; width: number; height: number }) {
      this.bounds = b;
    }
  }

  const fsess = Object.assign(new EE(), {
    clearStorageData: async () => {},
    clearCache: async () => {},
    getUserAgent: () => 'Mozilla/5.0 OpenKino/0.1.1 Chrome/152.0.0.0 Electron/44.9.3 Safari/537.36',
    setUserAgent: () => {},
    setPermissionRequestHandler: () => {},
    setPermissionCheckHandler: () => {},
    setDevicePermissionHandler: () => {},
    setCertificateVerifyProc: () => {},
    webRequest: { onBeforeRequest: () => {}, onBeforeSendHeaders: () => {} },
  });

  return { state: s, FakeView: FV, fakeSession: fsess };
});

vi.mock('electron', () => ({
  WebContentsView: FakeView,
  app: Object.assign(new EventEmitter(), { isPackaged: false, getPath: () => tmpdir() }),
  session: { fromPartition: () => fakeSession },
  BrowserWindow: { getFocusedWindow: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
  clipboard: { writeText: () => {} },
  dialog: { showMessageBox: async () => ({ response: 0, checkboxChecked: false }) },
  shell: { openExternal: async () => {} },
  systemPreferences: { getMediaAccessStatus: () => 'granted' },
}));

import { createAppBrowser } from '../apps/desktop/main/agent/app-browser';

describe('built-in browser floating dock lifecycle & zoom sync', () => {
  it('syncs dock child zoom factor on host zoom changes and hides floating dock when closeProject removes the active project', async () => {
    state.views = [];
    const dir = mkdtempSync(join(tmpdir(), 'openkino-dock-lifecycle-'));
    try {
      const children: any[] = [];
      const win = {
        isDestroyed: () => false,
        getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
        webContents: {
          isDestroyed: () => false,
          zoom: 1,
          getZoomFactor() {
            return this.zoom;
          },
        },
        contentView: {
          addChildView(v: any) {
            const i = children.indexOf(v);
            if (i >= 0) children.splice(i, 1);
            children.push(v);
          },
          removeChildView(v: any) {
            const i = children.indexOf(v);
            if (i >= 0) children.splice(i, 1);
          },
        },
      };

      const browser = createAppBrowser({
        dataDir: dir,
        ownOrigins: () => [],
        tell: () => {},
        importDownload: async () => [],
      });

      const tabId = browser.open('proj-1', win as never, 'https://example.com/');
      expect(tabId).toBeTruthy();
      const bounds = { x: 10, y: 60, width: 1000, height: 600 };
      browser.place(win as never, 'proj-1', bounds, { raise: true, floatingAgentDock: true });

      const dock = state.views.find(v => v.webContents.url.startsWith('data:text/html'));
      expect(dock).toBeTruthy();
      expect(dock!.visible).toBe(true);
      expect(dock!.webContents.zoom).toBe(1);
      // Always-visible right-middle floating pill (44x88, inset 14px from right, vertically centered)
      expect(dock!.bounds).toEqual({
        x: 10 + 1000 - 44 - 14,
        y: 60 + Math.round((600 - 88) / 2),
        width: 44,
        height: 88,
      });

      // Virtual Agent cursor appears above active tab at exact hotspot-offset coords, hides on takeOver, and syncs zoom
      await browser.showCursor('proj-1', tabId!, { x: 200, y: 150, kind: 'click', label: 'OpenKino', animate: false });
      const cursor = state.views.find(v => v !== dock && v.webContents.url.startsWith('data:text/html'));
      expect(cursor).toBeTruthy();
      expect(cursor!.visible).toBe(true);
      expect(cursor!.bounds).toEqual({
        x: 10 + 200 - 14,
        y: 60 + 150 - 14,
        width: 124,
        height: 48,
      });
      // Dock remains on top of cursor in child view z-order
      expect(children.at(-1)).toBe(dock);

      // Zoom 0.75 and 1.5 MUST keep both dock and cursor child webContents zoom synced with scaled bounds
      win.webContents.zoom = 0.75;
      browser.place(win as never, 'proj-1', bounds, { raise: true, floatingAgentDock: true });
      expect(dock!.webContents.zoom).toBe(0.75);
      expect(dock!.bounds.width).toBe(Math.round(44 * 0.75));
      expect(cursor!.webContents.zoom).toBe(0.75);

      win.webContents.zoom = 1.5;
      browser.place(win as never, 'proj-1', bounds, { raise: true, floatingAgentDock: true });
      expect(dock!.webContents.zoom).toBe(1.5);
      expect(dock!.bounds.width).toBe(Math.round(44 * 1.5));
      expect(cursor!.webContents.zoom).toBe(1.5);

      // Human takeOver hides virtual cursor immediately
      browser.takeOver('proj-1', tabId!, true);
      expect(cursor!.visible).toBe(false);

      // Tab reordering updates tab order cleanly and clamps out-of-bounds indices
      const tab2 = browser.open('proj-1', win as never, 'https://two.example/', { front: false })!;
      const tab3 = browser.open('proj-1', win as never, 'https://three.example/', { front: false })!;
      expect(browser.state('proj-1').tabs.map(t => t.id)).toEqual([tabId, tab3, tab2]);
      browser.reorder('proj-1', tab2, 0);
      expect(browser.state('proj-1').tabs.map(t => t.id)).toEqual([tab2, tabId, tab3]);
      browser.reorder('proj-1', tab2, 99);
      expect(browser.state('proj-1').tabs.map(t => t.id)).toEqual([tabId, tab3, tab2]);

      // Closing the active project MUST hide the floating dock immediately
      browser.closeProject('proj-1');
      expect(dock!.visible).toBe(false);

      browser.closeAll();
      expect(dock!.webContents.isDestroyed()).toBe(true);
      expect(cursor!.webContents.isDestroyed()).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechecks the original download grant even if the tab changes hands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openkino-grant-'));
    try {
      const commit = vi.fn();
      const browser = createAppBrowser({
        dataDir: dir,
        ownOrigins: () => [],
        tell: () => {},
        importDownload: async (_project, _file, validate) => {
          validate();
          commit();
          return [];
        },
      });
      const tab = browser.open('project', null, 'https://example.com/')!;
      const wc = state.views.at(-1).webContents;
      let allowed = true;
      browser.drivenBy('project', tab, 'first', () => {
        if (!allowed) throw new Error('Grant revoked');
      });
      const item = Object.assign(new EventEmitter(), {
        getFilename: () => 'clip.mp4',
        getURL: () => 'https://example.com/clip.mp4',
        getSavePath: () => join(dir, 'clip.mp4'),
        setSavePath: vi.fn(),
        getTotalBytes: () => 1,
        getReceivedBytes: () => 1,
      });
      fakeSession.emit('will-download', { preventDefault: vi.fn() }, item, wc);
      expect(item.setSavePath).toHaveBeenCalledOnce();
      allowed = false;
      browser.drivenBy('project', tab, 'second', () => {});
      item.emit('done', {}, 'completed');
      await vi.waitFor(() =>
        expect(browser.state('project').downloads[0]).toMatchObject({ state: 'failed', error: 'Grant revoked' }),
      );
      expect(commit).not.toHaveBeenCalled();
      browser.closeAll();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('clears live tabs and saved tabs of unopened projects, including pending saves', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openkino-clear-'));
    try {
      const options = { dataDir: dir, ownOrigins: () => [], tell: () => {}, importDownload: async () => [] };
      const first = createAppBrowser(options);
      first.open('unopened', null, 'https://example.com/saved');
      first.closeAll();
      const browser = createAppBrowser(options);
      browser.open('live', null, 'https://example.com/live');
      const wc = state.views.at(-1).webContents;
      await browser.clearData();
      expect(wc.isDestroyed()).toBe(true);
      expect(browser.state('live').tabs).toEqual([]);
      browser.closeAll();
      const restarted = createAppBrowser(options);
      expect(restarted.state('unopened').tabs).toEqual([]);
      expect(restarted.state('live').tabs).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
