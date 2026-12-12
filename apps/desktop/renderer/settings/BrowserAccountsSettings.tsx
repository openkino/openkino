import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Check, Download, ExternalLink, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { SUPPORTED_BROWSER_SITES, matchSupportedBrowserSite, type SupportedBrowserSite } from "../../../../packages/shared/domain/browser-sites";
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
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function hostOf(url?: string): string {
  if (!url) return "";
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
}

export function BrowserAccountsSettings() {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const zh = locale === "zh-CN";
  const { browserAccounts: copy } = desktopHostSettingsCopy(locale);
  const { cancel } = useDesktopCopy();
  const api = window.studio.browserAccounts;

  const [accounts, setAccounts] = useState<BrowserAccount[]>();
  const [pending, setPending] = useState<Set<string>>(new Set());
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
    api.list().then(setAccounts, err => setError(message(err)));
  }, [api]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try { await task(); } catch (err) { setError(message(err)); } finally { setBusy(false); }
  };

  const replace = (next: BrowserAccount) => setAccounts(list => list?.map(item => item.id === next.id ? next : item));
  const markPending = (id: string, on: boolean) => setPending(set => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });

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
    const isPending = pending.has(account.id) || !account.lastLoginAt;
    const isActive = account.active === true;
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
                if (event.key === "Escape") { event.stopPropagation(); setRenaming(undefined); }
                if (event.key === "Enter") {
                  event.preventDefault();
                  void run(async () => { replace(await api.rename(account.id, renaming.name.trim())); setRenaming(undefined); });
                }
              }}
            />
            <button
              type="button"
              className="browser-account-action"
              disabled={busy || !renaming.name.trim()}
              aria-label={copy.saveName}
              onClick={() => { void run(async () => { replace(await api.rename(account.id, renaming.name.trim())); setRenaming(undefined); }); }}
            >
              <Check size={14} />
            </button>
          </>
        ) : (
          <>
            <span className="browser-site-account-dot" data-active={isActive || undefined} aria-hidden="true" />
            <span className="browser-site-account-name">{account.name}</span>
            {isActive && (
              <span className="browser-site-account-badge active">{zh ? "当前使用" : "Active"}</span>
            )}
            <span className="browser-site-account-meta">
              {isPending
                ? (pending.has(account.id) ? copy.pendingSignIn : copy.notSignedIn)
                : copy.lastLogin(elapsed(account.lastLoginAt!))}
            </span>
            <span className="browser-site-account-controls">
              {isPending && (
                <button
                  type="button"
                  className="secondary browser-account-done"
                  disabled={busy}
                  onClick={() => {
                    void run(async () => {
                      await api.finishLogin(account.id);
                      setAccounts(await api.list());
                      markPending(account.id, false);
                    });
                  }}
                >
                  {copy.signedIn}
                </button>
              )}
              {!isActive && !isPending && (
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
                  <span>{siteAccountCount > 1 ? (zh ? "切换" : "Switch") : (zh ? "启用" : "Activate")}</span>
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
                        markPending(account.id, true);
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
          <button
            type="button"
            className="settings-service-primary"
            onClick={() => setImportDialog({ open: true })}
          >
            <BrowserSourceIcon browser="chrome" size="xs" />
            <span>{zh ? "从浏览器扫描导入" : "Import from browser"}</span>
          </button>
          <button
            type="button"
            className="secondary browser-site-secondary-btn"
            onClick={() => { setAddingCustom(true); setAddingForSite(undefined); setName(""); setUrl(""); }}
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
                ? (zh ? `为 ${addingForSite.nameZh} 添加新账号` : `Add account for ${addingForSite.name}`)
                : (zh ? "添加自定义网站账号" : "Add custom website account")}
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
              onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
            />
          </div>
          <div className="settings-inline-action">
            <button
              type="button"
              className="settings-service-primary"
              disabled={busy || !name.trim() || !url.trim()}
              onClick={() => {
                void run(async () => {
                  const account = await api.add(name.trim(), url.trim());
                  setAccounts(await api.list());
                  markPending(account.id, true);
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
              onClick={() => { setAddingCustom(false); setAddingForSite(undefined); setName(""); setUrl(""); }}
            >
              {cancel}
            </button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="browser-accounts-error">{error}</p>}

      <div className="settings-card settings-services-card browser-sites-card">
        {orderedSites.map(site => {
          const siteAccounts = accountsBySiteId.get(site.id) ?? [];
          const connected = siteAccounts.length > 0;
          const siteTitle = zh ? site.nameZh : site.name;
          return (
            <div key={site.id} className="browser-site-entry" data-connected={connected || undefined}>
              <div className="settings-row settings-service-row browser-site-row">
                <BrowserSiteLogo siteId={site.id} size="md" />
                <div className="settings-row-main">
                  <div className="browser-site-name-line">
                    <span className="settings-row-name">{siteTitle}</span>
                    <span className="browser-site-support-tag" data-mode={site.importMode}>
                      {site.importMode === "cookie"
                        ? (zh ? "支持一键导入" : "Import supported")
                        : (zh ? "建议内置扫码登录" : "Direct sign-in")}
                    </span>
                  </div>
                  <span className="settings-row-desc settings-service-status" data-state={connected ? "connected" : undefined}>
                    {connected
                      ? (zh
                        ? `已导入 · ${siteAccounts.length} 个账号 · ${site.siteDomain}`
                        : `Connected · ${siteAccounts.length} account${siteAccounts.length > 1 ? "s" : ""} · ${site.siteDomain}`)
                      : (zh ? site.summaryZh : site.summaryEn)}
                  </span>
                </div>
                <div className="settings-row-control browser-site-row-actions">
                  {connected ? (
                    <>
                      <button
                        type="button"
                        className="secondary browser-site-secondary-btn"
                        disabled={busy}
                        onClick={() => { void run(async () => { await api.openUrl(site.url); }); }}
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
            {customGroups.map(([domain, group]) => (
              <div key={domain} className="browser-site-entry" data-connected="true">
                <div className="settings-row settings-service-row browser-site-row">
                  <BrowserSiteLogo size="md" />
                  <div className="settings-row-main">
                    <span className="settings-row-name">{domain}</span>
                    <span className="settings-row-desc settings-service-status" data-state="connected">
                      {zh
                        ? `已保存 ${group.length} 个账号`
                        : `${group.length} saved account${group.length > 1 ? "s" : ""}`}
                    </span>
                  </div>
                  <div className="settings-row-control browser-site-row-actions">
                    {group[0]?.url && (
                      <button
                        type="button"
                        className="secondary browser-site-secondary-btn"
                        disabled={busy}
                        onClick={() => { void run(async () => { await api.openUrl(group[0].url!); }); }}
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
            ))}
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
            <p>{removing.url ? copy.removeSiteDetail(hostOf(removing.url)) : copy.removeImportedDetail(removing.name)}</p>
            <footer className="modal-actions">
              <button type="button" className="secondary" autoFocus onClick={() => setRemoving(undefined)}>{cancel}</button>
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
