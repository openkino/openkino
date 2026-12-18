// The edit node's editor in a window: Studio's editor page (packages/film) in a native view over the canvas page,
// placed by the canvas page through the video editor protocol (shared/video-editor.ts: open/resize/cover/hide).
// The page writes the film through Studio's own edit route; OpenKino only shows it and follows the file.
import { ipcMain, session, shell, WebContentsView, type BrowserWindow, type Rectangle } from 'electron';
import type { VideoEditorStatus } from '../../../../packages/shared/ipc/video-editor';
import type { ExternalAgentActivityEvent } from '../../../../packages/shared/ipc/types';
import { editNodeToolSchemas } from './video-editor-tool';
import { AGENT_HALO_WIDTH } from '../../../../packages/shared/ipc/agent-presence';

export type EditorOrigin = { projectId: string; nodeId: string };
export type EditorSelection = {
  projectId: string;
  time: number;
  refs: unknown[];
  range?: { start: number; end: number } | null;
  stage?: { w: number; h: number };
};
const selectionKey = ({ projectId, nodeId }: EditorOrigin) => `${projectId}\0${nodeId}`;
type Shown = {
  view: WebContentsView;
  editorId: string;
  bounds: Rectangle;
  attached: boolean;
  url?: string;
  inset: number;
  ready: boolean;
  draft?: boolean;
  spaLoaded?: boolean;
};
type Options = {
  /** Studio's editor page for a film folder (FilmHost.editorUrl). */
  editorUrl: (dir: string) => Promise<string>;
  /** Signed Studio shell address (FilmHost.warmUrl) used to prewarm the hidden editor view on Home. */
  warmUrl?: () => Promise<string>;
  /** UI language the page follows (navigator.languages), e.g. zh-CN. */
  language: string;
  /** film-editor-preload: Studio's host interface (titlebar room for the traffic lights). */
  preload: string;
  onStatus: (owner: BrowserWindow, status: VideoEditorStatus) => void;
};

const PARTITION = 'persist:openkino-film';
/** The window's traffic lights (main.ts trafficLightPosition x 14, y 16) and a little air: Studio's top bar starts after them. */
const TRAFFIC_LIGHTS = { right: 80, bottom: 30 };

export class FilmEditorView {
  private static readonly READY_TIMEOUT_MS = 8000;

  private readonly views = new Map<BrowserWindow, Shown>();

  private readonly origins = new Map<string, EditorOrigin>();

  private readonly selections = new Map<string, EditorSelection>();

  private readonly running = new Map<BrowserWindow, boolean>();

  private readonly requests = new Map<BrowserWindow, number>();

  private readonly opening = new WeakSet<BrowserWindow>();

  private readonly warming = new WeakMap<BrowserWindow, Promise<void>>();

  private readonly readyWaiters = new Map<Electron.WebContents, () => void>();

  private proxyReady?: Promise<void>;

  private readonly onReady = (event: Electron.IpcMainEvent) => {
    const finish = this.readyWaiters.get(event.sender);
    if (!finish) return;
    this.readyWaiters.delete(event.sender);
    finish();
  };

  private readonly onSelection = (event: Electron.IpcMainEvent, selection: EditorSelection) => {
    const entry = [...this.views.values()].find(shown => shown.view.webContents === event.sender);
    if (!entry?.attached) return;
    this.selections.set(selectionKey(this.originOfPage(event.sender)), selection);
  };

  hasDraft(editorId: string) {
    return [...this.views.values()].some(entry => entry.editorId === editorId && entry.draft);
  }

  private readonly onDraft = (event: Electron.IpcMainEvent, active: unknown) => {
    const entry = [...this.views.values()].find(view => view.view.webContents === event.sender);
    if (entry) entry.draft = active === true;
    event.returnValue = true;
  };

  constructor(private readonly options: Options) {
    ipcMain.on('film:draft', this.onDraft);
    ipcMain.on('film:titlebar-inset', event => {
      event.returnValue = [...this.views.values()].find(entry => entry.view.webContents === event.sender)?.inset ?? 0;
    });
    ipcMain.on('film:selection', this.onSelection);
    ipcMain.on('film:ready', this.onReady);
  }

  private clearReadyWaiter(webContents: Electron.WebContents): void {
    const finish = this.readyWaiters.get(webContents);
    if (!finish) return;
    this.readyWaiters.delete(webContents);
    finish();
  }

  private waitForReady(webContents: Electron.WebContents): Promise<void> {
    this.clearReadyWaiter(webContents);
    return new Promise<void>(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.readyWaiters.get(webContents) === finish) this.readyWaiters.delete(webContents);
        resolve();
      };
      const timer = setTimeout(finish, FilmEditorView.READY_TIMEOUT_MS);
      this.readyWaiters.set(webContents, finish);
    });
  }

  private clearSelection(editorId: string): void {
    const origin = this.origins.get(editorId);
    if (origin) this.selections.delete(selectionKey(origin));
  }

  /** Studio is on loopback; nothing else leaves the page. */
  private session(): Electron.Session {
    const film = session.fromPartition(PARTITION) as Electron.Session & { __openkinoBound?: boolean };
    if (!film.__openkinoBound) {
      film.__openkinoBound = true;
      film.setUserAgent(film.getUserAgent(), this.options.language);
      film.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      film.webRequest.onBeforeRequest((details, callback) => {
        const url = new URL(details.url);
        const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol);
        callback({ cancel: network && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost' });
      });
    }
    this.proxyReady ??= film.setProxy?.({ mode: 'direct' }) ?? Promise.resolve();
    return film;
  }

  private newView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        session: this.session(),
        preload: this.options.preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    view.setBackgroundColor('#151515');
    view.setBorderRadius(14);
    view.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    view.webContents.on('zoom-changed', event => event.preventDefault());
    view.webContents.on('dom-ready', () => view.webContents.send('film:visible', view.getVisible()));
    return view;
  }

  // The document's visibility can stay unchanged when a WebContentsView is detached.
  private showView(entry: Shown, visible: boolean): void {
    entry.view.setVisible(visible);
    if (entry.spaLoaded) entry.view.webContents.send('film:visible', visible);
  }

  status(owner: BrowserWindow): { attached: boolean; projectId?: string } {
    const entry = this.views.get(owner);
    return entry && entry.editorId ? { attached: entry.attached, projectId: entry.editorId } : { attached: false };
  }

  /** Prestarts Studio and loads its shell into an unattached view so clicking Video Editing opens immediately. */
  warm(owner: BrowserWindow): Promise<void> {
    if (!this.options.warmUrl || owner.isDestroyed() || this.views.has(owner) || this.opening.has(owner)) {
      return Promise.resolve();
    }
    const existing = this.warming.get(owner);
    if (existing) return existing;
    const task = (async () => {
      const url = await this.options.warmUrl!();
      if (owner.isDestroyed() || this.views.has(owner) || this.opening.has(owner)) return;
      const bounds = owner.getContentBounds();
      const warmBounds: Rectangle = {
        x: 0,
        y: 46,
        width: Math.max(bounds.width - 420, 720),
        height: Math.max(bounds.height - 46, 560),
      };
      const entry: Shown = {
        view: this.newView(),
        editorId: '',
        bounds: warmBounds,
        attached: false,
        inset: 0,
        ready: false,
      };
      this.views.set(owner, entry);
      owner.on('enter-full-screen', () => this.place(owner));
      owner.on('leave-full-screen', () => this.place(owner));
      entry.view.setVisible(false);
      entry.view.setBounds(warmBounds);
      await this.proxyReady;
      if (owner.isDestroyed() || this.views.get(owner) !== entry || entry.editorId) return;
      await entry.view.webContents.loadURL(url);
      if (!owner.isDestroyed() && this.views.get(owner) === entry) {
        entry.spaLoaded = true;
        if (!entry.attached) entry.view.webContents.setBackgroundThrottling(true);
      }
    })().finally(() => {
      if (this.warming.get(owner) === task) this.warming.delete(owner);
    });
    this.warming.set(owner, task);
    return task;
  }

  originOf(editorId: string): EditorOrigin | undefined {
    return this.origins.get(editorId);
  }

  /** The window showing this editor page. */
  ownerOfPage(page: Electron.WebContents): BrowserWindow {
    for (const [owner, entry] of this.views) if (entry.view.webContents === page) return owner;
    throw new Error('不是剪辑台页面');
  }

  /** The edit node whose film this view's page shows, or undefined while the view is only prewarmed. */
  originOfPage(page: Electron.WebContents): EditorOrigin {
    const origin = this.tryOriginOfPage(page);
    if (!origin) throw new Error('不是剪辑台页面');
    return origin;
  }

  tryOriginOfPage(page: Electron.WebContents): EditorOrigin | undefined {
    const entry = [...this.views.values()].find(shown => shown.view.webContents === page);
    return entry && entry.editorId ? this.origins.get(entry.editorId) : undefined;
  }

  visibleProject(owner: BrowserWindow): string | undefined {
    const entry = this.views.get(owner);
    return entry?.attached ? entry.editorId : undefined;
  }

  selectionOf(projectId: string, nodeId: string): EditorSelection | undefined {
    return this.selections.get(selectionKey({ projectId, nodeId }));
  }

  /** Shows the film of this edit node; reopening the film already shown keeps its page (and its undo history). */
  async open(
    owner: BrowserWindow,
    target: EditorOrigin & { editorId: string; dir: string },
    bounds: Rectangle,
  ): Promise<VideoEditorStatus> {
    const request = (this.requests.get(owner) ?? 0) + 1;
    this.requests.set(owner, request);
    this.opening.add(owner);
    try {
      this.origins.set(target.editorId, { projectId: target.projectId, nodeId: target.nodeId });
      const existing = this.views.get(owner);
      if (!existing || existing.editorId !== target.editorId || !existing.url || !existing.ready) {
        this.options.onStatus(owner, { state: 'starting' });
      }
      const url = await this.options.editorUrl(target.dir);
      if (owner.isDestroyed() || this.requests.get(owner) !== request) return { state: 'starting' };
      let entry = this.views.get(owner);
      if (!entry) {
        entry = { view: this.newView(), editorId: target.editorId, bounds, attached: false, inset: 0, ready: false };
        this.views.set(owner, entry);
        owner.on('enter-full-screen', () => this.place(owner));
        owner.on('leave-full-screen', () => this.place(owner));
      }
      entry.bounds = bounds;
      if (entry.editorId !== target.editorId || !entry.url || !entry.ready) {
        if (entry.editorId !== target.editorId) this.clearSelection(entry.editorId);
        entry.editorId = target.editorId;
        entry.ready = false;
        this.showView(entry, false);
        entry.view.webContents.setBackgroundThrottling(false);
        if (!entry.attached) {
          owner.contentView.addChildView(entry.view);
          entry.attached = true;
        }
        this.place(owner);
        entry.url = url;
        const targetUrl = new URL(url);
        const targetPath = targetUrl.searchParams.get('to');
        const targetKey = targetUrl.searchParams.get('key');
        const currentRawUrl = entry.view.webContents.getURL();
        const currentUrl = currentRawUrl
          ? (() => {
              try {
                return new URL(currentRawUrl);
              } catch {
                return null;
              }
            })()
          : null;
        const canSpaSwitch = Boolean(
          entry.spaLoaded && targetPath && currentUrl && currentUrl.origin === targetUrl.origin,
        );

        if (canSpaSwitch && currentUrl!.pathname === targetPath) {
          // An interrupted open can already have navigated to the requested project.
          entry.ready = true;
        } else {
          const ready = this.waitForReady(entry.view.webContents);
          try {
            if (canSpaSwitch) {
              const spaTarget = targetKey ? `${targetPath}?key=${encodeURIComponent(targetKey)}` : targetPath!;
              await entry.view.webContents.executeJavaScript(
                `(() => { window.history.replaceState(null, "", ${JSON.stringify(spaTarget)}); window.dispatchEvent(new PopStateEvent("popstate")); })()`,
              );
            } else {
              await this.proxyReady;
              await entry.view.webContents.loadURL(url);
              entry.spaLoaded = true;
            }
          } catch (error) {
            this.clearReadyWaiter(entry.view.webContents);
            throw error;
          }
          if (owner.isDestroyed() || this.requests.get(owner) !== request) return { state: 'starting' };
          await ready;
          if (owner.isDestroyed() || this.requests.get(owner) !== request) return { state: 'starting' };
          entry.ready = true;
        }
        // Ensure final bounds are applied and painted for 2 frames before revealing, eliminating visible layout shifts.
        this.place(owner);
        await entry.view.webContents
          .executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
          .catch(() => undefined);
        if (owner.isDestroyed() || this.requests.get(owner) !== request) return { state: 'starting' };
      } else if (!entry.attached) {
        entry.view.setVisible(false);
        entry.view.webContents.setBackgroundThrottling(false);
        owner.contentView.addChildView(entry.view);
        entry.attached = true;
        this.place(owner);
        await entry.view.webContents
          .executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
          .catch(() => undefined);
        if (owner.isDestroyed() || this.requests.get(owner) !== request) return { state: 'starting' };
      } else {
        this.place(owner);
      }
      this.showView(entry, true);
      const status: VideoEditorStatus = { state: 'ready', projectId: target.editorId };
      this.options.onStatus(owner, status);
      return status;
    } finally {
      if (this.requests.get(owner) === request) this.opening.delete(owner);
    }
  }

  resize(owner: BrowserWindow, bounds: Rectangle): void {
    const entry = this.views.get(owner);
    if (entry) {
      entry.bounds = bounds;
      this.place(owner);
    }
  }

  /** A running Agent turn: the view steps back from the window edges it touches, so the host page's halo shows around it. */
  agentRunning(owner: BrowserWindow, running: boolean): void {
    this.running.set(owner, running);
    this.place(owner);
  }

  private place(owner: BrowserWindow): void {
    const entry = this.views.get(owner);
    if (!entry || owner.isDestroyed()) return;
    const { x, y, width, height } = entry.bounds,
      window = owner.getContentBounds(),
      gap = this.running.get(owner) === true ? AGENT_HALO_WIDTH : 0;
    const left = x <= 0 ? gap : 0,
      top = y <= 0 ? gap : 0,
      right = x + width >= window.width ? gap : 0,
      bottom = y + height >= window.height ? gap : 0;
    const placed = { x: x + left, y: y + top, width: width - left - right, height: height - top - bottom };
    entry.view.setBounds(placed);
    const inset =
      process.platform === 'darwin' && !owner.isFullScreen() && placed.y < TRAFFIC_LIGHTS.bottom
        ? Math.max(0, TRAFFIC_LIGHTS.right - placed.x)
        : 0;
    if (inset !== entry.inset) {
      entry.inset = inset;
      entry.view.webContents.send('film:titlebar-inset', inset);
    }
  }

  /** An external Agent's call on the edit node shown here: the page flies that Agent's cursor to the clip it names. */
  agentActivity(owner: BrowserWindow, event: ExternalAgentActivityEvent): void {
    const entry = this.views.get(owner);
    const schema = editNodeToolSchemas[event.tool as keyof typeof editNodeToolSchemas];
    if (!entry?.attached || !schema || !('editNodeId' in schema.shape)) return;
    if ((event.editNodeId ?? this.origins.get(entry.editorId)!.nodeId) !== this.origins.get(entry.editorId)!.nodeId)
      return;
    entry.view.webContents.send('film:agent-activity', {
      bindingId: event.bindingId,
      clientName: event.clientName,
      clipIds: event.clipIds,
    });
  }

  /** A OpenKino dialog over the canvas: the native view would cover it, so it steps aside. */
  cover(owner: BrowserWindow, covered: boolean): void {
    const entry = this.views.get(owner);
    if (entry?.attached && entry.ready) this.showView(entry, !covered);
  }

  hide(owner: BrowserWindow): void {
    this.requests.set(owner, (this.requests.get(owner) ?? 0) + 1);
    const entry = this.views.get(owner);
    if (!entry?.attached) return;
    this.clearReadyWaiter(entry.view.webContents);
    this.clearSelection(entry.editorId);
    this.showView(entry, false);
    entry.view.webContents.setBackgroundThrottling(true);
    owner.contentView.removeChildView(entry.view);
    entry.attached = false;
    if (!owner.isDestroyed()) owner.webContents.focus();
  }

  disposeWindow(owner: BrowserWindow): void {
    this.requests.delete(owner);
    this.running.delete(owner);
    const entry = this.views.get(owner);
    if (!entry) return;
    this.clearReadyWaiter(entry.view.webContents);
    this.clearSelection(entry.editorId);
    if (entry.attached && !owner.isDestroyed()) owner.contentView.removeChildView(entry.view);
    this.views.delete(owner);
    entry.view.webContents.close();
  }

  stop(): void {
    ipcMain.removeListener('film:draft', this.onDraft);
    ipcMain.removeListener('film:selection', this.onSelection);
    ipcMain.removeListener('film:ready', this.onReady);
    for (const owner of [...this.views.keys()]) this.disposeWindow(owner);
  }

  languageChanged(): void {
    for (const entry of this.views.values()) entry.view.webContents.send('languagechange');
  }
}
