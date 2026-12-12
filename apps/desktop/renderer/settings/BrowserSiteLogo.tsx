import { Globe } from "lucide-react";

/** Crisp local vector brand badges for supported creative & social sites (zero remote fetches). */
export function BrowserSiteLogo({ siteId, size = "md" }: { siteId?: string; size?: "sm" | "md" }) {
  const cls = `browser-site-logo browser-site-logo-${size}`;
  switch (siteId) {
    case "shotdeck":
      return (
        <span className={cls} style={{ background: "#1b1d24", color: "#f5c451" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.8" />
            <path d="M7 5v2M17 5v2M7 17v2M17 17v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </span>
      );
    case "refcut":
      return (
        <span className={cls} style={{ background: "#1e1b4b", color: "#a5b4fc" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M4 7.5h16M4 16.5h16M12 4v16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="12" cy="12" r="2.6" fill="currentColor" />
          </svg>
        </span>
      );
    case "framethrower":
      return (
        <span className={cls} style={{ background: "#0f2942", color: "#38bdf8" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M5 7l7-3 7 3v10l-7 3-7-3V7z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            <path d="M9.5 12h5M12 9.5v5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </span>
      );
    case "stealshot":
      return (
        <span className={cls} style={{ background: "#231f1b", color: "#fb923c" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M4 9V6.5A2.5 2.5 0 0 1 6.5 4H9M15 4h2.5A2.5 2.5 0 0 1 20 6.5V9M20 15v2.5a2.5 2.5 0 0 1-2.5 2.5H15M9 20H6.5A2.5 2.5 0 0 1 4 17.5V15" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            <circle cx="12" cy="12" r="2.2" fill="currentColor" />
          </svg>
        </span>
      );
    case "pinterest":
      return (
        <span className={cls} style={{ background: "#E60023", color: "#ffffff" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M12.1 4C7.7 4 5.2 6.8 5.2 9.9c0 1.6.9 3.1 2.3 3.6.2.1.4 0 .4-.2l.3-1.2c0-.2 0-.3-.1-.5-.4-.5-.7-1.1-.7-2 0-2.1 1.6-4 4.3-4 2.3 0 3.9 1.5 3.9 3.7 0 2.5-1.3 4.3-3 4.3-.9 0-1.6-.7-1.4-1.7.3-1.1.8-2.3.8-3.1 0-.7-.4-1.3-1.2-1.3-.9 0-1.7 1-1.7 2.2 0 .8.3 1.4.3 1.4l-1.1 4.7c-.3 1.3-.1 3 .1 3.2.1.1.2.1.3 0 .2-.3 1.2-1.7 1.5-2.9l.5-2c.4.7 1.3 1.2 2.3 1.2 3 0 5.1-2.7 5.1-6.1C18.1 6.2 15.6 4 12.1 4z" />
          </svg>
        </span>
      );
    case "behance":
      return (
        <span className={cls} style={{ background: "#1769FF", color: "#ffffff" }} aria-hidden="true">
          <span className="browser-site-logo-text" style={{ fontSize: size === "sm" ? 10 : 13, fontWeight: 700, letterSpacing: "-0.03em" }}>Bē</span>
        </span>
      );
    case "xiaohongshu":
      return (
        <span className={cls} style={{ background: "#FF2442", color: "#ffffff" }} aria-hidden="true">
          <span className="browser-site-logo-text" style={{ fontSize: size === "sm" ? 9 : 11, fontWeight: 700, letterSpacing: "-0.02em" }}>小红书</span>
        </span>
      );
    case "x":
      return (
        <span className={cls} style={{ background: "#0b0b0c", color: "#ffffff", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.14)" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M17.5 4.5h2.6l-5.7 6.5 6.7 8.5h-5.2l-4.1-5.3-4.6 5.3H4.6l6.1-7-6.4-8h5.3l3.7 4.9 4.2-4.9zm-.9 13.5h1.4L8.5 5.9H7l9.6 12.1z" />
          </svg>
        </span>
      );
    case "tiktok":
      return (
        <span className={cls} style={{ background: "#0b0b0f", color: "#ffffff", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.12)" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M14.5 5v9.2a3.3 3.3 0 1 1-2.5-3.2" stroke="#25F4EE" strokeWidth="2.1" strokeLinecap="round" transform="translate(-0.7,-0.5)" />
            <path d="M14.5 5c.6 2 2.1 3.4 4.2 3.7" stroke="#FE2C55" strokeWidth="2.1" strokeLinecap="round" transform="translate(0.6,0.5)" />
            <path d="M14.5 5v9.2a3.3 3.3 0 1 1-2.5-3.2M14.5 5c.6 2 2.1 3.4 4.2 3.7" stroke="#ffffff" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        </span>
      );
    case "youtube":
      return (
        <span className={cls} style={{ background: "#FF0000", color: "#ffffff" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M9.8 8.3l6.4 3.7-6.4 3.7V8.3z" />
          </svg>
        </span>
      );
    case "instagram":
      return (
        <span className={cls} style={{ background: "linear-gradient(135deg, #f58529 0%, #dd2a7b 52%, #8134af 100%)", color: "#ffffff" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <rect x="5" y="5" width="14" height="14" rx="4" stroke="currentColor" strokeWidth="1.9" />
            <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.9" />
            <circle cx="16.3" cy="7.7" r="1" fill="currentColor" />
          </svg>
        </span>
      );
    case "bilibili":
      return (
        <span className={cls} style={{ background: "#FB7299", color: "#ffffff" }} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M8.5 5.5L10.5 8M15.5 5.5L13.5 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            <rect x="4.5" y="8" width="15" height="10.5" rx="2.8" stroke="currentColor" strokeWidth="1.8" />
            <path d="M9.5 12v2M14.5 12v2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </span>
      );
    case "douyin":
      return (
        <span className={cls} style={{ background: "#141418", color: "#ffffff", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.12)" }} aria-hidden="true">
          <span className="browser-site-logo-text" style={{ fontSize: size === "sm" ? 10 : 12, fontWeight: 700 }}>抖音</span>
        </span>
      );
    default:
      return (
        <span className={cls} style={{ background: "var(--ok-hover-strong)", color: "var(--ok-fg-secondary)" }} aria-hidden="true">
          <Globe size={size === "sm" ? 14 : 18} />
        </span>
      );
  }
}
