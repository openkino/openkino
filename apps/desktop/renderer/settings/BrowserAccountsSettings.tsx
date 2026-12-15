import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Check, Download, ExternalLink, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  SUPPORTED_BROWSER_SITES,
  matchSupportedBrowserSite,
  type SupportedBrowserSite,
} from "../../../../packages/shared/domain/browser-sites";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import type { BrowserAccount } from "../../../../packages/shared/ipc/types";
import { BrowserImportDialog } from "./BrowserImportDialog";
import { BrowserSiteLogo, BrowserSourceIcon } from "./BrowserSiteLogo";
import { SettingsHint } from "../canvas/SettingsHint";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { Modal } from "../canvas/ui";

const elapsed = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 60) return [Math.max(1, minutes), "minute"] as const;
  if (minutes < 60 * 24) return [Math.floor(minutes / 60), "hour"] as const;
  return [Math.floor(minutes / 1440), "day"] as const;
};
const formatImportedAgo = (iso: string, zh: boolean): string => {
  const [n, unit] = elapsed(iso);
  if (zh) {
    const unitZh = unit === "minute" ? "分钟" : unit === "hour" ? "小时" : "天";
    return `Cookie 导入于 ${n} ${unitZh}前`;
  }
  return `Cookies imported ${n} ${unit}${n === 1 ? "" : "s"} ago`;
};
const rawMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function formatAccountError(error: unknown, zh: boolean): string {
  const msg = rawMessage(error).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "");
  if (!zh) return msg;
  const dup = /^Account name already exists:\s*(.+)$/.exec(msg);
  if (dup) return `浏览器账号名称已存在：${dup[1]}`;
  if (/^Account name cannot be empty/.test(msg)) return "浏览器账号名称不能为空。";
  if (/^Please enter a valid http\/https website URL/.test(msg)) return "请输入有效的 http 或 https 网站网址。";
  const noCookies = /^No sign-in cookies found for ([^\s]+) yet/.exec(msg);
  if (noCookies) return `尚未检测到 ${noCookies[1]} 的登录 Cookie，请先在内置浏览器标签页里完成登录再点「已登录」。`;
  const noSnap = /^No saved sign-in snapshot for "([^"]+)"/.exec(msg);
  if (noSnap) return `「${noSnap[1]}」还没有已保存的登录快照，请点「重新登录」或从浏览器导入。`;
  const notActive = /^"([^"]+)" is no longer the active sign-in tab for ([^;]+);/.exec(msg);
  if (notActive) return `「${notActive[1]}」已不是 ${notActive[2]} 的当前登录标签页，请先点「重新登录」再确认。`;
  if (/maximum number of browser tabs/i.test(msg))
    return "当前项目的内置浏览器标签页已达上限（12 个），请先关闭一个标签页。";
  return msg;
}

function hostOf(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function BrowserAccountsSettings() {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const zh = locale === "zh-CN";
  const { browserAccounts: copy } = desktopHostSettingsCopy(locale);
  const { cancel } = useDesktopCopy();
  const api = window.studio.browserAccounts;

  const [accounts, setAccounts] = useState<BrowserAccount[]>();
  const [addingCustom, setAddingCustom] = useState(false);
  const [addingForSite, setAddingForSite] = useState<SupportedBrowserSite>();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [removing, setRemoving] = useState<BrowserAccount>();
  const [importDialog, setImportDialog] = useState<{ open: boolean; siteDomain?: string }>({ open: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let alive = true;
    const load = () => {
      api.list().then(
        next => {
          if (alive) setAccounts(next);
        },
        err => {
          if (alive) setError(formatAccountError(err, zh));
        },
      );
    };
    load();
    const offChanged = api.onChange?.(load);
    return () => {
      alive = false;
      offChanged?.();
    };
  }, [api, zh]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await task();
    } catch (err) {
      setError(formatAccountError(err, zh));
    } finally {
      setBusy(false);
    }
  };

  const replace = (next: BrowserAccount) => setAccounts(list => list?.map(item => (item.id === next.id ? next : item)));

  const list = accounts ?? [];

  // Group accounts by supported site vs custom websites.
  const { accountsBySiteId, customGroups } = useMemo(() => {
    const bySite = new Map<string, BrowserAccount[]>();
    const custom = new Map<string, BrowserAccount[]>();
    for (const account of list) {
      const matched = matchSupportedBrowserSite(account.url);
      if (matched) {
        const group = bySite.get(matched.id) ?? [];
        group.push(account);
        bySite.set(matched.id, group);
      } else {
        const key = hostOf(account.url) || copy.imported;
        const group = custom.get(key) ?? [];
        group.push(account);
        custom.set(key, group);
      }
    }
    return { accountsBySiteId: bySite, customGroups: [...custom.entries()] };
  }, [list, copy.imported]);

  // Connected supported sites float to the top while preserving curated order inside each group.
  const orderedSites = useMemo(() => {
    return [...SUPPORTED_BROWSER_SITES].sort((a, b) => {
      const aHas = (accountsBySiteId.get(a.id)?.length ?? 0) > 0 ? 1 : 0;
      const bHas = (accountsBySiteId.get(b.id)?.length ?? 0) > 0 ? 1 : 0;
      return bHas - aHas;
    });
  }, [accountsBySiteId]);

  const startSignInForSite = (site: SupportedBrowserSite) => {
    const existingCount = accountsBySiteId.get(site.id)?.length ?? 0;
    const baseName = zh ? site.nameZh : site.name;
    const defaultName = existingCount === 0 ? baseName : `${baseName} (${existingCount + 1})`;
    setAddingForSite(site);
    setAddingCustom(false);
    setName(defaultName);
    setUrl(site.url);
  };

  const renderAccountRow = (account: BrowserAccount, siteAccountCount: number) => {
    const isPendingLogin = Boolean(account.pendingLogin);
    const isSignedOut = !account.lastLoginAt && !isPendingLogin;
    const isActiveConfirmed = account.active === true && Boolean(account.lastLoginAt) && !isPendingLogin;
    const isImported = account.credentialSource === "imported";
    const isActiveVerified = isActiveConfirmed && !isImported;
    return (
      <li key={account.id} className="browser-site-account-row">
        {renaming?.id === account.id ? (
          <>
            <input
              aria-label={copy.accountName}
              autoFocus
              value={renaming.name}
              onChange={event => setRenaming({ id: account.id, name: event.target.value })}
              onKeyDown={event => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setRenaming(undefined);
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  void run(async () => {
                    replace(await api.rename(account.id, renaming.name.trim()));
                    setRenaming(undefined);
                  });
                }
              }}
            />
            <button
              type="button"
              className="browser-account-action"
              disabled={busy || !renaming.name.trim()}
              aria-label={copy.saveName}
              onClick={() => {
                void run(async () => {
                  replace(await api.rename(account.id, renaming.name.trim()));
                  setRenaming(undefined);
                });
              }}
            >
              <Check size={14} />
            </button>
          </>
        ) : (
          <>
            {account.avatarDataUrl ? (
              <img className="browser-site-account-avatar" src={account.avatarDataUrl} alt="" aria-hidden="true" />
            ) : (
              <span
                className="browser-site-account-dot"
                data-active={isActiveVerified || undefined}
                data-imported={(isActiveConfirmed && isImported) || undefined}
                aria-hidden="true"
              />
            )}
            <span className="browser-site-account-name">{account.name}</span>
            {isActiveConfirmed && (
              <span className="browser-site-account-badge active">
                {isImported ? (zh ? "Cookie 已启用" : "Cookies active") : zh ? "当前使用" : "Active"}
              </span>
            )}
            <span className="browser-site-account-meta">
              {isPendingLogin
                ? copy.pendingSignIn
                : isSignedOut
                  ? copy.notSignedIn
                  : isImported
                    ? formatImportedAgo(account.lastLoginAt!, zh)
                    : copy.lastLogin(elapsed(account.lastLoginAt!))}
            </span>
            <span className="browser-site-account-controls">
              {isPendingLogin && (
                <>
                  <button
                    type="button"
                    className="secondary browser-account-done"
                    disabled={busy}
                    onClick={() => {
                      void run(async () => {
                        await api.finishLogin(account.id);
                        setAccounts(await api.list());
                      });
                    }}
                  >
                    {copy.signedIn}
                  </button>
                  {typeof api.cancelLogin === "function" && (
                    <button
                      type="button"
                      className="secondary browser-account-done"
                      disabled={busy}
                      onClick={() => {
                        void run(async () => {
                          setAccounts(await api.cancelLogin(account.id));
                        });
                      }}
                    >
                      {cancel}
                    </button>
                  )}
                </>
              )}
              {isSignedOut && account.url && (
                <button
                  type="button"
                  className="secondary browser-account-done"
                  disabled={busy}
                  onClick={() => {
                    void run(async () => {
                      await api.relogin(account.id);
                      setAccounts(await api.list());
                    });
                  }}
                >
                  {zh ? "登录" : "Sign in"}
                </button>
              )}
              {!isActiveConfirmed && !isPendingLogin && !isSignedOut && (
                <button
                  type="button"
                  className="secondary browser-account-switch"
                  disabled={busy}
                  onClick={() => {
                    void run(async () => {
                      const updated = await api.activate(account.id);
                      setAccounts(updated);
                    });
                  }}
                >
                  <ArrowRightLeft size={12} />
                  <span>{siteAccountCount > 1 ? (zh ? "切换" : "Switch") : zh ? "启用" : "Activate"}</span>
                </button>
              )}
              <span className="browser-account-actions">
                {account.url && (
                  <button
                    type="button"
                    className="browser-account-action"
                    aria-label={copy.signInAgainFor(account.name)}
                    title={copy.signInAgain}
                    disabled={busy}
                    onClick={() => {
                      void run(async () => {
                        await api.relogin(account.id);
                        setAccounts(await api.list());
                      });
                    }}
                  >
                    <RefreshCw size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="browser-account-action"
                  aria-label={copy.renameAccount(account.name)}
                  title={copy.rename}
                  disabled={busy}
                  onClick={() => setRenaming({ id: account.id, name: account.name })}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="browser-account-action"
                  aria-label={copy.removeAccount(account.name)}
                  title={copy.remove}
                  disabled={busy}
                  onClick={() => setRemoving(account)}
                >
                  <Trash2 size={14} />
                </button>
              </span>
            </span>
          </>
        )}
      </li>
    );
  };

  return (
    <section className="settings-provider browser-accounts browser-sites-panel" aria-label={copy.title}>
      <div className="browser-sites-header">
        <div className="browser-sites-header-copy">
          <div className="settings-section-heading">
            <h3>{copy.title}</h3>
            <SettingsHint label={copy.hintLabel}>{copy.hint}</SettingsHint>
          </div>
          <p className="browser-accounts-note">
            {zh
              ? "从你的 Chrome 账号一键扫描并导入常用创作网站登录态，或直接在内置浏览器登录；同一网站支持保存多个账号并一键切换。"
              : "Scan your Chrome profile to import supported creative sites in one click, or sign in directly inside OpenKino's built-in browser. Multiple accounts per site are supported."}
          </p>
        </div>
        <div className="browser-sites-header-actions">
          <button type="button" className="settings-service-primary" onClick={() => setImportDialog({ open: true })}>
            <BrowserSourceIcon browser="chrome" size="xs" />
            <span>{zh ? "从浏览器扫描导入" : "Import from browser"}</span>
          </button>
          <button
            type="button"
            className="secondary browser-site-secondary-btn"
            onClick={() => {
              setAddingCustom(true);
              setAddingForSite(undefined);
              setName("");
              setUrl("");
            }}
          >
            <Plus size={14} />
            <span>{zh ? "添加自定义网站" : "Add custom site"}</span>
          </button>
        </div>
      </div>

      {(addingCustom || addingForSite) && (
        <div className="browser-account-form browser-site-inline-form">
          <div className="browser-site-inline-form-title">
            {addingForSite ? <BrowserSiteLogo siteId={addingForSite.id} size="sm" /> : <BrowserSiteLogo size="sm" />}
            <strong>
              {addingForSite
                ? zh
                  ? `为 ${addingForSite.nameZh} 添加新账号`
                  : `Add account for ${addingForSite.name}`
                : zh
                  ? "添加自定义网站账号"
                  : "Add custom website account"}
            </strong>
          </div>
          <div className="browser-site-inline-form-fields">
            <input
              aria-label={copy.accountName}
              placeholder={zh ? "账号名称（如：工作号 / 个人号）" : copy.accountNamePlaceholder}
              value={name}
              autoFocus
              onChange={event => setName(event.target.value)}
            />
            <input
              aria-label={copy.loginUrl}
              placeholder={copy.loginUrlPlaceholder}
              value={url}
              disabled={Boolean(addingForSite)}
              onChange={event => setUrl(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          </div>
          <div className="settings-inline-action">
            <button
              type="button"
              className="settings-service-primary"
              disabled={busy || !name.trim() || !url.trim()}
              onClick={() => {
                void run(async () => {
                  await api.add(name.trim(), url.trim());
                  setAccounts(await api.list());
                  setAddingCustom(false);
                  setAddingForSite(undefined);
                  setName("");
                  setUrl("");
                });
              }}
            >
              {copy.openSignIn}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setAddingCustom(false);
                setAddingForSite(undefined);
                setName("");
                setUrl("");
              }}
            >
              {cancel}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="browser-accounts-error">
          {error}
        </p>
      )}

      <div className="settings-card settings-services-card browser-sites-card">
        {orderedSites.map(site => {
          const siteAccounts = accountsBySiteId.get(site.id) ?? [];
          const hasAccounts = siteAccounts.length > 0;
          const anyPendingLogin = siteAccounts.some(a => Boolean(a.pendingLogin));
          const confirmedAccounts = siteAccounts.filter(a => Boolean(a.lastLoginAt) && !a.pendingLogin);
          const activeConfirmed = confirmedAccounts.find(a => a.active === true);
          const activeImported = activeConfirmed?.credentialSource === "imported";
          const verifiedConnected = Boolean(activeConfirmed && !activeImported);
          const openTargetUrl = activeConfirmed?.url ?? confirmedAccounts[0]?.url ?? siteAccounts[0]?.url ?? site.url;
          const siteTitle = zh ? site.nameZh : site.name;
          const statusState = verifiedConnected ? "connected" : activeImported ? "imported" : undefined;
          const statusText = !hasAccounts
            ? zh
              ? site.summaryZh
              : site.summaryEn
            : confirmedAccounts.length === 0
              ? anyPendingLogin
                ? zh
                  ? `等待完成登录 · ${siteAccounts.length} 个账号 · ${site.siteDomain}`
                  : `Pending sign-in · ${siteAccounts.length} account${siteAccounts.length > 1 ? "s" : ""} · ${site.siteDomain}`
                : zh
                  ? `未登录 · ${siteAccounts.length} 个账号 · ${site.siteDomain}`
                  : `Not signed in · ${siteAccounts.length} account${siteAccounts.length > 1 ? "s" : ""} · ${site.siteDomain}`
              : activeConfirmed
                ? activeImported
                  ? zh
                    ? `已导入 Cookie · ${siteAccounts.length} 个账号 · ${site.siteDomain}`
                    : `Cookies imported · ${siteAccounts.length} account${siteAccounts.length > 1 ? "s" : ""} · ${site.siteDomain}`
                  : zh
                    ? `已连接 · ${siteAccounts.length} 个账号 · ${site.siteDomain}`
                    : `Connected · ${siteAccounts.length} account${siteAccounts.length > 1 ? "s" : ""} · ${site.siteDomain}`
                : zh
                  ? `已保存 · ${siteAccounts.length} 个账号（未启用） · ${site.siteDomain}`
                  : `Saved · ${siteAccounts.length} account${siteAccounts.length > 1 ? "s" : ""} (inactive) · ${site.siteDomain}`;
          return (
            <div key={site.id} className="browser-site-entry" data-connected={verifiedConnected || undefined}>
              <div className="settings-row settings-service-row browser-site-row">
                <BrowserSiteLogo siteId={site.id} size="md" />
                <div className="settings-row-main">
                  <div className="browser-site-name-line">
                    <span className="settings-row-name">{siteTitle}</span>
                    <span className="browser-site-support-tag" data-mode={site.importMode}>
                      {site.importMode === "cookie"
                        ? zh
                          ? "支持一键导入"
                          : "Import supported"
                        : zh
                          ? "建议内置扫码登录"
                          : "Direct sign-in"}
                    </span>
                  </div>
                  <span className="settings-row-desc settings-service-status" data-state={statusState}>
                    {statusText}
                  </span>
                </div>
                <div className="settings-row-control browser-site-row-actions">
                  {hasAccounts ? (
                    <>
                      <button
                        type="button"
                        className="secondary browser-site-secondary-btn"
                        disabled={busy}
                        onClick={() => {
                          void run(async () => {
                            await api.openUrl(openTargetUrl);
                          });
                        }}
                      >
                        <ExternalLink size={13} />
                        <span>{zh ? "打开" : "Open"}</span>
                      </button>
                      <button
                        type="button"
                        className="secondary browser-site-secondary-btn"
                        disabled={busy}
                        title={zh ? "从 Chrome 再导入一个账号" : "Import another account from Chrome"}
                        onClick={() => setImportDialog({ open: true, siteDomain: site.siteDomain })}
                      >
                        <Download size={13} />
                        <span>{zh ? "导入" : "Import"}</span>
                      </button>
                      <button
                        type="button"
                        className="secondary browser-site-secondary-btn"
                        disabled={busy}
                        title={zh ? "在内置浏览器登录另一个账号" : "Sign in another account in built-in browser"}
                        onClick={() => startSignInForSite(site)}
                      >
                        <Plus size={13} />
                        <span>{zh ? "账号" : "Account"}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="secondary browser-site-secondary-btn"
                        disabled={busy}
                        onClick={() => startSignInForSite(site)}
                      >
                        {zh ? "登录" : "Sign in"}
                      </button>
                      <button
                        type="button"
                        className="settings-service-primary"
                        disabled={busy}
                        onClick={() => setImportDialog({ open: true, siteDomain: site.siteDomain })}
                      >
                        {zh ? "导入" : "Import"}
                      </button>
                    </>
                  )}
                </div>
              </div>
              {siteAccounts.length > 0 && (
                <ul className="browser-site-accounts-list">
                  {siteAccounts.map(account => renderAccountRow(account, siteAccounts.length))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {customGroups.length > 0 && (
        <div className="browser-custom-sites-section">
          <h4 className="browser-custom-sites-heading">{zh ? "其他已添加网站" : "Other websites"}</h4>
          <div className="settings-card settings-services-card browser-sites-card">
            {customGroups.map(([domain, group]) => {
              const anyPending = group.some(a => Boolean(a.pendingLogin));
              const confirmed = group.filter(a => Boolean(a.lastLoginAt) && !a.pendingLogin);
              const activeConfirmed = confirmed.find(a => a.active === true);
              const activeImported = activeConfirmed?.credentialSource === "imported";
              const verifiedConnected = Boolean(activeConfirmed && !activeImported);
              const openUrl = activeConfirmed?.url ?? confirmed[0]?.url ?? group[0]?.url;
              const customState = verifiedConnected ? "connected" : activeImported ? "imported" : undefined;
              const customStatus =
                confirmed.length === 0
                  ? anyPending
                    ? zh
                      ? `等待完成登录 · ${group.length} 个账号`
                      : `Pending sign-in · ${group.length} account${group.length > 1 ? "s" : ""}`
                    : zh
                      ? `未登录 · ${group.length} 个账号`
                      : `Not signed in · ${group.length} account${group.length > 1 ? "s" : ""}`
                  : activeConfirmed
                    ? activeImported
                      ? zh
                        ? `已导入 Cookie · ${group.length} 个账号`
                        : `Cookies imported · ${group.length} account${group.length > 1 ? "s" : ""}`
                      : zh
                        ? `已连接 · ${group.length} 个账号`
                        : `Connected · ${group.length} account${group.length > 1 ? "s" : ""}`
                    : zh
                      ? `已保存 ${group.length} 个账号（未启用）`
                      : `${group.length} saved account${group.length > 1 ? "s" : ""} (inactive)`;
              return (
                <div key={domain} className="browser-site-entry" data-connected={verifiedConnected || undefined}>
                  <div className="settings-row settings-service-row browser-site-row">
                    <BrowserSiteLogo size="md" />
                    <div className="settings-row-main">
                      <span className="settings-row-name">{domain}</span>
                      <span className="settings-row-desc settings-service-status" data-state={customState}>
                        {customStatus}
                      </span>
                    </div>
                    <div className="settings-row-control browser-site-row-actions">
                      {openUrl && (
                        <button
                          type="button"
                          className="secondary browser-site-secondary-btn"
                          disabled={busy}
                          onClick={() => {
                            void run(async () => {
                              await api.openUrl(openUrl);
                            });
                          }}
                        >
                          <ExternalLink size={13} />
                          <span>{zh ? "打开" : "Open"}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <ul className="browser-site-accounts-list">
                    {group.map(account => renderAccountRow(account, group.length))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {importDialog.open && (
        <BrowserImportDialog
          initialSiteDomain={importDialog.siteDomain}
          onClose={() => setImportDialog({ open: false })}
          onImported={updatedAccounts => {
            setAccounts(updatedAccounts);
          }}
        />
      )}

      {removing && (
        <Modal title={copy.removeTitle} onClose={() => setRemoving(undefined)}>
          <div className="node-deletion-confirmation">
            <p>
              {removing.url ? copy.removeSiteDetail(hostOf(removing.url)) : copy.removeImportedDetail(removing.name)}
            </p>
            <footer className="modal-actions">
              <button type="button" className="secondary" autoFocus onClick={() => setRemoving(undefined)}>
                {cancel}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  void run(async () => {
                    await api.remove(removing.id);
                    setAccounts(await api.list());
                    setRemoving(undefined);
                  });
                }}
              >
                {copy.confirmRemove}
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </section>
  );
}
