import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import happywanArtwork from '../../../../assets/brand/banner-happywan.webp';
import magi2Artwork from '../../../../assets/brand/banner-magi-2.webp';
import nanoBanana3Artwork from '../../../../assets/brand/banner-nano-banana-3.webp';

export interface HomeBannerConfig {
  id: string;
  badge?: string;
  badgeEn?: string;
  title?: string;
  titleEn?: string;
  text: string;
  textEn?: string;
  ctaLabel?: string;
  ctaLabelEn?: string;
  ctaUrl?: string;
  imageUrl?: string;
  accent?: 'gold' | 'cyan' | 'olive';
  focalY?: string;
  /** Optional ISO-8601 expiry time; when in the future, renders a live DD:HH:MM:SS countdown. */
  expiresAt?: string;
  dismissible?: boolean;
}

const DISMISSED_KEY = 'openkino:dismissed-banners';
const OVERRIDE_KEY = 'openkino:banner-override';
const CAROUSEL_DISMISS_ID = 'model-spotlight-2026-12';
const ROTATE_INTERVAL_MS = 4500;

const DEFAULT_HOME_BANNERS: HomeBannerConfig[] = [
  {
    id: 'happywan-spotlight-2026-12',
    badge: '热门',
    badgeEn: 'HOT',
    title: 'HappyWan 视频模型现已上线',
    titleEn: 'Trending video model HappyWan is live',
    text: '电影级多镜头音画同步直出 · 支持 1080p 原生人声、配乐与拟音',
    textEn: 'Cinematic multi-shot video with native dialogue, score & Foley audio',
    ctaLabel: '立即体验',
    ctaLabelEn: 'Try now',
    imageUrl: happywanArtwork,
    accent: 'gold',
    focalY: '38%',
    dismissible: true,
  },
  {
    id: 'magi-2-spotlight-2026-12',
    badge: '新模型',
    badgeEn: 'NEW',
    title: 'MAGI-2 旗舰视频模型现已上线',
    titleEn: 'Flagship video model MAGI-2 is live',
    text: '物理动态精准可控 · 支持 1080p 首尾帧与多参考电影镜头',
    textEn: 'Physics-accurate motion · 1080p keyframes & multi-reference cinema shots',
    ctaLabel: '立即体验',
    ctaLabelEn: 'Try now',
    imageUrl: magi2Artwork,
    accent: 'cyan',
    focalY: '62%',
    dismissible: true,
  },
  {
    id: 'nano-banana-3-spotlight-2026-12',
    badge: '新模型',
    badgeEn: 'NEW',
    title: 'Nano Banana 3 图像模型现已上线',
    titleEn: 'Latest image model Nano Banana 3 is live',
    text: '高质感角色设定、分镜关键帧与精准中文排版，最高支持 4K 输出',
    textEn: 'High-craft character sheets, storyboard keyframes & crisp typography up to 4K',
    ctaLabel: '立即体验',
    ctaLabelEn: 'Try now',
    imageUrl: nanoBanana3Artwork,
    accent: 'olive',
    focalY: '56%',
    dismissible: true,
  },
];

function parseBanner(raw: unknown): HomeBannerConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.id !== 'string' || !data.id.trim()) return null;
  if (typeof data.text !== 'string' || !data.text.trim()) return null;
  if (typeof data.expiresAt === 'string') {
    const expiry = Date.parse(data.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) return null;
  }
  const accent = data.accent === 'gold' || data.accent === 'cyan' || data.accent === 'olive' ? data.accent : undefined;
  return {
    id: data.id.trim(),
    ...(typeof data.badge === 'string' && data.badge.trim() ? { badge: data.badge.trim() } : {}),
    ...(typeof data.badgeEn === 'string' && data.badgeEn.trim() ? { badgeEn: data.badgeEn.trim() } : {}),
    ...(typeof data.title === 'string' && data.title.trim() ? { title: data.title.trim() } : {}),
    ...(typeof data.titleEn === 'string' && data.titleEn.trim() ? { titleEn: data.titleEn.trim() } : {}),
    text: data.text.trim(),
    ...(typeof data.textEn === 'string' && data.textEn.trim() ? { textEn: data.textEn.trim() } : {}),
    ...(typeof data.ctaLabel === 'string' && data.ctaLabel.trim() ? { ctaLabel: data.ctaLabel.trim() } : {}),
    ...(typeof data.ctaLabelEn === 'string' && data.ctaLabelEn.trim() ? { ctaLabelEn: data.ctaLabelEn.trim() } : {}),
    ...(typeof data.ctaUrl === 'string' && /^https?:\/\//i.test(data.ctaUrl.trim())
      ? { ctaUrl: data.ctaUrl.trim() }
      : {}),
    ...(typeof data.imageUrl === 'string' && /^https?:\/\//i.test(data.imageUrl.trim())
      ? { imageUrl: data.imageUrl.trim() }
      : {}),
    ...(accent ? { accent } : {}),
    ...(typeof data.expiresAt === 'string' ? { expiresAt: data.expiresAt } : {}),
    dismissible: data.dismissible !== false,
  };
}

function parseBannerList(raw: unknown): HomeBannerConfig[] {
  if (Array.isArray(raw)) {
    return raw.map(parseBanner).filter((item): item is HomeBannerConfig => item !== null);
  }
  const single = parseBanner(raw);
  return single ? [single] : [];
}

function readDismissed(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function readOverride(): HomeBannerConfig[] | null {
  try {
    const raw = localStorage.getItem(OVERRIDE_KEY);
    if (!raw) return null;
    const list = parseBannerList(JSON.parse(raw));
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

function resolveInitialBanners(): HomeBannerConfig[] {
  const dismissed = readDismissed();
  const local = readOverride();
  if (local) return local.filter(item => !dismissed.has(item.id));
  if (dismissed.has(CAROUSEL_DISMISS_ID)) return [];
  return DEFAULT_HOME_BANNERS.filter(item => !dismissed.has(item.id));
}

function countdownParts(expiresAt?: string): [string, string, string, string] | null {
  if (!expiresAt) return null;
  const remaining = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  if (!Number.isFinite(remaining)) return null;
  const days = Math.floor(remaining / 86400);
  const hours = Math.floor((remaining % 86400) / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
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
  const [banners, setBanners] = useState<HomeBannerConfig[]>(resolveInitialBanners);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const safeIndex = banners.length > 0 ? activeIndex % banners.length : 0;
  const banner = banners[safeIndex] ?? null;
  const [ticks, setTicks] = useState(() => countdownParts(banner?.expiresAt));
  const seenBanners = useRef(new Set<string>());

  useEffect(() => {
    if (!banner || seenBanners.current.has(banner.id)) return;
    seenBanners.current.add(banner.id);
    void window.studio.trackEvent?.('home_banner_impression', {
      banner_id: banner.id,
      slot_index: safeIndex,
    });
  }, [banner, safeIndex]);

  useEffect(() => {
    if (readOverride() || !window.studio.getHomeBanner) return;
    let active = true;
    void window.studio
      .getHomeBanner()
      .then(payload => {
        if (!active) return;
        const parsed = parseBannerList(payload);
        if (parsed.length === 0) return;
        const dismissed = readDismissed();
        const visible = parsed.filter(item => !dismissed.has(item.id));
        setBanners(visible);
        setActiveIndex(0);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (banners.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      setActiveIndex(current => (current + 1) % banners.length);
    }, ROTATE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [banners.length, paused]);

  useEffect(() => {
    if (!banner?.expiresAt) {
      setTicks(null);
      return;
    }
    const update = () => {
      const expiry = Date.parse(banner.expiresAt!);
      if (expiry <= Date.now()) {
        setBanners(current => current.filter(item => item.id !== banner.id));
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
  const title = english && banner.titleEn ? banner.titleEn : banner.title;
  const message = english && banner.textEn ? banner.textEn : banner.text;
  const ctaLabel = english && banner.ctaLabelEn ? banner.ctaLabelEn : banner.ctaLabel;
  const hasCta = Boolean(ctaLabel && (banner.ctaUrl || onTryModel));
  const multi = banners.length > 1;

  const dismiss = () => {
    const next = readDismissed();
    if (banners.some(item => DEFAULT_HOME_BANNERS.some(def => def.id === item.id))) {
      next.add(CAROUSEL_DISMISS_ID);
    }
    for (const item of banners) next.add(item.id);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next].slice(-20)));
    } catch {
      /* Ignore storage quota issues. */
    }
    setBanners([]);
  };

  const handleCta = () => {
    void window.studio.trackEvent?.('home_banner_clicked', {
      banner_id: banner.id,
      cta_type: banner.ctaUrl ? 'external_url' : 'try_model',
    });
    if (banner.ctaUrl) {
      void window.studio.openAgentLink?.(banner.ctaUrl);
      return;
    }
    onTryModel?.();
  };

  return (
    <div
      className={`home-notice-banner${banner.imageUrl ? ' has-visual' : ''}`}
      role='region'
      aria-roledescription={multi ? 'carousel' : undefined}
      aria-label={english ? 'Model spotlight' : '最新模型推荐'}
      data-banner-id={banner.id}
      data-accent={banner.accent ?? 'gold'}
      data-paused={paused ? 'true' : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={event => {
        if (!multi) return;
        if (event.key === 'ArrowRight') setActiveIndex(current => (current + 1) % banners.length);
        else if (event.key === 'ArrowLeft') setActiveIndex(current => (current - 1 + banners.length) % banners.length);
      }}
    >
      {banners.some(item => Boolean(item.imageUrl)) && (
        <div className='home-notice-backdrop' aria-hidden='true'>
          {banners.map(
            (item, index) =>
              item.imageUrl && (
                <img
                  key={item.id}
                  className={`home-notice-backdrop-img${index === safeIndex ? ' is-active' : ''}`}
                  style={item.focalY ? { objectPosition: `center ${item.focalY}` } : undefined}
                  src={item.imageUrl}
                  alt=''
                />
              ),
          )}
        </div>
      )}
      <div className='home-notice-banner-body'>
        {banners.some(item => Boolean(item.imageUrl)) && (
          <div className='home-notice-thumb' aria-hidden='true'>
            {banners.map(
              (item, index) =>
                item.imageUrl && (
                  <img
                    key={item.id}
                    className={`home-notice-thumb-img${index === safeIndex ? ' is-active' : ''}`}
                    style={item.focalY ? { objectPosition: `center ${item.focalY}` } : undefined}
                    src={item.imageUrl}
                    alt=''
                    draggable={false}
                  />
                ),
            )}
          </div>
        )}
        <div className='home-notice-copy' key={banner.id}>
          <div className='home-notice-headline'>
            {badge && <span className='home-notice-badge'>{badge}</span>}
            {ticks && (
              <div className='home-notice-countdown' aria-hidden='true'>
                {ticks.map((unit, index) => (
                  <span key={index} className='home-notice-countdown-group'>
                    <span className='home-notice-countdown-tile'>{unit}</span>
                    {index < ticks.length - 1 && <span className='home-notice-countdown-sep'>:</span>}
                  </span>
                ))}
              </div>
            )}
            {title && <strong className='home-notice-title'>{title}</strong>}
          </div>
          <p className='home-notice-text'>{message}</p>
        </div>
      </div>
      {(multi || hasCta || banner.dismissible !== false) && (
        <div className='home-notice-actions'>
          {multi && (
            <div
              className='home-notice-dots'
              role='tablist'
              aria-label={english ? 'Choose spotlight slide' : '切换推荐模型'}
            >
              {banners.map((item, index) => {
                const label = (english && item.titleEn ? item.titleEn : item.title) ?? item.text;
                const active = index === safeIndex;
                return (
                  <button
                    key={item.id}
                    type='button'
                    role='tab'
                    aria-selected={active}
                    aria-label={label}
                    title={label}
                    className={`home-notice-dot${active ? ' is-active' : ''}`}
                    onClick={() => setActiveIndex(index)}
                  />
                );
              })}
            </div>
          )}
          {hasCta && (
            <button type='button' className='home-notice-cta' disabled={!banner.ctaUrl && busy} onClick={handleCta}>
              {ctaLabel}
            </button>
          )}
          {banner.dismissible !== false && (
            <button
              type='button'
              className='home-notice-close'
              aria-label={english ? 'Dismiss announcement' : '关闭通知'}
              onClick={dismiss}
            >
              <X size={14} aria-hidden='true' />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
