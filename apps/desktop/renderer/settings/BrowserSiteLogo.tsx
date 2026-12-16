import { Globe } from 'lucide-react';
import './BrowserSiteLogo.css';

import shotdeckIcon from '../assets/browser-icons/shotdeck.png';
import refcutIcon from '../assets/browser-icons/refcut.png';
import framethrowerIcon from '../assets/browser-icons/framethrower.png';
import stealshotIcon from '../assets/browser-icons/stealshot.png';
import pinterestIcon from '../assets/browser-icons/pinterest.png';
import behanceIcon from '../assets/browser-icons/behance.png';
import xiaohongshuIcon from '../assets/browser-icons/xiaohongshu.png';
import xIcon from '../assets/browser-icons/x.png';
import tiktokIcon from '../assets/browser-icons/tiktok.png';
import youtubeIcon from '../assets/browser-icons/youtube.png';
import instagramIcon from '../assets/browser-icons/instagram.png';
import bilibiliIcon from '../assets/browser-icons/bilibili.png';
import douyinIcon from '../assets/browser-icons/douyin.png';

import chromeIcon from '../assets/browser-icons/browser-chrome.png';
import edgeIcon from '../assets/browser-icons/browser-edge.png';
import arcIcon from '../assets/browser-icons/browser-arc.png';
import braveIcon from '../assets/browser-icons/browser-brave.png';
import cometIcon from '../assets/browser-icons/browser-comet.png';
import heliumIcon from '../assets/browser-icons/browser-helium.png';
import vivaldiIcon from '../assets/browser-icons/browser-vivaldi.png';

const OFFICIAL_SITE_ICONS: Record<string, { src: string; darkSurface?: boolean }> = {
  shotdeck: { src: shotdeckIcon, darkSurface: true },
  refcut: { src: refcutIcon },
  framethrower: { src: framethrowerIcon, darkSurface: true },
  stealshot: { src: stealshotIcon, darkSurface: true },
  pinterest: { src: pinterestIcon },
  behance: { src: behanceIcon },
  xiaohongshu: { src: xiaohongshuIcon },
  x: { src: xIcon, darkSurface: true },
  tiktok: { src: tiktokIcon, darkSurface: true },
  youtube: { src: youtubeIcon },
  instagram: { src: instagramIcon },
  bilibili: { src: bilibiliIcon },
  douyin: { src: douyinIcon, darkSurface: true },
};

const OFFICIAL_BROWSER_ICONS: Record<string, string> = {
  chrome: chromeIcon,
  edge: edgeIcon,
  arc: arcIcon,
  chromium: braveIcon,
  brave: braveIcon,
  comet: cometIcon,
  helium: heliumIcon,
  vivaldi: vivaldiIcon,
};

/** Official local-bundled brand icon for supported creative & social websites (zero runtime remote fetches). */
export function BrowserSiteLogo({ siteId, size = 'md' }: { siteId?: string; size?: 'xs' | 'sm' | 'md' }) {
  const cls = `browser-site-logo browser-site-logo-${size}`;
  const icon = siteId ? OFFICIAL_SITE_ICONS[siteId] : undefined;
  if (icon) {
    return (
      <span className={cls} data-dark-surface={icon.darkSurface || undefined} aria-hidden='true'>
        <img src={icon.src} alt='' draggable={false} />
      </span>
    );
  }
  const fallbackPx = size === 'xs' ? 12 : size === 'sm' ? 14 : 18;
  return (
    <span
      className={cls}
      style={{ background: 'var(--ok-hover-strong)', color: 'var(--ok-fg-secondary)' }}
      aria-hidden='true'
    >
      <Globe size={fallbackPx} />
    </span>
  );
}

/** Official local-bundled icon for supported desktop Chromium browsers (Chrome, Edge, Arc, Brave, Comet, Helium, Vivaldi). */
export function BrowserSourceIcon({ browser, size = 'sm' }: { browser?: string; size?: 'xs' | 'sm' | 'md' }) {
  const cls = `browser-source-icon browser-source-icon-${size}`;
  const src = browser ? OFFICIAL_BROWSER_ICONS[browser.toLowerCase()] : undefined;
  if (src) {
    return (
      <span className={cls} aria-hidden='true'>
        <img src={src} alt='' draggable={false} />
      </span>
    );
  }
  const fallbackPx = size === 'xs' ? 12 : size === 'sm' ? 15 : 18;
  return (
    <span className={cls} aria-hidden='true'>
      <Globe size={fallbackPx} />
    </span>
  );
}
