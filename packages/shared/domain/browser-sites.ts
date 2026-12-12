/**
 * Curated catalog of creative, reference, and social websites supported for built-in browser sign-in
 * and one-click per-site cookie import. Shared by main-process scanning and settings UI.
 */
export type BrowserSiteImportMode = "cookie" | "signin_recommended";

export interface SupportedBrowserSite {
  id: string;
  name: string;
  nameZh: string;
  url: string;
  siteDomain: string;
  aliases?: readonly string[];
  category: "reference" | "social";
  importMode: BrowserSiteImportMode;
  summaryEn: string;
  summaryZh: string;
}

export const SUPPORTED_BROWSER_SITES: readonly SupportedBrowserSite[] = [
  {
    id: "shotdeck",
    name: "ShotDeck",
    nameZh: "ShotDeck",
    url: "https://shotdeck.com/",
    siteDomain: "shotdeck.com",
    category: "reference",
    importMode: "cookie",
    summaryEn: "Film stills & lighting reference · One-click Chrome import supported",
    summaryZh: "电影拉片与灯光参考库 · 支持从 Chrome 一键导入",
  },
  {
    id: "refcut",
    name: "RefCut",
    nameZh: "RefCut",
    url: "https://refcut.io/",
    siteDomain: "refcut.io",
    category: "reference",
    importMode: "cookie",
    summaryEn: "Video editing & motion references · One-click Chrome import supported",
    summaryZh: "剪辑与动效参考库 · 支持从 Chrome 一键导入",
  },
  {
    id: "framethrower",
    name: "FrameThrower",
    nameZh: "FrameThrower",
    url: "https://framethrower.ai/",
    siteDomain: "framethrower.ai",
    category: "reference",
    importMode: "cookie",
    summaryEn: "Shot & animation reference · One-click Chrome import supported",
    summaryZh: "镜头与动画参考站 · 支持从 Chrome 一键导入",
  },
  {
    id: "stealshot",
    name: "StealShot",
    nameZh: "StealShot",
    url: "https://stealshot.com/",
    siteDomain: "stealshot.com",
    category: "reference",
    importMode: "cookie",
    summaryEn: "Cinematography & commercial shots · One-click Chrome import supported",
    summaryZh: "影视与广告镜头参考 · 支持从 Chrome 一键导入",
  },
  {
    id: "pinterest",
    name: "Pinterest",
    nameZh: "Pinterest",
    url: "https://www.pinterest.com/",
    siteDomain: "pinterest.com",
    category: "reference",
    importMode: "cookie",
    summaryEn: "Moodboards & visual inspiration · One-click Chrome import supported",
    summaryZh: "灵感画板与视觉参考 · 支持从 Chrome 一键导入",
  },
  {
    id: "behance",
    name: "Behance",
    nameZh: "Behance",
    url: "https://www.behance.net/",
    siteDomain: "behance.net",
    category: "reference",
    importMode: "cookie",
    summaryEn: "Design & motion portfolios · One-click Chrome import supported",
    summaryZh: "设计与动态作品集 · 支持从 Chrome 一键导入",
  },
  {
    id: "xiaohongshu",
    name: "Xiaohongshu",
    nameZh: "小红书",
    url: "https://www.xiaohongshu.com/",
    siteDomain: "xiaohongshu.com",
    aliases: ["rednote.com"],
    category: "social",
    importMode: "cookie",
    summaryEn: "Visual notes & trending clips · One-click Chrome import supported",
    summaryZh: "图文与爆款灵感参考 · 支持从 Chrome 一键导入",
  },
  {
    id: "x",
    name: "X",
    nameZh: "X (Twitter)",
    url: "https://x.com/",
    siteDomain: "x.com",
    aliases: ["twitter.com"],
    category: "social",
    importMode: "cookie",
    summaryEn: "Creative demos & AI clips · One-click Chrome import supported",
    summaryZh: "创意作品与 AI 视频动态 · 支持从 Chrome 一键导入",
  },
  {
    id: "tiktok",
    name: "TikTok",
    nameZh: "TikTok",
    url: "https://www.tiktok.com/",
    siteDomain: "tiktok.com",
    category: "social",
    importMode: "cookie",
    summaryEn: "Short-form video trends · One-click Chrome import supported",
    summaryZh: "短视频节奏与爆款参考 · 支持从 Chrome 一键导入",
  },
  {
    id: "youtube",
    name: "YouTube",
    nameZh: "YouTube",
    url: "https://www.youtube.com/",
    siteDomain: "youtube.com",
    category: "social",
    importMode: "cookie",
    summaryEn: "Long-form films & breakdowns · One-click Chrome import supported",
    summaryZh: "长视频与拉片素材 · 支持从 Chrome 一键导入",
  },
  {
    id: "instagram",
    name: "Instagram",
    nameZh: "Instagram",
    url: "https://www.instagram.com/",
    siteDomain: "instagram.com",
    category: "social",
    importMode: "cookie",
    summaryEn: "Reels & visual photography · One-click Chrome import supported",
    summaryZh: "Reels 短片与摄影参考 · 支持从 Chrome 一键导入",
  },
  {
    id: "bilibili",
    name: "Bilibili",
    nameZh: "哔哩哔哩",
    url: "https://www.bilibili.com/",
    siteDomain: "bilibili.com",
    category: "social",
    importMode: "cookie",
    summaryEn: "Video essays & motion reels · One-click Chrome import supported",
    summaryZh: "影视混剪与高画质参考 · 支持从 Chrome 一键导入",
  },
  {
    id: "douyin",
    name: "Douyin",
    nameZh: "抖音",
    url: "https://www.douyin.com/",
    siteDomain: "douyin.com",
    category: "social",
    importMode: "signin_recommended",
    summaryEn: "Device-bound login · Sign in directly in built-in browser recommended",
    summaryZh: "设备绑定风控站 · 推荐直接在内置浏览器扫码登录",
  },
];

/** Matches a URL or hostname to a curated supported site by registrable domain (including aliases). */
export function matchSupportedBrowserSite(urlOrHost: string | undefined): SupportedBrowserSite | undefined {
  if (!urlOrHost) return undefined;
  let host = urlOrHost.trim().toLowerCase();
  if (!host) return undefined;
  if (host.includes("://") || host.includes("/")) {
    try {
      host = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(host) ? host : `https://${host}`).hostname.toLowerCase();
    } catch {
      return undefined;
    }
  }
  host = host.replace(/^\.+/, "");
  return SUPPORTED_BROWSER_SITES.find(site => {
    const domains = supportedSiteDomains(site);
    return domains.some(domain => host === domain || host.endsWith(`.${domain}`));
  });
}

/** All registrable domains belonging to a curated site (canonical domain + aliases). */
export function supportedSiteDomains(site: SupportedBrowserSite): readonly string[] {
  return site.aliases?.length ? [site.siteDomain, ...site.aliases] : [site.siteDomain];
}

/** Canonical scope domain for grouping/deduping accounts (maps aliases like rednote.com → xiaohongshu.com, twitter.com → x.com). */
export function canonicalSiteScopeDomain(siteDomain: string): string {
  const clean = siteDomain.trim().toLowerCase().replace(/^\.+/, "");
  return matchSupportedBrowserSite(clean)?.siteDomain ?? clean;
}

/** All registrable domains included in a target site's scope (expands curated aliases without crossing unrelated sites). */
export function siteScopeDomainsFor(siteDomain: string): readonly string[] {
  const clean = siteDomain.trim().toLowerCase().replace(/^\.+/, "");
  const matched = matchSupportedBrowserSite(clean);
  return matched ? supportedSiteDomains(matched) : [clean];
}
