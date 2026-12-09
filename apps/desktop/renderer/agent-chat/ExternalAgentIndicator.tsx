import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import { connectedExternalAgents, externalAgentBrand, externalAgentConnectionLabel, externalAgentIdleMinutes, type ExternalAgentBinding, type ExternalAgentConnections } from "../../../../packages/shared/ipc/external-agent";
import { homeSourceIconPaths } from "../home/home-source-icons";
// Lobe Icons (MIT), @lobehub/icons-static-svg 1.101.0. 商标归所有者。
import antigravityIcon from "../../../../assets/brand/antigravity-color.svg";
import "../canvas/external-agent.css";

/** Subscribe first and ignore an initial read overtaken by a native push. */
export function useExternalAgentConnectionStatus() {
  const [status, setStatus] = useState<ExternalAgentConnections>();
  useEffect(() => {
    let active = true, pushed = false;
    const unsubscribe = window.studio?.onExternalAgentConnections?.(value => {
      pushed = true;
      if (active) setStatus(value);
    });
    void window.studio?.externalAgentStatus?.().then(value => {
      if (active && !pushed) setStatus(value);
    }).catch(() => {});
    return () => { active = false; unsubscribe?.(); };
  }, []);
  return status;
}

export function useExternalAgentConnections() { return connectedExternalAgents(useExternalAgentConnectionStatus()); }

/** Re-render on a slow clock so idle state appears without any new push. */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(timer); }, [intervalMs]);
  return now;
}

export function AgentBrandIcon({ binding }: { binding: ExternalAgentBinding }) {
  const now = useNow();
  const brand = externalAgentBrand(binding.clientName);
  const label = externalAgentConnectionLabel(binding, now);
  return <span className="connected-agent-icon" data-brand={brand} data-idle={externalAgentIdleMinutes(binding, now) !== undefined || undefined} title={label} aria-label={label}>
    <AgentBrandGlyph brand={brand} />
    <i className="connected-agent-dot" aria-hidden="true" />
  </span>;
}

/** The bare brand mark; colour comes from the enclosing [data-brand]. */
export function AgentBrandGlyph({ brand }: { brand: ReturnType<typeof externalAgentBrand> }) {
  return brand === "generic" ? <Bot size={16} />
    : brand === "antigravity" ? <img src={antigravityIcon} alt="" />
    : <svg viewBox="0 0 24 24" aria-hidden="true"><path d={(homeSourceIconPaths as Record<string, string>)[brand]} /></svg>;
}

/** One icon per connected Agent brand; several connections of one brand share it,
 * represented by an active one when there is one. */
export function distinctAgentBrands(bindings: ExternalAgentBinding[], now = Date.now()): ExternalAgentBinding[] {
  const seen = new Set<string>();
  const activeFirst = [...bindings].sort((a, b) => Number(externalAgentIdleMinutes(a, now) !== undefined) - Number(externalAgentIdleMinutes(b, now) !== undefined));
  return activeFirst.filter(binding => {
    const brand = externalAgentBrand(binding.clientName);
    return !seen.has(brand) && !!seen.add(brand);
  });
}
