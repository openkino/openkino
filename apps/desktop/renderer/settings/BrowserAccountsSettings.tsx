import { useEffect, useState } from "react";
import { Check, Download, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import type { BrowserAccount } from "../../../../packages/shared/ipc/types";
import { BrowserImportDialog } from "./BrowserImportDialog";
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

export function BrowserAccountsSettings() {
  const { browserAccounts: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  const { cancel } = useDesktopCopy();
  const api = window.studio.browserAccounts;
  const [accounts, setAccounts] = useState<BrowserAccount[]>();
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [removing, setRemoving] = useState<BrowserAccount>();
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    api.list().then(setAccounts, error => setError(message(error)));
  }, [api]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true); setError(undefined);
    try { await task(); } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  const replace = (next: BrowserAccount) => setAccounts(list => list?.map(item => item.id === next.id ? next : item));
  const markPending = (id: string, on: boolean) => setPending(set => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; });
  const host = (url: string) => new URL(url).host;
  const list = accounts ?? [];
  return <section className="settings-provider browser-accounts" aria-label={copy.title}>
    <div className="settings-section-heading"><h3>{copy.title}</h3><SettingsHint label={copy.hintLabel}>{copy.hint}</SettingsHint></div>
    {accounts && !list.length && !adding && <p className="browser-accounts-empty">{copy.empty}</p>}
    {list.length > 0 && <ul className="browser-accounts-list">
      {list.map(account => <li key={account.id} className="browser-account-row">
        {renaming?.id === account.id ? <>
          <input aria-label={copy.accountName} autoFocus value={renaming.name} onChange={event => setRenaming({ id: account.id, name: event.target.value })}
            onKeyDown={event => {
              if (event.key === "Escape") { event.stopPropagation(); setRenaming(undefined); }
              if (event.key === "Enter") { event.preventDefault(); void run(async () => { replace(await api.rename(account.id, renaming.name.trim())); setRenaming(undefined); }); }
            }} />
          <button type="button" className="browser-account-action" disabled={busy || !renaming.name.trim()} aria-label={copy.saveName}
            onClick={() => { void run(async () => { replace(await api.rename(account.id, renaming.name.trim())); setRenaming(undefined); }); }}><Check size={14} /></button>
        </> : <>
          <span className="browser-account-name">{account.name}</span>
          <span className="browser-account-site">{account.url ? host(account.url) : copy.imported}</span>
          {pending.has(account.id) || !account.lastLoginAt ? <>
            <span className="browser-account-state">{pending.has(account.id) ? copy.pendingSignIn : copy.notSignedIn}</span>
            <button type="button" className="secondary browser-account-done" disabled={busy}
              onClick={() => { void run(async () => { replace(await api.finishLogin(account.id)); markPending(account.id, false); }); }}>{copy.signedIn}</button>
            <span className="browser-account-actions">
              {account.url && <button type="button" className="browser-account-action" aria-label={copy.signInAgainFor(account.name)} title={copy.signInAgain} disabled={busy}
                onClick={() => { void run(async () => { await api.relogin(account.id); markPending(account.id, true); }); }}><RefreshCw size={14} /></button>}
              <button type="button" className="browser-account-action" aria-label={copy.renameAccount(account.name)} title={copy.rename} disabled={busy}
                onClick={() => setRenaming({ id: account.id, name: account.name })}><Pencil size={14} /></button>
              <button type="button" className="browser-account-action" aria-label={copy.removeAccount(account.name)} title={copy.remove} disabled={busy}
                onClick={() => setRemoving(account)}><Trash2 size={14} /></button>
            </span>
          </> : <>
            <span className="browser-account-state">{account.lastLoginAt ? copy.lastLogin(elapsed(account.lastLoginAt)) : copy.notSignedIn}</span>
            <span className="browser-account-actions">
              {account.url && <button type="button" className="browser-account-action" aria-label={copy.signInAgainFor(account.name)} title={copy.signInAgain} disabled={busy}
                onClick={() => { void run(async () => { await api.relogin(account.id); markPending(account.id, true); }); }}><RefreshCw size={14} /></button>}
              <button type="button" className="browser-account-action" aria-label={copy.renameAccount(account.name)} title={copy.rename} disabled={busy}
                onClick={() => setRenaming({ id: account.id, name: account.name })}><Pencil size={14} /></button>
              <button type="button" className="browser-account-action" aria-label={copy.removeAccount(account.name)} title={copy.remove} disabled={busy}
                onClick={() => setRemoving(account)}><Trash2 size={14} /></button>
            </span>
          </>}
        </>}
      </li>)}
    </ul>}
    {adding && <div className="browser-account-form">
      <input aria-label={copy.accountName} placeholder={copy.accountNamePlaceholder} value={name} onChange={event => setName(event.target.value)} />
      <input aria-label={copy.loginUrl} placeholder={copy.loginUrlPlaceholder} value={url} onChange={event => setUrl(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      <div className="settings-inline-action">
        <button type="button" className="secondary" disabled={busy || !name.trim() || !url.trim()}
          onClick={() => { void run(async () => {
            const account = await api.add(name.trim(), url.trim());
            setAccounts(list => [...(list ?? []), account]); markPending(account.id, true);
            setAdding(false); setName(""); setUrl("");
          }); }}>{copy.openSignIn}</button>
        <button type="button" className="secondary" onClick={() => { setAdding(false); setName(""); setUrl(""); }}>{cancel}</button>
      </div>
    </div>}
    {!adding && <div className="browser-account-toolbar">
      <button type="button" className="settings-text-action browser-account-add" onClick={() => setAdding(true)}><Plus size={14} />{copy.addAccount}</button>
      <button type="button" className="settings-text-action browser-account-add" onClick={() => setImporting(true)}><Download size={14} />{copy.importFromBrowser}</button>
    </div>}
    {error && <p role="alert" className="browser-accounts-error">{error}</p>}
    {importing && <BrowserImportDialog accounts={list} onClose={() => setImporting(false)}
      onImported={account => { markPending(account.id, false); setAccounts(items => items?.some(item => item.id === account.id) ? items.map(item => item.id === account.id ? account : item) : [...(items ?? []), account]); }} />}
    {removing && <Modal title={copy.removeTitle} onClose={() => setRemoving(undefined)}>
      <div className="node-deletion-confirmation">
        <p>{removing.url ? copy.removeSiteDetail(host(removing.url)) : copy.removeImportedDetail(removing.name)}</p>
        <footer className="modal-actions">
          <button type="button" className="secondary" autoFocus onClick={() => setRemoving(undefined)}>{cancel}</button>
          <button type="button" className="primary" onClick={() => { void run(async () => {
            await api.remove(removing.id);
            setAccounts(list => list?.filter(item => item.id !== removing.id)); setRemoving(undefined);
          }); }}>{copy.confirmRemove}</button>
        </footer>
      </div>
    </Modal>}
  </section>;
}
