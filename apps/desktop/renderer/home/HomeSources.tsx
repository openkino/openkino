import { useDesktopCopy } from "../shared-ui/desktop-language";
export function HomeSources({
  magpieIcon,
  onExternalAgent,
}: {
  magpieIcon?: string | null;
  onExternalAgent: () => void;
}) {
  const copy = useDesktopCopy();
  return (
    <section className="home-model-sources" aria-label={copy.supportedAgents}>
      <div className="home-source-icons">
        {magpieIcon && (
          <span
            className="home-source"
            data-source="magpie"
            title={copy.magpieInstalled}
          >
            <img src={magpieIcon} alt="Magpie" />
          </span>
        )}
      </div>
      <button
        className="home-connect"
        onClick={onExternalAgent}
        title={copy.agentConnectionHint}
      >
        {copy.connectMoreAgents}
      </button>
    </section>
  );
}
