import { createStudioApi, type StudioTransport } from '../../../../../packages/shared/ipc/studio-api';
import { decodeWire, encodeWire } from './wire';
import { mediaPickerExtensions } from '../../../../../packages/shared/media/media-picker';
import { pickWebFilePaths } from '../../canvas/web-file-picker';
import { answerWebDialog, downloadSavedFile } from './dialogs';

type Reply =
  | { t: 'result'; id: number; value: unknown }
  | { t: 'error'; id: number; message: string }
  | { t: 'event'; channel: string; args: unknown[] };

const desktopId = document.querySelector<HTMLMetaElement>('meta[name="openkino-desktop-id"]')?.content;
if (!desktopId) throw new Error('Missing openkino-desktop-id');
const project = /^\/w\/([A-Za-z0-9_-]+)\/$/.exec(location.pathname);
if (!project) throw new Error('Invalid OpenKino canvas path');
// Marks the browser canvas page so styles can drop desktop-only window chrome (traffic-light gutter).
document.documentElement.dataset.openkinoWeb = '';
const token = new URLSearchParams(location.search).get('t');
if (!token) throw new Error('Missing OpenKino canvas token');
const uploadUrl = new URL(`/u/${project[1]}`, location.origin);
uploadUrl.searchParams.set('t', token);

const socketUrl = new URL(`/w/${project[1]}/ws`, location.origin);
socketUrl.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
socketUrl.searchParams.set('t', token);
const socket = new WebSocket(socketUrl);
const queue: string[] = [];
const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
type Listener = Parameters<StudioTransport['on']>[1];
const listeners = new Map<string, Set<Listener>>();
let nextId = 0;

function transmit(message: unknown) {
  const frame = encodeWire(message);
  if (socket.readyState === WebSocket.CONNECTING) queue.push(frame);
  else if (socket.readyState === WebSocket.OPEN) socket.send(frame);
  else throw new Error('OpenKino canvas connection closed');
}

socket.addEventListener('open', () => {
  for (const frame of queue) socket.send(frame);
  queue.length = 0;
});
socket.addEventListener('close', event => {
  const error = new Error(`OpenKino canvas connection closed (${event.code}): ${event.reason}`);
  for (const { reject } of pending.values()) reject(error);
  pending.clear();
  queue.length = 0;
});
socket.addEventListener('message', event => {
  const message = decodeWire(event.data) as Reply;
  if (message.t === 'event') {
    // Native dialogs of the shadow window are answered in this tab (electron/canvas-web-session.ts).
    if (message.channel === 'openkino-web:dialog') {
      const [id, request] = message.args as [number, Parameters<typeof answerWebDialog>[0]];
      void answerWebDialog(request, file => transport.getPathForFile(file)).then(value =>
        transmit({ t: 'dialog-reply', id, value }),
      );
      return;
    }
    if (message.channel === 'openkino-web:download') {
      downloadSavedFile(project[1], token, message.args[0] as string);
      return;
    }
    listeners.get(message.channel)?.forEach(listener => listener({}, ...message.args));
    return;
  }
  const request = pending.get(message.id)!;
  pending.delete(message.id);
  if (message.t === 'result') request.resolve(message.value);
  else request.reject(new Error(message.message));
});

const transport: StudioTransport = {
  invoke(channel, ...args) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      transmit({ t: 'invoke', id, channel, args });
      pending.set(id, { resolve, reject });
    });
  },
  send(channel, ...args) {
    transmit({ t: 'send', channel, args });
  },
  on(channel, listener) {
    const registered = listeners.get(channel);
    if (registered) registered.add(listener);
    else listeners.set(channel, new Set([listener]));
  },
  removeListener(channel, listener) {
    const registered = listeners.get(channel);
    if (registered?.delete(listener) && registered.size === 0) listeners.delete(channel);
  },
  async getPathForFile(file) {
    const url = new URL(uploadUrl);
    url.searchParams.set('name', file.name);
    const response = await fetch(url, { method: 'POST', body: file });
    if (!response.ok) throw new Error((await response.text()) || `上传失败（HTTP ${response.status}）`);
    const result: { path: string } = await response.json();
    return result.path;
  },
};

globalThis.__OPENKINO_MEDIA_BASE__ = '/m/';
globalThis.__OPENKINO_TOKEN__ = token;
// The browser canvas mirrors the desktop that serves it, so it offers that platform's features.
const platform = document.querySelector<HTMLMetaElement>('meta[name="openkino-platform"]')!.content;
const studio = createStudioApi(transport, { desktopId, platform });
// Recovery copies stay on the desktop that owns the editor.
delete studio.textDraft;
studio.pickImportFiles = () => pickWebFilePaths(transport.getPathForFile, { multiple: true });
studio.importMedia = async kind => {
  const selected = studio.loadProject();
  const [project, paths] = await Promise.all([
    selected,
    pickWebFilePaths(transport.getPathForFile, {
      multiple: !kind,
      accept: mediaPickerExtensions(kind)
        .map(extension => `.${extension}`)
        .join(','),
    }),
  ]);
  return paths.length ? transport.invoke('studio:importPaths', paths, project.id) : [];
};
window.studio = studio;
