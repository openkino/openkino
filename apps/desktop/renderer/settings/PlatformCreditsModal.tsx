import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  ChevronDown,
  Gem,
  Gift,
  Info,
  Layers,
  Receipt,
  RefreshCw,
  Search,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import openkinoMark from "../../../../assets/brand/openkino-mark.svg";
import { byokService } from "../../../../packages/shared/ipc/byok";
import {
  PLATFORM_TOPUP_PACKS,
  formatPlatformCredits,
  formatPlatformUsd,
  type PlatformCreditPack,
  type PlatformResult,
  type PlatformTopupPackId,
} from "../../../../packages/shared/ipc/platform";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import { platformUiMessage } from "./PlatformPanel";
import { PAYMENT_ICONS, PAYMENT_METHOD_ORDER } from "./payment-icons";
import "./PlatformCreditsModal.css";

export type CreditsTab = "topup" | "rates" | "history";
type RateCategory = "all" | "video" | "image" | "llm" | "audio";

/** Official direct-price discount ratio applied across flagship OpenKino media & chat models (20% off). */
const PROMO_DISCOUNT_RATIO = 0.8;
const PROMO_CYCLE_MS = 72 * 60 * 60 * 1000;
const SEEDANCE_FLASH_USD_PER_SEC = 0.0384;
const MAGI2_USD_PER_SEC = 0.08;

interface PackMarketingMeta {
  tagZh: string;
  tagEn: string;
  subtitleZh: string;
  subtitleEn: string;
  featured?: boolean;
}

const PACK_MARKETING: Record<string, PackMarketingMeta> = {
  "topup-10": {
    tagZh: "轻享入门卡",
    tagEn: "Starter Pack",
    subtitleZh: "全模型通用",
    subtitleEn: "All 37 models",
  },
  "topup-50": {
    tagZh: "创作者热选",
    tagEn: "Most Popular",
    subtitleZh: "人气推荐档位",
    subtitleEn: "Creator favorite",
    featured: true,
  },
  "topup-100": {
    tagZh: "进阶创作卡",
    tagEn: "Pro Creator",
    subtitleZh: "短片项目主力",
    subtitleEn: "Built for films",
  },
  "topup-500": {
    tagZh: "工作室主力卡",
    tagEn: "Studio Pack",
    subtitleZh: "高频批量生成",
    subtitleEn: "High-volume runs",
  },
  "topup-2000": {
    tagZh: "制片团队专享",
    tagEn: "Production Team",
    subtitleZh: "专业制片与 API 共享池",
    subtitleEn: "Studio & API shared pool",
  },
  "topup-5000": {
    tagZh: "企业旗舰采购",
    tagEn: "Enterprise Scale",
    subtitleZh: "大规模商用与团队并发",
    subtitleEn: "Enterprise volume & team concurrency",
    featured: true,
  },
};

function computePromoCountdown(nowMs: number) {
  const remaining = Math.max(0, PROMO_CYCLE_MS - (nowMs % PROMO_CYCLE_MS));
  const totalSeconds = Math.floor(remaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    days: pad(days),
    hours: pad(hours),
    minutes: pad(minutes),
    seconds: pad(seconds),
  };
}

function formatUsdAmount(dollars: number): string {
  if (Number.isInteger(dollars)) return `$${dollars.toLocaleString("en-US")}`;
  const fixed = dollars.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  const [intPart, decPart] = fixed.split(".");
  return `$${Number(intPart).toLocaleString("en-US")}${decPart ? `.${decPart}` : ""}`;
}

function formatUsdMinor(amountMinor: number): string {
  return formatUsdAmount(amountMinor / 100);
}

function formatUsdRate(usd: number, decimals = 4): string {
  return `$${usd.toFixed(decimals).replace(/0+$/, "").replace(/\.$/, "")}`;
}

function formatCreditsRate(usd: number, locale: string): string {
  const credits = Number((usd * 10).toFixed(4));
  return credits.toLocaleString(locale, { maximumFractionDigits: 4 });
}

function savePercent(discountRatio = 0.8): number {
  return Math.max(0, Math.round((1 - discountRatio) * 100));
}

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) return `${tokens / 1_000_000}M`;
  return `${Math.round(tokens / 1000)}K`;
}

function formatTimestamp(seconds: number, locale: string): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const ms = seconds > 1e12 ? seconds : seconds * 1000;
  return new Date(ms).toLocaleString(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function PlatformCreditsModal({
  initialAccount,
  initialTab = "topup",
  onAccount,
  onClose,
}: {
  initialAccount?: PlatformResult;
  initialTab?: CreditsTab;
  onAccount?: (account: PlatformResult) => void;
  onClose: () => void;
}) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const zh = locale === "zh-CN";
  const dialogRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<CreditsTab>(initialTab);
  const [rateCategory, setRateCategory] = useState<RateCategory>("all");
  const [rateQuery, setRateQuery] = useState("");
  const [account, setAccount] = useState<PlatformResult | undefined>(initialAccount);
  const [deviceLogin, setDeviceLogin] = useState<PlatformResult["deviceLogin"]>(initialAccount?.deviceLogin);
  const [refreshing, setRefreshing] = useState(false);
  const [buyingPackId, setBuyingPackId] = useState<string>();
  const [notice, setNotice] = useState<{ tone: "info" | "success" | "error"; text: string }>();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const requestSeq = useRef(0);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const countdown = useMemo(() => computePromoCountdown(nowMs), [nowMs]);

  const loadAccount = async (includeHistory: boolean) => {
    const seq = ++requestSeq.current;
    setRefreshing(true);
    try {
      const next = await window.studio.platformCommand({ action: "account", includeHistory });
      if (seq !== requestSeq.current) return;
      setAccount(next);
      setDeviceLogin(next.authenticated ? undefined : next.deviceLogin);
      onAccount?.(next);
    } catch (error) {
      if (seq !== requestSeq.current) return;
      setNotice({ tone: "error", text: platformUiMessage(error, locale) });
    } finally {
      if (seq === requestSeq.current) setRefreshing(false);
    }
  };

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  useEffect(() => {
    dialogRef.current?.focus();
    void loadAccount(tab === "history");
    const onFocus = () => void loadAccount(tab === "history");
    window.addEventListener("focus", onFocus);
    const offAccount = window.studio.onPlatformAccountChanged?.(() => void loadAccount(tab === "history"));
    return () => {
      window.removeEventListener("focus", onFocus);
      offAccount?.();
    };
  }, [tab]);

  useEffect(() => {
    if (!deviceLogin) return;
    let active = true;
    let polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void window.studio
        .platformAuth({ action: "google-poll" })
        .then(async (result) => {
          if (!active) return;
          if (result.authenticated) {
            setDeviceLogin(undefined);
            setNotice({ tone: "success", text: zh ? "已登录 OpenKino 账号" : "Signed in to OpenKino." });
            await loadAccount(tab === "history");
          } else if (result.deviceLogin) {
            setDeviceLogin(result.deviceLogin);
          }
        })
        .catch((error) => {
          if (active) {
            setDeviceLogin(undefined);
            setNotice({ tone: "error", text: platformUiMessage(error, locale) });
          }
        })
        .finally(() => {
          polling = false;
        });
    }, deviceLogin.intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [deviceLogin?.userCode, deviceLogin?.intervalMs]);

  const startGoogleSignIn = async () => {
    setNotice(undefined);
    try {
      const result = await window.studio.platformAuth({ action: "google-start" });
      if (result.deviceLogin) setDeviceLogin(result.deviceLogin);
    } catch (error) {
      setNotice({ tone: "error", text: platformUiMessage(error, locale) });
    }
  };

  const handleBuyPack = async (pack: PlatformCreditPack) => {
    if (!account?.authenticated) {
      await startGoogleSignIn();
      return;
    }
    setBuyingPackId(pack.id);
    setNotice(undefined);
    try {
      const result = await window.studio.platformCommand({
        action: "purchase",
        operationId: crypto.randomUUID(),
        packId: pack.id as PlatformTopupPackId,
      });
      if (!result.checkoutUrl) {
        throw new Error(zh ? "未获取到收银台地址" : "Missing checkout URL");
      }
      await window.studio.platformOpenWebsite(result.checkoutUrl);
      setNotice({
        tone: "success",
        text: zh
          ? `已打开安全收银台（${formatUsdMinor(pack.amountMinor)} / ${pack.displayCredits.toLocaleString(locale)} Credits），完成支付后返回桌面将自动刷新余额。`
          : `Opened secure checkout (${formatUsdMinor(pack.amountMinor)} / ${pack.displayCredits.toLocaleString(locale)} Credits). Balance refreshes automatically after payment.`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: platformUiMessage(error, locale) });
    } finally {
      setBuyingPackId(undefined);
    }
  };

  const openWebAccount = async (url?: string) => {
    setNotice(undefined);
    try {
      await window.studio.platformOpenWebsite(url);
    } catch (error) {
      setNotice({ tone: "error", text: platformUiMessage(error, locale) });
    }
  };

  const packs = account?.packs?.length ? account.packs : PLATFORM_TOPUP_PACKS;
  const creatorPacks = useMemo(() => packs.slice(0, 4), [packs]);
  const studioPacks = useMemo(() => packs.slice(4), [packs]);

  const availableUnits = account?.wallet?.available ?? 0;
  const reservedUnits = account?.wallet?.reserved ?? 0;
  const debtUnits = account?.wallet?.debt ?? 0;
  const openkinoService = byokService("openkino");
  const imageModels = openkinoService.defaultImageModels ?? [];
  const videoModels = openkinoService.defaultVideoModels ?? [];
  const chatModels = openkinoService.defaultChatModels;
  const audioModels = openkinoService.defaultAudioModels ?? [];
  const totalModelCount = imageModels.length + videoModels.length + chatModels.length + audioModels.length;

  const normalizedQuery = rateQuery.trim().toLowerCase();
  const matchesQuery = (item: { id: string; name: string; vendor?: string; specEn?: string; specZh?: string }) => {
    if (!normalizedQuery) return true;
    return (
      item.id.toLowerCase().includes(normalizedQuery) ||
      item.name.toLowerCase().includes(normalizedQuery) ||
      (item.vendor?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (item.specEn?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (item.specZh?.toLowerCase().includes(normalizedQuery) ?? false)
    );
  };

  const filteredVideoModels = useMemo(() => videoModels.filter(matchesQuery), [videoModels, normalizedQuery]);
  const filteredImageModels = useMemo(() => imageModels.filter(matchesQuery), [imageModels, normalizedQuery]);
  const filteredChatModels = useMemo(() => chatModels.filter(matchesQuery), [chatModels, normalizedQuery]);
  const filteredAudioModels = useMemo(() => audioModels.filter(matchesQuery), [audioModels, normalizedQuery]);
  const showVideoSection = (rateCategory === "all" || rateCategory === "video") && filteredVideoModels.length > 0;
  const showImageSection = (rateCategory === "all" || rateCategory === "image") && filteredImageModels.length > 0;
  const showChatSection = (rateCategory === "all" || rateCategory === "llm") && filteredChatModels.length > 0;
  const showAudioSection = (rateCategory === "all" || rateCategory === "audio") && filteredAudioModels.length > 0;
  const hasAnyRateMatch = showVideoSection || showImageSection || showChatSection || showAudioSection;

  const orderStatusLabel = (status: string) => {
    if (status === "paid") return zh ? "已支付" : "Paid";
    if (status === "pending") return zh ? "待支付" : "Pending";
    if (status === "refunded") return zh ? "已退款" : "Refunded";
    return status;
  };

  const ledgerKindLabel = (kind: string) => {
    const map: Record<string, [string, string]> = {
      topup: ["积分充值", "Top-up"],
      purchase: ["积分充值", "Top-up"],
      charge: ["模型消费", "Model usage"],
      usage: ["模型消费", "Model usage"],
      reserve: ["生成预留", "Reserved"],
      release: ["预留退还", "Released"],
      refund: ["退款扣回", "Refund"],
    };
    const pair = map[kind];
    return pair ? (zh ? pair[0] : pair[1]) : kind;
  };

  const jumpToRates = (category: RateCategory = "all") => {
    setRateCategory(category);
    setRateQuery("");
    setTab("rates");
  };

  const renderPackCard = (pack: PlatformCreditPack, theme: "blue" | "purple") => {
    const meta = PACK_MARKETING[pack.id];
    const priceUsd = pack.amountMinor / 100;
    const officialEquivalentUsd = priceUsd / PROMO_DISCOUNT_RATIO;
    const savingsUsd = officialEquivalentUsd - priceUsd;
    const sdFlashSecs = Math.floor(priceUsd / SEEDANCE_FLASH_USD_PER_SEC);
    const magiSecs = Math.floor(priceUsd / MAGI2_USD_PER_SEC);
    const busy = buyingPackId === pack.id;
    const featured = Boolean(meta?.featured);
    const estimateTooltip = zh
      ? `按当前全站 8 折实付价估算：约 ${sdFlashSecs.toLocaleString(locale)} 秒 Seedance 2.5 Flash 视频，或 ${magiSecs.toLocaleString(locale)} 秒 MAGI-2 1080p 有声视频 / 张 Nano Banana 3；积分永不过期。`
      : `At current 20% off rates: ~${sdFlashSecs.toLocaleString(locale)}s Seedance 2.5 Flash video, or ~${magiSecs.toLocaleString(locale)}s MAGI-2 / Nano Banana 3 images. Credits never expire.`;

    return (
      <div
        key={pack.id}
        className={`credits-deal-card credits-deal-card--${theme}`}
        data-pack-id={pack.id}
        data-featured={featured ? "true" : undefined}
      >
        <div className="credits-deal-top">
          <span className="credits-deal-label">
            {theme === "blue" ? <Zap size={12} aria-hidden="true" /> : <Gem size={12} aria-hidden="true" />}
            <span>{meta ? (zh ? meta.tagZh : meta.tagEn) : pack.name}</span>
          </span>
          <span className={`credits-save-tag credits-save-tag--${theme}`}>
            {pack.bonus
              ? pack.bonus
              : zh
                ? `立省 ${formatUsdAmount(savingsUsd)}`
                : `Save ${formatUsdAmount(savingsUsd)}`}
          </span>
        </div>

        <div className="credits-deal-credits">
          <Zap size={17} className="credits-deal-bolt" aria-hidden="true" />
          <strong>{pack.displayCredits.toLocaleString(locale)}</strong>
          <span className="credits-deal-credits-sub">
            {theme === "purple"
              ? zh
                ? `Credits · ${meta?.subtitleZh ?? "团队共享池"}`
                : `Credits · ${meta?.subtitleEn ?? "Team pool"}`
              : "Credits"}
          </span>
        </div>

        <div className="credits-deal-price-row">
          <div className="credits-deal-prices">
            <span className="credits-deal-price">{formatUsdAmount(priceUsd)}</span>
            <s className="credits-deal-origin" title={zh ? "对比官方直连等值价格" : "Official direct-API equivalent value"}>
              {formatUsdAmount(officialEquivalentUsd)}
            </s>
          </div>
          <span className={`credits-deal-unit credits-deal-unit--${theme}`} title={estimateTooltip}>
            {zh ? "单秒$0.038" : "$0.038/s"}
          </span>
        </div>

        <button
          type="button"
          className={`credits-deal-cta credits-deal-cta--${theme}`}
          disabled={Boolean(buyingPackId) || (account?.authenticated && account.purchaseEnabled === false)}
          onClick={() => void handleBuyPack(pack)}
        >
          {busy
            ? zh
              ? "正在打开收银台…"
              : "Opening checkout…"
            : zh
              ? "立即购买"
              : "Buy now"}
        </button>

        <div className="credits-deal-foot" title={estimateTooltip}>
          <span>
            {zh
              ? `约 ${sdFlashSecs.toLocaleString(locale)} 秒视频 · 永不过期`
              : `~${sdFlashSecs.toLocaleString(locale)}s video · Never expires`}
          </span>
          <Info size={11} aria-hidden="true" />
        </div>
      </div>
    );
  };

  return createPortal(
    <div
      className="credits-modal-shade"
      data-testid="credits-center-modal"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="credits-modal"
        role="dialog"
        aria-modal="true"
        aria-label={zh ? "OpenKino 积分超市" : "OpenKino Credits Store"}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            e.preventDefault();
            onClose();
          }
        }}
      >
        <header className="credits-modal-header">
          <div className="credits-header-left">
            {account?.authenticated ? (
              <div
                className="credits-wallet-pill"
                title={`${account.email ?? ""} · ${formatPlatformUsd(availableUnits)} USD`}
              >
                <img src={openkinoMark} alt="" aria-hidden="true" />
                <span className="credits-wallet-balance" data-testid="credits-hero-balance">
                  {formatPlatformCredits(availableUnits, locale)}
                </span>
                <span className="credits-wallet-unit">Credits</span>
                {reservedUnits > 0 && (
                  <span className="credits-wallet-reserved">
                    {zh
                      ? `(${formatPlatformCredits(reservedUnits, locale)} 冻结)`
                      : `(${formatPlatformCredits(reservedUnits, locale)} held)`}
                  </span>
                )}
                <button
                  type="button"
                  className="credits-wallet-refresh"
                  title={zh ? "刷新余额" : "Refresh balance"}
                  aria-label={zh ? "刷新余额" : "Refresh balance"}
                  disabled={refreshing}
                  onClick={() => void loadAccount(tab === "history")}
                >
                  <RefreshCw size={12} className={refreshing ? "credits-spin" : undefined} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="credits-wallet-pill">
                <img src={openkinoMark} alt="" aria-hidden="true" />
                <span className="credits-wallet-guest">{zh ? "OpenKino 积分" : "OpenKino"}</span>
                {!deviceLogin && (
                  <button
                    type="button"
                    className="credits-wallet-signin"
                    onClick={() => void startGoogleSignIn()}
                  >
                    {zh ? "Google 登录" : "Sign in"}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="credits-modal-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "topup"}
              data-active={tab === "topup"}
              data-testid="credits-tab-topup"
              className="credits-modal-tab"
              onClick={() => setTab("topup")}
            >
              <Gift size={14} aria-hidden="true" />
              <span>{zh ? "限时特惠" : "Special Deals"}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rates"}
              data-active={tab === "rates"}
              data-testid="credits-tab-rates"
              className="credits-modal-tab"
              onClick={() => setTab("rates")}
            >
              <Layers size={14} aria-hidden="true" />
              <span>{zh ? "模型费率" : "Model Rates"}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "history"}
              data-active={tab === "history"}
              data-testid="credits-tab-history"
              className="credits-modal-tab"
              onClick={() => setTab("history")}
            >
              <Receipt size={14} aria-hidden="true" />
              <span>{zh ? "账单记录" : "Billing"}</span>
            </button>
          </div>

          <div className="credits-modal-close-wrap">
            {account?.authenticated && (
              <button
                type="button"
                className="credits-header-link"
                onClick={() => void openWebAccount()}
              >
                <span>{zh ? "网页账户" : "Web account"}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="credits-modal-close"
              aria-label={zh ? "关闭" : "Close"}
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div ref={bodyRef} className="credits-modal-body">
          {deviceLogin && (
            <div className="credits-device-banner" role="status">
              <div className="credits-device-banner-left">
                <span className="credits-device-code">{deviceLogin.userCode}</span>
                <span>
                  {zh
                    ? "请在已打开的浏览器中核对设备码并完成 Google 登录授权"
                    : "Confirm this device code in your browser to complete Google sign-in."}
                </span>
              </div>
              <div className="credits-device-banner-actions">
                <button
                  type="button"
                  className="credits-btn-ghost"
                  onClick={() => void window.studio.copyText(deviceLogin.verificationUrl)}
                >
                  {zh ? "复制登录链接" : "Copy link"}
                </button>
                <button
                  type="button"
                  className="credits-btn-ghost"
                  onClick={() =>
                    void window.studio.platformAuth({ action: "google-cancel" }).then(() => setDeviceLogin(undefined))
                  }
                >
                  {zh ? "取消" : "Cancel"}
                </button>
              </div>
            </div>
          )}

          {debtUnits > 0 && (
            <div className="credits-notice" data-tone="error" role="alert">
              <span>
                {zh
                  ? `当前账户存在 ${formatPlatformCredits(debtUnits, locale)} Credits 欠费，充值后将优先抵扣。`
                  : `Account has ${formatPlatformCredits(debtUnits, locale)} Credits outstanding balance.`}
              </span>
            </div>
          )}

          {notice && (
            <div className="credits-notice" data-tone={notice.tone} role="status">
              <span>{notice.text}</span>
              {notice.tone === "success" && account?.authenticated && (
                <button
                  type="button"
                  className="credits-btn-ghost"
                  disabled={refreshing}
                  onClick={() => void loadAccount(tab === "history")}
                >
                  {zh ? "立即刷新" : "Refresh now"}
                </button>
              )}
            </div>
          )}

          {tab === "topup" && (
            <div className="credits-store">
              <div className="credits-store-banner">
                <div className="credits-store-title-group">
                  <h1>
                    <span>{zh ? "积分超市" : "Credits Store"}</span>
                    <span className="credits-store-title-accent">{zh ? "限时特惠" : "Limited Offer"}</span>
                  </h1>
                  <div className="credits-store-subrow">
                    <span className="credits-promo-chip">
                      <Sparkles size={11} aria-hidden="true" />
                      <span>{zh ? "全场直降 20% 起" : "Save 20%+ Sitewide"}</span>
                    </span>
                    <span className="credits-store-subtext">
                      {zh
                        ? `免 Key 直连 ${totalModelCount} 款主力视频 / 图像 / 大模型 · 余额桌面端与 API 通用`
                        : `Keyless access to ${totalModelCount} flagship video, image & chat models · Shared across Desktop & API`}
                    </span>
                  </div>
                </div>

                <div className="credits-countdown-wrap">
                  <div className="credits-countdown-kicker">
                    <span className="credits-live-dot" aria-hidden="true" />
                    <span>{zh ? "本轮限时特惠倒计时" : "Offer ends in"}</span>
                  </div>
                  <div
                    className="credits-countdown"
                    data-testid="credits-promo-countdown"
                    aria-label={zh ? "限时特惠倒计时" : "Promotion countdown"}
                  >
                    <div className="credits-countdown-cell">
                      <strong>{countdown.days}</strong>
                      <span>{zh ? "天" : "D"}</span>
                    </div>
                    <span className="credits-countdown-sep" aria-hidden="true">:</span>
                    <div className="credits-countdown-cell">
                      <strong>{countdown.hours}</strong>
                      <span>{zh ? "时" : "H"}</span>
                    </div>
                    <span className="credits-countdown-sep" aria-hidden="true">:</span>
                    <div className="credits-countdown-cell">
                      <strong>{countdown.minutes}</strong>
                      <span>{zh ? "分" : "M"}</span>
                    </div>
                    <span className="credits-countdown-sep" aria-hidden="true">:</span>
                    <div className="credits-countdown-cell">
                      <strong>{countdown.seconds}</strong>
                      <span>{zh ? "秒" : "S"}</span>
                    </div>
                  </div>
                </div>
              </div>

              <section className="credits-zone credits-zone--blue" data-testid="credits-zone-creator">
                <div className="credits-zone-head">
                  <div className="credits-zone-title">
                    <Zap size={18} className="credits-zone-icon credits-zone-icon--blue" aria-hidden="true" />
                    <h3>{zh ? "创作者通用积分包" : "Creator Universal Credit Packs"}</h3>
                  </div>
                  <span className="credits-zone-sub">
                    {zh
                      ? `全站 ${totalModelCount} 款模型通用，官方直连价 8 折起 · 随充随用永不过期`
                      : `Works with all ${totalModelCount} models · Save 20% vs direct API · Never expires`}
                  </span>
                </div>
                <div className="credits-deal-grid credits-deal-grid--4">
                  {creatorPacks.map((pack) => renderPackCard(pack, "blue"))}
                </div>
              </section>

              <div className="credits-zone-divider">
                <button
                  type="button"
                  className="credits-more-pill"
                  onClick={() => jumpToRates("all")}
                >
                  <span>{zh ? `查看全部 ${totalModelCount} 款模型特惠价` : `Compare all ${totalModelCount} discounted model rates`}</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>

              {studioPacks.length > 0 && (
                <section className="credits-zone credits-zone--purple" data-testid="credits-zone-studio">
                  <div className="credits-zone-head">
                    <div className="credits-zone-title">
                      <Gem size={18} className="credits-zone-icon credits-zone-icon--purple" aria-hidden="true" />
                      <h3>{zh ? "工作室大额专享包" : "Studio & High-Volume Packs"}</h3>
                    </div>
                    <span className="credits-zone-sub">
                      {zh
                        ? "长片批量生成与 API 高并发首选 · 最高单笔立省 $1,250 · 即时到账"
                        : "Built for batch production & high-concurrency API · Save up to $1,250 · Instant delivery"}
                    </span>
                  </div>

                  <div className="credits-deal-grid credits-deal-grid--2">
                    {studioPacks.map((pack) => renderPackCard(pack, "purple"))}
                  </div>

                  <div className="credits-spotlight-strip">
                    <button
                      type="button"
                      className="credits-spotlight-item"
                      onClick={() => jumpToRates("video")}
                    >
                      <span className="credits-spotlight-name">Seedance 2.5 Flash</span>
                      <div className="credits-spotlight-row">
                        <span className="credits-spotlight-price">$0.0384/{zh ? "秒" : "s"}</span>
                        <em>-20%</em>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="credits-spotlight-item"
                      onClick={() => jumpToRates("video")}
                    >
                      <span className="credits-spotlight-name">MAGI-2 1080p</span>
                      <div className="credits-spotlight-row">
                        <span className="credits-spotlight-price">$0.08/{zh ? "秒" : "s"}</span>
                        <em>-20%</em>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="credits-spotlight-item"
                      onClick={() => jumpToRates("image")}
                    >
                      <span className="credits-spotlight-name">Nano Banana 3</span>
                      <div className="credits-spotlight-row">
                        <span className="credits-spotlight-price">$0.08/{zh ? "张" : "img"}</span>
                        <em>-20%</em>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="credits-spotlight-item"
                      onClick={() => jumpToRates("llm")}
                    >
                      <span className="credits-spotlight-name">DeepSeek V4.1 Flash</span>
                      <div className="credits-spotlight-row">
                        <span className="credits-spotlight-price">$0.114/1M</span>
                        <em>-60%</em>
                      </div>
                    </button>
                  </div>
                </section>
              )}

              <div className="credits-pay-methods" data-testid="credits-payment-methods">
                <div className="credits-pay-methods-head">
                  <span>{zh ? "支持的支付方式" : "Accepted payment methods"}</span>
                  <span>{zh ? "安全加密结算 · 即时到账 · 无月费永不过期" : "Encrypted checkout · Instant delivery · Never expires"}</span>
                </div>
                <div className="credits-pay-methods-grid">
                  {PAYMENT_METHOD_ORDER.map((method) => (
                    <div key={method.key} className="credits-pm-chip" data-payment-method={method.key}>
                      <span
                        className="credits-pm-badge"
                        data-square={method.square ? "true" : undefined}
                        aria-hidden="true"
                        dangerouslySetInnerHTML={{ __html: PAYMENT_ICONS[method.key] }}
                      />
                      <span className="credits-pm-name">{zh ? method.labelZh : method.labelEn}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === "rates" && (
            <div className="credits-rates-view">
              <div className="credits-rates-promo-strip">
                <div className="credits-rates-promo-copy">
                  <span className="credits-promo-chip">
                    <Sparkles size={11} aria-hidden="true" />
                    <span>{zh ? "限时优惠价" : "Promo Pricing"}</span>
                  </span>
                  <strong>
                    {zh
                      ? `全部 ${totalModelCount} 款视频 / 图片 / 对话大模型直降 20% 起，DeepSeek V4.1 Flash 低至 4 折`
                      : `All ${totalModelCount} video, image & LLM models discounted 20%+ vs official direct rates`}
                  </strong>
                </div>
                <button
                  type="button"
                  className="credits-rates-cta"
                  onClick={() => setTab("topup")}
                >
                  <Gift size={13} aria-hidden="true" />
                  <span>{zh ? "前往积分特惠" : "View Credit Deals"}</span>
                </button>
              </div>

              <div className="credits-rates-toolbar" data-testid="credits-rates-toolbar">
                <div className="credits-rates-filters" role="group" aria-label={zh ? "模型分类" : "Model category"}>
                  {(
                    [
                      { id: "all", label: zh ? "全部" : "All", count: totalModelCount },
                      { id: "video", label: zh ? "视频" : "Video", count: videoModels.length },
                      { id: "image", label: zh ? "图片" : "Image", count: imageModels.length },
                      { id: "llm", label: zh ? "对话大模型" : "LLM", count: chatModels.length },
                      { id: "audio", label: zh ? "音频" : "Audio", count: audioModels.length },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      className="credits-filter-pill"
                      data-active={rateCategory === cat.id}
                      data-testid={`credits-rate-filter-${cat.id}`}
                      onClick={() => setRateCategory(cat.id)}
                    >
                      <span>{cat.label}</span>
                      <span className="credits-filter-count">{cat.count}</span>
                    </button>
                  ))}
                </div>
                <label className="credits-rates-search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    type="search"
                    value={rateQuery}
                    onChange={(e) => setRateQuery(e.target.value)}
                    placeholder={zh ? "搜索模型名称、ID 或厂商…" : "Search model, ID, or vendor…"}
                    aria-label={zh ? "搜索模型" : "Search models"}
                  />
                </label>
              </div>

              {!hasAnyRateMatch && (
                <div className="credits-empty">
                  {zh ? "未找到匹配的模型，试试搜索 claude、gpt、gemini、magi-2 或 nano-banana。" : "No matching models. Try claude, gpt, gemini, magi-2, or nano-banana."}
                </div>
              )}

              {showVideoSection && (
                <div className="credits-section" data-testid="credits-rates-video">
                  <div className="credits-section-head">
                    <h3>{zh ? `视频生成模型（${filteredVideoModels.length} 款）` : `Video models (${filteredVideoModels.length})`}</h3>
                    <span>{zh ? "按生成秒数计费 · 1 Credit = $0.10" : "Billed per second · 1 Credit = $0.10"}</span>
                  </div>
                  <div className="credits-rate-table-wrap">
                    <table className="credits-rate-table">
                      <thead>
                        <tr>
                          <th>{zh ? "模型" : "Model"}</th>
                          <th>{zh ? "规格" : "Specification"}</th>
                          <th className="is-right">{zh ? "OpenKino 价格" : "OpenKino Price"}</th>
                          <th className="is-right">{zh ? "官方原价" : "Official Price"}</th>
                          <th className="is-right">{zh ? "节省" : "Save"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredVideoModels.map((model) => {
                          const usd = model.listUsdPerSecond ?? model.creditsPerSecond / 100;
                          const ratio = model.officialDiscountRatio ?? 0.8;
                          const official = usd / ratio;
                          const save = savePercent(ratio);
                          return (
                            <tr key={model.id} data-rate-model={model.id}>
                              <td>
                                <div className="credits-table-model">
                                  <strong>{model.name}</strong>
                                  {model.vendor && <span className="credits-table-vendor">{model.vendor}</span>}
                                </div>
                                <small className="credits-table-id">
                                  {model.id} · {zh ? `最长 ${model.maxDuration}s` : `up to ${model.maxDuration}s`}
                                </small>
                              </td>
                              <td className="credits-table-spec">{zh ? model.specZh : model.specEn}</td>
                              <td className="is-right credits-table-num">
                                <strong>
                                  {formatUsdRate(usd)} <span className="credits-table-unit">/ {zh ? "秒" : "s"}</span>
                                </strong>
                                <small>
                                  {formatCreditsRate(usd, locale)} Credits / {zh ? "秒" : "s"}
                                </small>
                              </td>
                              <td className="is-right credits-table-official">
                                <s>{formatUsdRate(official)}</s> <span className="credits-table-unit">/ {zh ? "秒" : "s"}</span>
                              </td>
                              <td className="is-right">
                                <span className="credits-save-pill">{save}% ↓</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {showImageSection && (
                <div className="credits-section" data-testid="credits-rates-image">
                  <div className="credits-section-head">
                    <h3>{zh ? `图片生成模型（${filteredImageModels.length} 款）` : `Image models (${filteredImageModels.length})`}</h3>
                    <span>{zh ? "按生成张数计费 · 1 Credit = $0.10" : "Billed per image · 1 Credit = $0.10"}</span>
                  </div>
                  <div className="credits-rate-table-wrap">
                    <table className="credits-rate-table">
                      <thead>
                        <tr>
                          <th>{zh ? "模型" : "Model"}</th>
                          <th>{zh ? "规格" : "Specification"}</th>
                          <th className="is-right">{zh ? "OpenKino 价格" : "OpenKino Price"}</th>
                          <th className="is-right">{zh ? "官方原价" : "Official Price"}</th>
                          <th className="is-right">{zh ? "节省" : "Save"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredImageModels.map((model) => {
                          const usd = model.listUsdPerImage ?? model.creditsPerImage / 100;
                          const ratio = model.officialDiscountRatio ?? 0.8;
                          const official = usd / ratio;
                          const save = savePercent(ratio);
                          return (
                            <tr key={model.id} data-rate-model={model.id}>
                              <td>
                                <div className="credits-table-model">
                                  <strong>{model.name}</strong>
                                  {model.vendor && <span className="credits-table-vendor">{model.vendor}</span>}
                                </div>
                                <small className="credits-table-id">{model.id}</small>
                              </td>
                              <td className="credits-table-spec">{zh ? model.specZh : model.specEn}</td>
                              <td className="is-right credits-table-num">
                                <strong>
                                  {formatUsdRate(usd)} <span className="credits-table-unit">/ {zh ? "张" : "img"}</span>
                                </strong>
                                <small>
                                  {formatCreditsRate(usd, locale)} Credits / {zh ? "张" : "img"}
                                </small>
                              </td>
                              <td className="is-right credits-table-official">
                                <s>{formatUsdRate(official)}</s> <span className="credits-table-unit">/ {zh ? "张" : "img"}</span>
                              </td>
                              <td className="is-right">
                                <span className="credits-save-pill">{save}% ↓</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {showChatSection && (
                <div className="credits-section" data-testid="credits-rates-llm">
                  <div className="credits-section-head">
                    <h3>{zh ? `内置 Agent 对话大模型（${filteredChatModels.length} 款）` : `Built-in Agent LLMs (${filteredChatModels.length})`}</h3>
                    <span>{zh ? "单位：每百万 tokens（1 Credit = $0.10）" : "Per 1M tokens (1 Credit = $0.10)"}</span>
                  </div>
                  <div className="credits-rate-table-wrap">
                    <table className="credits-rate-table credits-rate-table-llm">
                      <thead>
                        <tr>
                          <th>{zh ? "模型" : "Model"}</th>
                          <th className="is-right">{zh ? "输入 / 百万 tokens" : "Input / 1M"}</th>
                          <th className="is-right">{zh ? "输出 / 百万 tokens" : "Output / 1M"}</th>
                          <th className="is-right">{zh ? "缓存读取 / 百万" : "Cache read / 1M"}</th>
                          <th className="is-right">{zh ? "节省" : "Save"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredChatModels.map((model) => {
                          const inputUsd = model.inputUsdPerMillion ?? 0;
                          const outputUsd = model.outputUsdPerMillion ?? 0;
                          const cacheUsd = model.cacheReadUsdPerMillion ?? 0;
                          const ratio = model.officialDiscountRatio ?? 0.8;
                          const save = savePercent(ratio);
                          return (
                            <tr key={model.id} data-rate-model={model.id}>
                              <td>
                                <div className="credits-table-model">
                                  <strong>{model.name}</strong>
                                  {model.vendor && <span className="credits-table-vendor">{model.vendor}</span>}
                                  <span className="credits-table-ctx">{formatContextWindow(model.contextWindow)}</span>
                                </div>
                                <small className="credits-table-id">{model.id}</small>
                              </td>
                              <td className="is-right credits-table-num">
                                <strong>{formatUsdRate(inputUsd)}</strong>
                                <small>
                                  {formatCreditsRate(inputUsd, locale)} Credits · <s>{formatUsdRate(inputUsd / ratio)}</s>
                                </small>
                              </td>
                              <td className="is-right credits-table-num">
                                <strong>{formatUsdRate(outputUsd)}</strong>
                                <small>
                                  {formatCreditsRate(outputUsd, locale)} Credits · <s>{formatUsdRate(outputUsd / ratio)}</s>
                                </small>
                              </td>
                              <td className="is-right credits-table-num">
                                <strong>{formatUsdRate(cacheUsd)}</strong>
                                <small>{formatCreditsRate(cacheUsd, locale)} Credits</small>
                              </td>
                              <td className="is-right">
                                <span className="credits-save-pill">{save}% ↓</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {showAudioSection && (
                <div className="credits-section" data-testid="credits-rates-audio">
                  <div className="credits-section-head">
                    <h3>{zh ? `音频与音乐模型（${filteredAudioModels.length} 款）` : `Audio models (${filteredAudioModels.length})`}</h3>
                    <span>{zh ? "按生成曲目计费 · 1 Credit = $0.10" : "Billed per track · 1 Credit = $0.10"}</span>
                  </div>
                  <div className="credits-rate-table-wrap">
                    <table className="credits-rate-table">
                      <thead>
                        <tr>
                          <th>{zh ? "模型" : "Model"}</th>
                          <th>{zh ? "规格" : "Specification"}</th>
                          <th className="is-right">{zh ? "OpenKino 价格" : "OpenKino Price"}</th>
                          <th className="is-right">{zh ? "官方原价" : "Official Price"}</th>
                          <th className="is-right">{zh ? "节省" : "Save"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAudioModels.map((model) => {
                          const usd = model.listUsdPerTrack ?? model.creditsPerTrack / 100;
                          const ratio = model.officialDiscountRatio ?? 0.8;
                          const official = usd / ratio;
                          const save = savePercent(ratio);
                          return (
                            <tr key={model.id} data-rate-model={model.id}>
                              <td>
                                <div className="credits-table-model">
                                  <strong>{model.name}</strong>
                                  {model.vendor && <span className="credits-table-vendor">{model.vendor}</span>}
                                </div>
                                <small className="credits-table-id">{model.id}</small>
                              </td>
                              <td className="credits-table-spec">{zh ? model.specZh : model.specEn}</td>
                              <td className="is-right credits-table-num">
                                <strong>
                                  {formatUsdRate(usd)} <span className="credits-table-unit">/ {zh ? "首" : "track"}</span>
                                </strong>
                                <small>
                                  {formatCreditsRate(usd, locale)} Credits / {zh ? "首" : "track"}
                                </small>
                              </td>
                              <td className="is-right credits-table-official">
                                <s>{formatUsdRate(official)}</s> <span className="credits-table-unit">/ {zh ? "首" : "track"}</span>
                              </td>
                              <td className="is-right">
                                <span className="credits-save-pill">{save}% ↓</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "history" && (
            <div className="credits-history-view">
              {!account?.authenticated ? (
                <div className="credits-empty-card">
                  <p>
                    {zh
                      ? "登录 OpenKino 账号后即可查看充值订单与积分流水明细。"
                      : "Sign in to view your recharge orders and credit ledger."}
                  </p>
                  <button
                    type="button"
                    className="credits-deal-cta credits-deal-cta--blue credits-empty-cta"
                    onClick={() => void startGoogleSignIn()}
                  >
                    {zh ? "使用 Google 登录" : "Sign in with Google"}
                  </button>
                </div>
              ) : (
                <>
                  <div className="credits-section">
                    <div className="credits-section-head">
                      <h3>{zh ? "最近充值订单" : "Recent recharge orders"}</h3>
                      <span>{zh ? `共 ${(account.orders ?? []).length} 笔` : `${(account.orders ?? []).length} orders`}</span>
                    </div>
                    {!(account.orders ?? []).length ? (
                      <div className="credits-empty">{zh ? "暂无充值订单" : "No recharge orders yet."}</div>
                    ) : (
                      <div className="credits-history-list">
                        {(account.orders ?? []).slice(0, 12).map((order) => (
                          <div key={order.id} className="credits-history-row">
                            <div className="credits-history-meta">
                              <strong>
                                +{formatPlatformCredits(order.credits, locale)} Credits
                                {order.amount_minor ? ` · ${formatUsdMinor(order.amount_minor)}` : ""}
                              </strong>
                              <small>{formatTimestamp(order.created_at, locale)}</small>
                            </div>
                            <div className="credits-history-right">
                              <span className="credits-status-pill" data-status={order.status}>
                                {orderStatusLabel(order.status)}
                              </span>
                              {order.status === "pending" && order.checkout_url && (
                                <button
                                  type="button"
                                  className="credits-btn-ghost"
                                  onClick={() => void openWebAccount(order.checkout_url!)}
                                >
                                  <span>{zh ? "继续支付" : "Pay now"}</span>
                                  <ArrowUpRight size={12} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="credits-section">
                    <div className="credits-section-head">
                      <h3>{zh ? "积分流水明细" : "Credit ledger"}</h3>
                      <span>{zh ? `最近 ${(account.entries ?? []).length} 条` : `Latest ${(account.entries ?? []).length}`}</span>
                    </div>
                    {!(account.entries ?? []).length ? (
                      <div className="credits-empty">{zh ? "暂无积分变动记录" : "No credit activity yet."}</div>
                    ) : (
                      <div className="credits-history-list">
                        {(account.entries ?? []).slice(0, 20).map((entry, idx) => {
                          const delta = entry.available_delta;
                          const sign = delta > 0 ? "pos" : "neg";
                          return (
                            <div key={`${entry.reference}-${entry.created_at}-${idx}`} className="credits-history-row">
                              <div className="credits-history-meta">
                                <strong>{ledgerKindLabel(entry.kind)}</strong>
                                <small>{formatTimestamp(entry.created_at, locale)}</small>
                              </div>
                              <div className="credits-history-right">
                                <span className="credits-delta" data-sign={sign}>
                                  {delta > 0 ? "+" : ""}
                                  {formatPlatformCredits(delta, locale)} Credits
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}
