import { useId, useState } from "react";
import { Globe } from "lucide-react";
import { desktopLocale } from "../../../../packages/shared/ipc/desktop-language";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";

export function DesktopLanguagePicker({ compact = false }: { compact?: boolean }) {
  const copy = useDesktopCopy();
  const language = useDesktopLanguage();
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  if (!language || globalThis.__OPENKINO_MEDIA_BASE__) return null;
  const label = language.locale === "en" ? "English" : "简体中文";
  return <div className={compact ? "home-language" : "settings-language"}>
    {compact
      ? <label htmlFor={id} title={`${copy.language}: ${label}`}><Globe size={15} aria-hidden="true" /><span lang={language.locale}>{label}</span></label>
      : <><span className="settings-row-icon" aria-hidden="true"><Globe size={18} /></span><label htmlFor={id}>{copy.language}</label></>}
    <select id={id} aria-label={copy.language} value={language.locale} disabled={saving} onChange={async event => {
      const locale = desktopLocale.parse(event.currentTarget.value);
      setError(undefined);
      setSaving(true);
      try { await window.studio.desktopLanguage({ action: "set", locale }); }
      catch (cause) { setError(String(cause)); }
      finally { setSaving(false); }
    }}>
      <option value="en" lang="en">English</option>
      <option value="zh-CN" lang="zh-CN">简体中文</option>
    </select>
    {error && <p role="alert">{copy.languageSaveFailed}: {error}</p>}
  </div>;
}
