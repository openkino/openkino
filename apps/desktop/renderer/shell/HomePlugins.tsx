import { useEffect, useState } from "react";
import { ArrowUpRight, Box, Plug } from "lucide-react";
import { AGENT_SOURCE_OPTIONS } from "../../../../packages/shared/ipc/agent-source-options";
import { CONNECTORS, UPCOMING_CREATIVE_SERVICES, type ConnectorId, type ConnectorStatus } from "../../../../packages/shared/ipc/connectors";
import type { BlenderPluginStatus } from "../../../../packages/shared/ipc/types";
import blenderIcon from "../../../../assets/brand/blender.png";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import { AgentSourceIcon } from "../agent-chat/AgentModelMenu";
import { CREATIVE_SERVICE_ICONS } from "../settings/ConnectorSettings";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";

let cachedBlenderStatus: BlenderPluginStatus | undefined;

/** The home "plugins" page: model setup, the agents OpenKino drives, local apps, and creative services. */
export function HomePlugins({ onSettings, onExternalAgent }: {
  onSettings?: () => void;
  onExternalAgent: () => void;
}) {
  const desktop = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const copy = desktop.shell;
  const { connectors: serviceCopy } = desktopHostSettingsCopy(locale);
  const [connectors, setConnectors] = useState<ConnectorStatus[]>();
  const [connectorError, setConnectorError] = useState<string>();
  const [blender, setBlender] = useState<BlenderPluginStatus | undefined>(cachedBlenderStatus);
  const [blenderChecking, setBlenderChecking] = useState(!cachedBlenderStatus);
  const [blenderBusy, setBlenderBusy] = useState(false);
  const [blenderError, setBlenderError] = useState<string>();

  useEffect(() => {
    window.studio.connectors.list().then(setConnectors, error => setConnectorError(String(error)));
    return window.studio.connectors.onChange(setConnectors);
  }, []);

  const refreshBlender = () => {
    if (!window.studio.blender) return;
    setBlenderError(undefined);
    if (!cachedBlenderStatus) setBlenderChecking(true);
    window.studio.blender.status()
      .then(next => { cachedBlenderStatus = next; setBlender(next); }, error => setBlenderError(String((error as Error)?.message ?? error)))
      .finally(() => setBlenderChecking(false));
  };

  useEffect(() => {
    refreshBlender();
  }, []);

  const runConnector = (action: Promise<void>) => {
    setConnectorError(undefined);
    action.catch(error => setConnectorError(String((error as Error)?.message ?? error)));
  };

  const installBlender = () => {
    if (!window.studio.blender || blenderBusy) return;
    setBlenderError(undefined);
    setBlenderBusy(true);
    window.studio.blender.install()
      .then(next => { cachedBlenderStatus = next; setBlender(next); }, error => setBlenderError(String((error as Error)?.message ?? error)))
      .finally(() => setBlenderBusy(false));
  };

  const openBlender = () => {
    if (!window.studio.blender) return;
    setBlenderError(undefined);
    window.studio.blender.open()
      .catch(error => setBlenderError(String((error as Error)?.message ?? error)));
  };

  const downloadBlender = () => {
    if (!window.studio.blender) return;
    setBlenderError(undefined);
    window.studio.blender.download()
      .catch(error => setBlenderError(String((error as Error)?.message ?? error)));
  };

  const revealBlenderZip = () => {
    if (!window.studio.blender) return;
    setBlenderError(undefined);
    window.studio.blender.revealPackage()
      .catch(error => setBlenderError(String((error as Error)?.message ?? error)));
  };

  const blenderStatusText = blenderChecking && !blender ? copy.blenderChecking
    : !blender ? copy.blenderCheckFailed
    : blender.installed && blender.blenderVersion ? copy.blenderInstalled(blender.blenderVersion)
    : blender.supported && blender.blenderVersion ? copy.blenderReady(blender.blenderVersion)
    : blender.blenderVersion ? copy.blenderTooOld(blender.blenderVersion, blender.minVersion)
    : copy.blenderMissing(blender.minVersion);
  const blenderState = blender?.installed ? "connected" : blender?.supported ? "ready" : "disconnected";

  const serviceRows: ConnectorStatus[] = connectors ?? CONNECTORS.map(item => ({
    id: item.id,
    name: item.name,
    homepage: item.homepage,
    state: "disconnected",
  }));

  return <section className="home-page home-plugins" aria-label={desktop.shell.navPlugins}>
    {onSettings && <div className="home-plugin-banner">
      <Box size={24} aria-hidden="true" />
      <div><strong>{copy.modelSetup}</strong><p>{copy.modelSetupHint}</p></div>
      <button type="button" onClick={onSettings}>{copy.goSettings}<ArrowUpRight size={16} aria-hidden="true" /></button>
    </div>}
    <h2>{copy.pluginsAgents}</h2>
    <div className="home-plugin-grid">
      {AGENT_SOURCE_OPTIONS.map(option => <div key={option.source} className="home-plugin-card">
        <span className="home-plugin-icon" aria-hidden="true"><AgentSourceIcon source={option.source} size={24} /></span>
        <div><strong>{desktop.agentSources[option.source]}</strong><small>{option.badge}</small></div>
      </div>)}
      <button type="button" className="home-plugin-card" onClick={onExternalAgent}>
        <span className="home-plugin-icon"><Plug size={22} aria-hidden="true" /></span>
        <div><strong>{desktop.connectMoreAgents}</strong><small>{desktop.agentConnectionHint}</small></div>
        <span className="home-plugin-action" aria-hidden="true">{copy.pluginConnect}</span>
      </button>
    </div>
    {window.studio.blender && <>
      <h2>{copy.pluginsLocalApps}</h2>
      <div className="home-plugin-grid" data-testid="home-plugins-local-apps">
        <div className="home-plugin-card" data-testid="home-plugin-local-blender" data-state={blenderState}>
          <span className="home-plugin-icon home-plugin-icon-app" aria-hidden="true"><img className="home-plugin-app-icon" src={blenderIcon} alt="" /></span>
          <div><strong>Blender</strong><small data-state={blenderState}>{blenderStatusText}</small></div>
          <span className="home-plugin-actions">
            {blender?.supported && blender.installed && <>
              <button
                type="button"
                className="home-plugin-action"
                onClick={openBlender}
              >{copy.blenderOpen}</button>
              <button
                type="button"
                className="home-plugin-action"
                data-quiet=""
                disabled={blenderBusy}
                onClick={installBlender}
              >{blenderBusy ? copy.blenderInstalling : copy.blenderReinstall}</button>
            </>}
            {blender?.supported && !blender.installed && <>
              <button
                type="button"
                className="home-plugin-action"
                disabled={blenderBusy}
                onClick={installBlender}
              >{blenderBusy ? copy.blenderInstalling : copy.blenderInstall}</button>
              <button
                type="button"
                className="home-plugin-action"
                data-quiet=""
                onClick={revealBlenderZip}
              >{copy.blenderRevealPackage}</button>
            </>}
            {!blender && !blenderChecking && <>
              <button
                type="button"
                className="home-plugin-action"
                onClick={refreshBlender}
              >{copy.blenderRetry}</button>
              <button
                type="button"
                className="home-plugin-action"
                data-quiet=""
                onClick={revealBlenderZip}
              >{copy.blenderRevealPackage}</button>
            </>}
            {blender && !blender.supported && <>
              <button
                type="button"
                className="home-plugin-action"
                onClick={downloadBlender}
              >{copy.blenderDownload}</button>
              <button
                type="button"
                className="home-plugin-action"
                data-quiet=""
                onClick={revealBlenderZip}
              >{copy.blenderRevealPackage}</button>
            </>}
          </span>
        </div>
      </div>
      {blender?.installed && <p className="home-plugin-hint">
        {copy.blenderConnectTip}{" "}
        <button type="button" className="home-plugin-link" onClick={revealBlenderZip}>{copy.blenderShowZip}</button>
      </p>}
      {blenderError && <p className="home-plugin-error" role="alert">Blender: {blenderError}</p>}
    </>}
    <h2>{serviceCopy.title}</h2>
    <div className="home-plugin-grid" data-testid="home-plugins-creative-services">
      {serviceRows.map(item => {
        const id = item.id as ConnectorId;
        const icon = CREATIVE_SERVICE_ICONS[id];
        const status = connectors ? serviceCopy[item.state] : serviceCopy.reading;
        const actionLabel = item.state === "connected" ? serviceCopy.disconnect
          : item.state === "connecting" ? serviceCopy.cancel
          : item.state === "expired" ? serviceCopy.reconnect
          : serviceCopy.connect;
        const quiet = item.state === "connected" || item.state === "connecting";
        return <div key={id} className="home-plugin-card" data-testid={`home-plugin-service-${id}`} data-state={item.state}>
          <span className="home-plugin-icon" aria-hidden="true">
            {icon ? <img className="home-plugin-service-icon" src={icon} alt="" /> : <Plug size={22} />}
          </span>
          <div><strong>{item.name}</strong><small data-state={item.state}>{status}</small></div>
          <button
            type="button"
            className="home-plugin-action"
            data-quiet={quiet ? "" : undefined}
            onClick={() => {
              if (item.state === "connected") runConnector(window.studio.connectors.disconnect(id));
              else if (item.state === "connecting") runConnector(window.studio.connectors.cancel(id));
              else runConnector(window.studio.connectors.connect(id));
            }}
          >{actionLabel}</button>
        </div>;
      })}
      {UPCOMING_CREATIVE_SERVICES.map(service => {
        const icon = CREATIVE_SERVICE_ICONS[service.id];
        return <div key={service.id} className="home-plugin-card home-plugin-card-upcoming" data-testid={`home-plugin-service-${service.id}`} data-state="coming-soon">
          <span className="home-plugin-icon" aria-hidden="true">
            {icon ? <img className="home-plugin-service-icon" src={icon} alt="" /> : <Plug size={22} />}
          </span>
          <div><strong>{service.name}</strong><small>{serviceCopy.comingSoon}</small></div>
          <span className="home-plugin-badge">{serviceCopy.comingSoon}</span>
        </div>;
      })}
    </div>
    {connectors?.filter(item => item.error).map(item => <p key={item.id} className="home-plugin-error" role="alert">{item.name}: {item.error}</p>)}
    {connectorError && <p className="home-plugin-error" role="alert">{connectorError}</p>}
  </section>;
}
