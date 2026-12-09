import { useEffect, useRef, useState } from "react";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import type { NativeAPI } from "../../../../packages/shared/ipc/types";

/** The project trash: a collapsible list in the canvas project menu, or the full home "trash" view when `page` is set. */
export function DeletedProjects({ onRefresh, page = false }: { onRefresh: () => void; page?: boolean }) {
  const text = useDesktopCopy().deletedProjects;
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [deleted, setDeleted] = useState<
      Awaited<ReturnType<NativeAPI["listDeletedProjects"]>>
    >([]),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const perform = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (error) {
      setNotice(String(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const read = () =>
    perform(async () => setDeleted(await window.studio.listDeletedProjects()));
  useEffect(() => { if (page) void read(); }, [page]);
  const body = (
    <>
      <p>{text.hint}</p>
      <button disabled={busy} onClick={() => void read()}>
        {text.refresh}
      </button>
      {notice && <p role="alert">{text.failed(notice)}</p>}
      {busy ? (
        <p role="status">{text.working}</p>
      ) : (
        !deleted.length && <p>{text.empty}</p>
      )}
      {deleted.map((entry) => (
        <div className="deleted-project-row" key={entry.id}>
          <span>{entry.name}</span>
          <time dateTime={entry.deletedAt}>
            {new Date(entry.deletedAt).toLocaleDateString(locale)}
          </time>
          <button
            disabled={busy}
            aria-label={text.restoreProject(entry.name)}
            onClick={() =>
              void perform(async () => {
                await window.studio.restoreProject(entry.id);
                setDeleted((rows) => rows.filter((row) => row.id !== entry.id));
                onRefresh();
              })
            }
          >
            {text.restore}
          </button>
        </div>
      ))}
    </>
  );
  if (page) return <section className="deleted-projects deleted-projects-page">{body}</section>;
  return (
    <details
      className="deleted-projects"
      onToggle={(event) => {
        if (event.currentTarget.open) void read();
      }}
    >
      <summary>{text.heading}</summary>
      {body}
    </details>
  );
}
