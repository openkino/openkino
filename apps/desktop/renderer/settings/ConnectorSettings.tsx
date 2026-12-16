import { useEffect, useState } from "react";
import {
  UPCOMING_CREATIVE_SERVICES,
  isCloudConnectorId,
  type CloudConnectorId,
  type ConnectorStatus,
  type UnifiedConnectorId,
} from "../../../../packages/shared/ipc/connectors";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import tapnowIcon from "../../../../assets/brand/tapnow.png";
import libtvIcon from "../../../../assets/brand/libtv.png";
import higgsfieldIcon from "../../../../assets/brand/higgsfield.png";
import oiioiiIcon from "../../../../assets/brand/oiioii.png";
import jimengIcon from "../../../../assets/brand/jimeng.png";
import { SettingsHint } from "../canvas/SettingsHint";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import "../canvas/external-agent.css";

export const CREATIVE_SERVICE_ICONS: Record<string, string> = {
  tapnow: tapnowIcon,
  libtv: libtvIcon,
  higgsfield: higgsfieldIcon,
  oiioii: oiioiiIcon,
  jimeng: jimengIcon,
};

export function GoogleDriveIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8.6 3.5h6.8l6.1 10.6h-6.8L8.6 3.5Z" fill="#FBBC04" />
      <path d="M2.5 14.1 8.6 3.5l3.4 5.9-6.1 10.6-3.4-5.9Z" fill="#0F9D58" />
      <path d="M5.9 20h12.2l3.4-5.9H9.3L5.9 20Z" fill="#4285F4" />
    </svg>
  );
}

export function ConnectorIcon({ id, size = 26 }: { id: string; size?: number }) {
  if (id === "google-drive") return <GoogleDriveIcon size={size} />;
  const src = CREATIVE_SERVICE_ICONS[id];
  return src ? <img src={src} alt="" style={{ width: size, height: size }} /> : null;
}

/** Unified Connectors panel: Cloud OAuth connectors (Google Drive) + Remote MCP creative services (TapNow). */
export function ConnectorSettings({ standalone = false }: { standalone?: boolean } = {}) {
  const { connectors: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  const [list, setList] = useState<ConnectorStatus[]>();
  const [error, setError] = useState<string>();
  const [pickingId, setPickingId] = useState<string>();

  useEffect(() => {
    window.studio.connectors.list().then(setList, e => setError(String(e)));
    return window.studio.connectors.onChange(setList);
  }, []);

  const refresh = () => {
    void window.studio.connectors.list().then(setList, e => setError(String(e)));
  };

  const run = (action: Promise<unknown>) => {
    setError(undefined);
    action.then(refresh, e => setError(String((e as Error)?.message ?? e)));
  };

  const runPickFiles = (id: CloudConnectorId, accountId?: string) => {
    setError(undefined);
    setPickingId(accountId ? `${id}:${accountId}` : id);
    window.studio.connectors
      .pickFiles(id, accountId)
      .then(refresh, e => setError(String((e as Error)?.message ?? e)))
      .finally(() => setPickingId(undefined));
  };

  const renderStandaloneRow = (item: ConnectorStatus) => {
    const id = item.id as UnifiedConnectorId;
    const isCloud = item.kind === "cloud_oauth" || isCloudConnectorId(id);
    const accounts = item.accounts ?? [];
    const primaryAccount = accounts[0];
    const isPicking = Boolean(item.picking || pickingId?.startsWith(id));
    const connectDisabled = Boolean(item.requiresSignIn || item.configured === false);
    const pickerDisabled = Boolean(isPicking || item.pickerConfigured === false);

    const status = item.requiresSignIn
      ? copy.signInRequired
      : item.configured === false
        ? copy.notConfigured
        : item.state === "connecting"
          ? `${copy.connecting} · ${copy.cancelHint}`
          : isPicking
            ? copy.pickingFiles
            : list
              ? copy[item.state]
              : copy.reading;

    const primaryAction = item.state === "disconnected" || item.state === "expired";
    const connectLabel =
      item.state === "expired" ? copy.reconnect : id === "google-drive" ? copy.connectGoogleDrive : copy.connect;
    const actionLabel =
      item.state === "connected" ? copy.disconnect : item.state === "connecting" ? copy.cancel : connectLabel;

    return (
      <div
        className="settings-service-group"
        key={id}
        data-state={item.state}
        data-connector-kind={item.kind ?? "remote_mcp"}
      >
        <div className="settings-row settings-service-row" data-state={item.state} data-testid={`connector-tile-${id}`}>
          <span className="settings-service-icon" aria-hidden="true">
            <ConnectorIcon id={id} size={26} />
          </span>
          <div className="settings-row-main">
            <span className="settings-row-name">{item.name}</span>
            <span
              className="settings-row-desc settings-service-status"
              data-testid={`connector-state-${id}`}
              data-state={item.state}
            >
              {status}
              {isCloud && accounts.length === 1 && primaryAccount?.email ? ` · ${primaryAccount.email}` : ""}
              {isCloud && (item.pickedFileCount ?? 0) > 0 ? ` · ${copy.pickedCount(item.pickedFileCount!)}` : ""}
            </span>
            {id === "google-drive" && (
              <span
                className="settings-row-desc settings-connector-scope-note"
                data-testid="connector-scope-note-google-drive"
              >
                {copy.googleDriveScopeNote}
              </span>
            )}
          </div>
          <div className="settings-row-control settings-connector-controls">
            {item.state === "connected" && (
              <span className="settings-diag-badge" data-status="ok">
                {copy.connected}
              </span>
            )}
            {isCloud && item.state === "connected" && (
              <button
                type="button"
                className="settings-service-primary"
                disabled={pickerDisabled}
                title={item.pickerConfigured === false ? copy.pickerNotConfigured : undefined}
                data-testid={`connector-pick-${id}`}
                onClick={() => runPickFiles(id as CloudConnectorId, primaryAccount?.id)}
              >
                {isPicking ? copy.pickingFiles : copy.pickFiles}
              </button>
            )}
            {(!isCloud || accounts.length <= 1) && (
              <button
                type="button"
                className={primaryAction ? "settings-service-primary" : "settings-card-action"}
                disabled={primaryAction && connectDisabled}
                data-testid={item.state === "connected" ? `connector-disconnect-${id}` : `connector-action-${id}`}
                onClick={() => {
                  if (item.state === "connected") run(window.studio.connectors.disconnect(id, primaryAccount?.id));
                  else if (item.state === "connecting") run(window.studio.connectors.cancel(id));
                  else run(window.studio.connectors.connect(id));
                }}
              >
                {actionLabel}
              </button>
            )}
          </div>
        </div>
        {isCloud && accounts.length > 1 && (
          <div className="settings-connector-accounts" data-testid={`connector-accounts-${id}`}>
            {accounts.map(account => (
              <div className="settings-connector-account-row" key={account.id}>
                <span className="settings-connector-account-email">
                  {account.email || account.displayName || account.id}
                </span>
                <div className="settings-connector-controls">
                  <button
                    type="button"
                    className="settings-card-action"
                    disabled={pickerDisabled}
                    onClick={() => runPickFiles(id as CloudConnectorId, account.id)}
                  >
                    {copy.pickFiles}
                  </button>
                  <button
                    type="button"
                    className="settings-card-action"
                    data-testid={`connector-disconnect-${id}-${account.id}`}
                    onClick={() => run(window.studio.connectors.disconnect(id, account.id))}
                  >
                    {copy.disconnect}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  if (standalone) {
    return (
      <section className="settings-services" aria-label={copy.title} data-testid="connector-settings">
        <p className="connector-settings-lead">{copy.hint}</p>
        <div className="settings-card settings-services-card" role="status">
          {(list ?? []).map(renderStandaloneRow)}
          {UPCOMING_CREATIVE_SERVICES.map(item => (
            <div
              className="settings-row settings-service-row settings-service-row-upcoming"
              key={item.id}
              data-state="coming-soon"
              data-testid={`connector-tile-${item.id}`}
            >
              <span className="settings-service-icon" aria-hidden="true">
                <ConnectorIcon id={item.id} size={26} />
              </span>
              <div className="settings-row-main">
                <span className="settings-row-name">{item.name}</span>
                <span className="settings-row-desc" data-testid={`connector-state-${item.id}`} data-state="coming-soon">
                  {copy.comingSoon}
                </span>
              </div>
              <div className="settings-row-control">
                <span className="settings-service-pill">{copy.comingSoon}</span>
              </div>
            </div>
          ))}
        </div>
        {list
          ?.filter(item => item.error)
          .map(item => (
            <p key={item.id} className="settings-row-error" role="alert">
              {item.name}: {item.error}
            </p>
          ))}
        {error && (
          <p className="settings-row-error" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section
      className="external-agent-setup connector-settings"
      aria-label={copy.title}
      data-testid="connector-settings"
    >
      <div className="external-agent-setup-heading">
        <h3>
          {copy.title} <SettingsHint label={copy.hintLabel}>{copy.hint}</SettingsHint>
        </h3>
      </div>
      <div className="external-agent-clients" role="status">
        {(list ?? []).map(item => {
          const id = item.id as UnifiedConnectorId;
          const isCloud = item.kind === "cloud_oauth" || isCloudConnectorId(id);
          const primaryAccount = item.accounts?.[0];
          const status = item.requiresSignIn
            ? copy.signInRequired
            : item.state === "connecting"
              ? `${copy.connecting} · ${copy.cancelHint}`
              : primaryAccount?.email && item.state === "connected"
                ? `${copy.connected} · ${primaryAccount.email}`
                : copy[item.state];
          return (
            <div className="connector-tile" key={id}>
              <button
                type="button"
                className="external-agent-client"
                data-state={item.state}
                data-testid={`connector-tile-${id}`}
                aria-label={`${item.name} · ${status}`}
                disabled={item.state === "connected" || Boolean(item.requiresSignIn || item.configured === false)}
                onClick={event => {
                  if (item.state === "connecting") {
                    if (event.detail < 2) run(window.studio.connectors.cancel(id));
                  } else {
                    run(window.studio.connectors.connect(id));
                  }
                }}
              >
                <ConnectorIcon id={id} size={22} />
                <span>
                  <strong>{item.name}</strong>
                  <small data-testid={`connector-state-${id}`} data-state={item.state}>
                    {list ? status : copy.reading}
                  </small>
                </span>
              </button>
              {isCloud && item.state === "connected" && (
                <button
                  type="button"
                  className="connector-disconnect"
                  data-testid={`connector-pick-${id}`}
                  disabled={Boolean(item.picking || item.pickerConfigured === false)}
                  onClick={() => runPickFiles(id as CloudConnectorId, primaryAccount?.id)}
                >
                  {copy.pickFiles}
                </button>
              )}
              {item.state === "connected" && (
                <button
                  type="button"
                  className="connector-disconnect"
                  data-testid={`connector-disconnect-${id}`}
                  onClick={() => run(window.studio.connectors.disconnect(id, primaryAccount?.id))}
                >
                  {copy.disconnect}
                </button>
              )}
            </div>
          );
        })}
        {UPCOMING_CREATIVE_SERVICES.map(item => (
          <div className="connector-tile" key={item.id}>
            <button
              type="button"
              className="external-agent-client"
              data-state="coming-soon"
              data-testid={`connector-tile-${item.id}`}
              aria-label={`${item.name} · ${copy.comingSoon}`}
              disabled
            >
              <ConnectorIcon id={item.id} size={22} />
              <span>
                <strong>{item.name}</strong>
                <small data-testid={`connector-state-${item.id}`} data-state="coming-soon">
                  {copy.comingSoon}
                </small>
              </span>
            </button>
          </div>
        ))}
      </div>
      {list
        ?.filter(item => item.error)
        .map(item => (
          <div key={item.id} className="external-agent-client-notes">
            <strong>{item.name}</strong>
            <p role="alert">{item.error}</p>
          </div>
        ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
