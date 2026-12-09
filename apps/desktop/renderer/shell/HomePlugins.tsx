import { ArrowUpRight, Bot, Box, Plug } from "lucide-react";
import { AGENT_SOURCE_OPTIONS } from "../../../../packages/shared/ipc/agent-source-options";
import { useDesktopCopy } from "../shared-ui/desktop-language";

/** The home "plugins" page: model setup, the agents OpenKino drives, and outside-agent connection. */
export function HomePlugins({ onSettings, onExternalAgent }: {
  onSettings?: () => void;
  onExternalAgent: () => void;
}) {
  const desktop = useDesktopCopy();
  const copy = desktop.shell;
  return <section className="home-page home-plugins" aria-label={desktop.shell.navPlugins}>
    {onSettings && <div className="home-plugin-banner">
      <Box size={24} aria-hidden="true" />
      <div><strong>{copy.modelSetup}</strong><p>{copy.modelSetupHint}</p></div>
      <button type="button" onClick={onSettings}>{copy.goSettings}<ArrowUpRight size={16} aria-hidden="true" /></button>
    </div>}
    <h2>{copy.pluginsAgents}</h2>
    <div className="home-plugin-grid">
      {AGENT_SOURCE_OPTIONS.map(option => <div key={option.source} className="home-plugin-card">
        <span className="home-plugin-icon"><Bot size={22} aria-hidden="true" /></span>
        <div><strong>{desktop.agentSources[option.source]}</strong><small>{option.badge}</small></div>
      </div>)}
      <button type="button" className="home-plugin-card" onClick={onExternalAgent}>
        <span className="home-plugin-icon"><Plug size={22} aria-hidden="true" /></span>
        <div><strong>{desktop.connectMoreAgents}</strong><small>{desktop.agentConnectionHint}</small></div>
        <span className="home-plugin-action" aria-hidden="true">{copy.pluginConnect}</span>
      </button>
    </div>
  </section>;
}
