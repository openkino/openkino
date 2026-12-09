import { Download, Globe } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { useDesktopCopy } from "../shared-ui/desktop-language";
import { SettingsHint } from "../canvas/SettingsHint";
import { DownloadControl, SettingsRow } from "../canvas/SettingsRow";
import { AgentSourceIcon } from "../agent-chat/AgentModelMenu";
import type { RuntimeResourceCommand, RuntimeResourceStatus } from "../../../../packages/shared/ipc/runtime-resources";

const agentRuntimes = new Set(["claude", "codex", "antigravity"]);
const hiddenLegacyModels = new Set(["upscale", "denoise"]);
const runtimeIcons = { ytdlp: Globe };
/** The built-in Agents carry the marks the Agent picker shows for them. */
const agentMarks = { claude: "claude-local", codex: "codex-local", antigravity: "antigravity-local" } as const;

/** `agents` lists the built-in Agent runtimes (Settings › Agent); without it, the other optional components (Local resources). */
export function RuntimeResourceSettings({ agents = false }: { agents?: boolean }) {
  const copy = useDesktopCopy().localResourceSettings;
  const [resources, setResources] = useState<RuntimeResourceStatus[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true, timer: ReturnType<typeof setTimeout>;
    async function read() {
      try { const result = await window.studio.runtimeResource({ action: "status" }); if (active) { setResources(result); setError(undefined); } }
      catch (error) { if (active) setError(error instanceof Error ? error.message : String(error)); }
      if (active) timer = setTimeout(() => { void read(); }, 1000);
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
  return <section className={`settings-provider settings-compact${agents ? " agent-runtimes" : ""}`} aria-label={title}>
    <div className="settings-section-heading"><h3>{title}</h3><SettingsHint label={copy.runtimeHintLabel}>{agents ? copy.agentRuntimeHint : copy.runtimeHint}</SettingsHint></div>
    {resources.filter(resource => !hiddenLegacyModels.has(resource.id) && agentRuntimes.has(resource.id) === agents).map(resource => {
      const label = copy.runtimeLabel(resource.id, resource.label);
      const downloadSize = `${(resource.totalBytes / 1e6).toFixed(1)} MB`;
      const installedSize = `${(resource.installedBytes / 1e6).toFixed(1)} MB`;
      return <Fragment key={resource.id}><SettingsRow icon={runtimeIcons[resource.id as keyof typeof runtimeIcons] ?? Download}
        mark={resource.id in agentMarks ? <AgentSourceIcon source={agentMarks[resource.id as keyof typeof agentMarks]} /> : undefined} name={label}
        meta={resource.state === "verifying" ? copy.verifying : resource.state === "cancelled" ? copy.cancelled : undefined}
        hint={copy.runtimeSizes(downloadSize, installedSize, resource.license)}>
        <DownloadControl label={label} state={resource.state} downloadedBytes={resource.downloadedBytes} totalBytes={resource.totalBytes} busy={busy}
          onDownload={() => { void command({ action: "download", id: resource.id }); }} onCancel={() => { void command({ action: "cancel", id: resource.id }); }} />
      </SettingsRow>{resource.error && <p role="alert" className="settings-row-error">{resource.error}</p>}</Fragment>;
    })}
    {error && <p role="alert" className="settings-row-error">{error}</p>}
  </section>;
}
