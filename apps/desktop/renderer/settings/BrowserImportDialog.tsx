import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, LoaderCircle, Plus, ShieldCheck } from 'lucide-react';
import { parse as parseDomain } from 'tldts';
import {
  SUPPORTED_BROWSER_SITES,
  canonicalSiteScopeDomain,
  type SupportedBrowserSite,
} from '../../../../packages/shared/domain/browser-sites';
import type {
  BrowserAccount,
  BrowserBatchImportResult,
  BrowserBatchImportSiteResult,
  BrowserImportScanResult,
  BrowserImportSource,
} from '../../../../packages/shared/ipc/types';
import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';
import { Modal } from '../canvas/ui';
import { Select } from '../shared-ui/Select';
import { BrowserSiteLogo, BrowserSourceIcon } from './BrowserSiteLogo';

const rawMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function formatImportError(error: unknown, zh: boolean): string {
  const msg = rawMessage(error).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
  if (!zh) return msg;
  if (/^Unknown browser:/i.test(msg)) return '不支持的浏览器类型。';
  if (/^Invalid browser profile directory/i.test(msg)) return '浏览器配置目录无效。';
  if (/Chromium cookies database does not exist/i.test(msg)) return '该浏览器配置中不存在 Cookie 数据库。';
  if (/database changed while creating a snapshot/i.test(msg))
    return '创建快照时本地浏览器正在写入 Cookie 数据库，请稍后重试。';
  if (/No handler registered/i.test(msg)) return '浏览器导入服务暂不可用，请重启应用后重试。';
  if (/Please select at least one website/i.test(msg)) return '请至少选择一个要导入的网站。';
  if (/No active decryptable cookies|No decryptable cookies/i.test(msg)) return '该配置中没有可解密的有效 Cookie。';
  if (/No cookies found for/i.test(msg)) return '该配置中未找到该网站的 Cookie。';
  if (/keychain|decrypt|safeStorage/i.test(msg))
    return '无法访问系统钥匙串以解密 Cookie，请确认已允许钥匙串授权后重试。';
  if (/database is locked|SQLITE_BUSY/i.test(msg)) return '浏览器 Cookie 数据库正被占用，请稍后重试。';
  if (/unable to open database|not a database|SQLITE/i.test(msg))
    return '无法打开本地浏览器 Cookie 数据库，请关闭该浏览器或稍后重试。';
  if (/EPERM|EACCES|Operation not permitted/i.test(msg))
    return '没有读取本地浏览器配置目录的权限，请检查系统隐私权限。';
  if (/ENOENT|no such file or directory/i.test(msg)) return '未找到本地浏览器配置文件，请确认该配置仍存在。';
  // Never leak raw English-only operational errors in Chinese UI.
  if (!/[\u4e00-\u9fff]/.test(msg)) return '读取或导入本地浏览器 Cookie 失败，请稍后重试。';
  return msg;
}

type ParsedCustomTarget =
  | { ok: true; url: string; host: string; siteDomain: string; scopeDomain: string }
  | { ok: false; reason: 'empty' | 'invalid' };

function parseCustomTargetUrl(raw: string): ParsedCustomTarget {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, reason: 'invalid' };
  const host = parsed.hostname.toLowerCase().replace(/^\.+/, '');
  if (!host || host.endsWith('.') || host.includes('..')) return { ok: false, reason: 'invalid' };
  const domainInfo = parseDomain(host, { allowPrivateDomains: true });
  if (host !== 'localhost' && domainInfo.isIp !== true && !domainInfo.domain) return { ok: false, reason: 'invalid' };
  const siteDomain = domainInfo.domain ?? host;
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  return {
    ok: true,
    url: parsed.href,
    host: host.replace(/^www\./, ''),
    siteDomain,
    scopeDomain: canonicalSiteScopeDomain(siteDomain),
  };
}

function formatBatchError(item: BrowserBatchImportSiteResult, zh: boolean): string {
  if (item.errorCode === 'no_cookies') {
    return zh
      ? `该配置中未找到 ${item.siteDomain} 可解密的有效 Cookie`
      : `No active decryptable cookies found for ${item.siteDomain}.`;
  }
  if (item.errorCode === 'invalid_url') {
    return zh ? `无效的 http/https 网址：${item.url}` : `Invalid http/https URL: ${item.url}`;
  }
  if (item.errorCode === 'duplicate_site') {
    return zh ? `与已勾选的网站重复：${item.siteDomain}` : `Duplicate selection for ${item.siteDomain}.`;
  }
  if (item.errorCode === 'rejected') {
    return zh
      ? `内置浏览器拒收了 ${item.siteDomain} 的 Cookie`
      : item.error || `Built-in browser rejected cookies for ${item.siteDomain}.`;
  }
  if (item.errorCode === 'limit_exceeded') {
    return zh ? '单次最多批量导入 30 个网站' : item.error || 'Batch import is limited to 30 websites at a time.';
  }
  return item.error ? formatImportError(item.error, zh) : zh ? '导入失败' : 'Import failed';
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
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const { cancel } = useDesktopCopy();
  const api = window.studio.browserAccounts;

  const [sources, setSources] = useState<BrowserImportSource[]>();
  const [profileIndex, setProfileIndex] = useState(0);
  const [scan, setScan] = useState<BrowserImportScanResult>();
  const [scanning, setScanning] = useState(false);
  const [selectedDomains, setSelectedDomains] = useState<Set<string>>(new Set());
  const [showCustom, setShowCustom] = useState(false);
  const [customUrl, setCustomUrl] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [batchResult, setBatchResult] = useState<BrowserBatchImportResult>();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    api.importSources().then(
      next => {
        if (mountedRef.current) setSources(next);
      },
      err => {
        if (mountedRef.current) setError(formatImportError(err, zh));
      },
    );
  }, [api, zh]);

  const choices = useMemo(
    () =>
      (sources ?? []).flatMap(source =>
        source.profiles.map(item => ({ browser: source.browser, label: source.label, ...item })),
      ),
    [sources],
  );
  const choice = choices[profileIndex];

  // Auto-scan the chosen browser profile (read-only domain match; never triggers Keychain).
  useEffect(() => {
    if (!choice) {
      setScan(undefined);
      setSelectedDomains(new Set());
      return;
    }
    let alive = true;
    setScanning(true);
    setScan(undefined);
    setSelectedDomains(new Set());
    setError(undefined);
    setBatchResult(undefined);
    api
      .scanImportSources({ browser: choice.browser, profileDirectory: choice.directory })
      .then(
        result => {
          if (!alive) return;
          setScan(result);
          const detected = new Map(result.sites.map(item => [item.siteDomain, item.cookieCount]));
          const nextSelected = new Set<string>();
          if (initialSiteDomain) {
            if ((detected.get(initialSiteDomain) ?? 0) > 0) nextSelected.add(initialSiteDomain);
          } else {
            for (const site of SUPPORTED_BROWSER_SITES) {
              if (site.importMode === 'cookie' && (detected.get(site.siteDomain) ?? 0) > 0) {
                nextSelected.add(site.siteDomain);
              }
            }
          }
          setSelectedDomains(nextSelected);
        },
        err => {
          if (alive) setError(formatImportError(err, zh));
        },
      )
      .finally(() => {
        if (alive) setScanning(false);
      });
    return () => {
      alive = false;
    };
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
    if (busy) return;
    setSelectedDomains(prev => {
      const next = new Set(prev);
      if (next.has(siteDomain)) next.delete(siteDomain);
      else next.add(siteDomain);
      return next;
    });
    setError(undefined);
  };

  const allDetectedSelected =
    detectedSites.length > 0 && detectedSites.every(site => selectedDomains.has(site.siteDomain));
  const toggleAllDetected = () => {
    if (busy) return;
    if (allDetectedSelected) setSelectedDomains(new Set());
    else setSelectedDomains(new Set(detectedSites.map(site => site.siteDomain)));
  };

  const parsedCustom = useMemo(
    () => (showCustom ? parseCustomTargetUrl(customUrl) : { ok: false as const, reason: 'empty' as const }),
    [showCustom, customUrl],
  );
  const customDuplicate = parsedCustom.ok && selectedDomains.has(parsedCustom.scopeDomain);
  const customValid = parsedCustom.ok && !customDuplicate;
  const customValidationError =
    showCustom && customUrl.trim()
      ? !parsedCustom.ok
        ? zh
          ? '请输入有效的 http:// 或 https:// 网站网址（例如 https://example.com）。'
          : 'Enter a valid http:// or https:// website URL (for example, https://example.com).'
        : customDuplicate
          ? zh
            ? `${parsedCustom.scopeDomain} 已在上方勾选列表中，无需重复填写。`
            : `${parsedCustom.scopeDomain} is already selected above.`
          : undefined
      : undefined;
  const totalSelectedCount = selectedDomains.size + (customValid ? 1 : 0);

  const siteLabel = (site: SupportedBrowserSite) => (zh ? site.nameZh : site.name);

  const submit = async () => {
    if (busy || !choice || totalSelectedCount === 0 || customValidationError) return;
    setBusy(true);
    setError(undefined);
    setBatchResult(undefined);
    const snapshotChoice = { browser: choice.browser, directory: choice.directory, name: choice.name };
    const sitesPayload: { url: string; name: string }[] = [];
    for (const site of orderedSites) {
      if (!selectedDomains.has(site.siteDomain)) continue;
      sitesPayload.push({ url: site.url, name: `${siteLabel(site)} · ${snapshotChoice.name}` });
    }
    if (customValid && parsedCustom.ok) {
      const trimmedLabel = customLabel.trim();
      sitesPayload.push({
        url: parsedCustom.url,
        name: trimmedLabel || `${parsedCustom.host} · ${snapshotChoice.name}`,
      });
    }
    try {
      const result = await api.importBatch({
        browser: snapshotChoice.browser,
        profileDirectory: snapshotChoice.directory,
        sites: sitesPayload,
      });
      if (!mountedRef.current) return;
      setBatchResult(result);
      onImported(result.accounts);
    } catch (err) {
      if (mountedRef.current) setError(formatImportError(err, zh));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const succeededCount = batchResult ? batchResult.results.filter(r => r.imported > 0 && !r.error).length : 0;

  return (
    <Modal
      title={zh ? '从本地浏览器导入站点 Cookie' : 'Import site cookies from browser'}
      onClose={() => {
        if (!busy) onClose();
      }}
      closeDisabled={busy}
      wide
    >
      <div className='browser-import browser-import-batch'>
        {sources && !choices.length && (
          <p className='browser-accounts-empty'>
            {zh
              ? '这台电脑上没有检测到 Chrome、Edge、Arc、Brave、Vivaldi、Comet 或 Helium 的本地配置。'
              : 'No local Chrome, Edge, Arc, Brave, Vivaldi, Comet, or Helium profiles found on this computer.'}
          </p>
        )}

        {choices.length > 0 && (
          <>
            <label className='browser-import-profile-label'>
              <span>{zh ? '选择浏览器账号（Profile）' : 'Browser and profile'}</span>
              <div className='browser-import-profile-picker'>
                <BrowserSourceIcon browser={choice?.browser} size='sm' />
                {choice?.avatarDataUrl && (
                  <img className='browser-site-account-avatar' src={choice.avatarDataUrl} alt='' aria-hidden='true' />
                )}
                <Select
                  aria-label={zh ? '选择浏览器账号' : 'Browser and profile'}
                  value={String(profileIndex)}
                  disabled={busy}
                  onChange={next => {
                    if (!busy) {
                      setProfileIndex(Number(next));
                      setError(undefined);
                    }
                  }}
                  options={choices.map((item, index) => ({
                    value: String(index),
                    label: `${item.label} · ${item.name}`,
                  }))}
                />
              </div>
            </label>

            <div className='browser-import-checklist-head'>
              <div className='browser-import-checklist-title'>
                <strong>{zh ? '支持的创作与素材网站' : 'Supported creative websites'}</strong>
                <span>
                  {scanning
                    ? zh
                      ? '正在扫描站点 Cookie…'
                      : 'Scanning site cookies…'
                    : zh
                      ? `在当前配置中检测到 ${detectedSites.length} 个有 Cookie 的站点 · 已勾选 ${selectedDomains.size} 个`
                      : `${detectedSites.length} with cookies in this profile · ${selectedDomains.size} selected`}
                </span>
              </div>
              {detectedSites.length > 0 && !scanning && (
                <button type='button' className='browser-import-toggle-all' disabled={busy} onClick={toggleAllDetected}>
                  {allDetectedSelected
                    ? zh
                      ? '取消全选'
                      : 'Clear all'
                    : zh
                      ? '全选已检测站点'
                      : 'Select all detected'}
                </button>
              )}
            </div>

            <div
              className='browser-import-site-list'
              role='group'
              aria-label={zh ? '勾选要导入的网站' : 'Websites to import'}
            >
              {scanning ? (
                <div className='browser-import-scanning'>
                  <LoaderCircle size={15} className='spin' />
                  <span>
                    {zh
                      ? '只读扫描域名中（不会读取密码或私人网站）…'
                      : 'Scanning domains (read-only, no Keychain access yet)…'}
                  </span>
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
                        'browser-import-site-row' + (checked ? ' checked' : '') + (!detected ? ' undetected' : '')
                      }
                    >
                      <input
                        type='checkbox'
                        checked={checked}
                        disabled={!detected || busy}
                        onChange={() => toggleSite(site.siteDomain)}
                      />
                      <BrowserSiteLogo siteId={site.id} size='sm' />
                      <span className='browser-import-site-info'>
                        <strong>{siteLabel(site)}</strong>
                        <small>{site.siteDomain}</small>
                      </span>
                      <span
                        className='browser-import-site-badge'
                        data-detected={detected || undefined}
                        data-warn={site.importMode === 'signin_recommended' || undefined}
                      >
                        {!detected
                          ? zh
                            ? '未检测到 Cookie'
                            : 'No cookies found'
                          : site.importMode === 'signin_recommended'
                            ? zh
                              ? `检测到 ${count} 条 Cookie · 建议内置登录`
                              : `Detected (${count} ${count === 1 ? 'cookie' : 'cookies'}) · Sign-in recommended`
                            : zh
                              ? `检测到 ${count} 条 Cookie`
                              : `Detected (${count} ${count === 1 ? 'cookie' : 'cookies'})`}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className='browser-import-custom'>
              <button
                type='button'
                className='browser-import-custom-toggle'
                disabled={busy}
                onClick={() => setShowCustom(v => !v)}
              >
                <Plus size={13} />
                <span>{zh ? '导入清单之外的其他网站' : 'Also import a custom website URL'}</span>
              </button>
              {showCustom && (
                <div className='browser-import-custom-fields'>
                  <input
                    type='url'
                    aria-label={zh ? '自定义网站网址' : 'Custom website URL'}
                    placeholder='https://example.com'
                    value={customUrl}
                    disabled={busy}
                    onChange={event => {
                      setCustomUrl(event.target.value);
                      setError(undefined);
                    }}
                  />
                  <input
                    type='text'
                    aria-label={zh ? '账号备注名（可选）' : 'Account label (optional)'}
                    placeholder={zh ? '账号名称（可选，例如 工作号）' : 'Account label (optional, e.g. Work)'}
                    value={customLabel}
                    disabled={busy}
                    onChange={event => setCustomLabel(event.target.value)}
                  />
                </div>
              )}
              {customValidationError && (
                <p role='alert' className='browser-accounts-error'>
                  {customValidationError}
                </p>
              )}
            </div>

            <p className='browser-import-privacy'>
              <ShieldCheck size={14} />
              <span>
                {zh
                  ? '仅解密并导入你勾选网站的 Cookie（只需一次 macOS 钥匙串授权），未勾选的银行、邮箱、云控制台等其他网站绝不会解密或导入。'
                  : 'Only cookies for the websites you check are decrypted and imported (one macOS Keychain prompt). Unchecked banking, email, and other sites are never decrypted or imported.'}
              </span>
            </p>
          </>
        )}

        {batchResult && (
          <div role='status' className='browser-import-results'>
            <div className='browser-import-results-summary'>
              <CheckCircle2 size={14} />
              <span>
                {zh
                  ? `已完成导入：成功 ${succeededCount} / ${batchResult.results.length} 个网站`
                  : `Import finished: ${succeededCount} of ${batchResult.results.length} site(s) imported`}
              </span>
            </div>
            <ul>
              {batchResult.results.map((item, index) => (
                <li key={`${item.siteDomain}-${index}`} className={item.error ? 'failed' : 'ok'}>
                  <span className='site'>{item.account?.name ?? item.siteDomain}</span>
                  <span className='detail'>
                    {item.error
                      ? formatBatchError(item, zh)
                      : zh
                        ? `已导入 ${item.imported} 条${item.skipped > 0 ? ` · 跳过 ${item.skipped}` : ''}${item.undecryptable > 0 ? ` · 无法解密 ${item.undecryptable}` : ''}`
                        : `${item.imported} imported${item.skipped > 0 ? ` · ${item.skipped} skipped` : ''}${item.undecryptable > 0 ? ` · ${item.undecryptable} undecryptable` : ''}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <p role='alert' className='browser-accounts-error'>
            {error}
          </p>
        )}

        <footer className='modal-actions'>
          <button type='button' className='secondary' disabled={busy} onClick={onClose}>
            {batchResult ? (zh ? '完成' : 'Done') : cancel}
          </button>
          {choices.length > 0 && (
            <button
              type='button'
              className='primary'
              disabled={busy || scanning || totalSelectedCount === 0 || Boolean(customValidationError)}
              onClick={() => {
                void submit();
              }}
            >
              {busy
                ? zh
                  ? '正在导入…'
                  : 'Importing…'
                : zh
                  ? `一键导入选中的 ${totalSelectedCount} 个网站`
                  : `Import ${totalSelectedCount} selected site${totalSelectedCount === 1 ? '' : 's'}`}
            </button>
          )}
        </footer>
      </div>
    </Modal>
  );
}
