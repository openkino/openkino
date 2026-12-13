import { useEffect, useRef, useState, type ReactNode } from "react";
import { Menu } from "lucide-react";
import openkinoMark from "../../../../assets/brand/openkino-mark.svg";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";

export type RailBrandMenuProps = {
  browserActive?: boolean;
  onHome: () => void;
  onAllProjects: () => void;
  onNewProject: () => void;
  onRenameProject: () => void;
  onExportProject: () => void;
  onDeleteProject: () => void;
  desktops?: ReactNode;
};

/** LibTV-style top-left logo that morphs into a menu trigger on hover and reveals project & desktop actions. */
export function RailBrandMenu({
  browserActive = false,
  onHome,
  onAllProjects,
  onNewProject,
  onRenameProject,
  onExportProject,
  onDeleteProject,
  desktops,
}: RailBrandMenuProps) {
  const copy = useDesktopCopy();
  const zh = useDesktopLanguage()?.locale === "zh-CN";
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = () => {
    if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; }
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  };

  useEffect(() => clearTimers, []);
  useEffect(() => {
    if (browserActive) {
      clearTimers();
      setOpen(false);
    }
  }, [browserActive]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); setOpen(false); }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  const scheduleOpen = () => {
    // While the built-in browser is open, avoid hover-popping a DOM menu that would cover/hide the live webpage.
    if (browserActive) return;
    clearTimers();
    openTimer.current = setTimeout(() => setOpen(true), 90);
  };

  const scheduleClose = () => {
    clearTimers();
    if (rootRef.current?.querySelector("input:focus")) return;
    closeTimer.current = setTimeout(() => setOpen(false), 180);
  };

  const run = (action: () => void) => {
    clearTimers();
    setOpen(false);
    action();
  };

  const openNativeBrowserMenu = async (target: HTMLButtonElement) => {
    const r = target.getBoundingClientRect();
    const picked = await window.studio.appBrowser?.({ action: "brand_menu", x: r.left, y: r.bottom + 4 });
    if (typeof picked !== "string") return;
    if (picked === "home") onHome();
    else if (picked === "all-projects") onAllProjects();
    else if (picked === "new-project") onNewProject();
    else if (picked === "rename-project") onRenameProject();
    else if (picked === "export-project") onExportProject();
    else if (picked === "delete-project") onDeleteProject();
    else if (picked === "new-desktop") void window.studio.openDesktop?.({});
    else if (picked.startsWith("desktop:")) void window.studio.openDesktop?.({ desktopId: picked.slice("desktop:".length) });
  };

  return (
    <div
      ref={rootRef}
      className="rail-brand-menu"
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      onBlur={event => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
          clearTimers();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className="rail-brand-trigger"
        aria-label={copy.projectMenu}
        aria-haspopup="menu"
        aria-expanded={open}
        data-open={open || undefined}
        onClick={event => {
          clearTimers();
          if (browserActive) {
            void openNativeBrowserMenu(event.currentTarget);
            return;
          }
          setOpen(v => !v);
        }}
      >
        <img className="rail-brand-logo" src={openkinoMark} alt="" aria-hidden="true" />
        <Menu size={18} className="rail-brand-hamburger" aria-hidden="true" />
      </button>
      {open && (
        <div className="rail-brand-popover-wrap">
          <div className="rail-brand-popover" role="menu" aria-label={copy.projectMenu}>
            <button type="button" role="menuitem" onClick={() => run(onHome)}>
              {zh ? "回到主页" : "Back to Home"}
            </button>
            <button type="button" role="menuitem" onClick={() => run(onAllProjects)}>
              {zh ? "全部项目" : "All projects"}
            </button>
            <div className="rail-brand-divider" role="separator" />
            <button type="button" role="menuitem" onClick={() => run(onNewProject)}>
              {zh ? "创建新项目" : copy.newProject}
            </button>
            <button type="button" role="menuitem" onClick={() => run(onRenameProject)}>
              {copy.renameProject}
            </button>
            <button type="button" role="menuitem" onClick={() => run(onExportProject)}>
              {copy.exportProject}
            </button>
            <div className="rail-brand-divider" role="separator" />
            <button type="button" role="menuitem" className="danger-item" onClick={() => run(onDeleteProject)}>
              {zh ? "删除当前项目" : "Delete current project"}
            </button>
            {desktops && <>
              <div className="rail-brand-divider" role="separator" />
              <div className="rail-brand-desktops">{desktops}</div>
            </>}
          </div>
        </div>
      )}
    </div>
  );
}
