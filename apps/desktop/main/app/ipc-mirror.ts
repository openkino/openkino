import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron";

/**
 * Records every ipcMain.handle registration so a browser client can call the same handlers.
 * A web call is dispatched as if its shadow window's renderer had sent it: event.sender and
 * event.senderFrame name that window, so each handler's own trust checks and window context
 * apply unchanged. Installed once, before any handler is registered.
 */
type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const handlers = new Map<string, InvokeHandler>();
let installed = false;

export function installIpcMirror() {
  if (installed) throw new Error("ipc mirror already installed");
  installed = true;
  const handle = ipcMain.handle.bind(ipcMain);
  const removeHandler = ipcMain.removeHandler.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    handle(channel, listener);
    handlers.set(channel, listener as InvokeHandler);
  };
  ipcMain.removeHandler = channel => {
    removeHandler(channel);
    handlers.delete(channel);
  };
}

const eventFrom = (sender: WebContents) => ({
  sender,
  senderFrame: sender.mainFrame,
  processId: sender.getProcessId(),
  frameId: sender.mainFrame.routingId,
});

/** ipcRenderer.invoke from `sender`. */
export async function mirrorInvoke(sender: WebContents, channel: string, args: unknown[]) {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`No handler registered for '${channel}'`);
  return handler(eventFrom(sender) as unknown as IpcMainInvokeEvent, ...args);
}

/** ipcRenderer.send from `sender`: delivered to ipcMain.on listeners exactly as Electron does. */
export function mirrorSend(sender: WebContents, channel: string, args: unknown[]) {
  ipcMain.emit(
    channel,
    {
      ...eventFrom(sender),
      reply: (reply: string, ...values: unknown[]) => sender.send(reply, ...values),
    } as unknown as IpcMainEvent,
    ...args,
  );
}

/** ipcRenderer.sendSync from `sender`: the ipcMain.on listener's event.returnValue. */
export function mirrorSendSync(sender: WebContents, channel: string, args: unknown[]) {
  const event = { ...eventFrom(sender), returnValue: undefined as unknown };
  if (!ipcMain.emit(channel, event as unknown as IpcMainEvent, ...args))
    throw new Error(`No sync listener registered for '${channel}'`);
  return event.returnValue;
}
