import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, CreditCard, ExternalLink, KeyRound, LoaderCircle, PlugZap, Trash2 } from "lucide-react";
import openkinoMark from "../../../../assets/brand/openkino-mark.svg";
import {
  BYOK_SERVICES,
  byokService,
  normalizeCustomBaseUrl,
  type AgentModelRoute,
  type ByokServiceDefinition,
  type ByokServiceId,
} from "../../../../packages/shared/ipc/byok";
import type { PlatformResult } from "../../../../packages/shared/ipc/platform";
import type { ProviderSettings } from "../../../../packages/shared/ipc/types";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import type { CreditsTab } from "./PlatformCreditsModal";
import { platformUiMessage } from "./PlatformPanel";

type TestState = { status: "idle" | "testing" | "ok" | "error"; message?: string };

const CAPABILITY_LABELS: Record<string, { en: string; zh: string }> = {
  chat: { en: "Agent chat", zh: "对话 Agent" },
  image: { en: "Image", zh: "生图" },
  video: { en: "Video", zh: "视频" },
  audio: { en: "Audio", zh: "音频" },
};

function ByokServiceCard({
  service,
  en,
  configured,
  keyHint,
  customBaseUrl,
  onSaveKey,
  onClearKey,
  onTest,
  onOpenExternal,
}: {
  service: ByokServiceDefinition;
  en: boolean;
  configured: boolean;
  keyHint?: string;
  customBaseUrl?: string;
  onSaveKey: (service: ByokServiceId, apiKey: string, baseUrl?: string) => Promise<void>;
  onClearKey: (service: ByokServiceId) => Promise<void>;
  onTest: (service: ByokServiceId, apiKey?: string, baseUrl?: string) => Promise<{ ok: boolean; models?: string[]; error?: string }>;
  onOpenExternal: (url: string) => void;
}) {
  const isCustom = service.id === "openai-compatible";
  const [expanded, setExpanded] = useState(isCustom && configured);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(customBaseUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: "idle" });
  const [error, setError] = useState<string>();

  const title = isCustom ? (en ? "Custom OpenAI-compatible gateway" : "自定义 OpenAI 兼容网关") : service.label;
  const capabilities = service.capabilities.map(cap => (en ? CAPABILITY_LABELS[cap].en : CAPABILITY_LABELS[cap].zh)).join(" · ");

  const handleSave = async () => {
    const trimmedKey = apiKey.trim();
    const normalizedUrl = isCustom ? normalizeCustomBaseUrl(baseUrl) : undefined;
    if (isCustom && !normalizedUrl) {
      setError(en ? "Enter a valid base URL (e.g. https://api.example.com/v1 or http://127.0.0.1:11434/v1)." : "请先填写有效的接口地址（如 https://api.example.com/v1 或 http://127.0.0.1:11434/v1）。");
      return;
    }
    if (!trimmedKey && !configured) {
      setError(en ? "Enter an API key first." : "请先填入 API Key。");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await onSaveKey(service.id, trimmedKey, normalizedUrl);
      if (normalizedUrl !== undefined) setBaseUrl(normalizedUrl);
      setApiKey("");
      setTestState({ status: "idle" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await onClearKey(service.id);
      setApiKey("");
      setTestState({ status: "idle" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setTestState({ status: "testing" });
    setError(undefined);
    try {
      const normalizedUrl = isCustom ? normalizeCustomBaseUrl(baseUrl) : undefined;
      const result = await onTest(service.id, apiKey.trim() || undefined, normalizedUrl || undefined);
      if (result.ok) {
        const count = result.models?.length ?? 0;
        setTestState({
          status: "ok",
          message: count > 0
            ? (en ? `Connected · ${count} models available` : `连通成功 · 可用 ${count} 个模型`)
            : (en ? "Connected" : "连通成功"),
        });
      } else {
        setTestState({ status: "error", message: result.error || (en ? "Connection failed" : "连接失败") });
      }
    } catch (cause) {
      setTestState({ status: "error", message: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  return (
    <div className="settings-byok-item" data-service={service.id} data-configured={configured || undefined}>
      <button
        type="button"
        className="settings-byok-row"
        aria-expanded={expanded}
        onClick={() => setExpanded(prev => !prev)}
      >
        <span className="settings-row-icon" aria-hidden="true"><KeyRound size={15} /></span>
        <span className="settings-byok-row-main">
          <span className="settings-byok-row-title">
            <strong>{title}</strong>
            <span className="settings-byok-caps">{capabilities}</span>
          </span>
          <span className="settings-byok-row-sub">
            {configured
              ? (en ? `Saved (${keyHint ?? "••••"})` : `已保存（${keyHint ?? "••••"}）`)
              : (en ? "Not configured" : "未配置")}
          </span>
        </span>
        <span className="settings-byok-row-right">
          {configured && <span className="settings-diag-badge" data-status="ok">{en ? "Ready" : "已配置"}</span>}
          {expanded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
        </span>
      </button>

      {expanded && (
        <div className="settings-byok-body">
          {isCustom && (
            <label className="settings-byok-field">
              <span>{en ? "Base URL" : "接口地址 (Base URL)"}</span>
              <input
                type="url"
                autoComplete="off"
                placeholder="https://api.example.com/v1 or http://127.0.0.1:11434/v1"
                value={baseUrl}
                onChange={event => setBaseUrl(event.target.value)}
              />
            </label>
          )}
          <label className="settings-byok-field">
            <span>{en ? "API Key" : "API Key"}</span>
            <input
              type="password"
              autoComplete="off"
              placeholder={configured ? (en ? `Saved (${keyHint ?? "••••"}) — paste to replace` : `已加密保存（${keyHint ?? "••••"}），粘贴可替换`) : (en ? "Paste your API key" : "粘贴你的 API Key")}
              value={apiKey}
              onChange={event => setApiKey(event.target.value)}
            />
          </label>
          {(service.noteEn || service.noteZh) && (
            <p className="settings-byok-note">{en ? service.noteEn : service.noteZh}</p>
          )}
          <div className="settings-byok-actions">
            <button
              type="button"
              className="settings-service-primary"
              disabled={busy || (!apiKey.trim() && !(isCustom && baseUrl.trim() && configured))}
              onClick={() => { void handleSave(); }}
            >
              {busy ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
              <span>{en ? "Save key" : "保存密钥"}</span>
            </button>
            <button
              type="button"
              className="settings-card-action"
              disabled={busy || testState.status === "testing" || (!configured && !apiKey.trim())}
              onClick={() => { void handleTest(); }}
            >
              {testState.status === "testing" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <PlugZap size={13} aria-hidden="true" />}
              <span>{en ? "Test connection" : "测试连通"}</span>
            </button>
            {service.getKeyUrl && (
              <button
                type="button"
                className="settings-card-action"
                onClick={() => onOpenExternal(service.getKeyUrl!)}
              >
                <span>{en ? "Get API key" : "获取 Key"}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </button>
            )}
            {configured && (
              <button
                type="button"
                className="settings-card-action settings-byok-clear"
                disabled={busy}
                onClick={() => { void handleClear(); }}
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>{en ? "Remove" : "清除"}</span>
              </button>
            )}
          </div>
          {testState.status === "ok" && <p className="settings-byok-status" data-status="ok" role="status">{testState.message}</p>}
          {testState.status === "error" && <p className="settings-row-error" role="alert">{testState.message}</p>}
          {error && <p className="settings-row-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}

export function ByokSettingsPanel({
  saved,
  onSaved,
  onOpenCredits,
  notify,
}: {
  saved?: ProviderSettings;
  onSaved: (next: ProviderSettings) => void;
  onOpenCredits?: (tab?: CreditsTab) => void;
  notify: (message: string) => void;
}) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const en = locale === "en";
  const [showCustom, setShowCustom] = useState(Boolean(saved?.byokConfigured?.["openai-compatible"] || saved?.byokCustomBaseUrl));
  const [routeBusy, setRouteBusy] = useState(false);
  const [account, setAccount] = useState<PlatformResult>();
  const [deviceLogin, setDeviceLogin] = useState<PlatformResult["deviceLogin"]>();
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string>();
  const requestSeq = useRef(0);

  const loadAccount = async () => {
    const seq = ++requestSeq.current;
    try {
      const next = await window.studio.platformCommand({ action: "account" });
      if (seq !== requestSeq.current) return;
      setAccount(next);
      setDeviceLogin(next.authenticated ? undefined : next.deviceLogin);
    } catch {
      /* Account status stays optional if offline */
    }
  };

  useEffect(() => {
    void loadAccount();
    const off = window.studio.onPlatformAccountChanged?.(() => void loadAccount());
    return () => off?.();
  }, []);

  useEffect(() => {
    if (!deviceLogin) return;
    let active = true;
    let polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void window.studio
        .platformAuth({ action: "google-poll" })
        .then(async (result) => {
          if (!active) return;
          if (result.authenticated) {
            setDeviceLogin(undefined);
            notify(en ? "Signed in to OpenKino." : "已授权登录 OpenKino 账号。");
            await loadAccount();
          } else if (result.deviceLogin) {
            setDeviceLogin(result.deviceLogin);
          }
        })
        .catch((error) => {
          if (active) {
            setDeviceLogin(undefined);
            setAuthError(platformUiMessage(error, locale));
          }
        })
        .finally(() => {
          polling = false;
        });
    }, deviceLogin.intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [deviceLogin?.userCode, deviceLogin?.intervalMs]);

  const startOAuth = async () => {
    setAuthBusy(true);
    setAuthError(undefined);
    try {
      const result = await window.studio.platformAuth({ action: "google-start" });
      if (result.deviceLogin) setDeviceLogin(result.deviceLogin);
    } catch (error) {
      setAuthError(platformUiMessage(error, locale));
    } finally {
      setAuthBusy(false);
    }
  };

  // OpenKino uses OAuth account authorization — exclude it from manual API key cards.
  const externalByokServices = BYOK_SERVICES.filter(s => s.featured && s.id !== "openkino");
  const customService = BYOK_SERVICES.find(s => s.id === "openai-compatible")!;
  const openkinoMeta = byokService("openkino");
  const totalOpenkinoModels =
    openkinoMeta.defaultChatModels.length +
    (openkinoMeta.defaultImageModels?.length ?? 0) +
    (openkinoMeta.defaultVideoModels?.length ?? 0) +
    (openkinoMeta.defaultAudioModels?.length ?? 0);

  const isConfigured = (id: ByokServiceId) =>
    Boolean(saved?.byokConfigured?.[id] || (id === "fal" && saved?.hasFalKey));

  const saveKey = async (service: ByokServiceId, apiKey: string, baseUrl?: string) => {
    const payload: Parameters<typeof window.studio.saveSettings>[0] = {
      ...(apiKey ? { byokKeys: { [service]: apiKey } } : {}),
      ...(baseUrl !== undefined ? { byokCustomBaseUrl: baseUrl } : {}),
    };
    const next = await window.studio.saveSettings(payload);
    onSaved(next);
    notify(en ? "API key saved securely in OS keychain." : "API Key 已加密保存至系统安全存储。");
  };

  const clearKey = async (service: ByokServiceId) => {
    const next = await window.studio.saveSettings({ byokKeys: { [service]: null } });
    onSaved(next);
    notify(en ? "API key removed." : "已清除该 API Key。");
  };

  const testConnection = (service: ByokServiceId, apiKey?: string, baseUrl?: string) =>
    window.studio.testByokConnection({ service, apiKey, baseUrl });

  const openExternal = (url: string) => {
    void window.studio.openAgentLink(url).catch(() => {});
  };

  const activeRoute: AgentModelRoute =
    saved?.agentModelRoute === "openkino" ? "platform" : (saved?.agentModelRoute ?? "platform");

  const changeRoute = async (route: AgentModelRoute) => {
    if (route === activeRoute || routeBusy) return;
    setRouteBusy(true);
    try {
      const next = await window.studio.saveSettings({ agentModelRoute: route });
      onSaved(next);
      notify(en ? "Built-in Agent model source updated." : "内置导演 Agent 模型来源已更新。");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRouteBusy(false);
    }
  };

  const routeChoices: { id: AgentModelRoute; label: string; enabled: boolean }[] = [
    { id: "platform", label: en ? "OpenKino OAuth" : "OpenKino 账号", enabled: true },
    { id: "fal", label: "fal.ai", enabled: isConfigured("fal") },
    { id: "openrouter", label: "OpenRouter", enabled: isConfigured("openrouter") },
    { id: "openai-compatible", label: en ? "Custom" : "自定义网关", enabled: isConfigured("openai-compatible") },
  ];

  return (
    <div className="settings-byok" data-testid="settings-models-byok">
      {/* 1. OpenKino OAuth Card — zero API keys needed */}
      <div className="settings-byok-heading">
        <h3>{en ? "OpenKino Account (OAuth)" : "OpenKino 云端（OAuth 授权）"}</h3>
        <p>
          {en
            ? `Sign in once with Google OAuth to access all ${totalOpenkinoModels} flagship chat, image, video, and audio models — no API key required.`
            : `通过 Google OAuth 授权登录即可免 Key 直连全部 ${totalOpenkinoModels} 款对话与音视频模型，无需手动配置密钥。`}
        </p>
      </div>

      <div className="settings-card settings-oauth-card" data-testid="settings-openkino-oauth">
        <div className="settings-row settings-service-row">
          <span className="settings-service-icon" aria-hidden="true">
            <img src={openkinoMark} alt="" />
          </span>
          <div className="settings-row-main">
            <span className="settings-row-name">
              <span>OpenKino</span>
              {account?.authenticated && (
                <span className="settings-diag-badge" data-status="ok">
                  {en ? "Authorized" : "已授权"}
                </span>
              )}
            </span>
            <span className="settings-row-desc">
              {account?.authenticated
                ? (en
                    ? `Signed in as ${account.email ?? "OpenKino user"} · ${totalOpenkinoModels} models ready`
                    : `已授权账号 ${account.email ?? ""} · 全部 ${totalOpenkinoModels} 款模型免 Key 就绪`)
                : (en
                    ? `OAuth sign-in · ${totalOpenkinoModels} flagship LLMs, image & video models`
                    : `OAuth 一键授权 · 免 Key 使用 ${totalOpenkinoModels} 款对话 / 生图 / 视频模型`)}
            </span>
          </div>
          <div className="settings-row-control">
            {account?.authenticated ? (
              onOpenCredits && (
                <button
                  type="button"
                  className="settings-card-action"
                  onClick={() => onOpenCredits("topup")}
                >
                  <CreditCard size={13} aria-hidden="true" />
                  <span>{en ? "Credits & rates" : "积分与费率"}</span>
                </button>
              )
            ) : deviceLogin ? (
              <button
                type="button"
                className="settings-card-action"
                onClick={() =>
                  void window.studio.platformAuth({ action: "google-cancel" }).then(() => setDeviceLogin(undefined))
                }
              >
                {en ? "Cancel" : "取消"}
              </button>
            ) : (
              <button
                type="button"
                className="settings-service-primary"
                disabled={authBusy}
                onClick={() => void startOAuth()}
              >
                {authBusy
                  ? (en ? "Authorizing…" : "正在授权…")
                  : (en ? "Sign in with Google" : "Google 授权登录")}
              </button>
            )}
          </div>
        </div>

        {deviceLogin && (
          <div className="settings-oauth-device">
            <span className="settings-oauth-code">{deviceLogin.userCode}</span>
            <span className="settings-row-desc">
              {en
                ? "Confirm this code in the opened browser window to finish OAuth authorization."
                : "请在打开的浏览器中核对设备码并完成 Google OAuth 授权。"}
            </span>
            <button
              type="button"
              className="settings-card-action"
              onClick={() => void window.studio.copyText(deviceLogin.verificationUrl)}
            >
              {en ? "Copy link" : "复制链接"}
            </button>
          </div>
        )}
        {authError && <p className="settings-row-error" role="alert">{authError}</p>}
      </div>

      {/* 2. External BYOK Providers */}
      <div className="settings-byok-heading">
        <h3>{en ? "Bring Your Own Keys (BYOK)" : "自带第三方密钥 (BYOK)"}</h3>
        <p>
          {en
            ? "Optional. Keys are sealed with OS keychain encryption on your device and sent directly to the provider."
            : "可选配置。密钥经系统钥匙串加密保存在本机，直接发往对应服务商，绝不写入项目文件。"}
        </p>
      </div>

      <div className="settings-card settings-byok-card">
        {externalByokServices.map(service => (
          <ByokServiceCard
            key={service.id}
            service={service}
            en={en}
            configured={isConfigured(service.id)}
            keyHint={saved?.byokKeyHints?.[service.id]}
            onSaveKey={saveKey}
            onClearKey={clearKey}
            onTest={testConnection}
            onOpenExternal={openExternal}
          />
        ))}
      </div>

      <div className="settings-byok-custom-wrap">
        <button
          type="button"
          className="settings-byok-disclosure"
          aria-expanded={showCustom}
          onClick={() => setShowCustom(prev => !prev)}
        >
          {showCustom ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          <span>{en ? "Custom OpenAI-compatible gateway (Ollama / NewAPI / self-hosted)" : "自定义 OpenAI 兼容网关（Ollama / NewAPI / 自建中转）"}</span>
        </button>
        {showCustom && (
          <div className="settings-card settings-byok-card">
            <ByokServiceCard
              service={customService}
              en={en}
              configured={isConfigured(customService.id)}
              keyHint={saved?.byokKeyHints?.[customService.id]}
              customBaseUrl={saved?.byokCustomBaseUrl}
              onSaveKey={saveKey}
              onClearKey={clearKey}
              onTest={testConnection}
              onOpenExternal={openExternal}
            />
          </div>
        )}
      </div>

      {/* 3. Built-in Agent Route — segmented pills instead of native select */}
      <div className="settings-card settings-byok-route-card">
        <div className="settings-row settings-byok-route-row">
          <div className="settings-row-main">
            <span className="settings-row-name">{en ? "Built-in Agent model source" : "内置导演 Agent 模型来源"}</span>
            <span className="settings-row-desc">
              {en
                ? "Default uses your authorized OpenKino account, or switch directly to a configured BYOK key."
                : "默认使用已授权的 OpenKino 账号，也可一键切换到已配置的第三方 BYOK 密钥。"}
            </span>
          </div>
          <div
            className="settings-segmented"
            role="radiogroup"
            aria-label={en ? "Built-in Agent model source" : "内置导演 Agent 模型来源"}
            data-testid="settings-agent-route-segmented"
          >
            {routeChoices.map(choice => (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={activeRoute === choice.id}
                data-active={activeRoute === choice.id || undefined}
                disabled={routeBusy || !choice.enabled}
                title={!choice.enabled ? (en ? "Configure this key above first" : "请先在上方配置该服务密钥") : undefined}
                onClick={() => { void changeRoute(choice.id); }}
              >
                {choice.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
