import { useEffect, useState } from "react";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import type { BrowserAccount, BrowserImportResult, BrowserImportSource } from "../../../../packages/shared/ipc/types";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { Modal } from "../canvas/ui";
import { Select } from "../shared-ui/Select";

const NEW_ACCOUNT = "";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function displayHost(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`);
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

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
  const [siteUrl, setSiteUrl] = useState("");
  const [profile, setProfile] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<BrowserImportResult>();
  useEffect(() => {
    api.importSources().then(setSources, error => setError(message(error)));
  }, [api]);
  const choices = (sources ?? []).flatMap(source => source.profiles.map(item => ({ browser: source.browser, label: source.label, ...item })));
  const choice = choices[profile];
  const selectedAccount = target === NEW_ACCOUNT ? undefined : accounts.find(account => account.id === target);
  const effectiveUrl = selectedAccount?.url ?? siteUrl.trim();
  const ready = Boolean(choice && effectiveUrl);
  const submit = async () => {
    setBusy(true); setError(undefined); setResult(undefined);
    try {
      const source = { browser: choice.browser, profileDirectory: choice.directory, url: effectiveUrl };
      const host = displayHost(effectiveUrl);
      const accountName = host ? `${host} · ${choice.name}` : choice.name;
      const done = await api.importCookies(target === NEW_ACCOUNT ? { ...source, name: accountName } : { ...source, accountId: target });
      onImported(done.account); setResult(done);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  return <Modal title={browserAccounts.importFromBrowser} onClose={onClose}>
    <div className="browser-import">
      {sources && !choices.length && <p className="browser-accounts-empty">{copy.noSources}</p>}
      {choices.length > 0 && <>
        <label>{copy.destination}
          <Select
            aria-label={copy.destination}
            value={target}
            onChange={next => { setTarget(next); setError(undefined); }}
            options={[
              ...accounts.map(account => ({ value: account.id, label: account.name })),
              { value: NEW_ACCOUNT, label: copy.newAccount },
            ]}
          />
        </label>
        <label>{copy.websiteUrl}
          <input
            type="url"
            aria-label={copy.websiteUrl}
            placeholder={copy.websiteUrlPlaceholder}
            value={selectedAccount?.url ?? siteUrl}
            disabled={Boolean(selectedAccount?.url)}
            onChange={event => { setSiteUrl(event.target.value); setError(undefined); }}
            onKeyDown={event => { if (event.key === "Enter" && ready && !busy) { event.preventDefault(); void submit(); } }}
          />
        </label>
        <label>{copy.browserProfile}
          <Select
            aria-label={copy.browserProfile}
            value={String(profile)}
            onChange={next => { setProfile(Number(next)); setError(undefined); }}
            options={choices.map((item, index) => ({ value: String(index), label: `${item.label} · ${item.name}` }))}
          />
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
