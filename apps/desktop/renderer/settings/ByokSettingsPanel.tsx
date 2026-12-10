import { useState } from "react";
import { Check, ChevronDown, ChevronRight, ExternalLink, KeyRound, LoaderCircle, PlugZap, Trash2 } from "lucide-react";
import {
  BYOK_SERVICES,
  normalizeCustomBaseUrl,
  type AgentModelRoute,
  type ByokServiceDefinition,
  type ByokServiceId,
} from "../../../../packages/shared/ipc/byok";
import type { ProviderSettings } from "../../../../packages/shared/ipc/types";
import { useDesktopLanguage } from "../shared-ui/desktop-language";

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
  const [expanded, setExpanded] = useState(isCustom || (service.featured && configured));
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
                onClick={() => onOpenExternal(service.getKeyUrl)}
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
  notify,
}: {
  saved?: ProviderSettings;
  onSaved: (next: ProviderSettings) => void;
  notify: (message: string) => void;
}) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const en = locale === "en";
  const [showCustom, setShowCustom] = useState(Boolean(saved?.byokConfigured?.["openai-compatible"] || saved?.byokCustomBaseUrl));
  const [routeBusy, setRouteBusy] = useState(false);

  const featuredServices = BYOK_SERVICES.filter(s => s.featured);
  const customService = BYOK_SERVICES.find(s => s.id === "openai-compatible")!;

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

  const activeRoute: AgentModelRoute = saved?.agentModelRoute ?? "platform";
  const changeRoute = async (route: AgentModelRoute) => {
    setRouteBusy(true);
    try {
      const next = await window.studio.saveSettings({ agentModelRoute: route });
      onSaved(next);
      notify(en ? "Built-in Agent model route updated." : "内置 Agent 模型路由已更新。");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRouteBusy(false);
    }
  };

  return (
    <section className="settings-byok" aria-label={en ? "Bring Your Own Keys (BYOK)" : "自带密钥 (BYOK)"}>
      <div className="settings-byok-heading">
        <div>
          <h3>{en ? "Bring Your Own Keys (BYOK)" : "自带密钥 (BYOK)"}</h3>
          <p>
            {en
              ? "Keys are sealed with OS keychain encryption and sent directly from your computer to the provider—never stored in project files."
              : "密钥经系统钥匙串加密保存在本机，直接由本机发往对应服务商，绝不写入项目文件或经由第三方中转。"}
          </p>
        </div>
      </div>

      <div className="settings-card settings-byok-card">
        {featuredServices.map(service => (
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

      <div className="settings-card settings-byok-route-card">
        <div className="settings-row settings-byok-route-row">
          <div className="settings-row-main">
            <span className="settings-row-name">{en ? "Built-in Agent model source" : "内置导演 Agent 模型来源"}</span>
            <span className="settings-row-desc">
              {en
                ? "Use OpenKino Cloud when signed in, or route the built-in Agent directly through your own key."
                : "默认优先使用已登录的 OpenKino Cloud；也可以直接指定用你自己的 Key 驱动内置 Agent。"}
            </span>
          </div>
          <div className="settings-row-control">
            <select
              aria-label={en ? "Built-in Agent model source" : "内置导演 Agent 模型来源"}
              disabled={routeBusy}
              value={activeRoute}
              onChange={event => { void changeRoute(event.target.value as AgentModelRoute); }}
            >
              <option value="platform">{en ? "OpenKino Cloud (auto)" : "OpenKino Cloud（自动回退）"}</option>
              <option value="openkino" disabled={!isConfigured("openkino")}>OpenKino API{!isConfigured("openkino") ? (en ? " (add key)" : "（未配置）") : ""}</option>
              <option value="fal" disabled={!isConfigured("fal")}>fal.ai{!isConfigured("fal") ? (en ? " (add key)" : "（未配置）") : ""}</option>
              <option value="openrouter" disabled={!isConfigured("openrouter")}>OpenRouter{!isConfigured("openrouter") ? (en ? " (add key)" : "（未配置）") : ""}</option>
              <option value="openai-compatible" disabled={!isConfigured("openai-compatible")}>{en ? "Custom gateway" : "自定义网关"}{!isConfigured("openai-compatible") ? (en ? " (add key)" : "（未配置）") : ""}</option>
            </select>
          </div>
        </div>
      </div>
    </section>
  );
}
