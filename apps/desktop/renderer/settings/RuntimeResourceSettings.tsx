import { Download, Globe, RefreshCw } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { SettingsHint } from "../canvas/SettingsHint";
import { DownloadControl, SettingsRow } from "../canvas/SettingsRow";
import { AgentSourceIcon } from "../agent-chat/AgentModelMenu";
import type { BuiltInAgentId } from "../../../../packages/shared/ipc/agent-usage";
import type { RuntimeResourceCommand, RuntimeResourceStatus } from "../../../../packages/shared/ipc/runtime-resources";
import { AgentQuotaRows, useAgentUsage } from "./AgentUsagePanel";

const agentRuntimes = new Set(["claude", "codex", "antigravity"]);
const hiddenLegacyModels = new Set(["upscale", "denoise"]);
const runtimeIcons = { ytdlp: Globe };
/** The built-in Agents carry the marks the Agent picker shows for them. */
const agentMarks = { claude: "claude-local", codex: "codex-local", antigravity: "antigravity-local" } as const;

/** `agents` lists the built-in Agent runtimes (Settings › Agent); without it, the other optional components (Local resources). */
export function RuntimeResourceSettings({ agents = false }: { agents?: boolean }) {
  const copy = useDesktopCopy().localResourceSettings;
  const zh = (useDesktopLanguage()?.locale ?? "en") === "zh-CN";
  const [resources, setResources] = useState<RuntimeResourceStatus[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const usage = useAgentUsage(agents);

  useEffect(() => {
    let active = true, timer: ReturnType<typeof setTimeout>;
    async function read() {
      let delay = 1200;
      try {
        const result = await window.studio.runtimeResource({ action: "status" });
        if (active) {
          setResources(result);
          setError(undefined);
          if (result.some(item => item.state === "downloading" || item.state === "verifying")) {
            delay = 250;
          }
        }
      }
      catch (error) { if (active) setError(error instanceof Error ? error.message : String(error)); }
      if (active) timer = setTimeout(() => { void read(); }, delay);
    }
    void read(); return () => { active = false; clearTimeout(timer); };
  }, []);
  async function command(input: RuntimeResourceCommand) {
    setBusy(true); setError(undefined);
    try { setResources(await window.studio.runtimeResource(input)); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  const title = agents ? copy.agentRuntimeTitle : copy.runtimeTitle;
  const visibleResources = resources.filter(resource => !hiddenLegacyModels.has(resource.id) && agentRuntimes.has(resource.id) === agents);
  const signedInStandaloneProviders = agents && visibleResources.length === 0
    ? Array.from(usage.byId.values()).filter(p => p.authenticated && p.windows.length > 0)
    : [];
  const hasAnyQuota = agents && Array.from(usage.byId.values()).some(p => p.authenticated && p.windows.length > 0);

  // On platforms without bundled built-in Agent downloads (e.g. Windows), hide the empty section unless a global CLI is signed in.
  if (agents && resources.length > 0 && visibleResources.length === 0 && signedInStandaloneProviders.length === 0) {
    return null;
  }

  return <section className={`settings-provider settings-compact${agents ? " agent-runtimes" : ""}`} aria-label={title}>
    <div className="settings-section-heading settings-section-heading--split">
      <div className="settings-section-heading-left">
        <h3>{title}</h3>
        <SettingsHint label={copy.runtimeHintLabel}>{agents ? copy.agentRuntimeHint : copy.runtimeHint}</SettingsHint>
      </div>
      {agents && (hasAnyQuota || usage.loading) && (
        <button
          type="button"
          className="agent-usage-refresh"
          data-testid="agent-usage-refresh"
          disabled={usage.loading}
          aria-label={zh ? "刷新配额" : "Refresh quota"}
          title={zh ? "刷新配额" : "Refresh quota"}
          onClick={() => void usage.refresh(true)}
        >
          <RefreshCw size={12} className={usage.loading ? "spin" : undefined} aria-hidden="true" />
          <span>{zh ? "刷新配额" : "Refresh quota"}</span>
        </button>
      )}
    </div>
    {visibleResources.map(resource => {
      const label = copy.runtimeLabel(resource.id, resource.label);
      const downloadSize = `${(resource.totalBytes / 1e6).toFixed(1)} MB`;
      const installedSize = `${(resource.installedBytes / 1e6).toFixed(1)} MB`;
      const providerQuota = agents && agentRuntimes.has(resource.id) ? usage.byId.get(resource.id as BuiltInAgentId) : undefined;
      const hasQuota = Boolean(providerQuota?.authenticated && providerQuota.windows.length > 0);
      const row = <><SettingsRow icon={runtimeIcons[resource.id as keyof typeof runtimeIcons] ?? Download}
        mark={resource.id in agentMarks ? <AgentSourceIcon source={agentMarks[resource.id as keyof typeof agentMarks]} /> : undefined} name={label}
        meta={resource.state === "cancelled" ? copy.cancelled : undefined}
        hint={copy.runtimeSizes(downloadSize, installedSize, resource.license)}>
        <DownloadControl label={label} state={resource.state} downloadedBytes={resource.downloadedBytes} totalBytes={resource.totalBytes} busy={busy}
          onDownload={() => { void command({ action: "download", id: resource.id }); }} onCancel={() => { void command({ action: "cancel", id: resource.id }); }} />
      </SettingsRow>{hasQuota && <AgentQuotaRows provider={providerQuota} />}{resource.error && <p role="alert" className="settings-row-error">{resource.error}</p>}</>;
      return agents
        ? <div key={resource.id} className={`agent-runtime-item${hasQuota ? " has-quota" : ""}`}>{row}</div>
        : <Fragment key={resource.id}>{row}</Fragment>;
    })}
    {signedInStandaloneProviders.map(provider => (
      <div key={provider.id} className="agent-runtime-item has-quota">
        <SettingsRow
          mark={<AgentSourceIcon source={agentMarks[provider.id]} />}
          name={copy.runtimeLabel(provider.id, provider.label)}
          hint={zh ? "本机 CLI 已授权" : "Signed in via local CLI"}
        />
        <AgentQuotaRows provider={provider} />
      </div>
    ))}
    {error && <p role="alert" className="settings-row-error">{error}</p>}
  </section>;
}
