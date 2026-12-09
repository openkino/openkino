import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, Plus, Settings2 } from "lucide-react";
import { desktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import { desktopColors, desktopDisplayName, desktopLabel, type DesktopSnapshot } from "../../../../packages/shared/ipc/desktops";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import "../canvas/desktop-switcher.css";

const indicatorColor = (color: string) => color.toLowerCase() === "#edb36a" ? "#79b9a4" : color;

export function DesktopSwitcher({ mode }: { mode: "section" | "badge" }) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [snapshot, setSnapshot] = useState<DesktopSnapshot>();
  const [editingLocale, setEditingLocale] = useState<typeof locale>();
  const editing = editingLocale !== undefined;
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(desktopColors[0]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(() => {
    const request = ++sequence.current;
    void window.studio.desktopSnapshot?.().then(value => { if (sequence.current === request) setSnapshot(value); }).catch(() => setError(desktopMessage(locale, "desktop.switcher.readFailed")));
  }, [locale]);
  useEffect(() => {
    if (!window.studio.desktopSnapshot) return;
    refresh();
    const unsubscribe = window.studio.onDesktops?.(value => { sequence.current++; setSnapshot(value); });
    window.addEventListener("focus", refresh);
    return () => { sequence.current++; unsubscribe?.(); window.removeEventListener("focus", refresh); };
  }, [refresh]);
  const current = snapshot?.desktops.find(desktop => desktop.id === snapshot.currentId);
  const multipleOpen = (snapshot?.desktops.filter(desktop => desktop.windowId !== undefined).length ?? 0) >= 2;
  if (!current) return mode === "section" ? <p role="status">{error || desktopMessage(locale, "desktop.switcher.loading")}</p> : null;
  const currentLabel = desktopLabel(current, locale);
  const currentName = desktopDisplayName(current, locale);
  if (mode === "badge") return multipleOpen ? <span className="desktop-badge" style={{ "--desktop-color": indicatorColor(current.color) } as CSSProperties} title={desktopMessage(locale, "desktop.switcher.current", { name: currentLabel })}><i className="desktop-dot" aria-hidden="true" />{String(current.number).padStart(2, "0")}</span> : null;
  const perform = async (action: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await action(); setEditingLocale(undefined); refresh(); }
    catch (error) { setError(error instanceof Error ? error.message : desktopMessage(locale, "desktop.switcher.actionFailed")); }
    finally { setBusy(false); }
  };
  return <div className="desktop-switcher" style={{ "--desktop-color": indicatorColor(current.color) } as CSSProperties}>
    <div className="desktop-section" role="group" aria-label={desktopMessage(locale, "desktop.switcher.manage")}>
      <div className="desktop-popover-heading"><span>{desktopMessage(locale, "desktop.switcher.title")}</span><button disabled={busy} aria-label={desktopMessage(locale, "desktop.switcher.edit")} aria-expanded={editing} onClick={() => { setEditingLocale(editing ? undefined : locale); setName(currentName); setColor(current.color); }}><Settings2 size={15} /></button></div>
      {editing && <form className="desktop-edit" onSubmit={event => { event.preventDefault(); void perform(() => window.studio.updateDesktop!({ name: name === desktopDisplayName(current, editingLocale) ? current.name : name, color })); }}>
        <label>{desktopMessage(locale, "desktop.switcher.name")}<input autoFocus maxLength={40} value={name} onChange={event => setName(event.target.value)} /></label>
        <div className="desktop-colors" role="group" aria-label={desktopMessage(locale, "desktop.switcher.color")}>{desktopColors.map(value => <button key={value} type="button" aria-label={desktopMessage(locale, "desktop.switcher.colorValue", { color: value })} aria-pressed={color === value} style={{ background: value }} onClick={() => setColor(value)}>{color === value && <Check size={12} />}</button>)}</div>
        <button type="submit" disabled={busy || !name.trim()}>{desktopMessage(locale, "desktop.switcher.save")}</button>
      </form>}
      <div className="desktop-list">{snapshot!.desktops.map(desktop => <button className="desktop-row" key={desktop.id} disabled={busy} aria-current={desktop.id === current.id ? "true" : undefined} onClick={() => void perform(() => window.studio.openDesktop!({ desktopId: desktop.id }))}>
        <i className="desktop-dot" aria-hidden="true" style={{ background: indicatorColor(desktop.color) }} />
        <span title={`${desktopLabel(desktop, locale)} · ${desktop.projectName}`}><strong>{desktopLabel(desktop, locale)}</strong><small> · {desktop.projectName}</small></span>
        {desktop.id === current.id && <Check size={14} />}
      </button>)}</div>
      <div className="desktop-new">
        <button disabled={busy} title={desktopMessage(locale, "desktop.switcher.createHint")} onClick={() => void perform(() => window.studio.openDesktop!({ projectId: current.projectId }))}><Plus size={14} />{desktopMessage(locale, "desktop.switcher.create")}</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  </div>;
}
