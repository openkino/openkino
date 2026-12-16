import { type BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import type { CanvasVideoPlan } from '../../../../packages/shared/domain/canvas-generation-plan';
import type { CanvasViewHandler } from '../../../../packages/shared/domain/canvas-view';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import { videoPaymentApproval, type PaymentApproval } from '../../../../packages/shared/ipc/payment-approval';

/** One pending paid request on the card; each is approved or rejected on its own. */
export type ApprovalEntry = { key: string; card: PaymentApproval };
/** Renderer reply: true/false for every entry, or the keys the user left checked. */
export type ApprovalAnswer = boolean | { approve: string[] };

type Pending = ApprovalEntry & {
  signal: AbortSignal;
  valid: () => boolean;
  view: CanvasViewHandler;
  resolve: (allow: boolean) => void;
  reject: (error: unknown) => void;
};
type Batch = {
  locale: () => DesktopLocale;
  id: string;
  projectId: string;
  parent: BrowserWindow;
  entries: Map<string, Pending>;
  shown: boolean;
  settled: boolean;
  finish?: (answer: ApprovalAnswer) => void;
};

// One card per canvas. Requests for the same project that arrive before the
// user answers join the open card instead of queueing behind it.
const queues = new Map<number, Promise<unknown>>();
const open = new Map<number, Batch>();

export async function showVideoApproval(
  parent: BrowserWindow,
  input: CanvasVideoPlan | PaymentApproval,
  signal: AbortSignal,
  valid: () => boolean,
  view: CanvasViewHandler,
  locale: () => DesktopLocale = () => 'zh-CN',
): Promise<boolean> {
  const card = 'items' in input ? input : videoPaymentApproval(input);
  return new Promise<boolean>((resolve, reject) => {
    const entry: Pending = { key: randomUUID(), card, signal, valid, view, resolve, reject };
    const current = open.get(parent.id);
    if (current && !current.settled && current.projectId === card.projectId) return join(current, entry);
    const batch: Batch = {
      locale,
      id: randomUUID(),
      projectId: card.projectId,
      parent,
      entries: new Map(),
      shown: false,
      settled: false,
    };
    open.set(parent.id, batch);
    join(batch, entry);
    const previous = queues.get(parent.id);
    const run = (async () => {
      if (previous) await previous.catch(() => false);
      await display(batch);
    })();
    queues.set(parent.id, run);
    void run.finally(() => {
      if (queues.get(parent.id) === run) queues.delete(parent.id);
    });
  });
}

function join(batch: Batch, entry: Pending) {
  batch.entries.set(entry.key, entry);
  const drop = () => leave(batch, entry.key, false);
  entry.signal.addEventListener('abort', drop, { once: true });
  const check = setInterval(() => {
    if (!entry.valid()) drop();
  }, 250);
  const done = entry.resolve;
  entry.resolve = allow => {
    clearInterval(check);
    entry.signal.removeEventListener('abort', drop);
    done(allow);
  };
  const fail = entry.reject;
  entry.reject = error => {
    clearInterval(check);
    entry.signal.removeEventListener('abort', drop);
    fail(error);
  };
  if (entry.signal.aborted) return drop();
  if (batch.shown)
    send(batch, 'studio:video-approval-append', batch.id, { key: entry.key, card: entry.card } satisfies ApprovalEntry);
}

/** Remove one entry (cancelled, invalid or answered); the card closes when none remain. */
function leave(batch: Batch, key: string, allow: boolean) {
  const entry = batch.entries.get(key);
  if (!entry) return;
  batch.entries.delete(key);
  entry.resolve(allow && !entry.signal.aborted && entry.valid());
  if (batch.settled) return;
  if (batch.entries.size) {
    if (batch.shown) send(batch, 'studio:video-approval-remove', batch.id, key);
    return;
  }
  if (batch.finish) batch.finish(false);
  else settle(batch);
}

function settle(batch: Batch) {
  batch.settled = true;
  if (open.get(batch.parent.id) === batch) open.delete(batch.parent.id);
}

function send(batch: Batch, channel: string, ...args: unknown[]) {
  const { parent } = batch;
  if (!parent.isDestroyed() && !parent.webContents.isDestroyed()) parent.webContents.send(channel, ...args);
}

async function display(batch: Batch) {
  const { parent } = batch;
  const first = () => batch.entries.values().next().value as Pending | undefined;
  if (!first() || batch.settled) return settle(batch);
  if (parent.isDestroyed()) return closeAll(batch);
  try {
    // Background/minimized renderers can defer animation-frame view receipts.
    // Wake the bound window before the bounded locate/focus requests, never a
    // different focused window. Human approval itself has no elapsed-time limit.
    if (parent.isMinimized()) parent.restore();
    parent.show();
    parent.focus();
    const lead = first()!,
      anchor = lead.card.anchorNodeId;
    await lead.view(batch.projectId, { action: 'locate', nodeIds: [anchor] }, lead.signal);
    await lead.view(batch.projectId, { action: 'focus', nodeIds: [anchor] }, lead.signal);
    await lead.view(batch.projectId, { action: 'set_zoom', zoom: 0.65 }, lead.signal);
  } catch (error) {
    settle(batch);
    for (const entry of [...batch.entries.values()]) {
      batch.entries.delete(entry.key);
      entry.reject(error);
    }
    return;
  }
  if (!first()) return settle(batch);
  await present(batch);
}

function closeAll(batch: Batch) {
  settle(batch);
  for (const key of [...batch.entries.keys()]) leave(batch, key, false);
}

function present(batch: Batch): Promise<void> {
  const { parent, id } = batch;
  return new Promise(resolve => {
    const finish = (answer: ApprovalAnswer) => {
      if (batch.settled) return;
      settle(batch);
      ipcMain.removeListener('studio:video-approval-answer', reply);
      ipcMain.removeListener('studio:video-approval-locate', locate);
      parent.removeListener('closed', cancel);
      parent.webContents.removeListener('did-start-navigation', cancel);
      parent.webContents.removeListener('render-process-gone', cancel);
      const approved =
        answer === true
          ? new Set(batch.entries.keys())
          : answer === false
            ? new Set<string>()
            : new Set(answer.approve);
      for (const key of [...batch.entries.keys()]) leave(batch, key, approved.has(key));
      send(batch, 'studio:video-approval-close', id);
      resolve();
    };
    batch.finish = finish;
    const cancel = () => finish(false);
    const trusted = (event: Electron.IpcMainEvent, requestId: unknown) =>
      requestId === id && event.sender === parent.webContents && event.senderFrame === parent.webContents.mainFrame;
    const reply = (event: Electron.IpcMainEvent, requestId: unknown, result: unknown) => {
      if (!trusted(event, requestId) || result === 'ready') return;
      if (typeof result === 'boolean') return finish(result);
      const keys = (result as { approve?: unknown } | null)?.approve;
      finish(Array.isArray(keys) ? { approve: keys.filter((key): key is string => typeof key === 'string') } : false);
    };
    // The card asks to pan the canvas to one item's node; the host owns the view.
    const locate = (event: Electron.IpcMainEvent, requestId: unknown, key: unknown) => {
      const entry = trusted(event, requestId) && typeof key === 'string' ? batch.entries.get(key) : undefined;
      if (entry)
        void entry
          .view(batch.projectId, { action: 'locate', nodeIds: [entry.card.anchorNodeId] }, entry.signal)
          .catch(() => {});
    };
    ipcMain.on('studio:video-approval-answer', reply);
    ipcMain.on('studio:video-approval-locate', locate);
    parent.once('closed', cancel);
    parent.webContents.once('did-start-navigation', cancel);
    parent.webContents.once('render-process-gone', cancel);
    batch.shown = true;
    const entries = [...batch.entries.values()].map(({ key, card }) => ({ key, card }) satisfies ApprovalEntry);
    try {
      parent.webContents.send('studio:video-approval-open', id, entries, batch.locale());
    } catch {
      cancel();
    }
  });
}
