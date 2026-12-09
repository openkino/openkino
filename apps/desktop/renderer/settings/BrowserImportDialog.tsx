import { useEffect, useState } from "react";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import type { BrowserAccount, BrowserImportResult, BrowserImportSource } from "../../../../packages/shared/ipc/types";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { Modal } from "../canvas/ui";

const NEW_ACCOUNT = "";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function BrowserImportDialog({ accounts, onImported, onClose }: {
  accounts: BrowserAccount[];
  onImported: (account: BrowserAccount) => void;
  onClose: () => void;
}) {
  const { browserAccounts, browserImport: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  const { cancel } = useDesktopCopy();
  const api = window.studio.browserAccounts;
  const [sources, setSources] = useState<BrowserImportSource[]>();
  const [target, setTarget] = useState(NEW_ACCOUNT);
  const [profile, setProfile] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<BrowserImportResult>();
  useEffect(() => {
    api.importSources().then(setSources, error => setError(message(error)));
  }, [api]);
  const choices = (sources ?? []).flatMap(source => source.profiles.map(item => ({ browser: source.browser, label: source.label, ...item })));
  const choice = choices[profile];
  // A new account is named after the browser user; it can be renamed in the list afterwards.
  const ready = Boolean(choice);
  const submit = async () => {
    setBusy(true); setError(undefined); setResult(undefined);
    try {
      const source = { browser: choice.browser, profileDirectory: choice.directory };
      const done = await api.importCookies(target === NEW_ACCOUNT ? { ...source, name: choice.name } : { ...source, accountId: target });
      onImported(done.account); setResult(done);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  return <Modal title={browserAccounts.importFromBrowser} onClose={onClose}>
    <div className="browser-import">
      {sources && !choices.length && <p className="browser-accounts-empty">{copy.noSources}</p>}
      {choices.length > 0 && <>
        <label>{copy.destination}
          <select aria-label={copy.destination} value={target} onChange={event => setTarget(event.target.value)}>
            {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            <option value={NEW_ACCOUNT}>{copy.newAccount}</option>
          </select>
        </label>
        <label>{copy.browserProfile}
          <select aria-label={copy.browserProfile} value={profile} onChange={event => setProfile(Number(event.target.value))}>
            {choices.map((item, index) => <option key={item.browser + item.directory} value={index}>{item.label} · {item.name}</option>)}
          </select>
        </label>
        <p className="browser-accounts-note">{copy.note}</p>
      </>}
      {result && <p role="status" className="browser-accounts-note">{copy.result(result.imported, result.skipped, result.undecryptable)}</p>}
      {error && <p role="alert" className="browser-accounts-error">{error}</p>}
      <footer className="modal-actions">
        <button type="button" className="secondary" onClick={onClose}>{result ? copy.done : cancel}</button>
        {choices.length > 0 && <button type="button" className="primary" disabled={busy || !ready} onClick={() => { void submit(); }}>{busy ? copy.importing : copy.import}</button>}
      </footer>
    </div>
  </Modal>;
}
