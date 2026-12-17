import type { BrowserWindow } from 'electron';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { WebSocket } from 'ws';
import { mirrorInvoke, mirrorSend } from '../app/ipc-mirror';

const execFileAsync = promisify(execFile);

/**
 * One browser tab of the canvas = one hidden shadow window registered like any studio window.
 * Requests run through the same ipcMain handlers as if the shadow's renderer sent them; whatever
 * the main process sends to the shadow's webContents goes to the socket instead.
 *
 * Commands and events use JSON text with binary fields encoded as {"$bytes": base64}.
 *   client → main  {t:"invoke", id, channel, args} | {t:"send", channel, args}
 *   main → client  {t:"result", id, value} | {t:"error", id, message} | {t:"event", channel, args}
 */
export type WebMessage =
  | { t: 'invoke'; id: number; channel: string; args: unknown[] }
  | { t: 'send'; channel: string; args: unknown[] }
  | { t: 'dialog-reply'; id: number; value: unknown };

/** The browser stands in for a native dialog of its shadow window (see showWindowMessageBox in main.ts). */
export type WebDialogRequest =
  | {
      kind: 'message';
      options: {
        type?: string;
        title?: string;
        message: string;
        detail?: string;
        buttons: string[];
        defaultId?: number;
        cancelId?: number;
        checkboxLabel?: string;
        checkboxChecked?: boolean;
      };
    }
  | { kind: 'open'; options: { multiple: boolean; extensions: string[] } };
export const WEB_DIALOG_CHANNEL = 'openkino-web:dialog';
export const WEB_DOWNLOAD_CHANNEL = 'openkino-web:download';
const dialogHosts = new WeakMap<
  BrowserWindow,
  { ask(request: WebDialogRequest): Promise<unknown>; saved: Set<string> }
>();
/** Ask the tab behind a shadow window; settles when the user answers in the page. */
export function askWebDialog(shadow: BrowserWindow, request: WebDialogRequest): Promise<unknown> {
  return dialogHosts.get(shadow)!.ask(request);
}
/** A "save as" in the tab: the file is written here and downloaded by the tab once its request finishes. */
export function webSavePath(shadow: BrowserWindow, file: string) {
  dialogHosts.get(shadow)!.saved.add(file);
  return file;
}

/**
 * The windows that show what `owner` shows: the owner and every window on the same desktop and project,
 * which takes in the browser tabs of that canvas (their shadows share the desktop). Without an owner: every
 * window on the project. Events that drive the canvas view (open an edit node) go to all of them, as
 * studio:project does, so a browser tab follows the desktop window it was opened from.
 */
export function projectViews<W>(
  windows: Map<W, { currentId: string; desktopId: string }>,
  projectId: string,
  owner?: W,
): W[] {
  const group = owner && windows.get(owner);
  return [...windows]
    .filter(([, selection]) => selection.currentId === projectId && (!group || selection.desktopId === group.desktopId))
    .map(([win]) => win);
}

/**
 * Channels only the desktop window may call: browser sign-ins, the turn webhook (its URL can carry a token) and
 * whether outside Agents may answer approval cards.
 */
export function desktopBrowserChannel(channel: string) {
  return (
    channel === 'studio:appBrowser' ||
    channel.startsWith('studio:browserAccounts:') ||
    channel.startsWith('studio:activity:') ||
    channel.startsWith('studio:turnWebhook:') ||
    channel.startsWith('studio:externalApprovals:')
  );
}

const webSendChannels = new Set(['agent:subscribe', 'agent:shown', 'agent:hidden', 'studio:home-traffic-lights']);

export const encodeWire = (value: unknown) =>
  JSON.stringify(value, (_key, item) =>
    item === undefined
      ? { $undefined: true }
      : item instanceof Uint8Array
        ? { $bytes: Buffer.from(item).toString('base64') }
        : item &&
            typeof item === 'object' &&
            (item as { type?: string }).type === 'Buffer' &&
            Array.isArray((item as { data?: unknown }).data)
          ? { $bytes: Buffer.from((item as { data: number[] }).data).toString('base64') }
          : item,
  );
export const decodeWire = (text: string) =>
  JSON.parse(text, (_key, item) => {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 1) return item;
    if (item.$undefined === true) return undefined;
    return typeof item.$bytes === 'string' ? new Uint8Array(Buffer.from(item.$bytes, 'base64')) : item;
  });

/** A save that also wrote siblings (a project export's assets folder) downloads its whole folder as one zip. */
async function downloadable(file: string): Promise<string> {
  const folder = path.dirname(file);
  if ((await fsp.readdir(folder)).length === 1) return file;
  if (process.platform !== 'darwin') throw new Error('Web project archive download is supported on macOS only');
  const archive = path.join(`${folder}-zip`, `${path.basename(file).replace(/(\.canvas)?\.[^.]+$/, '')}.zip`);
  await fsp.mkdir(path.dirname(archive), { recursive: true });
  await execFileAsync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', folder, archive]);
  return archive;
}

/** A zip the user picks in the tab stands for the folder it was downloaded from: unpack it beside the upload. */
export function unpackWebZip(upload: string, extensions: string[]): string[] {
  if (process.platform !== 'darwin') throw new Error('网页版项目压缩包上传仅支持 macOS');
  const folder = `${upload}.unpacked`;
  execFileSync('/usr/bin/ditto', ['-x', '-k', upload, folder]);
  const found: string[] = [];
  const rootReal = path.resolve(folder);
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const entryPath = path.resolve(directory, entry.name);
      if (!entryPath.startsWith(rootReal + path.sep)) continue;
      if (entry.isDirectory()) walk(entryPath);
      else if (extensions.some(extension => entry.name.toLowerCase().endsWith(`.${extension.toLowerCase()}`)))
        found.push(entryPath);
    }
  };
  walk(folder);
  if (!found.length) throw new Error(`压缩包里没有 ${extensions.join('/')} 文件`);
  return found;
}

export async function attachWebSession(socket: WebSocket, shadow: BrowserWindow, valid: () => boolean) {
  if (socket.readyState !== socket.OPEN) {
    shadow.destroy();
    return;
  }
  const contents = shadow.webContents;
  const deliver = (message: unknown) => {
    if (socket.readyState === socket.OPEN) socket.send(encodeWire(message));
  };
  contents.send = (channel: string, ...args: unknown[]) => {
    if (
      channel === 'studio:activity' ||
      channel.startsWith('studio:app-browser') ||
      channel === 'studio:browser-accounts-changed'
    )
      return;
    deliver({ t: 'event', channel, args });
  };
  const answers = new Map<number, (value: unknown) => void>();
  const saved = new Set<string>();
  let nextDialog = 0;
  dialogHosts.set(shadow, {
    saved,
    ask: request =>
      new Promise(resolve => {
        const id = ++nextDialog;
        answers.set(id, resolve);
        deliver({ t: 'event', channel: WEB_DIALOG_CHANNEL, args: [id, request] });
      }),
  });
  // Saved files are complete once the request that wrote them settles.
  const downloadSaved = async () => {
    for (const file of [...saved]) {
      if (!existsSync(file)) continue;
      saved.delete(file);
      deliver({ t: 'event', channel: WEB_DOWNLOAD_CHANNEL, args: [await downloadable(file)] });
    }
  };
  socket.on('message', (data, binary) => {
    try {
      if (!valid()) throw new Error('OpenKino editing permission ended');
      if (binary) throw new Error('Expected a text frame');
      const message = decodeWire(String(data)) as WebMessage | null;
      if (message?.t === 'dialog-reply') {
        const answer = answers.get(message.id);
        if (!answer) throw new Error('Unknown dialog reply');
        answers.delete(message.id);
        answer(message.value);
        return;
      }
      if (!message || typeof message.channel !== 'string' || !Array.isArray(message.args))
        throw new Error('Invalid request');
      if (message.t === 'send' && webSendChannels.has(message.channel)) {
        mirrorSend(contents, message.channel, message.args);
        return;
      }
      const blockedWebChannels = new Set([
        'studio:saveSettings',
        'studio:deleteProject',
        'studio:writeFeedbackBundle',
        'platformAuth',
        'connectors:connect',
        'connectors:disconnect',
        'connectors:pickFiles',
      ]);
      if (
        message.t !== 'invoke' ||
        !Number.isSafeInteger(message.id) ||
        blockedWebChannels.has(message.channel) ||
        desktopBrowserChannel(message.channel)
      )
        throw new Error('Invalid invocation');
      void mirrorInvoke(contents, message.channel, message.args)
        .then(
          value => deliver({ t: 'result', id: message.id, value }),
          error =>
            deliver({ t: 'error', id: message.id, message: error instanceof Error ? error.message : String(error) }),
        )
        .then(downloadSaved)
        .catch(() => {});
    } catch (error) {
      socket.close(1008, String(error instanceof Error ? error.message : error).slice(0, 30));
    }
  });
  socket.once('close', () => {
    // A tab that closes with a dialog open answers it as cancelled, as a closed window does.
    for (const answer of answers.values()) answer(undefined);
    answers.clear();
    if (!shadow.isDestroyed()) shadow.destroy();
  });
  shadow.once('closed', () => {
    if (socket.readyState === socket.OPEN) socket.close(1001, 'OpenKino window closed');
  });
}
