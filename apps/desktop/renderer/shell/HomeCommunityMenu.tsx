import { useEffect, useRef, useState } from "react";
import { ChevronRight, Users } from "lucide-react";
import {
  COMMUNITY_URLS,
  DiscordIcon,
  GitHubIcon,
  WeChatGroupDialog,
  WeChatIcon,
} from "./community-links";

export function HomeCommunityMenu({ english }: { english: boolean }) {
  const [open, setOpen] = useState(false);
  const [wechatOpen, setWechatOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  const clearTimer = () => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = undefined;
    }
  };

  const scheduleClose = () => {
    clearTimer();
    closeTimer.current = window.setTimeout(() => setOpen(false), 160);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => () => clearTimer(), []);

  const openExternal = (url: string) => {
    setOpen(false);
    void window.studio.openAgentLink(url);
  };

  return (
    <>
      <div
        ref={anchorRef}
        className="home-community-anchor"
        onMouseEnter={() => {
          clearTimer();
          setOpen(true);
        }}
        onMouseLeave={scheduleClose}
      >
        <button
          type="button"
          className="home-sidebar-row home-community-trigger"
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={() => setOpen((value) => !value)}
        >
          <Users size={19} aria-hidden="true" />
          <span>{english ? "Join Community" : "加入社群"}</span>
          <ChevronRight size={15} className="home-community-chevron" aria-hidden="true" />
        </button>

        {open && (
          <div
            className="home-community-popover"
            role="menu"
            aria-label={english ? "Official Community" : "官方社区"}
            onMouseEnter={clearTimer}
            onMouseLeave={scheduleClose}
          >
            <div className="home-community-group">
              <span className="home-community-heading">
                {english ? "Official Community" : "官方社区"}
              </span>
              <div className="home-community-icons">
                <button
                  type="button"
                  role="menuitem"
                  className="home-community-circle"
                  title="Discord"
                  aria-label="Discord"
                  onClick={() => openExternal(COMMUNITY_URLS.discord)}
                >
                  <DiscordIcon size={20} />
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="home-community-circle"
                  title="GitHub"
                  aria-label="GitHub"
                  onClick={() => openExternal(COMMUNITY_URLS.github)}
                >
                  <GitHubIcon size={20} />
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="home-community-circle"
                  title={english ? "WeChat / WeCom Group" : "企业微信内测群"}
                  aria-label={english ? "WeChat / WeCom Group" : "企业微信内测群"}
                  onClick={() => {
                    setOpen(false);
                    setWechatOpen(true);
                  }}
                >
                  <WeChatIcon size={20} />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        className="home-sidebar-row"
        onClick={() => openExternal(COMMUNITY_URLS.github)}
      >
        <GitHubIcon size={18} />
        <span>Star on GitHub</span>
      </button>

      <WeChatGroupDialog
        open={wechatOpen}
        english={english}
        onClose={() => setWechatOpen(false)}
      />
    </>
  );
}
