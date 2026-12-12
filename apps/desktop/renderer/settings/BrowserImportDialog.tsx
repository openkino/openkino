import { useEffect, useMemo, useState } from "react";
import { Check, CheckCircle2, LoaderCircle, Plus, ShieldCheck } from "lucide-react";
import { SUPPORTED_BROWSER_SITES, type SupportedBrowserSite } from "../../../../packages/shared/domain/browser-sites";
import type { BrowserAccount, BrowserBatchImportResult, BrowserImportScanResult, BrowserImportSource } from "../../../../packages/shared/ipc/types";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { Modal } from "../canvas/ui";
import { Select } from "../shared-ui/Select";
import { BrowserSiteLogo, BrowserSourceIcon } from "./BrowserSiteLogo";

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

export function BrowserImportDialog({
  initialSiteDomain,
  onImported,
  onClose,
}: {
  /** Optional site domain to focus & pre-select when opened from a specific site row. */
  initialSiteDomain?: string;
  onImported: (accounts: BrowserAccount[]) => void;
  onClose: () => void;
}) {
  const zh = useDesktopLanguage()?.locale === "zh-CN";
  const { cancel } = useDesktopCopy();
  const api = window.studio.browserAccounts;

  const [sources, setSources] = useState<BrowserImportSource[]>();
  const [profileIndex, setProfileIndex] = useState(0);
  const [scan, setScan] = useState<BrowserImportScanResult>();
  const [scanning, setScanning] = useState(false);
  const [selectedDomains, setSelectedDomains] = useState<Set<string>>(new Set());
  const [showCustom, setShowCustom] = useState(false);
  const [customUrl, setCustomUrl] = useState("");
  const [customLabel, setCustomLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [batchResult, setBatchResult] = useState<BrowserBatchImportResult>();

  useEffect(() => {
    api.importSources().then(setSources, err => setError(message(err)));
  }, [api]);

  const choices = useMemo(
    () => (sources ?? []).flatMap(source => source.profiles.map(item => ({ browser: source.browser, label: source.label, ...item }))),
    [sources],
  );
  const choice = choices[profileIndex];

  // Auto-scan the chosen browser profile (read-only domain match; never triggers Keychain).
  useEffect(() => {
    if (!choice) { setScan(undefined); setSelectedDomains(new Set()); return; }
    let alive = true;
    setScanning(true);
    setScan(undefined);
    setSelectedDomains(new Set());
    setError(undefined);
    setBatchResult(undefined);
    api.scanImportSources({ browser: choice.browser, profileDirectory: choice.directory })
      .then(result => {
        if (!alive) return;
        setScan(result);
        const detected = new Map(result.sites.map(item => [item.siteDomain, item.cookieCount]));
        const nextSelected = new Set<string>();
        if (initialSiteDomain) {
          if ((detected.get(initialSiteDomain) ?? 0) > 0) nextSelected.add(initialSiteDomain);
        } else {
          for (const site of SUPPORTED_BROWSER_SITES) {
            if (site.importMode === "cookie" && (detected.get(site.siteDomain) ?? 0) > 0) {
              nextSelected.add(site.siteDomain);
            }
          }
        }
        setSelectedDomains(nextSelected);
      }, err => {
        if (alive) setError(message(err));
      })
      .finally(() => {
        if (alive) setScanning(false);
      });
    return () => { alive = false; };
  }, [api, choice?.browser, choice?.directory, initialSiteDomain]);

  const countByDomain = useMemo(
    () => new Map((scan?.sites ?? []).map(item => [item.siteDomain, item.cookieCount])),
    [scan],
  );

  // Order sites so detected-in-Chrome sites appear first (and initialSiteDomain first if provided).
  const orderedSites = useMemo(() => {
    return [...SUPPORTED_BROWSER_SITES].sort((a, b) => {
      if (initialSiteDomain) {
        if (a.siteDomain === initialSiteDomain) return -1;
        if (b.siteDomain === initialSiteDomain) return 1;
      }
      const aHas = (countByDomain.get(a.siteDomain) ?? 0) > 0 ? 1 : 0;
      const bHas = (countByDomain.get(b.siteDomain) ?? 0) > 0 ? 1 : 0;
      return bHas - aHas;
    });
  }, [countByDomain, initialSiteDomain]);

  const detectedSites = useMemo(
    () => orderedSites.filter(site => (countByDomain.get(site.siteDomain) ?? 0) > 0),
    [orderedSites, countByDomain],
  );

  const toggleSite = (siteDomain: string) => {
    setSelectedDomains(prev => {
      const next = new Set(prev);
      if (next.has(siteDomain)) next.delete(siteDomain);
      else next.add(siteDomain);
      return next;
    });
    setError(undefined);
  };

  const allDetectedSelected = detectedSites.length > 0 && detectedSites.every(site => selectedDomains.has(site.siteDomain));
  const toggleAllDetected = () => {
    if (allDetectedSelected) setSelectedDomains(new Set());
    else setSelectedDomains(new Set(detectedSites.map(site => site.siteDomain)));
  };

  const customHost = showCustom ? displayHost(customUrl) : "";
  const totalSelectedCount = selectedDomains.size + (customHost ? 1 : 0);

  const siteLabel = (site: SupportedBrowserSite) => zh ? site.nameZh : site.name;

  const submit = async () => {
    if (!choice || totalSelectedCount === 0) return;
    setBusy(true);
    setError(undefined);
    setBatchResult(undefined);
    try {
      const sitesPayload: { url: string; name: string }[] = [];
      for (const site of orderedSites) {
        if (!selectedDomains.has(site.siteDomain)) continue;
        sitesPayload.push({ url: site.url, name: `${siteLabel(site)} · ${choice.name}` });
      }
      if (customHost) {
        const trimmedLabel = customLabel.trim();
        sitesPayload.push({
          url: customUrl.trim(),
          name: trimmedLabel || `${customHost} · ${choice.name}`,
        });
      }
      const result = await api.importBatch({
        browser: choice.browser,
        profileDirectory: choice.directory,
        sites: sitesPayload,
      });
      setBatchResult(result);
      onImported(result.accounts);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const succeededCount = batchResult ? batchResult.results.filter(r => r.imported > 0 && !r.error).length : 0;

  return (
    <Modal
      title={zh ? "从本地浏览器导入登录态" : "Import logins from browser"}
      onClose={onClose}
      wide
    >
      <div className="browser-import browser-import-batch">
        {sources && !choices.length && (
          <p className="browser-accounts-empty">
            {zh ? "这台电脑上没有检测到 Chrome / Arc / Edge / Brave 的本地配置。" : "No local Chrome, Arc, Edge, or Brave profiles found on this computer."}
          </p>
        )}

        {choices.length > 0 && (
          <>
            <label className="browser-import-profile-label">
              <span>{zh ? "选择浏览器账号（Profile）" : "Browser and profile"}</span>
              <div className="browser-import-profile-picker">
                <BrowserSourceIcon browser={choice?.browser} size="sm" />
                <Select
                  aria-label={zh ? "选择浏览器账号" : "Browser and profile"}
                  value={String(profileIndex)}
                  onChange={next => { setProfileIndex(Number(next)); setError(undefined); }}
                  options={choices.map((item, index) => ({
                    value: String(index),
                    label: `${item.label} · ${item.name}`,
                  }))}
                />
              </div>
            </label>

            <div className="browser-import-checklist-head">
              <div className="browser-import-checklist-title">
                <strong>{zh ? "支持的创作与素材网站" : "Supported creative websites"}</strong>
                <span>
                  {scanning
                    ? (zh ? "正在扫描已登录站点…" : "Scanning signed-in sites…")
                    : zh
                      ? `在当前配置中检测到 ${detectedSites.length} 个已登录 · 已勾选 ${selectedDomains.size} 个`
                      : `${detectedSites.length} detected in this profile · ${selectedDomains.size} selected`}
                </span>
              </div>
              {detectedSites.length > 0 && !scanning && (
                <button type="button" className="browser-import-toggle-all" onClick={toggleAllDetected}>
                  {allDetectedSelected
                    ? (zh ? "取消全选" : "Clear all")
                    : (zh ? "全选已检测站点" : "Select all detected")}
                </button>
              )}
            </div>

            <div className="browser-import-site-list" role="group" aria-label={zh ? "勾选要导入的网站" : "Websites to import"}>
              {scanning ? (
                <div className="browser-import-scanning">
                  <LoaderCircle size={15} className="spin" />
                  <span>{zh ? "只读扫描域名中（不会读取密码或私人网站）…" : "Scanning domains (read-only, no Keychain access yet)…"}</span>
                </div>
              ) : (
                orderedSites.map(site => {
                  const count = countByDomain.get(site.siteDomain) ?? 0;
                  const detected = count > 0;
                  const checked = selectedDomains.has(site.siteDomain);
                  return (
                    <label
                      key={site.id}
                      className={
                        "browser-import-site-row" +
                        (checked ? " checked" : "") +
                        (!detected ? " undetected" : "")
                      }
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!detected || busy}
                        onChange={() => toggleSite(site.siteDomain)}
                      />
                      <BrowserSiteLogo siteId={site.id} size="sm" />
                      <span className="browser-import-site-info">
                        <strong>{siteLabel(site)}</strong>
                        <small>{site.siteDomain}</small>
                      </span>
                      <span className="browser-import-site-badge" data-detected={detected || undefined} data-warn={site.importMode === "signin_recommended" || undefined}>
                        {!detected
                          ? (zh ? "该配置未登录" : "Not signed in")
                          : site.importMode === "signin_recommended"
                            ? (zh ? `已检测 (${count}) · 建议扫码登录` : `Detected (${count}) · Sign-in recommended`)
                            : (zh ? `已检测到登录态 (${count})` : `Detected (${count} ${count === 1 ? "cookie" : "cookies"})`)}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className="browser-import-custom">
              <button type="button" className="browser-import-custom-toggle" onClick={() => setShowCustom(v => !v)}>
                <Plus size={13} />
                <span>{zh ? "导入清单之外的其他网站" : "Also import a custom website URL"}</span>
              </button>
              {showCustom && (
                <div className="browser-import-custom-fields">
                  <input
                    type="url"
                    aria-label={zh ? "自定义网站网址" : "Custom website URL"}
                    placeholder="https://example.com"
                    value={customUrl}
                    onChange={event => { setCustomUrl(event.target.value); setError(undefined); }}
                  />
                  <input
                    type="text"
                    aria-label={zh ? "账号备注名（可选）" : "Account label (optional)"}
                    placeholder={zh ? "账号名称（可选，例如 工作号）" : "Account label (optional, e.g. Work)"}
                    value={customLabel}
                    onChange={event => setCustomLabel(event.target.value)}
                  />
                </div>
              )}
            </div>

            <p className="browser-import-privacy">
              <ShieldCheck size={14} />
              <span>
                {zh
                  ? "仅解密并导入你勾选网站的登录凭证（只需一次 macOS 钥匙串授权），未勾选的银行、邮箱、云控制台等其他网站绝不会解密或导入。"
                  : "Only cookies for the websites you check are decrypted and imported (one macOS Keychain prompt). Unchecked banking, email, and other sites are never decrypted or imported."}
              </span>
            </p>
          </>
        )}

        {batchResult && (
          <div role="status" className="browser-import-results">
            <div className="browser-import-results-summary">
              <CheckCircle2 size={14} />
              <span>
                {zh
                  ? `已完成导入：成功 ${succeededCount} / ${batchResult.results.length} 个网站`
                  : `Import finished: ${succeededCount} of ${batchResult.results.length} site(s) imported`}
              </span>
            </div>
            <ul>
              {batchResult.results.map(item => (
                <li key={item.siteDomain} className={item.error ? "failed" : "ok"}>
                  <span className="site">{item.account?.name ?? item.siteDomain}</span>
                  <span className="detail">
                    {item.error
                      ? item.error
                      : zh
                        ? `已导入 ${item.imported} 条${item.skipped > 0 ? ` · 跳过 ${item.skipped}` : ""}${item.undecryptable > 0 ? ` · 无法解密 ${item.undecryptable}` : ""}`
                        : `${item.imported} imported${item.skipped > 0 ? ` · ${item.skipped} skipped` : ""}${item.undecryptable > 0 ? ` · ${item.undecryptable} undecryptable` : ""}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && <p role="alert" className="browser-accounts-error">{error}</p>}

        <footer className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            {batchResult ? (zh ? "完成" : "Done") : cancel}
          </button>
          {choices.length > 0 && (
            <button
              type="button"
              className="primary"
              disabled={busy || scanning || totalSelectedCount === 0}
              onClick={() => { void submit(); }}
            >
              {busy
                ? (zh ? "正在导入…" : "Importing…")
                : zh
                  ? `一键导入选中的 ${totalSelectedCount} 个网站`
                  : `Import ${totalSelectedCount} selected site${totalSelectedCount === 1 ? "" : "s"}`}
            </button>
          )}
        </footer>
      </div>
    </Modal>
  );
}
