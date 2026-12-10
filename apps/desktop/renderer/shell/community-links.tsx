import { useEffect, type SVGProps } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import wechatGroupQr from "../../../../assets/brand/wechat-group.png";

// Single source of truth for OpenKino official community links in the desktop app.
export const COMMUNITY_URLS = {
  website: "https://openkino.app",
  discord: "https://discord.gg/FJP4RZpuNu",
  github: "https://github.com/openkino/openkino",
  releases: "https://github.com/openkino/openkino/releases",
  license: "https://github.com/openkino/openkino/blob/main/LICENSE",
  privacy: "https://openkino.app/privacy/",
  security: "https://github.com/openkino/openkino/blob/main/SECURITY.md",
  issues: "https://github.com/openkino/openkino/issues",
} as const;

type BrandIconProps = Omit<SVGProps<SVGSVGElement>, "width" | "height"> & {
  size?: number;
};

// Simple Icons (CC0-1.0) inline SVG marks — zero external runtime dependencies.
export function DiscordIcon({ size = 16, ...props }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

export function GitHubIcon({ size = 16, ...props }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

export function WeChatIcon({ size = 16, ...props }: BrandIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M8.69 3C4.44 3 1 5.96 1 9.6c0 2.07 1.12 3.92 2.87 5.14l-.72 2.18 2.53-1.27c.94.28 1.95.44 3.01.44.32 0 .64-.02.95-.05a5.65 5.65 0 0 1-.27-1.74c0-3.38 3.08-6.12 6.88-6.12.29 0 .58.02.86.05C16.38 5.2 12.88 3 8.69 3zm-2.55 5.4a1.05 1.05 0 1 1 0-2.1 1.05 1.05 0 0 1 0 2.1zm5.1 0a1.05 1.05 0 1 1 0-2.1 1.05 1.05 0 0 1 0 2.1zm5.01 1.08c-3.17 0-5.75 2.2-5.75 4.92s2.58 4.92 5.75 4.92c.83 0 1.62-.15 2.34-.42l2.06 1.04-.58-1.78c1.33-.98 2.18-2.48 2.18-4.16 0-2.72-2.58-4.52-6-4.52zm-1.95 4.02a.88.88 0 1 1 0-1.76.88.88 0 0 1 0 1.76zm3.9 0a.88.88 0 1 1 0-1.76.88.88 0 0 1 0 1.76z" />
    </svg>
  );
}

export function WeChatGroupDialog({
  open,
  english,
  onClose,
}: {
  open: boolean;
  english: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="home-wechat-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={english ? "OpenKino WeCom VIP Group" : "OpenKino VIP 内测群"}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="home-wechat-card">
        <div className="home-wechat-head">
          <div>
            <strong>{english ? "OpenKino VIP Group" : "OpenKino VIP 内测群"}</strong>
            <span>
              {english
                ? "Scan with WeChat or WeCom to join"
                : "使用微信或企业微信扫码加入"}
            </span>
          </div>
          <button
            type="button"
            className="home-wechat-close"
            aria-label={english ? "Close" : "关闭"}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="home-wechat-qr">
          <img
            src={wechatGroupQr}
            alt={english ? "OpenKino VIP Group QR code" : "OpenKino VIP 内测群二维码"}
          />
        </div>
        <p className="home-wechat-foot">
          {english
            ? "Feedback, early builds & creator showcase · If expired, reach us on Discord."
            : "问题反馈、版本内测与创作者交流 · 如二维码过期可前往 Discord 联系我们"}
        </p>
      </div>
    </div>,
    document.body,
  );
}
