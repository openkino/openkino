import { useEffect, useState } from 'react';
import { ArrowUpRight, Box, Plug } from 'lucide-react';
import { AGENT_SOURCE_OPTIONS } from '../../../../packages/shared/ipc/agent-source-options';
import {
  CLOUD_CONNECTORS,
  CONNECTORS,
  UPCOMING_CREATIVE_SERVICES,
  isCloudConnectorId,
  type CloudConnectorId,
  type ConnectorStatus,
  type UnifiedConnectorId,
} from '../../../../packages/shared/ipc/connectors';
import { desktopHostSettingsCopy } from '../../../../packages/shared/i18n/desktop-host-settings-copy';
import { AgentSourceIcon } from '../agent-chat/AgentModelMenu';
import { ConnectorIcon } from '../settings/ConnectorSettings';
import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';

/** The home "plugins" page: model setup, the agents OpenKino drives, and unified connectors. */
export function HomePlugins({ onSettings, onExternalAgent }: { onSettings?: () => void; onExternalAgent: () => void }) {
  const desktop = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const copy = desktop.shell;
  const { connectors: serviceCopy } = desktopHostSettingsCopy(locale);
  const [connectors, setConnectors] = useState<ConnectorStatus[]>();
  const [connectorError, setConnectorError] = useState<string>();

  useEffect(() => {
    window.studio.connectors.list().then(setConnectors, error => setConnectorError(String(error)));
    return window.studio.connectors.onChange(setConnectors);
  }, []);

  const runConnector = (action: Promise<unknown>) => {
    setConnectorError(undefined);
    action.then(
      () => void window.studio.connectors.list().then(setConnectors, error => setConnectorError(String(error))),
      error => setConnectorError(String((error as Error)?.message ?? error)),
    );
  };

  const serviceRows: ConnectorStatus[] = connectors ?? [
    ...CLOUD_CONNECTORS.map(item => ({
      id: item.id,
      name: item.name,
      homepage: item.homepage,
      kind: 'cloud_oauth' as const,
      state: 'disconnected' as const,
    })),
    ...CONNECTORS.map(item => ({
      id: item.id,
      name: item.name,
      homepage: item.homepage,
      kind: 'remote_mcp' as const,
      state: 'disconnected' as const,
    })),
  ];

  return (
    <section className='home-page home-plugins' aria-label={desktop.shell.navPlugins}>
      {onSettings && (
        <div className='home-plugin-banner'>
          <Box size={24} aria-hidden='true' />
          <div>
            <strong>{copy.modelSetup}</strong>
            <p>{copy.modelSetupHint}</p>
          </div>
          <button type='button' onClick={onSettings}>
            {copy.goSettings}
            <ArrowUpRight size={16} aria-hidden='true' />
          </button>
        </div>
      )}
      <h2>{copy.pluginsAgents}</h2>
      <div className='home-plugin-grid'>
        {AGENT_SOURCE_OPTIONS.map(option => (
          <div key={option.source} className='home-plugin-card'>
            <span className='home-plugin-icon' aria-hidden='true'>
              <AgentSourceIcon source={option.source} size={24} />
            </span>
            <div>
              <strong>{desktop.agentSources[option.source]}</strong>
              <small>{option.badge}</small>
            </div>
          </div>
        ))}
        <button type='button' className='home-plugin-card' onClick={onExternalAgent}>
          <span className='home-plugin-icon'>
            <Plug size={22} aria-hidden='true' />
          </span>
          <div>
            <strong>{desktop.connectMoreAgents}</strong>
            <small>{desktop.agentConnectionHint}</small>
          </div>
          <span className='home-plugin-action' aria-hidden='true'>
            {copy.pluginConnect}
          </span>
        </button>
      </div>
      <h2>{serviceCopy.title}</h2>
      <div className='home-plugin-grid' data-testid='home-plugins-creative-services'>
        {serviceRows.map(item => {
          const id = item.id as UnifiedConnectorId;
          const isCloud = item.kind === 'cloud_oauth' || isCloudConnectorId(id);
          const primaryAccount = item.accounts?.[0];
          const status = item.requiresSignIn
            ? serviceCopy.signInRequired
            : connectors
              ? item.state === 'connected' && primaryAccount?.email
                ? primaryAccount.email
                : serviceCopy[item.state]
              : serviceCopy.reading;
          const actionLabel =
            item.state === 'connected'
              ? serviceCopy.disconnect
              : item.state === 'connecting'
                ? serviceCopy.cancel
                : item.state === 'expired'
                  ? serviceCopy.reconnect
                  : serviceCopy.connect;
          const quiet = item.state === 'connected' || item.state === 'connecting';
          return (
            <div
              key={id}
              className='home-plugin-card'
              data-testid={`home-plugin-service-${id}`}
              data-state={item.state}
            >
              <span className='home-plugin-icon' aria-hidden='true'>
                <ConnectorIcon id={id} size={22} />
              </span>
              <div>
                <strong>{item.name}</strong>
                <small data-state={item.state}>{status}</small>
              </div>
              {isCloud && item.state === 'connected' && (
                <button
                  type='button'
                  className='home-plugin-action'
                  disabled={Boolean(item.picking || item.pickerConfigured === false)}
                  onClick={() =>
                    runConnector(window.studio.connectors.pickFiles(id as CloudConnectorId, primaryAccount?.id))
                  }
                >
                  {serviceCopy.pickFiles}
                </button>
              )}
              <button
                type='button'
                className='home-plugin-action'
                data-quiet={quiet ? '' : undefined}
                disabled={
                  (item.state === 'disconnected' || item.state === 'expired') &&
                  Boolean(item.requiresSignIn || item.configured === false)
                }
                onClick={() => {
                  if (item.state === 'connected')
                    runConnector(window.studio.connectors.disconnect(id, primaryAccount?.id));
                  else if (item.state === 'connecting') runConnector(window.studio.connectors.cancel(id));
                  else runConnector(window.studio.connectors.connect(id));
                }}
              >
                {actionLabel}
              </button>
            </div>
          );
        })}
        {UPCOMING_CREATIVE_SERVICES.map(service => (
          <div
            key={service.id}
            className='home-plugin-card home-plugin-card-upcoming'
            data-testid={`home-plugin-service-${service.id}`}
            data-state='coming-soon'
          >
            <span className='home-plugin-icon' aria-hidden='true'>
              <ConnectorIcon id={service.id} size={22} />
            </span>
            <div>
              <strong>{service.name}</strong>
              <small>{serviceCopy.comingSoon}</small>
            </div>
            <span className='home-plugin-badge'>{serviceCopy.comingSoon}</span>
          </div>
        ))}
      </div>
      {connectors
        ?.filter(item => item.error)
        .map(item => (
          <p key={item.id} className='home-plugin-error' role='alert'>
            {item.name}: {item.error}
          </p>
        ))}
      {connectorError && (
        <p className='home-plugin-error' role='alert'>
          {connectorError}
        </p>
      )}
    </section>
  );
}
