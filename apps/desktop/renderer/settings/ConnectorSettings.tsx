import { useEffect, useState } from "react";
import type { ConnectorId, ConnectorStatus } from "../../../../packages/shared/ipc/connectors";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import { SettingsHint } from "../canvas/SettingsHint";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import "../canvas/external-agent.css";

const icons: Record<string, string> = {};

/** Remote MCP creative services, in Settings and in the Agent connection dialog. */
export function ConnectorSettings() {
  const { connectors: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  const [list, setList] = useState<ConnectorStatus[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    window.studio.connectors.list().then(setList, e => setError(String(e)));
    return window.studio.connectors.onChange(setList);
  }, []);
  if (list && list.length === 0 && !error) return null;
  const run = (action: Promise<void>) => { setError(undefined); action.catch(e => setError(String(e?.message ?? e))); };
  return <section className="external-agent-setup connector-settings" aria-label={copy.title} data-testid="connector-settings">
    <div className="external-agent-setup-heading"><h3>{copy.title} <SettingsHint label={copy.hintLabel}>{copy.hint}</SettingsHint></h3></div>
    <div className="external-agent-clients" role="status">{(list ?? []).map(item => {
      const id = item.id as ConnectorId;
      const status = item.state === "connecting" ? `${copy.connecting} · ${copy.cancelHint}` : copy[item.state];
      return <div className="connector-tile" key={id}>
        <button type="button" className="external-agent-client" data-state={item.state} data-testid={`connector-tile-${id}`}
          aria-label={`${item.name} · ${status}`} disabled={item.state === "connected"}
          onClick={event => {
            if (item.state === "connecting") { if (event.detail < 2) run(window.studio.connectors.cancel(id)); }
            else run(window.studio.connectors.connect(id));
          }}>
          {icons[id] ? <img src={icons[id]} alt="" /> : null}
          <span><strong>{item.name}</strong><small data-testid={`connector-state-${id}`} data-state={item.state}>{list ? status : copy.reading}</small></span>
        </button>
        {item.state === "connected" && <button type="button" className="connector-disconnect" data-testid={`connector-disconnect-${id}`}
          onClick={() => run(window.studio.connectors.disconnect(id))}>{copy.disconnect}</button>}
      </div>;
    })}</div>
    {list?.filter(item => item.error).map(item => <div key={item.id} className="external-agent-client-notes"><strong>{item.name}</strong><p role="alert">{item.error}</p></div>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
