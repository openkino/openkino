import { useEffect, useState } from "react";
import { UPCOMING_CREATIVE_SERVICES, type ConnectorId, type ConnectorStatus } from "../../../../packages/shared/ipc/connectors";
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

/** Remote MCP creative services, in Settings (standalone tab) and reused by Home Plugins. */
export function ConnectorSettings({ standalone = false }: { standalone?: boolean } = {}) {
  const { connectors: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  const [list, setList] = useState<ConnectorStatus[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    window.studio.connectors.list().then(setList, e => setError(String(e)));
    return window.studio.connectors.onChange(setList);
  }, []);
  const run = (action: Promise<void>) => { setError(undefined); action.catch(e => setError(String(e?.message ?? e))); };
  return <section className="external-agent-setup connector-settings" data-standalone={standalone || undefined} aria-label={copy.title} data-testid="connector-settings">
    {standalone
      ? <p className="connector-settings-lead">{copy.hint}</p>
      : <div className="external-agent-setup-heading"><h3>{copy.title} <SettingsHint label={copy.hintLabel}>{copy.hint}</SettingsHint></h3></div>}
    <div className="external-agent-clients" role="status">
      {(list ?? []).map(item => {
        const id = item.id as ConnectorId;
        const status = item.state === "connecting" ? `${copy.connecting} · ${copy.cancelHint}` : copy[item.state];
        return <div className="connector-tile" key={id}>
          <button type="button" className="external-agent-client" data-state={item.state} data-testid={`connector-tile-${id}`}
            aria-label={`${item.name} · ${status}`} disabled={item.state === "connected"}
            onClick={event => {
              if (item.state === "connecting") { if (event.detail < 2) run(window.studio.connectors.cancel(id)); }
              else run(window.studio.connectors.connect(id));
            }}>
            {CREATIVE_SERVICE_ICONS[id] ? <img src={CREATIVE_SERVICE_ICONS[id]} alt="" /> : null}
            <span><strong>{item.name}</strong><small data-testid={`connector-state-${id}`} data-state={item.state}>{list ? status : copy.reading}</small></span>
          </button>
          {item.state === "connected" && <button type="button" className="connector-disconnect" data-testid={`connector-disconnect-${id}`}
            onClick={() => run(window.studio.connectors.disconnect(id))}>{copy.disconnect}</button>}
        </div>;
      })}
      {UPCOMING_CREATIVE_SERVICES.map(item => <div className="connector-tile" key={item.id}>
        <button type="button" className="external-agent-client" data-state="coming-soon" data-testid={`connector-tile-${item.id}`}
          aria-label={`${item.name} · ${copy.comingSoon}`} disabled>
          {CREATIVE_SERVICE_ICONS[item.id] ? <img src={CREATIVE_SERVICE_ICONS[item.id]} alt="" /> : null}
          <span><strong>{item.name}</strong><small data-testid={`connector-state-${item.id}`} data-state="coming-soon">{copy.comingSoon}</small></span>
        </button>
      </div>)}
    </div>
    {list?.filter(item => item.error).map(item => <div key={item.id} className="external-agent-client-notes"><strong>{item.name}</strong><p role="alert">{item.error}</p></div>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
