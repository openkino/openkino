import { desktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useState } from "react";
import type { Project } from "../../../../packages/shared/ipc/types";
import type { PortraitAssetStatus } from "../../../../packages/shared/models/byteplus";
import { SettingsHint } from "../canvas/SettingsHint";

export function PortraitAssetsSettings({ project, ready, notify }: { project: Project; ready: boolean; notify: (message: string) => void }) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const title = desktopMessage(locale, "settings.portrait.title");
  const images = Object.values(project.assets).filter(a => a.kind === "image");
  const [assetId, setAssetId] = useState(images[0]?.id ?? "");
  const [result, setResult] = useState<PortraitAssetStatus>();
  const [busy, setBusy] = useState(false);
  const [remoteId, setRemoteId] = useState("");
  const run = async (register: boolean) => {
    if (!assetId || busy) return;
    setBusy(true); setResult(undefined);
    try {
      const value = register ? await window.studio.registerPortraitAsset(project.id, assetId) : await window.studio.portraitAssetStatus(project.id, assetId);
      setResult(value);
    } catch (e) { notify(String(e)); } finally { setBusy(false); }
  };
  return <section aria-label={title}>
    <div className="settings-section-heading"><h3>{title}</h3>
      <SettingsHint label={desktopMessage(locale, "settings.portrait.hintLabel")}>{desktopMessage(locale, "settings.portrait.hint")}</SettingsHint>
    </div>
    <label>{desktopMessage(locale, "settings.portrait.images")}<Select value={assetId} disabled={busy} onChange={next => { setAssetId(next); setResult(undefined); }} options={images.length ? images.map(a => ({ value: a.id, label: `${a.name} · ${a.id.slice(0, 8)}` })) : [{ value: "", label: desktopMessage(locale, "settings.portrait.noImages") }]} /></label>
    {project.assets[assetId] && <img src={resolveMediaUrl(project.assets[assetId].url)} alt={desktopMessage(locale, "settings.portrait.preview")} style={{ width: 160, height: 100, objectFit: "contain" }} />}
    <div className="row">
      <button type="button" disabled={!ready || !assetId || busy} onClick={() => void run(false)}>{desktopMessage(locale, "settings.portrait.check")}</button>
      <button type="button" disabled={!ready || !assetId || busy || (result && result.status !== "Unregistered")} onClick={() => void run(true)}>{desktopMessage(locale, "settings.portrait.submit")}</button>
    </div>
    <p role="status">{busy ? desktopMessage(locale, "settings.portrait.busy") : result ? `${desktopMessage(locale, `settings.portrait.status.${result.status}`)}${result.remoteId ? ` · ${result.remoteId}` : ""}` : desktopMessage(locale, ready ? "settings.portrait.notChecked" : "settings.portrait.needsCredentials")}</p>
    {result?.status === "Uncertain" && <div>
      <label>{desktopMessage(locale, "settings.portrait.remoteId")}<input value={remoteId} onChange={e => setRemoteId(e.target.value)} disabled={busy} /></label>
      <button type="button" disabled={busy || !remoteId.trim()} onClick={() => {
        setBusy(true);
        void window.studio.reconcilePortraitAsset(project.id, assetId, remoteId.trim()).then(setResult).catch(e => notify(String(e))).finally(() => setBusy(false));
      }}>{desktopMessage(locale, "settings.portrait.reconcile")}</button>
    </div>}
  </section>;
}
