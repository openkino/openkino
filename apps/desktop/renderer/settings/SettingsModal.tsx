import { cloneElement, useEffect, useId, useState, type ReactElement, type ReactNode } from "react";
import { Activity, Bot, ChevronRight, Globe, HardDriveDownload, Info, Laptop, Plug, Sparkles, User } from "lucide-react";
import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from "../shared-ui/desktop-language";
import { DesktopLanguagePicker } from "../shell/DesktopLanguagePicker";
import { desktopModelSettingsCopy } from "../../../../packages/shared/i18n/desktop-model-settings-copy";
import type { Project, ProviderSettings } from "../../../../packages/shared/ipc/types";
import { MOCK_PROVIDER_ENABLED } from "../../../../packages/shared/models/mock-provider";
import { GENERATION_MODELS, generationModel, type GenerationSetupIntent } from "../../../../packages/shared/models/generation-ui";
import { platformGenerationModels, hostedModel } from "../../../../packages/shared/ipc/platform-generation";
import { FAL_DEFAULT_IMAGE_MODEL, FAL_IMAGE_MODEL, FAL_MODELS, FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL, falVideoModelGroup } from "../../../../packages/shared/models/fal-models";
import { CODEX_IMAGE_MODEL } from "../../../../packages/shared/models/codex-image";
import { ANTIGRAVITY_IMAGE_MODEL } from "../../../../packages/shared/models/antigravity-image";
import { LOCAL_CLI_MEDIA } from "../../../../packages/shared/media/local-cli-media";
import { canvasLinkScheme } from "../../../../packages/shared/domain/canvas-link";
import { ExternalAgentPanel } from "../agent-chat/ExternalAgentConnection";
import { PlatformPanel } from "./PlatformPanel";
import { AccountSettings } from "./AccountSettings";
import type { CreditsTab } from "./PlatformCreditsModal";
import { PortraitAssetsSettings } from "../generation/PortraitAssetsSettings";
import { SettingsHint } from "../canvas/SettingsHint";
import { RuntimeResourceSettings } from "./RuntimeResourceSettings";
import { BrowserAccountsSettings } from "./BrowserAccountsSettings";
import { Modal } from "../canvas/ui";
import "./settings.css";

// Looked up at runtime: a constant would be folded into the hint and renamed by Pop packaging.
const falSchnellLabel = FAL_MODELS.find(model => model.id === FAL_IMAGE_MODEL)!.label;
import { DesktopPowerSettings } from "./DesktopPowerSettings";
import { LaunchAtLoginSettings } from "./LaunchAtLoginSettings";
import { RemoteEditSettings } from "./RemoteEditSettings";
import { GenerationApprovalSettings } from "./GenerationApprovalSettings";
import { ConnectorSettings } from "./ConnectorSettings";
import { StorageSettings } from "./StorageSettings";
import { DiagnosticsSettings } from "./DiagnosticsSettings";
import { AboutOpenKino } from "./AboutOpenKino";
import { ByokSettingsPanel } from "./ByokSettingsPanel";

type ProviderRow = "mock" | "platform" | "fal" | "byteplus" | "local_cli" | "xai";
type ProviderOption = { id: ProviderRow; name: string };
const modelProvider = (kind: "image" | "video" | "audio", id: string): ProviderRow | undefined => {
  if (hostedModel(id)) return "platform";
  const provider = generationModel(kind, id)?.provider;
  return provider === "byok" ? "platform" : provider;
};

function ModelSelect({ kind, value, providers, onChange }: {
  kind: "image" | "video" | "audio"; value: string; onChange: (value: string) => void;
  providers: ProviderOption[];
}) {
  const id = useId();
  const copy = useDesktopCopy();
  const modelCopy = desktopModelSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  const options = [...GENERATION_MODELS, ...platformGenerationModels()].filter(model => model.kind === kind);
  const listed = options.some(model => model.id === value);
  const [customValue, setCustomValue] = useState<string>();
  const custom = !listed || customValue === value;
  return <div className="settings-model-field">
    <label htmlFor={id}>{copy.defaultModel(kind)}</label>
    <select id={id} value={custom ? "custom" : value} onChange={event => {
      const next = event.target.value;
      setCustomValue(next === "custom" ? value : undefined);
      if (next !== "custom") onChange(next);
    }}>
      {providers.map(provider => {
        const group = options.filter(model => modelProvider(kind, model.id) === provider.id);
        return (provider.id === "fal" ? ["Google", "xAI", undefined] : [undefined]).map(family => {
          const members = provider.id === "fal" ? group.filter(model => falVideoModelGroup(model.id) === family) : group;
          return members.length ? <optgroup key={`${provider.id}-${family ?? "other"}`} label={family ? `${provider.name} · ${family}` : provider.name}>
            {members.map(model => <option key={model.id} value={model.id} data-model-group={falVideoModelGroup(model.id)}>{modelCopy.modelLabel(model.label)}</option>)}
          </optgroup> : null;
        });
      })}
      <option value="custom">{modelCopy.customModel}</option>
    </select>
    {custom && <input aria-label={modelCopy.customModelLabel(kind)} value={value} placeholder={modelCopy.customModelPlaceholder} onChange={event => { setCustomValue(event.target.value); onChange(event.target.value); }} />}
  </div>;
}

function CredentialField({ label, hint, children }: { label: string; hint: ReactNode; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  const modelCopy = desktopModelSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  return <div className="settings-credential-field">
    <div className="settings-field-heading"><label htmlFor={id}>{label}</label><SettingsHint label={modelCopy.credentialHintLabel(label)}>{hint}</SettingsHint></div>
    {cloneElement(children, { id })}
  </div>;
}

export type SettingsPage = "general" | "account" | "agent" | "services" | "models" | "resources" | "browser" | "diagnostics" | "about";

export function SettingsModal({ project, initial, intent, initialPage, onClose, onOpenCredits, onSaved, notify }: {
  project: Project; initial?: ProviderSettings; intent?: GenerationSetupIntent; initialPage?: SettingsPage;
  onClose: () => void; onOpenCredits?: (tab?: CreditsTab) => void; onSaved: (settings: ProviderSettings) => void; notify: (message: string) => void;
}) {
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const modelCopy = desktopModelSettingsCopy(locale);
  const providers: ProviderOption[] = [
    { id: "platform", name: copy.platformService },
    { id: "fal", name: "fal" },
    { id: "byteplus", name: "BytePlus" },
    { id: "xai", name: "xAI" },
    { id: "local_cli", name: modelCopy.localCliProvider },
  ];
  const providerRows = MOCK_PROVIDER_ENABLED ? [{ id: "mock" as const, name: locale === "en" ? "Mock (local simulation)" : "Mock 本地模拟" }, ...providers] : providers;
  const t = useDesktopMessage();
  const pages = ["general", "account", "agent", "services", "models", "resources", "browser", "diagnostics", "about"] as const;
  const [provider, setProvider] = useState<ProviderSettings["provider"]>(MOCK_PROVIDER_ENABLED && !intent && initial?.provider !== "fal" ? "mock" : "fal");
  const [expanded, setExpanded] = useState<ProviderRow | undefined>(intent ? modelProvider(intent.kind, intent.model) : undefined);
  const [platformVisited, setPlatformVisited] = useState(expanded === "platform");
  const [accountVisited, setAccountVisited] = useState(initialPage === "account");
  const [diagnosticsVisited, setDiagnosticsVisited] = useState(initialPage === "diagnostics");
  // Opened from a generation error or missing key: bring that provider's fields into view.
  useEffect(() => {
    if (!intent || !expanded) return;
    // Wait until the dialog has taken initial focus, which would scroll it back to the top.
    const timer = setTimeout(() => {
      const panel = document.getElementById(`${panelId}-${expanded}`);
      panel?.closest(".settings-provider")?.scrollIntoView({ block: "start" });
      panel?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    }, 120);
    return () => clearTimeout(timer);
  }, []);
  const [key, setKey] = useState("");
  const [xaiKey, setXaiKey] = useState("");
  const [bytePlusCredentialPath, setBytePlusCredentialPath] = useState("");
  const [saved, setSaved] = useState(initial);
  const [imageModel, setImageModel] = useState(intent?.kind === "image" ? intent.model : initial?.imageModel ?? FAL_DEFAULT_IMAGE_MODEL);
  const [audioModel, setAudioModel] = useState(intent?.kind === "audio" ? intent.model : initial?.audioModel ?? "mureka/api/generate/song");
  const [videoModel, setVideoModel] = useState(intent?.kind === "video" ? intent.model : initial?.videoModel ?? FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL);
  const [localCliAvailable, setLocalCliAvailable] = useState(false);
  const [platformReady, setPlatformReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [development, setDevelopment] = useState(false);
  const managed = Boolean(initial?.platformManaged) && !development;
  const panelId = useId();
  // A model intent (e.g. a missing key) opens straight on model management; otherwise the asked page, else General.
  const [page, setPage] = useState<SettingsPage>(intent ? "models" : initialPage ?? "general");
  const pageLabels = {
    general: t("settingsNav.general"), account: t("settingsNav.account"), agent: t("settingsNav.agent"), services: t("settingsNav.services"),
    models: t("settingsNav.models"), resources: t("settingsNav.resources"), browser: t("settingsNav.browser"), diagnostics: t("settingsNav.diagnostics"), about: t("settingsNav.about"),
  } as const;
  useEffect(() => {
    let active = true;
    void window.studio.getRuntimeInfo?.().then(info => { if (active) setDevelopment(info.mode === "development"); }).catch(() => {});
    const mediaStatus = window.studio.localCliMediaStatus;
    if (mediaStatus) void Promise.all(LOCAL_CLI_MEDIA.map(({ cli }) => mediaStatus(cli)))
      .then(values => { if (active) setLocalCliAvailable(values.some(value => value.available)); }).catch(() => {});
    void window.studio.platformCommand({ action: "account" }).then(value => { if (active) setPlatformReady(Boolean(value.authenticated)); }).catch(() => {});
    return () => { active = false; };
  }, [notify]);
  const defaults = provider === "mock" ? ["mock"] : [modelProvider("image", imageModel), modelProvider("video", videoModel), modelProvider("audio", audioModel)];
  const ready: Record<ProviderRow, boolean> = {
    mock: true, platform: platformReady, fal: Boolean(saved?.hasFalKey),
    byteplus: Boolean(saved?.hasBytePlusCredential),
    local_cli: localCliAvailable, xai: Boolean(saved?.hasXaiKey),
  };
  const chooseModel = (kind: "image" | "video" | "audio", model: string) => {
    (kind === "audio" ? setAudioModel : kind === "image" ? setImageModel : setVideoModel)(model);
    setProvider("fal");
  };
  const realMode = <button type="button" className="settings-text-action" onClick={() => setProvider("fal")} disabled={provider === "fal"}>
    {provider === "fal" ? modelCopy.realGenerationOn : modelCopy.enableRealGeneration}
  </button>;
  return <Modal title={copy.modelSettings} onClose={onClose}>
    <form className="form settings-form" onSubmit={async event => {
      event.preventDefault();
      if (saving || managed) return;
      setSaving(true);
      try {
        const result = await window.studio.saveSettings({
          provider, imageModel, videoModel, audioModel,
          ...(key ? { falKey: key } : {}),
          ...(xaiKey ? { xaiKey } : {}),
          ...(bytePlusCredentialPath.trim() ? { bytePlusCredentialPath: bytePlusCredentialPath.trim() } : {}),
        });
        setSaved(result);
        onSaved(result);
        setKey(""); setXaiKey(""); setBytePlusCredentialPath("");
        notify(copy.settingsSaved);
      } catch (error) { notify(String(error)); }
      finally { setSaving(false); }
    }}>
      <div className="settings-layout">
        <nav className="settings-sidebar">
          <div className="settings-nav-group"><h3>{t("settingsNav.personal")}</h3>
            <button type="button" className="settings-nav-item" data-page="general" aria-current={page === "general" ? "page" : undefined} onClick={() => setPage("general")}><Globe size={15} />{pageLabels.general}</button>
            <button type="button" className="settings-nav-item" data-page="account" aria-current={page === "account" ? "page" : undefined} onClick={() => { setAccountVisited(true); setPage("account"); }}><User size={15} />{pageLabels.account}</button>
          </div>
          <div className="settings-nav-group"><h3>{t("settingsNav.advanced")}</h3>
            {(["agent", "services", "models", "resources", "browser"] as const).map((id, index) => { const Icon = [Bot, Plug, Sparkles, HardDriveDownload, Laptop][index]; return <button type="button" key={id} className="settings-nav-item" data-page={id} aria-current={page === id ? "page" : undefined} onClick={() => setPage(id)}><Icon size={15} />{pageLabels[id]}</button>; })}
          </div>
          <div className="settings-nav-group"><h3>{t("settingsNav.other")}</h3>
            <button type="button" className="settings-nav-item" data-page="diagnostics" aria-current={page === "diagnostics" ? "page" : undefined} onClick={() => { setDiagnosticsVisited(true); setPage("diagnostics"); }}><Activity size={15} />{pageLabels.diagnostics}</button>
            <button type="button" className="settings-nav-item" data-page="about" aria-current={page === "about" ? "page" : undefined} onClick={() => setPage("about")}><Info size={15} />{pageLabels.about}</button>
          </div>
        </nav>
        <div className="settings-content">
        <h2 className="settings-page-title">{pageLabels[page]}</h2>
        <div className="settings-scroll">
      <section hidden={page !== "general"} aria-label={pageLabels.general}>
        <DesktopLanguagePicker />
        <RemoteEditSettings projectId={project.id} projectName={project.name} />
        <GenerationApprovalSettings />
        <DesktopPowerSettings />
        <LaunchAtLoginSettings />
      </section>
      <section hidden={page !== "account"} aria-label={pageLabels.account}>
        {(accountVisited || page === "account") && (
          <AccountSettings
            onAccount={account => setPlatformReady(Boolean(account.authenticated))}
            onOpenCredits={onOpenCredits}
            onOpenModels={() => setPage("models")}
          />
        )}
      </section>
      <section hidden={page !== "agent"} aria-label={pageLabels.agent}><RuntimeResourceSettings agents /><ExternalAgentPanel /></section>
      <section hidden={page !== "services"} aria-label={pageLabels.services}><ConnectorSettings standalone /></section>
      <section hidden={page !== "browser"} aria-label={pageLabels.browser}><BrowserAccountsSettings /></section>
      <section hidden={page !== "resources"} aria-label={pageLabels.resources}><StorageSettings /><RuntimeResourceSettings /></section>
      <section hidden={page !== "diagnostics"} aria-label={pageLabels.diagnostics}>{(diagnosticsVisited || page === "diagnostics") && <DiagnosticsSettings />}</section>
      <section hidden={page !== "about"} aria-label={pageLabels.about}><AboutOpenKino /></section>
      <section hidden={page !== "models"} aria-label={pageLabels.models}>
      <ByokSettingsPanel saved={saved} onSaved={next => { setSaved(next); onSaved(next); }} notify={notify} />
      <div className="settings-section-heading"><h3>{copy.mediaGeneration}</h3>
      <SettingsHint label={copy.mediaCredentials}>{managed ? copy.managedMedia : modelCopy.localMediaHelp}</SettingsHint>
      </div>
      <div className="settings-provider-list">
        {providerRows.filter(row => !managed || row.id === "platform").map(row => {
          const open = expanded === row.id;
          const isDefault = managed ? row.id === "platform" : defaults.includes(row.id);
          return <section className="settings-provider" key={row.id} data-provider={row.id}>
            <button type="button" className="settings-provider-row" aria-expanded={open} aria-controls={`${panelId}-${row.id}`}
              onClick={() => { if (row.id === "platform") setPlatformVisited(true); setExpanded(open ? undefined : row.id); }}>
              <span className="settings-provider-name">{row.name}</span>
              <span className="settings-provider-status" data-default={isDefault}>{isDefault ? copy.defaultService : ready[row.id] ? copy.configured : copy.unconfigured}</span>
              <span className="settings-provider-action">{copy.configure}<ChevronRight size={14} /></span>
            </button>
            <div id={`${panelId}-${row.id}`} className="settings-provider-panel" hidden={!open}>
              {MOCK_PROVIDER_ENABLED && row.id === "mock" && <div className="settings-inline-action">
                <button type="button" className="settings-text-action" disabled={provider === "mock"} onClick={() => setProvider("mock")}>{locale === "en" ? (provider === "mock" ? "Local simulation enabled" : "Use local simulation") : (provider === "mock" ? "已使用本地模拟" : "使用本地模拟")}</button>
                <SettingsHint label={locale === "en" ? "About local simulation" : "本地模拟说明"}>{locale === "en" ? "Uses no credits. Local simulation tests task flows and interactions with fixed sample assets, not prompt-based results." : "不消耗积分。模拟模式用于验证任务与交互，输出固定测试素材，并不按提示词生成。"}</SettingsHint>
              </div>}
              {row.id === "platform" && platformVisited && <PlatformPanel projectId={project.id} embedded onClose={() => setExpanded(undefined)} onOpenCredits={onOpenCredits ? () => onOpenCredits("topup") : undefined} onAccount={account => setPlatformReady(Boolean(account.authenticated))} />}
              {row.id === "fal" && <>
                <CredentialField label="fal Key" hint={modelCopy.falHelp(falSchnellLabel)}>
                  <input type="password" autoComplete="off" placeholder={saved?.hasFalKey ? modelCopy.savedKey : modelCopy.falKeyPlaceholder} value={key} onChange={event => setKey(event.target.value)} />
                </CredentialField>{realMode}
              </>}
              {row.id === "xai" && <>
                <CredentialField label="xAI API Key" hint={modelCopy.xaiHelp}>
                  <input type="password" autoComplete="off" placeholder={saved?.hasXaiKey ? modelCopy.savedKey : modelCopy.xaiKeyPlaceholder} value={xaiKey} onChange={event => setXaiKey(event.target.value)} />
                </CredentialField>{realMode}
              </>}
              {row.id === "byteplus" && <>
                <CredentialField label={modelCopy.bytePlusCredentialPath} hint={modelCopy.bytePlusHelp}>
                  <input value={bytePlusCredentialPath} placeholder={saved?.hasBytePlusCredential ? modelCopy.savedBytePlusCredential : "/path/to/byteplus-credentials.json"} onChange={event => setBytePlusCredentialPath(event.target.value)} />
                </CredentialField>{realMode}
                <details className="settings-portrait"><summary>{modelCopy.imageRegistration}</summary><PortraitAssetsSettings project={project} ready={ready.byteplus} notify={notify} /></details>
              </>}
              {row.id === "local_cli" && <div className="settings-inline-action">
                <button type="button" className="settings-text-action" onClick={() => chooseModel("image", CODEX_IMAGE_MODEL)}>{modelCopy.setDefaultImageModel}</button>
                <SettingsHint label={modelCopy.codexImageHintLabel}>{modelCopy.codexImageHelp}</SettingsHint>
                <button type="button" className="settings-text-action" onClick={() => chooseModel("image", ANTIGRAVITY_IMAGE_MODEL)}>{modelCopy.setAntigravityDefaultImageModel}</button>
              </div>}
            </div>
          </section>;
        })}
      </div>
      {!managed && <div className="settings-models">
        <ModelSelect kind="image" value={imageModel} providers={providers} onChange={value => chooseModel("image", value)} />
        <ModelSelect kind="audio" value={audioModel} providers={providers} onChange={value => chooseModel("audio", value)} />
        <ModelSelect kind="video" value={videoModel} providers={providers} onChange={value => chooseModel("video", value)} />
      </div>}
      </section>
      </div>
        {!managed && page === "models" && <footer className="settings-footer"><button className="primary" disabled={saving}>{saving ? copy.saving : copy.save}</button></footer>}
      </div>
      </div>
    </form>
  </Modal>;
}
