import { BrowserWindow, type MessageBoxOptions } from 'electron';
import { randomUUID } from 'node:crypto';

/** Standalone so the exact keyboard behavior can also be exercised in DOM tests. */
export function wireProjectDeletionDialog(document: Document, decide: (response: number) => void) {
  const cancel = document.querySelector<HTMLButtonElement>('#cancel')!;
  const remove = document.querySelector<HTMLButtonElement>('#delete')!;
  let settled = false;
  const finish = (response: number) => {
    if (settled) return;
    settled = true;
    decide(response);
  };
  cancel.addEventListener('click', () => finish(0));
  remove.addEventListener('click', () => finish(1));
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) {
      // Do not let a composing Enter activate the focused button's default action.
      if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
      return;
    }
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(0);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === cancel ? remove : cancel).focus();
    }
  });
  document.defaultView?.addEventListener('focus', () => cancel.focus());
  cancel.focus();
}

export function projectDeletionDialogHTML(options: Pick<MessageBoxOptions, 'message' | 'detail'>) {
  const escape = (value: string) =>
    value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
  const nonce = randomUUID();
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>删除项目</title><style>
*{box-sizing:border-box}body{margin:0;background:#202020;color:#eee;font:14px -apple-system,BlinkMacSystemFont,sans-serif}
main{padding:24px}h1{margin:0 0 14px;font-size:17px;line-height:1.5;overflow-wrap:anywhere;max-height:100px;overflow:auto}
p{color:#bbb;line-height:1.6;margin:0 0 24px}footer{display:flex;justify-content:flex-end;gap:12px}
button{font:inherit;border:1px solid #666;border-radius:7px;padding:8px 20px;background:#333;color:#fff;cursor:pointer}
button:focus-visible{outline:3px solid #9ec5ff;outline-offset:3px}#delete{color:#ffb5b5}
</style></head><body><main role="alertdialog" aria-modal="true" aria-labelledby="message" aria-describedby="detail">
<h1 id="message">${escape(options.message)}</h1><p id="detail">${escape(options.detail ?? '')}</p>
<footer><button id="cancel" type="button" autofocus>取消</button><button id="delete" type="button">删除项目</button></footer>
</main><script nonce="${nonce}">window.deletionDecision = new Promise(resolve => (${wireProjectDeletionDialog.toString()})(document, resolve));</script></body></html>`;
}

const pending = new Map<BrowserWindow, Promise<number>>();

/** No preload or IPC capability: this isolated page can only return its decision. */
export async function showProjectDeletionConfirmation(
  parent: BrowserWindow,
  options: Pick<MessageBoxOptions, 'message' | 'detail'>,
): Promise<number> {
  const previous = pending.get(parent);
  const result = (async () => {
    if (previous) await previous.catch(() => 0);
    if (parent.isDestroyed() || parent.webContents.isDestroyed()) return 0;
    return present(parent, options);
  })();
  pending.set(parent, result);
  try {
    return await result;
  } finally {
    if (pending.get(parent) === result) pending.delete(parent);
  }
}

function present(parent: BrowserWindow, options: Pick<MessageBoxOptions, 'message' | 'detail'>): Promise<number> {
  return new Promise(resolve => {
    const child = new BrowserWindow({
      parent,
      modal: true,
      show: false,
      width: 480,
      height: 300,
      title: '删除项目',
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      backgroundColor: '#202020',
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: false },
    });
    let settled = false;
    const finish = (response: number) => {
      if (settled) return;
      settled = true;
      parent.removeListener('closed', cancel);
      parent.webContents.removeListener('did-start-navigation', cancel);
      parent.webContents.removeListener('render-process-gone', cancel);
      resolve(response === 1 && !parent.isDestroyed() && !parent.webContents.isDestroyed() ? 1 : 0);
      if (!child.isDestroyed()) child.destroy();
    };
    const cancel = () => finish(0);
    child.setMenu(null);
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    child.webContents.on('will-navigate', event => event.preventDefault());
    child.webContents.on('render-process-gone', cancel);
    child.once('closed', cancel);
    parent.once('closed', cancel);
    parent.webContents.once('did-start-navigation', cancel);
    parent.webContents.once('render-process-gone', cancel);
    void child
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(projectDeletionDialogHTML(options))}`)
      .then(() => {
        if (settled) return;
        void child.webContents.executeJavaScript('window.deletionDecision').then(finish, cancel);
        child.show();
        child.focus();
      })
      .catch(cancel);
  });
}
