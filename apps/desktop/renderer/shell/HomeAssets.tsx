import { useEffect, useRef, useState } from "react";
import { AudioLines } from "lucide-react";
import type { HistoryItem, HistoryQuery } from "../../../../packages/shared/domain/history";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useDesktopCopy } from "../shared-ui/desktop-language";

type Kind = NonNullable<HistoryQuery["kind"]>;
const kinds = ["all", "image", "video", "audio"] as const satisfies readonly Kind[];

/** The home "assets" page: every project's generation results, newest first, grouped by day. */
export function HomeAssets({ projectId, onOpen }: { projectId: string; onOpen: (id: string) => Promise<unknown> }) {
  const desktop = useDesktopCopy(),
    copy = desktop.shell;
  const [kind, setKind] = useState<(typeof kinds)[number]>("all");
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [failure, setFailure] = useState("");
  // Only the latest request may write: switching filters while a page is loading drops the older answer.
  const request = useRef(0);
  const load = async (after?: string) => {
    const ticket = ++request.current;
    setState("loading");
    try {
      const page = await window.studio.queryHistory({
        scope: "all",
        projectId,
        kind,
        limit: 60,
        ...(after ? { cursor: after } : {}),
      });
      if (ticket !== request.current) return;
      setItems(previous => [...(after ? previous : []), ...page.items.filter(item => item.asset)]);
      setCursor(page.nextCursor);
      setState("ready");
    } catch (error) {
      if (ticket !== request.current) return;
      setFailure(String(error));
      setState("failed");
    }
  };
  useEffect(() => {
    setItems([]);
    setCursor(undefined);
    void load();
  }, [kind, projectId]);
  const days = new Map<string, HistoryItem[]>();
  for (const item of items) {
    const day = new Date(item.createdAt).toLocaleDateString(undefined, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  const label = { all: copy.kindAll, image: copy.kindImage, video: copy.kindVideo, audio: copy.kindAudio };
  return (
    <section className="home-page home-assets" aria-label={copy.assetsHistory}>
      <header className="home-page-header">
        <div className="home-asset-tabs">
          <h1>{copy.assetsHistory}</h1>
        </div>
        <div className="home-filter">
          {kinds.map(each => (
            <button key={each} type="button" aria-pressed={kind === each} onClick={() => setKind(each)}>
              {label[each]}
            </button>
          ))}
        </div>
      </header>
      {[...days].map(([day, group]) => (
        <div key={day} className="home-asset-day">
          <h2>{day}</h2>
          <div className="home-asset-grid">
            {group.map(item => (
              <button
                key={item.id}
                type="button"
                className="home-asset"
                data-kind={item.kind}
                title={`${item.prompt}\n${item.sourceProjectName}`}
                aria-label={`${copy.openSource}: ${item.sourceProjectName}`}
                onClick={() => void onOpen(item.sourceProjectId)}
              >
                {item.kind === "image" && <img src={resolveMediaUrl(item.asset!.url)} alt="" loading="lazy" />}
                {item.kind === "video" && <video src={resolveMediaUrl(item.asset!.url)} muted preload="metadata" />}
                {item.kind === "audio" && (
                  <span className="home-asset-audio">
                    <AudioLines size={28} />
                  </span>
                )}
                <span className="home-asset-caption">{item.prompt || item.asset!.name}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {state === "loading" && (
        <p role="status" className="home-page-note">
          {copy.assetsLoading}
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="home-page-note">
          {copy.assetsFailed}: {failure}{" "}
          <button type="button" onClick={() => void load(cursor)}>
            {desktop.retry}
          </button>
        </p>
      )}
      {state === "ready" && !items.length && <p className="home-page-note">{copy.assetsEmpty}</p>}
      {state === "ready" && cursor && (
        <button type="button" className="home-load-more" onClick={() => void load(cursor)}>
          {copy.loadMore}
        </button>
      )}
    </section>
  );
}
