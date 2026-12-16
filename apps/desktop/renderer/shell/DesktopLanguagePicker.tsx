import { useId, useState } from "react";
import { Globe } from "lucide-react";
import { desktopLocale } from "../../../../packages/shared/ipc/desktop-language";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";

const LANGUAGE_OPTIONS = [
  { value: "en", label: "English", lang: "en" },
  { value: "zh-CN", label: "简体中文", lang: "zh-CN" },
] as const;

export function DesktopLanguagePicker({ compact = false }: { compact?: boolean }) {
  const copy = useDesktopCopy();
  const language = useDesktopLanguage();
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  if (!language || globalThis.__OPENKINO_MEDIA_BASE__) return null;
  const label = language.locale === "en" ? "English" : "简体中文";
  const handleLocaleChange = async (next: string) => {
    const locale = desktopLocale.parse(next);
    setError(undefined);
    setSaving(true);
    try {
      await window.studio.desktopLanguage({ action: "set", locale });
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className={compact ? "home-language" : "settings-language"}>
      {!compact && (
        <>
          <span className="settings-row-icon" aria-hidden="true">
            <Globe size={18} />
          </span>
          <label htmlFor={id}>{copy.language}</label>
        </>
      )}
      <Select
        id={id}
        aria-label={copy.language}
        title={`${copy.language}: ${label}`}
        value={language.locale}
        disabled={saving}
        size={compact ? "sm" : "md"}
        align={compact ? "end" : "end"}
        leading={compact ? <Globe size={14} /> : undefined}
        options={LANGUAGE_OPTIONS}
        onChange={next => {
          void handleLocaleChange(next);
        }}
      />
      {error && (
        <p role="alert">
          {copy.languageSaveFailed}: {error}
        </p>
      )}
    </div>
  );
}
