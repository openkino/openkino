import { useEffect, useState } from "react";
import { X } from "lucide-react";

export interface HomeBannerConfig {
  id: string;
  badge?: string;
  badgeEn?: string;
  text: string;
  textEn?: string;
  ctaLabel?: string;
  ctaLabelEn?: string;
  ctaUrl?: string;
  /** Optional ISO-8601 expiry time; when in the future, renders a live DD:HH:MM:SS countdown. */
  expiresAt?: string;
  dismissible?: boolean;
}

const DISMISSED_KEY = "openkino:dismissed-banners";
const OVERRIDE_KEY = "openkino:banner-override";

const DEFAULT_HOME_BANNER: HomeBannerConfig = {
  id: "happywan-launch-2026-12",
  badge: "热门",
  badgeEn: "HOT",
  text: "热门视频模型 HappyWan 现已上线 · 音画同步直出，同时支持 MAGI-2、Seedance 2.5、Kling 4.0、Nano Banana 3",
  textEn: "Trending video model HappyWan is live · Native audio-video generation alongside MAGI-2, Seedance 2.5, Kling 4.0 & Nano Banana 3",
  ctaLabel: "立即体验",
  ctaLabelEn: "Try now",
  dismissible: true,
};

function parseBanner(raw: unknown): HomeBannerConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.id !== "string" || !data.id.trim()) return null;
  if (typeof data.text !== "string" || !data.text.trim()) return null;
  if (typeof data.expiresAt === "string") {
    const expiry = Date.parse(data.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) return null;
  }
  return {
    id: data.id.trim(),
    ...(typeof data.badge === "string" && data.badge.trim() ? { badge: data.badge.trim() } : {}),
    ...(typeof data.badgeEn === "string" && data.badgeEn.trim() ? { badgeEn: data.badgeEn.trim() } : {}),
    text: data.text.trim(),
    ...(typeof data.textEn === "string" && data.textEn.trim() ? { textEn: data.textEn.trim() } : {}),
    ...(typeof data.ctaLabel === "string" && data.ctaLabel.trim() ? { ctaLabel: data.ctaLabel.trim() } : {}),
    ...(typeof data.ctaLabelEn === "string" && data.ctaLabelEn.trim() ? { ctaLabelEn: data.ctaLabelEn.trim() } : {}),
    ...(typeof data.ctaUrl === "string" && /^https?:\/\//i.test(data.ctaUrl.trim()) ? { ctaUrl: data.ctaUrl.trim() } : {}),
    ...(typeof data.expiresAt === "string" ? { expiresAt: data.expiresAt } : {}),
    dismissible: data.dismissible !== false,
  };
}

function readDismissed(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function readOverride(): HomeBannerConfig | null {
  try {
    const raw = localStorage.getItem(OVERRIDE_KEY);
    return raw ? parseBanner(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function resolveInitialBanner(): HomeBannerConfig | null {
  const dismissed = readDismissed();
  const local = readOverride();
  if (local) return dismissed.has(local.id) ? null : local;
  return dismissed.has(DEFAULT_HOME_BANNER.id) ? null : DEFAULT_HOME_BANNER;
}

function countdownParts(expiresAt?: string): [string, string, string, string] | null {
  if (!expiresAt) return null;
  const remaining = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  if (!Number.isFinite(remaining)) return null;
  const days = Math.floor(remaining / 86400);
  const hours = Math.floor((remaining % 86400) / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return [pad(days), pad(hours), pad(minutes), pad(seconds)];
}

export function HomeBanner({
  english,
  onTryModel,
  busy = false,
}: {
  english: boolean;
  onTryModel?: () => void;
  busy?: boolean;
}) {
  const [banner, setBanner] = useState<HomeBannerConfig | null>(resolveInitialBanner);
  const [ticks, setTicks] = useState(() => countdownParts(banner?.expiresAt));

  useEffect(() => {
    if (readOverride() || !window.studio.getHomeBanner) return;
    let active = true;
    void window.studio.getHomeBanner()
      .then((payload) => {
        if (!active) return;
        const parsed = parseBanner(payload);
        if (!parsed) return;
        if (readDismissed().has(parsed.id)) {
          setBanner(null);
          setTicks(null);
          return;
        }
        setBanner(parsed);
        setTicks(countdownParts(parsed.expiresAt));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!banner?.expiresAt) {
      setTicks(null);
      return;
    }
    const update = () => {
      const expiry = Date.parse(banner.expiresAt!);
      if (expiry <= Date.now()) {
        setBanner(null);
        return;
      }
      setTicks(countdownParts(banner.expiresAt));
    };
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [banner]);

  if (!banner) return null;

  const badge = english && banner.badgeEn ? banner.badgeEn : banner.badge;
  const message = english && banner.textEn ? banner.textEn : banner.text;
  const ctaLabel = english && banner.ctaLabelEn ? banner.ctaLabelEn : banner.ctaLabel;
  const hasCta = Boolean(ctaLabel && (banner.ctaUrl || onTryModel));

  const dismiss = () => {
    const next = readDismissed();
    next.add(banner.id);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next].slice(-20)));
    } catch {
      /* Ignore storage quota issues. */
    }
    setBanner(null);
  };

  const handleCta = () => {
    if (banner.ctaUrl) {
      void window.studio.openAgentLink?.(banner.ctaUrl);
      return;
    }
    onTryModel?.();
  };

  return (
    <div
      className="home-notice-banner"
      role="region"
      aria-label={english ? "Announcement" : "通知横幅"}
      data-banner-id={banner.id}
    >
      <div className="home-notice-banner-body">
        {badge && <span className="home-notice-badge">{badge}</span>}
        {ticks && (
          <div className="home-notice-countdown" aria-hidden="true">
            {ticks.map((unit, index) => (
              <span key={index} className="home-notice-countdown-group">
                <span className="home-notice-countdown-tile">{unit}</span>
                {index < ticks.length - 1 && <span className="home-notice-countdown-sep">:</span>}
              </span>
            ))}
          </div>
        )}
        <p className="home-notice-text">{message}</p>
      </div>
      {(hasCta || banner.dismissible !== false) && (
        <div className="home-notice-actions">
          {hasCta && (
            <button
              type="button"
              className="home-notice-cta"
              disabled={!banner.ctaUrl && busy}
              onClick={handleCta}
            >
              {ctaLabel}
            </button>
          )}
          {banner.dismissible !== false && (
            <button
              type="button"
              className="home-notice-close"
              aria-label={english ? "Dismiss announcement" : "关闭通知"}
              onClick={dismiss}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
