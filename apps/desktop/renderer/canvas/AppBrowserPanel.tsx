import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Globe,
  LoaderCircle,
  Lock,
  MoreHorizontal,
  Plus,
  RotateCw,
  X,
} from 'lucide-react';
import { SUPPORTED_BROWSER_SITES, matchSupportedBrowserSite } from '../../../../packages/shared/domain/browser-sites';
import type { AppBrowserState, AppBrowserTab } from '../../../../packages/shared/ipc/app-browser';
import type { PlatformResult } from '../../../../packages/shared/ipc/platform';
import { BrowserSiteLogo, BrowserSourceIcon } from '../settings/BrowserSiteLogo';
import { GuestAvatarGlyph } from '../settings/PlatformCreditsButton';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import './AppBrowserPanel.css';

const studio = () => window.studio;

const COPY = {
  en: {
    ariaBrowser: 'Built-in browser',
    browserTab: 'Browser',
    newTab: 'New tab',
    closeTab: 'Close tab',
    back: 'Back',
    forward: 'Forward',
    stop: 'Stop',
    reload: 'Reload',
    secure: 'Secure connection',
    insecure: 'Not secure',
    addressLabel: 'Address',
    addressPlaceholder: 'Enter URL or search',
    profileGuest: 'Guest · Sign in or manage browser logins',
    profileAccount: (label: string) => `${label} · Account & browser logins`,
    more: 'More',
    agentDriving: (name: string) => `${name} is using this tab`,
    agentActive: 'Agent active',
    takeOver: 'Take over',
    agentHeld: 'You took over — Agent paused on this tab',
    handBack: 'Hand back to Agent',
    downloading: 'Downloading',
    imported: 'Added to canvas',
    completed: 'Downloaded',
    failed: 'Import failed',
    interrupted: 'Interrupted',
    refusedTitle: 'This address cannot open in the built-in browser',
    failedTitle: 'Page failed to load',
    retry: 'Retry',
    crashedTitle: 'Page crashed',
    emptyTitle: 'Enter a URL or search term above',
    emptyHint:
      'Logins are shared across tabs in all projects. Downloaded images, videos and audio land directly on the canvas.',
    quickSitesTitle: 'Creative & social references',
    manageLogins: 'Manage & import browser logins',
  },
  'zh-CN': {
    ariaBrowser: '内置浏览器',
    browserTab: '浏览器',
    newTab: '新标签页',
    closeTab: '关闭标签页',
    back: '后退',
    forward: '前进',
    stop: '停止',
    reload: '重新加载',
    secure: '安全连接',
    insecure: '不安全',
    addressLabel: '地址',
    addressPlaceholder: '输入网址或搜索',
    profileGuest: '游客 · 登录账号或管理网站登录态',
    profileAccount: (label: string) => `${label} · 账号与网站登录态`,
    more: '更多',
    agentDriving: (name: string) => `${name} 正在操作这个标签页`,
    agentActive: 'Agent 操作中',
    takeOver: '我来接管',
    agentHeld: '你已接管，Agent 暂停操作这个标签页',
    handBack: '交还 Agent',
    downloading: '下载中',
    imported: '已放到画布',
    completed: '已下载',
    failed: '导入失败',
    interrupted: '已中断',
    refusedTitle: '这个地址不能在内置浏览器里打开',
    failedTitle: '页面打不开',
    retry: '重试',
    crashedTitle: '页面崩溃了',
    emptyTitle: '在地址栏输入网址或搜索词',
    emptyHint: '登录信息在所有项目的标签页之间共享。图片、视频和音频下载后会直接放到画布上。',
    quickSitesTitle: '常用创作与素材网站',
    manageLogins: '管理与导入网站登录态',
  },
};

function useBrowserCopy() {
  return COPY[useDesktopLanguage()?.locale === 'zh-CN' ? 'zh-CN' : 'en'];
}

function pageBounds(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

function covered(area: HTMLElement): boolean {
  const box = area.getBoundingClientRect();
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open], [data-video-approval]',
    ),
  ].some(other => {
    if (other.closest('.app-browser') || other.closest('[hidden], [aria-hidden="true"]')) return false;
    if (other.dataset.videoApproval !== undefined) return true;
    const r = other.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.left < box.right &&
      r.right > box.left &&
      r.top < box.bottom &&
      r.bottom > box.top
    );
  });
}

/** Subscribes to the project's built-in browser tab state (single source of truth in main process). */
export function useAppBrowserState(projectId: string | undefined, enabled: boolean): AppBrowserState {
  const [state, setState] = useState<AppBrowserState>({
    projectId: projectId ?? '',
    active: null,
    tabs: [],
    downloads: [],
  });
  useEffect(() => {
    if (!enabled || !projectId || typeof studio().appBrowser !== 'function') {
      setState({ projectId: projectId ?? '', active: null, tabs: [], downloads: [] });
      return;
    }
    let alive = true;
    const off = studio().onAppBrowser?.(next => {
      if (alive && next.projectId === projectId) setState(next);
    });
    void studio()
      .appBrowser?.({ action: 'state' })
      .then(next => {
        if (alive && next) setState(next as AppBrowserState);
      });
    return () => {
      alive = false;
      off?.();
    };
  }, [projectId, enabled]);
  return state.projectId === (projectId ?? '')
    ? state
    : { projectId: projectId ?? '', active: null, tabs: [], downloads: [] };
}

/** Browser tabs + "+" button embedded inside the canvas titlebar beside the project chip. */
export function AppBrowserHeaderTabs({
  state,
  browserOpen,
  onBrowserOpenChange,
}: {
  state: AppBrowserState;
  browserOpen: boolean;
  onBrowserOpenChange: (open: boolean) => boolean | Promise<boolean> | void;
}) {
  const copy = useBrowserCopy();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const draggingIdRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const select = async (tabId: string) => {
    if ((await onBrowserOpenChange(true)) === false) return;
    void studio().appBrowser?.({ action: 'select', tabId });
  };
  const open = async () => {
    const wasOpen = browserOpen;
    if ((await onBrowserOpenChange(true)) === false) return;
    const tabId = await studio().appBrowser?.({ action: 'open' });
    if (!tabId && !wasOpen) void onBrowserOpenChange(false);
  };
  const close = (tabId: string) => {
    const remaining = state.tabs.filter(item => item.id !== tabId);
    void studio().appBrowser?.({ action: 'close', tabId });
    if (!remaining.length) void onBrowserOpenChange(false);
  };
  const commitDrop = (sourceId: string, targetId: string, side: 'before' | 'after') => {
    if (sourceId === targetId) return;
    const fromIndex = state.tabs.findIndex(t => t.id === sourceId);
    const overIndex = state.tabs.findIndex(t => t.id === targetId);
    if (fromIndex < 0 || overIndex < 0) return;
    let toIndex = side === 'after' ? overIndex + 1 : overIndex;
    if (fromIndex < toIndex) toIndex -= 1;
    if (toIndex !== fromIndex) void studio().appBrowser?.({ action: 'reorder', tabId: sourceId, toIndex });
  };
  return (
    <div className='app-browser-tabs' data-canvas-overlay='block' role='tablist' aria-label={copy.ariaBrowser}>
      <div className='app-browser-tab-list'>
        {state.tabs.length > 0 ? (
          state.tabs.map(item => (
            <TabChip
              key={item.id}
              tab={item}
              active={browserOpen && item.id === state.active}
              dragging={draggingId === item.id}
              dropSide={dropTarget?.id === item.id ? dropTarget.side : null}
              onSelect={select}
              onClose={close}
              onDragStartTab={id => {
                draggingIdRef.current = id;
                setDraggingId(id);
                setDropTarget(null);
              }}
              onDragOverTab={(targetId, side) => {
                const src = draggingIdRef.current;
                if (!src || src === targetId) {
                  setDropTarget(null);
                  return;
                }
                setDropTarget(prev => (prev?.id === targetId && prev.side === side ? prev : { id: targetId, side }));
              }}
              onDropTab={(targetId, side, transferId) => {
                const src = draggingIdRef.current || transferId;
                if (src) commitDrop(src, targetId, side);
                draggingIdRef.current = null;
                setDraggingId(null);
                setDropTarget(null);
              }}
              onDragEndTab={() => {
                draggingIdRef.current = null;
                setDraggingId(null);
                setDropTarget(null);
              }}
            />
          ))
        ) : (
          <div
            className='app-browser-tab app-browser-tab-resident'
            role='tab'
            aria-selected={false}
            title={copy.browserTab}
            onClick={open}
          >
            <Globe size={12} />
            <span className='title'>{copy.browserTab}</span>
          </div>
        )}
      </div>
      <button
        type='button'
        className='app-browser-icon app-browser-new-tab'
        title={copy.newTab}
        aria-label={copy.newTab}
        onClick={open}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}

/** Full-workspace browser viewport shown only when the browser is open (single source of truth: main's state.active). */
export function AppBrowserViewport({
  state,
  open,
  visible,
  agentOpen = false,
  onOpenBrowserAccounts,
  onLocateDownloadNode,
}: {
  state: AppBrowserState;
  open: boolean;
  visible: boolean;
  agentOpen?: boolean;
  onOpenBrowserAccounts?: () => void;
  onLocateDownloadNode?: (nodeId: string) => void;
}) {
  const copy = useBrowserCopy();
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const [typed, setTyped] = useState<string | null>(null);
  const [connectedSiteIds, setConnectedSiteIds] = useState<Set<string>>(new Set());
  const [siteOpenUrls, setSiteOpenUrls] = useState<Map<string, string>>(new Map());
  const [frozenFrame, setFrozenFrame] = useState<string | null>(null);
  const pageArea = useRef<HTMLDivElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const hiddenByCover = useRef(false);
  const placeSeq = useRef(0);
  const snapshotting = useRef(false);
  const snapshotRaf = useRef<number | null>(null);
  const tab = open ? (state.tabs.find(t => t.id === state.active) ?? null) : null;
  const tabId = tab?.id ?? null;
  const shown = visible && open && Boolean(tab);
  const pageShown = Boolean(shown && tab && !tab.failed && !tab.crashed && tab.address.state !== 'none');
  const tabRef = useRef<AppBrowserTab | null>(tab);
  tabRef.current = tab;

  useEffect(() => {
    if (!shown || pageShown) return;
    let alive = true;
    const refreshAccounts = () => {
      void studio()
        .browserAccounts?.list()
        .then(accounts => {
          if (!alive || !Array.isArray(accounts)) return;
          const ids = new Set<string>();
          const urls = new Map<string, string>();
          for (const account of accounts) {
            const matched = matchSupportedBrowserSite(account.url);
            if (!matched) continue;
            if (account.active === true && Boolean(account.lastLoginAt) && !account.pendingLogin) {
              if (account.credentialSource !== 'imported') ids.add(matched.id);
              if (account.url) urls.set(matched.id, account.url);
            } else if (!urls.has(matched.id) && account.url && Boolean(account.lastLoginAt)) {
              urls.set(matched.id, account.url);
            }
          }
          setConnectedSiteIds(ids);
          setSiteOpenUrls(urls);
        })
        .catch(() => undefined);
    };
    refreshAccounts();
    const offChanged = studio().browserAccounts?.onChange?.(refreshAccounts);
    return () => {
      alive = false;
      offChanged?.();
    };
  }, [shown, pageShown]);

  useEffect(() => {
    if (!shown) return;
    const offFocus = studio().onAppBrowserFocusAddress?.(() => {
      address.current?.focus();
      address.current?.select();
    });
    return () => {
      offFocus?.();
    };
  }, [shown]);

  // Keep main process informed whether host focus is inside the Agent sidebar so Cmd+W/R yield cleanly.
  useEffect(() => {
    if (!shown) return;
    let lastScope: 'browser' | 'agent' | null = null;
    const syncScope = () => {
      const inAgent = Boolean(
        document.activeElement?.closest('.agent-panel, .openkino-agent-chat, [data-testid="agent-panel"]'),
      );
      const next: 'browser' | 'agent' = inAgent ? 'agent' : 'browser';
      if (next !== lastScope) {
        lastScope = next;
        void studio().appBrowser?.({ action: 'focus_scope', scope: next });
      }
    };
    syncScope();
    document.addEventListener('focusin', syncScope, true);
    document.addEventListener('focusout', syncScope, true);
    return () => {
      document.removeEventListener('focusin', syncScope, true);
      document.removeEventListener('focusout', syncScope, true);
      if (lastScope === 'agent') void studio().appBrowser?.({ action: 'focus_scope', scope: 'browser' });
    };
  }, [shown]);

  // Shared browser shortcuts when host chrome (New Tab / address bar) has focus.
  useEffect(() => {
    if (!shown) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || event.altKey || event.shiftKey) return;
      const isMac = /mac/i.test(navigator.platform || '');
      const primary = isMac
        ? event.metaKey && !event.ctrlKey
        : (event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey);
      if (!primary) return;
      if (document.querySelector('[aria-modal="true"], [role="dialog"], [role="alertdialog"], dialog[open]')) return;
      const activeEl = document.activeElement;
      if (activeEl?.closest('.agent-panel, .openkino-agent-chat, [data-testid="agent-panel"]')) return;
      const currentTab = tabRef.current;
      if (!currentTab) return;
      const key = event.key.toLowerCase();
      if (key === 'l') {
        event.preventDefault();
        event.stopPropagation();
        address.current?.focus();
        address.current?.select();
      } else if (key === 'r') {
        event.preventDefault();
        event.stopPropagation();
        void studio().appBrowser?.({ action: 'reload', tabId: currentTab.id });
      } else if (key === 'w') {
        event.preventDefault();
        event.stopPropagation();
        void studio().appBrowser?.({ action: 'close', tabId: currentTab.id });
      } else if (key === 't') {
        event.preventDefault();
        event.stopPropagation();
        void studio().appBrowser?.({ action: 'open' });
        requestAnimationFrame(() => {
          address.current?.focus();
          address.current?.select();
        });
      } else if (key === '[') {
        event.preventDefault();
        event.stopPropagation();
        if (currentTab.back) void studio().appBrowser?.({ action: 'back', tabId: currentTab.id });
      } else if (key === ']') {
        event.preventDefault();
        event.stopPropagation();
        if (currentTab.forward) void studio().appBrowser?.({ action: 'forward', tabId: currentTab.id });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [shown]);

  // Reset draft address and auto-focus when switching to a fresh empty tab.
  useEffect(() => {
    setTyped(null);
    if (shown && tabId && tabRef.current?.address.state === 'none') {
      requestAnimationFrame(() => {
        address.current?.focus();
      });
    }
  }, [tabId, shown, tab?.address.state]);

  const tabAddressText = tab?.address.text ?? '';
  useEffect(() => {
    setFrozenFrame(null);
  }, [tabId, pageShown, tabAddressText]);

  // Keep placement lifecycle bound only to stable tab identity, visibility & collapsed Agent dock state.
  const place = useCallback(() => {
    const area = pageArea.current;
    if (!shown || !area || !tabId) {
      ++placeSeq.current;
      snapshotting.current = false;
      if (snapshotRaf.current !== null) {
        cancelAnimationFrame(snapshotRaf.current);
        snapshotRaf.current = null;
      }
      hiddenByCover.current = false;
      setFrozenFrame(null);
      void studio().appBrowser?.({ action: 'place', bounds: null, floatingAgentDock: false });
      return;
    }
    const nowCovered = covered(area);
    const wasCovered = hiddenByCover.current;
    if (nowCovered && wasCovered && snapshotting.current) {
      // A resize while capturing the live frame before hiding must not cancel the pending snapshot or flash black.
      return;
    }
    const seq = ++placeSeq.current;
    snapshotting.current = false;
    if (snapshotRaf.current !== null) {
      cancelAnimationFrame(snapshotRaf.current);
      snapshotRaf.current = null;
    }
    hiddenByCover.current = nowCovered;
    if (!nowCovered) {
      void studio()
        .appBrowser?.({
          action: 'place',
          bounds: pageBounds(area),
          raise: true,
          floatingAgentDock: !agentOpen,
        })
        .then(() => {
          if (placeSeq.current === seq) setFrozenFrame(null);
        });
      return;
    }
    if (!wasCovered && pageShown) {
      // Snapshot the live webpage first so overlapping hover menus/dropdowns float over the real page instead of a black box.
      snapshotting.current = true;
      void studio()
        .appBrowser?.({ action: 'snapshot' })
        .then(frame => {
          if (placeSeq.current !== seq) return;
          snapshotting.current = false;
          setFrozenFrame(typeof frame === 'string' && frame.startsWith('data:image/') ? frame : null);
          snapshotRaf.current = requestAnimationFrame(() => {
            snapshotRaf.current = null;
            if (placeSeq.current !== seq) return;
            void studio().appBrowser?.({ action: 'place', bounds: null, floatingAgentDock: false });
          });
        })
        .catch(() => {
          if (placeSeq.current !== seq) return;
          snapshotting.current = false;
          setFrozenFrame(null);
          void studio().appBrowser?.({ action: 'place', bounds: null, floatingAgentDock: false });
        });
      return;
    }
    void studio().appBrowser?.({ action: 'place', bounds: null, floatingAgentDock: false });
  }, [shown, tabId, agentOpen, pageShown]);

  useLayoutEffect(() => {
    if (!shown || !pageArea.current) {
      ++placeSeq.current;
      snapshotting.current = false;
      if (snapshotRaf.current !== null) {
        cancelAnimationFrame(snapshotRaf.current);
        snapshotRaf.current = null;
      }
      void studio().appBrowser?.({ action: 'place', bounds: null });
      return;
    }
    place();
    const area = pageArea.current;
    const observer = new ResizeObserver(place);
    observer.observe(area);
    window.addEventListener('resize', place);
    const mutations = new MutationObserver(() => {
      if (covered(area) !== hiddenByCover.current) place();
    });
    mutations.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-modal', 'aria-hidden', 'role', 'hidden', 'open', 'style', 'class'],
    });
    return () => {
      ++placeSeq.current;
      snapshotting.current = false;
      if (snapshotRaf.current !== null) {
        cancelAnimationFrame(snapshotRaf.current);
        snapshotRaf.current = null;
      }
      observer.disconnect();
      window.removeEventListener('resize', place);
      mutations.disconnect();
      void studio().appBrowser?.({ action: 'place', bounds: null });
    };
  }, [shown, place]);

  if (!shown || !tab) return null;

  const go = (text: string) => {
    if (!text.trim()) return;
    setTyped(null);
    void studio()
      .appBrowser?.({ action: 'go', tabId: tab.id, text })
      .then(() => studio().appBrowser?.({ action: 'focus' }));
  };
  const menu = (event: React.MouseEvent<HTMLButtonElement>) => {
    const r = event.currentTarget.getBoundingClientRect();
    void studio().appBrowser?.({ action: 'menu', x: r.left, y: r.bottom + 4 });
  };
  const shownText = typed ?? tab.address.text ?? '';
  const downloads = state.downloads.filter(d => d.state !== 'cancelled');

  return (
    <section className='app-browser' aria-label={copy.ariaBrowser}>
      <div className='app-browser-body'>
        <div className='app-browser-bar' data-loading={tab.loading || undefined}>
          <button
            type='button'
            className='app-browser-icon'
            aria-label={copy.back}
            disabled={!tab.back}
            onClick={() => void studio().appBrowser?.({ action: 'back', tabId: tab.id })}
          >
            <ArrowLeft size={15} />
          </button>
          <button
            type='button'
            className='app-browser-icon'
            aria-label={copy.forward}
            disabled={!tab.forward}
            onClick={() => void studio().appBrowser?.({ action: 'forward', tabId: tab.id })}
          >
            <ArrowRight size={15} />
          </button>
          <button
            type='button'
            className='app-browser-icon'
            aria-label={tab.loading ? copy.stop : copy.reload}
            onClick={() => void studio().appBrowser?.({ action: tab.loading ? 'stop' : 'reload', tabId: tab.id })}
          >
            {tab.loading ? <X size={15} /> : <RotateCw size={14} />}
          </button>
          <form
            className='app-browser-address'
            data-state={tab.address.state ?? 'none'}
            onSubmit={event => {
              event.preventDefault();
              go(shownText);
            }}
          >
            {tab.address.state === 'secure' && <Lock size={12} aria-label={copy.secure} />}
            {tab.address.state === 'insecure' && <span className='app-browser-insecure'>{copy.insecure}</span>}
            <input
              ref={address}
              value={shownText}
              placeholder={copy.addressPlaceholder}
              spellCheck={false}
              aria-label={copy.addressLabel}
              onChange={event => setTyped(event.target.value)}
              onFocus={event => event.target.select()}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  setTyped(null);
                  event.currentTarget.blur();
                }
              }}
            />
          </form>
          <BrowserBarProfileButton tabAddress={tab.address.text} tabHost={tab.address.host} />
          <button type='button' className='app-browser-icon' title={copy.more} aria-label={copy.more} onClick={menu}>
            <MoreHorizontal size={15} />
          </button>
        </div>
        {tab.driver && !tab.held && (
          <div className='app-browser-agent' role='status'>
            <span>
              <LoaderCircle size={13} className='spin' />
              {copy.agentDriving(tab.driver)}
            </span>
            <button
              type='button'
              onClick={() => void studio().appBrowser?.({ action: 'take_over', tabId: tab.id, held: true })}
            >
              {copy.takeOver}
            </button>
          </div>
        )}
        {tab.held && (
          <div className='app-browser-agent held' role='status'>
            <span>{copy.agentHeld}</span>
            <button
              type='button'
              onClick={() => void studio().appBrowser?.({ action: 'take_over', tabId: tab.id, held: false })}
            >
              {copy.handBack}
            </button>
          </div>
        )}
        <div ref={pageArea} className='app-browser-page' data-page-shown={pageShown || undefined}>
          {pageShown && frozenFrame && (
            <img className='app-browser-frozen' src={frozenFrame} alt='' aria-hidden='true' draggable={false} />
          )}
          {!pageShown && (
            <EmptyPage
              tab={tab}
              zh={zh}
              connectedSiteIds={connectedSiteIds}
              siteOpenUrls={siteOpenUrls}
              onNavigate={go}
              onOpenBrowserAccounts={onOpenBrowserAccounts}
            />
          )}
        </div>
        {downloads.length > 0 && (
          <footer className='app-browser-footer'>
            <div className='app-browser-downloads'>
              <Download size={13} />
              {downloads.slice(-3).map(d => {
                const locateId = d.state === 'imported' && onLocateDownloadNode ? d.nodeIds?.[0] : undefined;
                const canClick = Boolean(d.path || locateId);
                return (
                  <button
                    type='button'
                    key={d.id}
                    title={d.error ?? d.path ?? d.name}
                    disabled={!canClick}
                    onClick={() => {
                      if (d.path) void studio().appBrowser?.({ action: 'reveal_download', downloadId: d.id });
                      else if (locateId) onLocateDownloadNode?.(locateId);
                    }}
                  >
                    <span className='name'>{d.name}</span>
                    <span className={'state ' + d.state}>
                      {d.state === 'progressing'
                        ? d.total
                          ? `${Math.round((d.received / d.total) * 100)}%`
                          : copy.downloading
                        : d.state === 'imported'
                          ? copy.imported
                          : d.state === 'completed'
                            ? copy.completed
                            : d.state === 'failed'
                              ? copy.failed
                              : copy.interrupted}
                    </span>
                  </button>
                );
              })}
            </div>
          </footer>
        )}
      </div>
    </section>
  );
}

function siteAccountHue(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}

function siteAccountInitial(name: string): string {
  const cleaned = name.includes('·') ? name.split('·').slice(1).join('·').trim() : name.trim();
  const first = Array.from(cleaned || name || 'A')[0];
  return first ? first.toUpperCase() : 'A';
}

function sameSiteHost(hostA: string, hostB: string): boolean {
  const a = hostA.toLowerCase().replace(/^www\./, '');
  const b = hostB.toLowerCase().replace(/^www\./, '');
  if (!a || !b) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

function BrowserBarProfileButton({ tabAddress, tabHost }: { tabAddress?: string; tabHost?: string }) {
  const copy = useBrowserCopy();
  const [account, setAccount] = useState<PlatformResult>();
  const [brokenAvatar, setBrokenAvatar] = useState<string>();
  const [browserAccounts, setBrowserAccounts] = useState<
    Array<{
      id: string;
      name: string;
      url?: string;
      active?: boolean;
      lastLoginAt?: string | null;
      pendingLogin?: boolean;
      avatarDataUrl?: string;
    }>
  >([]);
  useEffect(() => {
    let alive = true;
    let seq = 0;
    const refresh = () => {
      const id = ++seq;
      void studio()
        .platformCommand?.({ action: 'account' })
        .then(next => {
          if (alive && id === seq) setAccount(next);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener('focus', refresh);
    const off = studio().onPlatformAccountChanged?.(refresh);
    return () => {
      alive = false;
      window.removeEventListener('focus', refresh);
      off?.();
    };
  }, []);
  useEffect(() => {
    let alive = true;
    let seq = 0;
    const refreshSiteAccounts = () => {
      const id = ++seq;
      void studio()
        .browserAccounts?.list()
        .then(list => {
          if (alive && id === seq && Array.isArray(list)) setBrowserAccounts(list);
        })
        .catch(() => undefined);
    };
    refreshSiteAccounts();
    const off = studio().browserAccounts?.onChange?.(refreshSiteAccounts);
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  const activeSiteAccount = (() => {
    const host =
      tabHost ||
      (() => {
        try {
          return tabAddress ? new URL(tabAddress).hostname : '';
        } catch {
          return '';
        }
      })();
    if (!host) return null;
    const matchedSite = matchSupportedBrowserSite(host);
    return (
      browserAccounts.find(acct => {
        if (acct.active !== true || !acct.lastLoginAt || acct.pendingLogin) return false;
        if (matchedSite && matchSupportedBrowserSite(acct.url)?.id === matchedSite.id) return true;
        try {
          return acct.url ? sameSiteHost(host, new URL(acct.url).hostname) : false;
        } catch {
          return false;
        }
      }) ?? null
    );
  })();
  const signedIn = account?.authenticated === true;
  const siteAvatarSrc =
    activeSiteAccount?.avatarDataUrl && activeSiteAccount.avatarDataUrl !== brokenAvatar
      ? activeSiteAccount.avatarDataUrl
      : undefined;
  const preferredAvatar = signedIn ? account?.avatarDataUrl || account?.avatarUrl : undefined;
  const avatarSrc = preferredAvatar && preferredAvatar !== brokenAvatar ? preferredAvatar : undefined;
  useEffect(() => {
    setBrokenAvatar(undefined);
  }, [
    account?.email,
    account?.avatarDataUrl,
    account?.avatarUrl,
    activeSiteAccount?.id,
    activeSiteAccount?.avatarDataUrl,
  ]);
  const initial = Array.from((account?.name || account?.email || 'U').trim())[0]?.toUpperCase() || 'U';
  const label = activeSiteAccount
    ? copy.profileAccount(activeSiteAccount.name)
    : signedIn
      ? copy.profileAccount(account?.name || account?.email || 'Google')
      : copy.profileGuest;
  const openMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    const r = event.currentTarget.getBoundingClientRect();
    void studio().appBrowser?.({ action: 'profile_menu', x: r.left, y: r.bottom + 4 });
  };
  return (
    <button
      type='button'
      className='app-browser-icon app-browser-profile-btn'
      data-profile-state={activeSiteAccount ? 'site-account' : signedIn ? 'signed-in' : 'guest'}
      data-site-account-id={activeSiteAccount?.id}
      title={label}
      aria-label={label}
      onClick={openMenu}
    >
      {activeSiteAccount ? (
        siteAvatarSrc ? (
          <span
            className='platform-account-avatar app-browser-profile-avatar app-browser-site-account-avatar'
            aria-hidden='true'
          >
            <img key={siteAvatarSrc} src={siteAvatarSrc} alt='' onError={() => setBrokenAvatar(siteAvatarSrc)} />
          </span>
        ) : (
          <span
            className='platform-account-avatar app-browser-profile-avatar app-browser-site-account-avatar'
            style={{ background: `hsl(${siteAccountHue(activeSiteAccount.id)} 56% 36%)` }}
            aria-hidden='true'
          >
            <span>{siteAccountInitial(activeSiteAccount.name)}</span>
          </span>
        )
      ) : signedIn ? (
        <span className='platform-account-avatar app-browser-profile-avatar' aria-hidden='true'>
          {avatarSrc ? (
            <img
              key={avatarSrc}
              src={avatarSrc}
              alt=''
              referrerPolicy='no-referrer'
              onError={() => setBrokenAvatar(avatarSrc)}
            />
          ) : (
            <span>{initial}</span>
          )}
        </span>
      ) : (
        <span
          className='platform-account-avatar platform-account-avatar-guest app-browser-profile-avatar'
          aria-hidden='true'
        >
          <GuestAvatarGlyph size={13} />
        </span>
      )}
    </button>
  );
}

function TabChip({
  tab,
  active,
  dragging,
  dropSide,
  onSelect,
  onClose,
  onDragStartTab,
  onDragOverTab,
  onDropTab,
  onDragEndTab,
}: {
  tab: AppBrowserTab;
  active: boolean;
  dragging: boolean;
  dropSide: 'before' | 'after' | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onDragStartTab: (id: string) => void;
  onDragOverTab: (id: string, side: 'before' | 'after') => void;
  onDropTab: (id: string, side: 'before' | 'after', transferId?: string) => void;
  onDragEndTab: () => void;
}) {
  const copy = useBrowserCopy();
  const [brokenFavicon, setBrokenFavicon] = useState<string | null>(null);
  useEffect(() => {
    setBrokenFavicon(null);
  }, [tab.favicon]);
  const title = tab.title || tab.address.host || copy.newTab;
  const favicon = tab.favicon && tab.favicon !== brokenFavicon ? tab.favicon : null;
  const matchedSite = matchSupportedBrowserSite(tab.address.host);
  const sideFor = (event: React.DragEvent<HTMLDivElement>): 'before' | 'after' => {
    const r = event.currentTarget.getBoundingClientRect();
    return event.clientX >= r.left + r.width / 2 ? 'after' : 'before';
  };
  return (
    <div
      className='app-browser-tab'
      role='tab'
      aria-selected={active}
      data-dragging={dragging || undefined}
      data-drop-side={dropSide || undefined}
      title={title}
      draggable
      onClick={() => onSelect(tab.id)}
      onAuxClick={event => {
        if (event.button === 1) onClose(tab.id);
      }}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', tab.id);
        onDragStartTab(tab.id);
      }}
      onDragOver={event => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        onDragOverTab(tab.id, sideFor(event));
      }}
      onDrop={event => {
        event.preventDefault();
        onDropTab(tab.id, sideFor(event), event.dataTransfer.getData('text/plain') || undefined);
      }}
      onDragEnd={onDragEndTab}
    >
      {tab.loading ? (
        <LoaderCircle size={12} className='spin' />
      ) : tab.driver ? (
        <span className='app-browser-driven' aria-label={copy.agentActive} />
      ) : favicon ? (
        <img
          className='app-browser-favicon'
          src={favicon}
          alt=''
          referrerPolicy='no-referrer'
          draggable={false}
          onError={() => setBrokenFavicon(favicon)}
        />
      ) : matchedSite ? (
        <BrowserSiteLogo siteId={matchedSite.id} size='xs' />
      ) : (
        <Globe size={12} />
      )}
      <span className='title'>{title}</span>
      <button
        type='button'
        draggable={false}
        aria-label={copy.closeTab}
        onClick={event => {
          event.stopPropagation();
          onClose(tab.id);
        }}
      >
        <X size={12} />
      </button>
    </div>
  );
}

function EmptyPage({
  tab,
  zh,
  connectedSiteIds,
  siteOpenUrls,
  onNavigate,
  onOpenBrowserAccounts,
}: {
  tab: AppBrowserTab;
  zh: boolean;
  connectedSiteIds: Set<string>;
  siteOpenUrls: Map<string, string>;
  onNavigate: (url: string) => void;
  onOpenBrowserAccounts?: () => void;
}) {
  const copy = useBrowserCopy();
  if (tab.failed)
    return (
      <div className='app-browser-empty'>
        <strong>{tab.failed.code === 'refused' ? copy.refusedTitle : copy.failedTitle}</strong>
        <p>{tab.failed.address}</p>
        {tab.failed.code !== 'refused' && (
          <>
            <p className='detail'>
              {tab.failed.text} ({tab.failed.code})
            </p>
            <button type='button' onClick={() => void studio().appBrowser?.({ action: 'reload', tabId: tab.id })}>
              {copy.retry}
            </button>
          </>
        )}
      </div>
    );
  if (tab.crashed)
    return (
      <div className='app-browser-empty'>
        <strong>{copy.crashedTitle}</strong>
        <button type='button' onClick={() => void studio().appBrowser?.({ action: 'reload', tabId: tab.id })}>
          {copy.reload}
        </button>
      </div>
    );
  return (
    <div className='app-browser-empty app-browser-newtab'>
      <div className='app-browser-newtab-head'>
        <strong>{copy.emptyTitle}</strong>
        <p>{copy.emptyHint}</p>
      </div>
      <div className='app-browser-quick-sites' role='region' aria-label={copy.quickSitesTitle}>
        {SUPPORTED_BROWSER_SITES.map(site => {
          const connected = connectedSiteIds.has(site.id);
          const targetUrl = siteOpenUrls.get(site.id) ?? site.url;
          return (
            <button
              key={site.id}
              type='button'
              className='app-browser-quick-site'
              title={`${zh ? site.nameZh : site.name} · ${site.siteDomain}`}
              onClick={() => onNavigate(targetUrl)}
            >
              <span className='app-browser-quick-site-icon'>
                <BrowserSiteLogo siteId={site.id} size='md' />
                {connected && <i className='app-browser-quick-site-dot' aria-hidden='true' />}
              </span>
              <span className='app-browser-quick-site-name'>{zh ? site.nameZh : site.name}</span>
            </button>
          );
        })}
      </div>
      {onOpenBrowserAccounts && (
        <button type='button' className='app-browser-newtab-manage' onClick={onOpenBrowserAccounts}>
          <BrowserSourceIcon browser='chrome' size='xs' />
          <span>{copy.manageLogins}</span>
        </button>
      )}
    </div>
  );
}
