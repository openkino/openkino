import { useEffect, useState } from "react";
import { X } from "lucide-react";

export interface HomeBannerConfig {
  id: string;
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

export function HomeBanner({ english }: { english: boolean }) {
  const [banner, setBanner] = useState<HomeBannerConfig | null>(() => {
    const local = readOverride();
    return local && !readDismissed().has(local.id) ? local : null;
  });
  const [ticks, setTicks] = useState(() => countdownParts(banner?.expiresAt));

  useEffect(() => {
    if (readOverride() || !window.studio.getHomeBanner) return;
    let active = true;
    void window.studio.getHomeBanner()
      .then((payload) => {
        if (!active) return;
        const parsed = parseBanner(payload);
        if (parsed && !readDismissed().has(parsed.id)) {
          setBanner(parsed);
          setTicks(countdownParts(parsed.expiresAt));
        }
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

  const message = english && banner.textEn ? banner.textEn : banner.text;
  const ctaLabel = english && banner.ctaLabelEn ? banner.ctaLabelEn : banner.ctaLabel;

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

  return (
    <div className="home-notice-banner" role="region" aria-label={english ? "Announcement" : "通知横幅"}>
      <div className="home-notice-banner-body">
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
        {ctaLabel && banner.ctaUrl && (
          <button
            type="button"
            className="home-notice-cta"
            onClick={() => void window.studio.openAgentLink?.(banner.ctaUrl!)}
          >
            {ctaLabel}
          </button>
        )}
      </div>
      {banner.dismissible !== false && (
        <button
          type="button"
          className="home-notice-close"
          aria-label={english ? "Dismiss announcement" : "关闭通知"}
          onClick={dismiss}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
