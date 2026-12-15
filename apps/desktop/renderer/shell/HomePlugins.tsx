import { useEffect, useState } from "react";
import { ArrowUpRight, Box, Plug } from "lucide-react";
import { AGENT_SOURCE_OPTIONS } from "../../../../packages/shared/ipc/agent-source-options";
import {
  CONNECTORS,
  UPCOMING_CREATIVE_SERVICES,
  type ConnectorId,
  type ConnectorStatus,
} from "../../../../packages/shared/ipc/connectors";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import { AgentSourceIcon } from "../agent-chat/AgentModelMenu";
import { CREATIVE_SERVICE_ICONS } from "../settings/ConnectorSettings";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";

/** The home "plugins" page: model setup, the agents OpenKino drives, and creative services. */
export function HomePlugins({ onSettings, onExternalAgent }: { onSettings?: () => void; onExternalAgent: () => void }) {
  const desktop = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const copy = desktop.shell;
  const { connectors: serviceCopy } = desktopHostSettingsCopy(locale);
  const [connectors, setConnectors] = useState<ConnectorStatus[]>();
  const [connectorError, setConnectorError] = useState<string>();

  useEffect(() => {
    window.studio.connectors.list().then(setConnectors, error => setConnectorError(String(error)));
    return window.studio.connectors.onChange(setConnectors);
  }, []);

  const runConnector = (action: Promise<void>) => {
    setConnectorError(undefined);
    action.catch(error => setConnectorError(String((error as Error)?.message ?? error)));
  };

  const serviceRows: ConnectorStatus[] =
    connectors ??
    CONNECTORS.map(item => ({
      id: item.id,
      name: item.name,
      homepage: item.homepage,
      state: "disconnected",
    }));

  return (
    <section className="home-page home-plugins" aria-label={desktop.shell.navPlugins}>
      {onSettings && (
        <div className="home-plugin-banner">
          <Box size={24} aria-hidden="true" />
          <div>
            <strong>{copy.modelSetup}</strong>
            <p>{copy.modelSetupHint}</p>
          </div>
          <button type="button" onClick={onSettings}>
            {copy.goSettings}
            <ArrowUpRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <h2>{copy.pluginsAgents}</h2>
      <div className="home-plugin-grid">
        {AGENT_SOURCE_OPTIONS.map(option => (
          <div key={option.source} className="home-plugin-card">
            <span className="home-plugin-icon" aria-hidden="true">
              <AgentSourceIcon source={option.source} size={24} />
            </span>
            <div>
              <strong>{desktop.agentSources[option.source]}</strong>
              <small>{option.badge}</small>
            </div>
          </div>
        ))}
        <button type="button" className="home-plugin-card" onClick={onExternalAgent}>
          <span className="home-plugin-icon">
            <Plug size={22} aria-hidden="true" />
          </span>
          <div>
            <strong>{desktop.connectMoreAgents}</strong>
            <small>{desktop.agentConnectionHint}</small>
          </div>
          <span className="home-plugin-action" aria-hidden="true">
            {copy.pluginConnect}
          </span>
        </button>
      </div>
      <h2>{serviceCopy.title}</h2>
      <div className="home-plugin-grid" data-testid="home-plugins-creative-services">
        {serviceRows.map(item => {
          const id = item.id as ConnectorId;
          const icon = CREATIVE_SERVICE_ICONS[id];
          const status = connectors ? serviceCopy[item.state] : serviceCopy.reading;
          const actionLabel =
            item.state === "connected"
              ? serviceCopy.disconnect
              : item.state === "connecting"
                ? serviceCopy.cancel
                : item.state === "expired"
                  ? serviceCopy.reconnect
                  : serviceCopy.connect;
          const quiet = item.state === "connected" || item.state === "connecting";
          return (
            <div
              key={id}
              className="home-plugin-card"
              data-testid={`home-plugin-service-${id}`}
              data-state={item.state}
            >
              <span className="home-plugin-icon" aria-hidden="true">
                {icon ? <img className="home-plugin-service-icon" src={icon} alt="" /> : <Plug size={22} />}
              </span>
              <div>
                <strong>{item.name}</strong>
                <small data-state={item.state}>{status}</small>
              </div>
              <button
                type="button"
                className="home-plugin-action"
                data-quiet={quiet ? "" : undefined}
                onClick={() => {
                  if (item.state === "connected") runConnector(window.studio.connectors.disconnect(id));
                  else if (item.state === "connecting") runConnector(window.studio.connectors.cancel(id));
                  else runConnector(window.studio.connectors.connect(id));
                }}
              >
                {actionLabel}
              </button>
            </div>
          );
        })}
        {UPCOMING_CREATIVE_SERVICES.map(service => {
          const icon = CREATIVE_SERVICE_ICONS[service.id];
          return (
            <div
              key={service.id}
              className="home-plugin-card home-plugin-card-upcoming"
              data-testid={`home-plugin-service-${service.id}`}
              data-state="coming-soon"
            >
              <span className="home-plugin-icon" aria-hidden="true">
                {icon ? <img className="home-plugin-service-icon" src={icon} alt="" /> : <Plug size={22} />}
              </span>
              <div>
                <strong>{service.name}</strong>
                <small>{serviceCopy.comingSoon}</small>
              </div>
              <span className="home-plugin-badge">{serviceCopy.comingSoon}</span>
            </div>
          );
        })}
      </div>
      {connectors
        ?.filter(item => item.error)
        .map(item => (
          <p key={item.id} className="home-plugin-error" role="alert">
            {item.name}: {item.error}
          </p>
        ))}
      {connectorError && (
        <p className="home-plugin-error" role="alert">
          {connectorError}
        </p>
      )}
    </section>
  );
}
