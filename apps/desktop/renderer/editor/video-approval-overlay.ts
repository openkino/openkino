import { desktopCopy } from '../../../../packages/shared/i18n/desktop-copy';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import type { CanvasVideoPlan } from '../../../../packages/shared/domain/canvas-generation-plan';
import {
  displayPaymentApproval,
  paymentApproval,
  paymentCostLabel,
  videoPaymentApproval,
  type PaymentApproval,
  type PaymentApprovalItem,
} from '../../../../packages/shared/ipc/payment-approval';

const escape = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

export type ApprovalEntry = { key: string; card: PaymentApproval };
export type ApprovalAnswer = boolean | { approve: string[] };
export type ApprovalCard = {
  close: () => void;
  append: (entry: ApprovalEntry) => void;
  remove: (key: string) => void;
  alive: () => boolean;
  setLocale(locale: DesktopLocale): void;
};

/** Canvas-anchored UI owned by the isolated preload. */
/** One payment card per Agent request or batch: anchor node, items, credit ceiling. */
export function mountVideoApproval(
  input: CanvasVideoPlan | PaymentApproval,
  answer: (allow: boolean) => void,
): (() => void) | undefined {
  const card = 'items' in input ? input : videoPaymentApproval(input);
  return mountApprovalCard([{ key: 'only', card }], result =>
    answer(result === true || (typeof result === 'object' && result.approve.length > 0)),
  )?.close;
}

const itemRow = (item: PaymentApprovalItem, titled: boolean, locale: DesktopLocale) =>
  `<p class="model" title="${escape(item.endpoint)}">${escape(item.model)}${titled ? `<span class="item-title"> · ${escape(item.title)}</span>` : ''}${titled && item.credits !== undefined ? `<span class="item-credits">${item.credits.toLocaleString(locale)}</span>` : ''}</p><p class="effect">${escape(item.effect)}</p><p class="parameters">${escape(item.parameters)}</p>`;

/**
 * Pending paid requests for one canvas. One entry keeps the original card; more
 * entries dock beside the canvas as a checklist where each request is approved
 * or rejected on its own, and later requests append while the card is open.
 */
export function mountApprovalCard(
  initial: ApprovalEntry[],
  answer: (result: ApprovalAnswer) => void,
  locate?: (key: string) => void,
  locale: DesktopLocale = 'zh-CN',
): ApprovalCard | undefined {
  const entries = initial.filter(entry => entry.card.items.length);
  if (!entries.length) return;
  const canvas = document.querySelector<HTMLElement>('[data-testid="canvas"]');
  const first = canvas?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(entries[0].card.anchorNodeId)}"]`);
  if (!canvas || !first) return;
  let node: HTMLElement = first;
  const host = document.createElement('div');
  host.dataset.videoApproval = entries[0].card.anchorNodeId;
  host.style.cssText = 'position:fixed;z-index:10000;';
  const shadow = host.attachShadow({ mode: 'open' });
  // Unchecked keys live here, never in the DOM, so page scripts cannot re-check a rejected item.
  const rejected = new Set<string>();
  shadow.innerHTML = `<style>
    :host{color:var(--home-t1,#ededef);font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;color-scheme:dark}*{box-sizing:border-box}
    ::-webkit-scrollbar{width:5px;height:5px}::-webkit-scrollbar-thumb{background:#48484c;border-radius:4px}::-webkit-scrollbar-track{background:transparent}
    .card{display:flex;flex-direction:column;max-height:inherit;background:var(--home-surface,#161618);border:1px solid var(--home-line-2,#ffffff1f);border-radius:12px;box-shadow:0 12px 36px #0009;overflow:hidden}
    header{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;padding:20px 24px 0;flex:none}h2{font-size:15px;margin:0}header span{font-size:11px;color:var(--home-t2,#9a9aa0)}
    main{padding:20px 24px;overflow:auto;min-height:0}.model{font-weight:600;margin:0 0 8px;overflow-wrap:anywhere}.parameters,.item-title{margin:0;color:var(--home-t2,#9a9aa0);font-weight:400}.effect{margin:0 0 4px}ol.items{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:12px}
    .cost{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 6px;margin:20px 0 16px;font-size:12px;overflow-wrap:anywhere}.cost-note{color:var(--home-t2,#9a9aa0)}.cost-info{cursor:help;color:var(--home-t2,#9a9aa0);border-radius:50%}
    details{padding:5px 0;color:var(--home-t2,#9a9aa0)}summary{cursor:pointer}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;max-height:160px;overflow:auto;padding:12px;background:var(--home-bg,#0d0d0e);border-radius:6px;margin:8px 0}ul{padding-left:18px;overflow-wrap:anywhere}
    footer{display:flex;justify-content:flex-end;gap:10px;padding:16px 24px;border-top:1px solid var(--home-line,#ffffff12);flex:none}
    button{font:inherit;white-space:nowrap;border-radius:7px;border:1px solid var(--home-line-2,#ffffff1f);background:var(--home-surface-2,#1c1c1f);color:inherit;padding:8px 16px;cursor:pointer}#approve{background:var(--home-t1,#ededef);color:var(--home-bg,#0d0d0e);border-color:transparent;font-weight:600}
    button:focus-visible,summary:focus-visible,.cost-info:focus-visible{outline:2px solid var(--home-t2,#9a9aa0);outline-offset:3px}button:disabled{opacity:.5}
    .item-credits{float:right;font-weight:400;color:var(--home-t2,#9a9aa0);margin-left:8px}
    ol.batch>li{display:grid;grid-template-columns:auto 1fr auto;gap:0 10px;align-items:start;padding:10px 12px;border:1px solid var(--home-line,#ffffff12);border-radius:8px}ol.batch>li.off{opacity:.45}
    ol.batch input{margin:3px 0 0;width:15px;height:15px;accent-color:var(--home-t1,#ededef);cursor:pointer}ol.batch .locate{padding:0 6px;border:0;background:transparent;color:var(--home-t2,#9a9aa0);font-size:15px;line-height:20px}ol.batch .locate:hover{color:var(--home-t1,#ededef)}
    .group p+p.model{margin-top:10px}
    .tip{width:10px;height:10px;position:absolute;bottom:-5px;background:var(--home-surface,#161618);border-right:1px solid var(--home-line-2,#ffffff1f);border-bottom:1px solid var(--home-line-2,#ffffff1f);transform:rotate(45deg);pointer-events:none}:host(.below) .tip{bottom:auto;top:-5px;transform:rotate(225deg)}
    :host(.docked) .tip{display:none}
    </style><div class="card" role="dialog" aria-describedby="approval-title"><header><h2></h2><span class="request-label"></span></header><main id="approval-title"></main><footer><button id="cancel"></button><button id="approve"></button></footer></div><div class="tip"></div>`;
  const dialog = shadow.querySelector<HTMLElement>('.card')!,
    main = shadow.querySelector<HTMLElement>('main')!;
  const approveButton = shadow.querySelector<HTMLButtonElement>('#approve')!,
    cancelButton = shadow.querySelector<HTMLButtonElement>('#cancel')!;
  const batched = () => entries.length > 1;
  const selected = () => entries.filter(entry => !rejected.has(entry.key));
  const render = () => {
    const copy = desktopCopy(locale);
    const single = !batched(),
      card = single
        ? displayPaymentApproval(entries[0].card, locale)
        : paymentApproval({
            projectId: entries[0].card.projectId,
            anchorNodeId: entries[0].card.anchorNodeId,
            heading: copy.confirmBatch(entries.length),
            items: selected().flatMap(entry => entry.card.items),
            note: entries.map(entry => displayPaymentApproval(entry.card, locale).note).join('\n'),
          });
    const heading = card.heading;
    shadow.querySelector('.request-label')!.textContent = copy.agentRequest;
    shadow.querySelector('h2')!.textContent = heading;
    dialog.setAttribute('aria-label', heading);
    host.classList.toggle('docked', !single);
    const plan = single ? card.video : undefined,
      multi = card.items.length > 1;
    const list = single
      ? `<ol class="items">${card.items.map(item => `<li>${itemRow(item, multi, locale)}</li>`).join('')}</ol>`
      : `<ol class="items batch">${entries
          .map(
            entry =>
              `<li data-key="${escape(entry.key)}" class="${rejected.has(entry.key) ? 'off' : ''}"><input type="checkbox" aria-label="${escape(entry.card.items.map(item => item.title).join('、'))}"${rejected.has(entry.key) ? '' : ' checked'}><div class="group">${displayPaymentApproval(
                entry.card,
                locale,
              )
                .items.map(item => itemRow(item, true, locale))
                .join(
                  '',
                )}</div><button class="locate" type="button" title="${escape(copy.locateCanvas)}" aria-label="${escape(copy.locate(entry.card.items[0].title))}">⌖</button></li>`,
          )
          .join('')}</ol>`;
    const technical = plan
      ? { endpoint: plan.endpoint, config: plan.config, planId: plan.planId }
      : entries.flatMap(entry => entry.card.items);
    const chosen = single ? 1 : selected().length;
    main.innerHTML = `${list}<p class="cost"><span>${single && !multi ? copy.estimateCost : copy.totalCeiling}${copy.costSeparator}${chosen ? escape(paymentCostLabel(card, locale)) : '—'}</span><span class="cost-note">· ${copy.noAutoRetry}</span><span class="cost-info" tabindex="0" role="img" aria-label="${escape(card.note)}" title="${escape(card.note)}">ⓘ</span></p>${plan ? `<details><summary>${copy.promptDetails(plan.prompt.length)}</summary><pre>${escape(plan.prompt)}</pre></details><details><summary>${copy.referenceDetails(plan.references.length)}</summary>${plan.references.length ? `<ul>${plan.references.map((ref, i) => `<li>${escape(ref.name || copy.referenceName(i + 1))} <span>· ${escape(ref.kind === 'video' ? copy.video : ref.kind === 'audio' ? copy.audio : ref.text ? copy.text : copy.image)}</span></li>`).join('')}</ul>` : `<p>${copy.noReferences}</p>`}</details>` : ''}<details><summary>${copy.technicalDetails}</summary><pre>${escape(JSON.stringify(technical, null, 2))}</pre></details>`;
    approveButton.textContent = single
      ? multi
        ? copy.approveAllGenerate
        : copy.approveGenerate
      : copy.approveSelected(chosen);
    approveButton.disabled = !chosen;
    cancelButton.textContent = single ? copy.cancel : copy.rejectAll;
    main.querySelectorAll<HTMLLIElement>('ol.batch > li').forEach(row => {
      const key = row.dataset.key!,
        box = row.querySelector('input')!;
      box.addEventListener('change', event => {
        if (!event.isTrusted) {
          box.checked = !rejected.has(key);
          return;
        }
        if (box.checked) rejected.delete(key);
        else rejected.add(key);
        render();
      });
      row.querySelector('.locate')!.addEventListener('click', event => {
        if (event.isTrusted) locate?.(key);
      });
    });
  };
  render();
  const previousFocus = document.activeElement as HTMLElement | null;
  let stopped = false,
    frame = 0;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    document.removeEventListener('keydown', key, true);
    const hadFocus = document.activeElement === host;
    host.remove();
    if (hadFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  };
  const finish = (allow: boolean) => {
    if (stopped) return;
    answer(!allow ? false : batched() ? { approve: selected().map(entry => entry.key) } : true);
  };
  const key = (event: KeyboardEvent) => {
    if (event.isTrusted && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };
  cancelButton.addEventListener('click', event => {
    if (event.isTrusted) finish(false);
  });
  approveButton.addEventListener('click', event => {
    if (event.isTrusted && !approveButton.disabled) {
      shadow.querySelectorAll('button').forEach(button => (button.disabled = true));
      finish(true);
    }
  });
  const place = () => {
    if (stopped) return;
    if (!canvas.isConnected || !host.isConnected) {
      finish(false);
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    const top = Math.max(8, bounds.top + 8),
      bottom = Math.min(innerHeight - 8, bounds.bottom - 8);
    const leftEdge = Math.max(8, bounds.left + 8),
      rightEdge = Math.min(innerWidth - 8, bounds.right - 8);
    if (batched()) {
      // A checklist spans several nodes, so it docks to the canvas corner and survives panning to any of them.
      const width = Math.min(460, rightEdge - leftEdge);
      host.style.width = `${width}px`;
      host.style.maxHeight = `${Math.min(560, bottom - top)}px`;
      host.style.left = `${rightEdge - width}px`;
      host.style.top = `${top}px`;
      frame = requestAnimationFrame(place);
      return;
    }
    // A single request stays pinned to its node; losing sight of it cancels.
    if (!node.isConnected || node.dataset.nodeId !== entries[0].card.anchorNodeId) {
      const current = canvas.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(entries[0].card.anchorNodeId)}"]`);
      if (!current) {
        finish(false);
        return;
      }
      node = current;
      host.dataset.videoApproval = entries[0].card.anchorNodeId;
    }
    const rect = node.getBoundingClientRect();
    if (rect.bottom < top || rect.top > bottom || rect.right < leftEdge || rect.left > rightEdge) {
      finish(false);
      return;
    }
    const above = rect.top - top - 12,
      below = bottom - rect.bottom - 12;
    const useBelow = above < 150 && below > above;
    const available = Math.max(140, useBelow ? below : above);
    const width = Math.min(460, rightEdge - leftEdge);
    const left = Math.max(leftEdge, Math.min(rightEdge - width, rect.left + rect.width / 2 - width / 2));
    host.style.width = `${width}px`;
    host.style.maxHeight = `${Math.min(390, available, bottom - top)}px`;
    host.classList.toggle('below', useBelow);
    const height = host.getBoundingClientRect().height;
    host.style.left = `${left}px`;
    host.style.top = `${Math.max(top, Math.min(bottom - height, useBelow ? rect.bottom + 12 : rect.top - height - 12))}px`;
    (shadow.querySelector('.tip') as HTMLElement).style.left =
      `${Math.max(16, Math.min(width - 26, rect.left + rect.width / 2 - left - 5))}px`;
    frame = requestAnimationFrame(place);
  };
  document.body.append(host);
  // Delay until the isolated preload has registered this request's cleanup.
  frame = requestAnimationFrame(place);
  host.style.visibility = 'hidden';
  requestAnimationFrame(() => {
    if (!stopped) {
      host.style.visibility = 'visible';
      (shadow.querySelector('#cancel') as HTMLButtonElement).focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', key, true);
  return {
    close: cleanup,
    setLocale: next => {
      locale = next;
      render();
    },
    alive: () => !stopped && host.isConnected,
    append: entry => {
      if (stopped || !entry.card.items.length || entries.some(item => item.key === entry.key)) return;
      entries.push(entry);
      render();
    },
    remove: key => {
      const index = entries.findIndex(entry => entry.key === key);
      if (stopped || index < 0) return;
      entries.splice(index, 1);
      rejected.delete(key);
      if (entries.length) render();
    },
  };
}
