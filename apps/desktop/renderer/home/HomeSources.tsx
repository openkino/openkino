import { AgentSourceIcon } from "../agent-chat/AgentModelMenu";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";

const BUILTIN_HOME_AGENTS = [
  { id: "claude-local" as const, label: "Claude Code" },
  { id: "codex-local" as const, label: "Codex" },
  { id: "antigravity-local" as const, label: "Antigravity" },
] as const;

export function HomeSources({
  magpieIcon,
  onExternalAgent,
}: {
  magpieIcon?: string | null;
  onExternalAgent: () => void;
}) {
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const zh = locale === "zh-CN";
  return (
    <section className="home-model-sources" data-testid="home-supported-agents" aria-label={copy.supportedAgents}>
      <span className="home-sources-label">{zh ? "已支持" : "Supports"}</span>
      <div className="home-source-icons">
        {BUILTIN_HOME_AGENTS.map(agent => (
          <button
            key={agent.id}
            type="button"
            className="home-source-chip"
            data-agent={agent.id}
            title={
              zh
                ? `已内置支持 ${agent.label}，点击查看或连接更多 Agent`
                : `Built-in ${agent.label} support. Click to configure or connect more Agents.`
            }
            onClick={onExternalAgent}
          >
            <AgentSourceIcon source={agent.id} size={13} />
            <span>{agent.label}</span>
          </button>
        ))}
        {magpieIcon && (
          <button
            type="button"
            className="home-source-chip"
            data-source="magpie"
            title={copy.magpieInstalled}
            onClick={onExternalAgent}
          >
            <img src={magpieIcon} alt="" />
            <span>Magpie</span>
          </button>
        )}
      </div>
      <span className="home-sources-sep" aria-hidden="true">
        ·
      </span>
      <button
        type="button"
        className="home-connect"
        data-testid="home-connect-more-agents"
        onClick={onExternalAgent}
        title={copy.agentConnectionHint}
      >
        {zh ? "更多 Agent →" : "More Agents →"}
      </button>
    </section>
  );
}
