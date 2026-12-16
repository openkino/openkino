import { pickWebFilePaths } from '../../canvas/web-file-picker';

/** Native dialogs of the canvas's shadow window, answered in this tab (electron/canvas-web-session.ts askWebDialog). */
type MessageOptions = {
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
type DialogRequest =
  { kind: 'message'; options: MessageOptions } | { kind: 'open'; options: { multiple: boolean; extensions: string[] } };

const STYLE = `
.openkino-web-dialog-backdrop{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:rgb(0 0 0 / .45)}
.openkino-web-dialog{width:min(420px,calc(100vw - 32px));box-sizing:border-box;padding:20px;border-radius:12px;background:#232323;color:#ededed;
  box-shadow:0 16px 48px rgb(0 0 0 / .5);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
.openkino-web-dialog h2{margin:0 0 6px;font-size:15px;font-weight:600}
.openkino-web-dialog p{margin:0 0 16px;white-space:pre-wrap;color:#b8b8b8;font-size:13px}
.openkino-web-dialog label{display:flex;gap:8px;align-items:center;margin:0 0 16px;font-size:13px;color:#cfcfcf}
.openkino-web-dialog-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
.openkino-web-dialog-actions button{min-height:32px;padding:0 14px;border:1px solid #3a3a3a;border-radius:8px;background:#2d2d2d;color:inherit;font:inherit;cursor:pointer}
.openkino-web-dialog-actions button[data-default]{border-color:#a4ff24;background:#a4ff24;color:#111}
`;

function showMessage(options: MessageOptions): Promise<{ response: number; checkboxChecked: boolean }> {
  if (!document.getElementById('openkino-web-dialog-style')) {
    const style = document.createElement('style');
    style.id = 'openkino-web-dialog-style';
    style.textContent = STYLE;
    document.head.append(style);
  }
  const cancelId = options.cancelId ?? options.buttons.length - 1;
  const backdrop = document.createElement('div');
  backdrop.className = 'openkino-web-dialog-backdrop';
  const box = document.createElement('div');
  box.className = 'openkino-web-dialog';
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-modal', 'true');
  const heading = document.createElement('h2');
  heading.textContent = options.message;
  box.append(heading);
  box.setAttribute('aria-label', options.message);
  if (options.detail) {
    const detail = document.createElement('p');
    detail.textContent = options.detail;
    box.append(detail);
  }
  let checkbox: HTMLInputElement | undefined;
  if (options.checkboxLabel) {
    const label = document.createElement('label');
    checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!options.checkboxChecked;
    label.append(checkbox, options.checkboxLabel);
    box.append(label);
  }
  const actions = document.createElement('div');
  actions.className = 'openkino-web-dialog-actions';
  box.append(actions);
  backdrop.append(box);
  return new Promise(resolve => {
    const finish = (response: number) => {
      backdrop.remove();
      document.removeEventListener('keydown', keys, true);
      resolve({ response, checkboxChecked: checkbox?.checked ?? false });
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(cancelId);
    };
    options.buttons.forEach((text, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      if (index === options.defaultId) button.dataset.default = '';
      button.addEventListener('click', () => finish(index));
      actions.append(button);
    });
    document.addEventListener('keydown', keys, true);
    document.body.append(backdrop);
    (actions.querySelector<HTMLButtonElement>('[data-default]') ?? actions.querySelector('button'))!.focus();
  });
}

export async function answerWebDialog(
  request: DialogRequest,
  upload: (file: File) => string | Promise<string>,
): Promise<unknown> {
  if (request.kind === 'message') return showMessage(request.options);
  const filePaths = await pickWebFilePaths(upload, {
    multiple: request.options.multiple,
    accept: request.options.extensions.map(extension => `.${extension}`).join(',') || undefined,
  });
  return { filePaths };
}

/** A file the shadow window saved ("save as"): download it with the canvas grant. */
export function downloadSavedFile(projectId: string, token: string, file: string) {
  const url = new URL(`/w/${projectId}/download`, location.origin);
  url.searchParams.set('t', token);
  url.searchParams.set('path', file);
  const link = document.createElement('a');
  link.href = url.href;
  link.download = file.split(/[\\/]/).pop()!;
  document.body.append(link);
  link.click();
  link.remove();
}
