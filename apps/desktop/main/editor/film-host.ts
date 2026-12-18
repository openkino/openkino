// The film editor's server, owned by the OpenKino host. One Studio per app run, started the first time anything needs
// it (an agent's edit tool or the editor view), never only when a window opens, so headless runs can edit and export.
// Host-agnostic: the desktop app forks it with Electron's utilityProcess, the headless npm runtime with child_process.
// Every change to a film goes through Studio's edit route (its ops.mjs), the same path its editor page writes by.
import { spawn as spawnChild } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
import { randomBytes, randomUUID } from 'node:crypto';
import { delimiter } from 'node:path';
import { ownLoopback } from '../app/own-loopback';

/** Default OpenKino self-hosted CC0 audio/music CDN (Cloudflare R2). Set OPENFILM_LIBRARY_URL="" to disable. */
export const DEFAULT_OPENKINO_LIBRARY_URL = 'https://library.popshot.ai';

export function resolvedFilmLibraryUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.OPENFILM_LIBRARY_URL;
  return raw === undefined ? DEFAULT_OPENKINO_LIBRARY_URL : raw.trim();
}

/** One edit to film.html, as packages/film studio/server/ops.mjs defines it; Studio checks it. */
export type FilmOp = { op: string } & Record<string, unknown>;

export type FilmProject = { id: string; path: string };

export type FilmRead = { text: string; rev: string; doc: unknown; value: unknown; problems?: string[] };

export type FilmEdited = { text: string; rev: string; value: unknown; doc: unknown; rebased: boolean };

/** A Studio export job as exports.mjs reports it. */
export type FilmExportJob = {
  id: string;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
  outputs?: string[];
  error?: string;
} & Record<string, unknown>;

/** The process Studio runs in, whichever host started it. */
export type FilmStudioChild = {
  send(message: unknown): void;
  onMessage(listener: (message: any) => void): void;
  onExit(listener: (code: number | null) => void): void;
};

/** Starts studio-process.mjs with this environment. */
export type FilmStudioFork = (entry: string, env: Record<string, string>) => FilmStudioChild;

export type FilmHostOptions = {
  fork: FilmStudioFork;
  /** electron/film-studio-process.mjs (dist-electron/ when built) */
  entry: string;
  /** the film package: packages/film */
  packageDir: string;
  /** Studio's own state (project list, history, caches): under OpenKino's data directory, not ~/.openfilm */
  homeDir: string;
  /** where Playwright's headless shell is (or is downloaded to) */
  browsersDir: string;
  /** OpenKino bundled and user-downloaded font directories, exposed to Studio's /api/fonts */
  fontDirs?: string[];
};

type PendingEdit = {
  publish?: (text: string) => Promise<void>;
  publication?: Promise<void>;
  finish: (error?: Error) => void;
};
type Running = {
  edits: Map<string, PendingEdit>;
  child: FilmStudioChild;
  origin: string;
  filmOrigin: string;
  key: string;
  browser: Promise<void>;
};

export class FilmHost {
  #options: FilmHostOptions;

  #running: Promise<Running> | null = null;

  #projects = new Map<string, FilmProject>();

  #stopping?: Promise<void>;

  constructor(options: FilmHostOptions) {
    this.#options = options;
  }

  /** Studio, started on first use. A Studio that exits is started again by the next call. */
  ensure(): Promise<Running> {
    if (this.#stopping) return Promise.reject(new Error('Studio is stopping'));
    this.#running ??= this.#start();
    return this.#running;
  }

  #start(): Promise<Running> {
    const { fork, entry, packageDir, homeDir, browsersDir, fontDirs } = this.#options;
    const key = randomBytes(24).toString('hex');
    const libraryUrl = resolvedFilmLibraryUrl();
    const child = fork(entry, {
      OPENKINO_FILM_DIR: packageDir,
      OPENFILM_HOME: homeDir,
      PLAYWRIGHT_BROWSERS_PATH: browsersDir,
      // No community counts, no npm update check, no remote openfilm.dev calls: Studio ships inside OpenKino and updates with it.
      OPENFILM_NO_STATS: '1',
      OPENFILM_NO_UPDATE_CHECK: '1',
      OPENFILM_NO_REMOTE: '1',
      ...(libraryUrl ? { OPENFILM_LIBRARY_URL: libraryUrl } : {}),
      ...(fontDirs?.length ? { OPENKINO_FONTS_DIRS: fontDirs.join(delimiter) } : {}),
    });
    let browserReady!: () => void;
    let browserFailed!: (error: Error) => void;
    const browser = new Promise<void>((resolve, reject) => {
      browserReady = resolve;
      browserFailed = reject;
    });
    // Its failure reaches whoever exports (startExport awaits it); until then nobody is waiting on it.
    browser.catch(() => undefined);
    return new Promise<Running>((resolve, reject) => {
      const edits = new Map<string, PendingEdit>();
      child.onMessage(message => {
        const pending = edits.get(message?.id);
        if (pending && message.type === 'filmPublish' && pending.publish) {
          const publish = pending.publish;
          delete pending.publish;
          pending.publication = publish(message.text);
          const reply = (ok: boolean) => {
            if (edits.has(message.id)) child.send({ type: 'filmPublished', id: message.id, ok });
          };
          void pending.publication.then(
            () => reply(true),
            () => reply(false),
          );
        }
        if (pending && message.type === 'filmEdited') {
          pending.finish(
            message.error
              ? message.conflict
                ? new ToolRecoveryError('VERSION_CONFLICT', message.error)
                : new Error(message.error)
              : undefined,
          );
        }
        if (message?.type === 'browser' && message.state === 'ready') browserReady();
        if (message?.type === 'browser' && message.state === 'failed')
          browserFailed(new Error(`剪辑导出所需的浏览器内核不可用：${message.message}`));
        if (message?.type === 'ready') {
          ownLoopback(message.origin);
          ownLoopback(message.filmOrigin);
          resolve({ edits, child, origin: message.origin, filmOrigin: message.filmOrigin, key, browser });
        }
        if (message?.type === 'failed') reject(new Error(`剪辑服务启动失败：${message.message}`));
      });
      child.onExit(code => {
        for (const edit of edits.values()) edit.finish(new Error('Studio exited before publication'));
        this.#running = null;
        this.#projects.clear();
        const error = new Error(`剪辑服务已退出（code ${code}）`);
        browserFailed(error);
        reject(error);
      });
      child.send({ type: 'start', key });
    });
  }

  async #api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const { origin, key } = await this.ensure();
    const response = await fetch(`${origin}/api/${path}`, {
      method: init.method ?? 'GET',
      headers: { 'x-studio-key': key, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(`剪辑服务 ${init.method ?? 'GET'} /api/${path} 失败（${response.status}）：${text}`);
    return JSON.parse(text) as T;
  }

  /** The film folder as a Studio project; a folder without film.html gets an empty film. */
  async open(dir: string): Promise<FilmProject> {
    const known = this.#projects.get(dir);
    if (known) return known;
    const { project } = await this.#api<{ project: FilmProject }>('projects', { method: 'POST', body: { path: dir } });
    this.#projects.set(dir, project);
    return project;
  }

  async read(dir: string): Promise<FilmRead> {
    const { id } = await this.open(dir);
    return this.#api<FilmRead>(`projects/${id}`);
  }

  /** Apply ops against revision `base` (null: whatever is on disk). Studio rebases onto a newer film by clip id. */
  async edit(dir: string, base: string | null, ops: FilmOp[]): Promise<FilmEdited> {
    const { id } = await this.open(dir);
    return this.#api<FilmEdited>(`projects/${id}/edit`, { method: 'POST', body: { base, ops } });
  }

  /** The parent owns the target path and capability. A child exit cannot
   * turn an already published operation into a reported failure. */
  async editPinned(dir: string, base: string, ops: FilmOp[], publish: (text: string) => Promise<void>) {
    await this.open(dir);
    const { child, edits } = await this.ensure();
    const id = randomUUID();
    return new Promise<void>((resolve, reject) => {
      const pending: PendingEdit = {
        // Restore the submitting turn's async context, not the turn that
        // happened to start this shared Studio child.
        publish: AsyncLocalStorage.bind(publish),
        finish(error) {
          edits.delete(id);
          if (pending.publication) void pending.publication.then(resolve, reject);
          else reject(error ?? new Error('Missing film publication'));
        },
      };
      edits.set(id, pending);
      try {
        child.send({ type: 'filmEdit', id, dir, base, ops });
      } catch (error) {
        edits.delete(id);
        reject(error);
      }
    });
  }

  async createCaptionTrack(dir: string, name: string, text: string): Promise<{ src: string }> {
    const { id } = await this.open(dir);
    return this.#api<{ src: string }>(`projects/${id}/caption-tracks/new`, { method: 'POST', body: { name, text } });
  }

  /** Studio's built-in library catalog (editable text/title cards, transitions, effects, filters). */
  async listLibrary(): Promise<{ items?: Array<Record<string, unknown>>; groups?: Record<string, unknown[]> }> {
    return this.#api<{ items?: Array<Record<string, unknown>>; groups?: Record<string, unknown[]> }>('library');
  }

  /** Copies a built-in library item (e.g. "openfilm/text/lower-simple") into the edit project and returns its editable clip descriptor. */
  async takeSaved(dir: string, itemPath: string): Promise<Record<string, unknown>> {
    const { id } = await this.open(dir);
    return this.#api<Record<string, unknown>>(`projects/${id}/saved/take`, {
      method: 'POST',
      body: { path: itemPath },
    });
  }

  /** Start an export as Studio's export panel asks for one (exports.mjs), its files written into `folder`. */
  async startExport(dir: string, ask: Record<string, unknown>, folder: string): Promise<FilmExportJob> {
    await (
      await this.ensure()
    ).browser;
    const { id } = await this.open(dir);
    const {
      exports: [job],
    } = await this.#api<{ exports: FilmExportJob[] }>(`projects/${id}/exports`, {
      method: 'POST',
      body: { jobs: [ask], folder },
    });
    return job;
  }

  /** Wait for an export to end; its files when done, its error when not. */
  async finishExport(dir: string, jobId: string, pollMs = 500): Promise<string[]> {
    for (;;) {
      const job = (await this.exports(dir)).find(j => j.id === jobId);
      if (!job) throw new Error(`导出任务 ${jobId} 不在队列中`);
      if (job.status === 'done') return job.outputs as string[];
      if (job.status === 'failed' || job.status === 'cancelled')
        throw new Error(`导出${job.status === 'failed' ? '失败' : '已取消'}：${String(job.error ?? '')}`);
      await new Promise(r => setTimeout(r, pollMs));
    }
  }

  async exports(dir: string): Promise<FilmExportJob[]> {
    const { id } = await this.open(dir);
    const { exports } = await this.#api<{ exports: FilmExportJob[] }>(`projects/${id}/exports?view=queue`);
    return exports;
  }

  /** The editor page for the film, signed in with Studio's key (the key travels once, in this address). */
  async editorUrl(dir: string): Promise<string> {
    const { origin, key } = await this.ensure();
    const { id } = await this.open(dir);
    return `${origin}/open?key=${key}&to=${encodeURIComponent(`/projects/${id}`)}`;
  }

  /** Starts Studio and returns a signed shell address so a hidden view can warm Chromium and Studio assets on Home. */
  async warmUrl(): Promise<string> {
    const { origin, key } = await this.ensure();
    return `${origin}/open?key=${key}&to=${encodeURIComponent('/warm')}`;
  }

  stop(): Promise<void> {
    if (this.#stopping) return this.#stopping;
    const running = this.#running;
    if (!running) return Promise.resolve();
    this.#stopping = running
      .then(async ({ child }) => {
        if (this.#running !== running) return;
        const exited = new Promise<void>(done => child.onExit(() => done()));
        child.send({ type: 'quit' });
        await exited;
      })
      .finally(() => {
        this.#stopping = undefined;
      });
    return this.#stopping;
  }
}

/** Studio in a Node child process: the headless npm runtime, and tests. */
export const nodeFork: FilmStudioFork = (entry, env) => {
  const child = spawnChild(process.execPath, [entry], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    windowsHide: true,
  });
  return {
    send: message => child.send(message as object),
    onMessage: listener => child.on('message', listener),
    onExit: listener => child.on('exit', listener),
  };
};
