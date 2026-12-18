// Studio's host interface (packages/film studio/ui/src/lib/host.ts, StudioHost) for the edit view: Studio speaks
// OpenKino's language, and its top bar
// leaves `inset` pixels free on the left for the window's traffic lights when the view reaches that corner.
import { contextBridge, ipcRenderer } from 'electron';

const listeners = new Set<(inset: number) => void>();
let visible = false;
const visibilityListeners = new Set<(visible: boolean) => void>();
ipcRenderer.on('film:visible', (_event, next: boolean) => {
  visible = next;
  for (const listener of visibilityListeners) listener(next);
});
ipcRenderer.on('film:titlebar-inset', (_event, inset: number) => {
  for (const listener of listeners) listener(inset);
});
type AgentActivity = { bindingId: string; clientName?: string; clipIds: string[] };
const agentListeners = new Set<(activity: AgentActivity) => void>();
ipcRenderer.on('film:agent-activity', (_event, activity: AgentActivity) => {
  for (const listener of agentListeners) listener(activity);
});
ipcRenderer.on('languagechange', () => window.dispatchEvent(new Event('languagechange')));

// Publish only liveness, never the user's draft contents. A drag or an
// unblurred form field can precede Studio's first optimistic edit.
const drafts = new Set<string>();

function drafting(source: string, active: boolean) {
  const before = drafts.size;
  if (active) drafts.add(source);
  else drafts.delete(source);
  if (Boolean(before) !== Boolean(drafts.size)) ipcRenderer.sendSync('film:draft', Boolean(drafts.size));
}

window.addEventListener('input', () => drafting('input', true), true);
window.addEventListener('focusout', () => drafting('input', false), true);
window.addEventListener('pointerdown', () => drafting('pointer', true), true);
for (const event of ['pointerup', 'pointercancel'])
  window.addEventListener(event, () => drafting('pointer', false), true);
contextBridge.exposeInMainWorld('openfilmHost', {
  onEditing: (pending: boolean) => drafting('timeline', pending),
  version: 1,
  name: 'OpenKino',
  language: 'en',
  getLanguage: () => ipcRenderer.sendSync('film:language') as string,
  hasRemoteLibrary: ipcRenderer.sendSync('film:has-remote-library') as boolean,
  // A video exported here also becomes the edit node's next version on the canvas, as an Agent's export_edit does.
  videoExportsQueued: (jobIds: string[], rev: string) => {
    void ipcRenderer.invoke('film:video-exports-queued', jobIds, rev);
  },
  // The top bar's back button: the canvas this edit node sits on shows again (OpenKino 0.1's back-to-canvas).
  back: () => ipcRenderer.send('film:back'),
  // The project is mounted. Its first picture needs a visible compositor.
  ready: () => ipcRenderer.send('film:ready'),
  onPreviewVisibility: (listener: (visible: boolean) => void) => {
    visibilityListeners.add(listener);
    listener(visible);
    return () => visibilityListeners.delete(listener);
  },
  // The edit node's title names the film (its folder is named by an id); a rename in Studio renames the node.
  title: {
    get: () => ipcRenderer.sendSync('film:title') as string,
    rename: (name: string) => ipcRenderer.invoke('film:rename', name) as Promise<string>,
  },
  // The canvas's media under the media pane's Canvas chip; a pick is added as an Agent's add-to-edit adds it.
  canvas: {
    list: () => ipcRenderer.invoke('film:canvas-media'),
    add: (ids: string[]) => ipcRenderer.invoke('film:canvas-add', ids) as Promise<void>,
  },
  // Every project's media results (Home's 资产) under the media pane's 资产库 chip; a pick joins this film's media.
  library: {
    list: () => ipcRenderer.invoke('film:library-media'),
    add: (ids: string[]) => ipcRenderer.invoke('film:library-add', ids) as Promise<void>,
  },
  // An external Agent's calls on this edit node: Studio flies its named cursor to the clip each call names.
  agentActivity: {
    subscribe: (listener: (activity: AgentActivity) => void) => {
      agentListeners.add(listener);
      return () => {
        agentListeners.delete(listener);
      };
    },
  },
  // What is selected in Studio and where the playhead is, forwarded for Agent context.
  onSelection: (selection: unknown) => {
    ipcRenderer.send('film:selection', selection);
  },
  titlebar: {
    inset: ipcRenderer.sendSync('film:titlebar-inset') as number,
    onChange: (listener: (inset: number) => void) => {
      listeners.add(listener);
    },
  },
});
