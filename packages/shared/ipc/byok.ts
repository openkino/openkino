import { openkinoCatalog, openkinoCatalogDescription } from "../models/openkino-catalog";
export type ByokServiceId = "openkino" | "fal" | "openrouter" | "openai-compatible";
export type AgentModelRoute = "platform" | ByokServiceId;
export type ByokAuthScheme = "bearer" | "key";
export type ByokCapability = "chat" | "image" | "video" | "audio";

export interface ByokServiceDefinition {
  readonly id: ByokServiceId;
  readonly label: string;
  readonly featured: boolean;
  readonly defaultBaseUrl: string;
  readonly allowedHosts: readonly string[];
  readonly authScheme: ByokAuthScheme;
  readonly getKeyUrl?: string;
  readonly envVar: string;
  readonly supportsCustomModel: boolean;
  readonly capabilities: readonly ByokCapability[];
  readonly defaultChatModels: readonly {
    id: string;
    name: string;
    vendor?: string;
    contextWindow: number;
    maxOutputTokens: number;
    inputUsdPerMillion?: number;
    outputUsdPerMillion?: number;
    cacheReadUsdPerMillion?: number;
    /** Verified official model vendor direct API USD price per 1M tokens. */
    officialInputUsdPerMillion?: number | null;
    officialOutputUsdPerMillion?: number | null;
    officialCacheReadUsdPerMillion?: number | null;
    /** Legacy ratio field kept for test compatibility. */
    officialDiscountRatio?: number;
  }[];
  readonly defaultImageModels?: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    creditsPerImage: number;
    listUsdPerImage?: number;
    officialUsdPerImage?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
  readonly defaultVideoModels?: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    defaultDuration: number;
    maxDuration: number;
    creditsPerSecond: number;
    listUsdPerSecond?: number;
    officialUsdPerSecond?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
  readonly defaultAudioModels?: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    creditsPerTrack: number;
    listUsdPerTrack?: number;
    officialUsdPerTrack?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
  readonly defaultImageModel?: string;
  readonly defaultVideoModel?: string;
  readonly noteEn?: string;
  readonly noteZh?: string;
}

export const BYOK_SERVICE_IDS: readonly ByokServiceId[] = [
  "openkino",
  "fal",
  "openrouter",
  "openai-compatible",
] as const;

export const BYOK_SERVICES: readonly ByokServiceDefinition[] = [
  {
    id: "openkino",
    label: "OpenKino Cloud",
    featured: true,
    defaultBaseUrl: "https://desktop.openkino.app/v1",
    allowedHosts: ["desktop.openkino.app"],
    authScheme: "bearer",
    envVar: "OPENKINO_API_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video", "audio"],
    get defaultChatModels() { return openkinoCatalog().data.filter(m => m.kind === 'chat').map(m => ({id:m.id,name:m.name,contextWindow:m.context_window!,maxOutputTokens:m.max_output_tokens!})); },
    get defaultImageModels() { return openkinoCatalog().data.filter(m => m.kind === 'image').map(m => ({id:`openkino/${m.id}`,name:m.name,specEn:openkinoCatalogDescription(m),specZh:openkinoCatalogDescription(m),creditsPerImage:m.credits_per_image!})); },
    get defaultVideoModels() { return openkinoCatalog().data.filter(m => m.kind === 'video').map(m => ({id:`openkino/${m.id}`,name:m.name,specEn:openkinoCatalogDescription(m),specZh:openkinoCatalogDescription(m),defaultDuration:m.capabilities!.default_duration_sec!,maxDuration:m.capabilities!.max_duration_sec!,creditsPerSecond:m.credits_per_second!})); },
    get defaultAudioModels() { return openkinoCatalog().data.filter(m => m.kind === 'audio').map(m => ({id:`openkino/${m.id}`,name:m.name,specEn:openkinoCatalogDescription(m),specZh:openkinoCatalogDescription(m),creditsPerTrack:m.credits_per_generation!})); },
    defaultImageModel: "openkino/nano-banana-3",
    defaultVideoModel: "openkino/magi-2",
    noteEn: "Sign in once with Google OAuth to use all 20 LLMs, 8 image, 8 video & Suno music models directly in OpenKino Desktop — no API key required.",
    noteZh: "使用 Google 授权登录 OpenKino 账号，即可免 Key 直接在桌面端使用全部 20 款大模型、8 款图模型、8 款视频模型与 Suno 音乐模型。",
  },
  {
    id: "fal",
    label: "fal.ai",
    featured: true,
    defaultBaseUrl: "https://fal.run/openrouter/router/openai/v1",
    allowedHosts: ["fal.run", "queue.fal.run", "api.fal.ai", "rest.alpha.fal.ai"],
    authScheme: "key",
    getKeyUrl: "https://fal.ai/dashboard/keys",
    envVar: "FAL_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video", "audio"],
    defaultChatModels: [
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", contextWindow: 200000, maxOutputTokens: 16384 },
      { id: "openai/gpt-4o", name: "GPT-4o", contextWindow: 128000, maxOutputTokens: 16384 },
      { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", contextWindow: 1000000, maxOutputTokens: 65536 },
      { id: "deepseek/deepseek-chat", name: "DeepSeek Chat", contextWindow: 128000, maxOutputTokens: 8192 },
    ],
    defaultImageModel: "fal-ai/flux/schnell",
    defaultVideoModel: "fal-ai/kling-video/v2.1/master/text-to-video",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    featured: true,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    allowedHosts: ["openrouter.ai"],
    authScheme: "bearer",
    getKeyUrl: "https://openrouter.ai/settings/keys",
    envVar: "OPENROUTER_API_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video"],
    defaultChatModels: [
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", contextWindow: 200000, maxOutputTokens: 16384 },
      { id: "openai/gpt-4o", name: "GPT-4o", contextWindow: 128000, maxOutputTokens: 16384 },
      { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", contextWindow: 1000000, maxOutputTokens: 65536 },
      { id: "deepseek/deepseek-chat", name: "DeepSeek Chat", contextWindow: 128000, maxOutputTokens: 8192 },
    ],
    defaultImageModel: "openrouter/openai/gpt-image-1",
    noteEn: "Local audio/video reference uploads require OpenKino Cloud or fal.ai.",
    noteZh: "本地音视频参考素材请使用 OpenKino 云端账号或 fal.ai。",
  },
  {
    id: "openai-compatible",
    label: "Custom OpenAI-compatible",
    featured: false,
    defaultBaseUrl: "",
    allowedHosts: [],
    authScheme: "bearer",
    getKeyUrl: "",
    envVar: "OPENKINO_CUSTOM_API_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video"],
    defaultChatModels: [
      { id: "gpt-4o", name: "Default model", contextWindow: 128000, maxOutputTokens: 8192 },
    ],
  },
] as const;

const BYOK_SERVICE_MAP: Readonly<Record<ByokServiceId, ByokServiceDefinition>> = Object.fromEntries(
  BYOK_SERVICES.map(service => [service.id, service]),
) as Record<ByokServiceId, ByokServiceDefinition>;

const CUSTOM_BASE_URL_SUFFIXES = [
  "/chat/completions",
  "/images/generations",
  "/videos/generations",
  "/models",
] as const;

export function byokService(id: ByokServiceId): ByokServiceDefinition {
  const found = BYOK_SERVICE_MAP[id];
  if (!found) {
    throw new Error(`Unknown BYOK service: ${String(id)}`);
  }
  return found;
}

export function isByokServiceId(value: unknown): value is ByokServiceId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(BYOK_SERVICE_MAP, value);
}

export function normalizeCustomBaseUrl(raw: string): string {
  let normalized = raw.trim().replace(/\/+$/, "");
  if (!normalized) return "";
  const lower = normalized.toLowerCase();
  for (const suffix of CUSTOM_BASE_URL_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      normalized = normalized.slice(0, -suffix.length).replace(/\/+$/, "");
      break;
    }
  }
  return normalized;
}

function stripBracketsAndZone(ip: string): string {
  let value = ip.trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) {
    value = value.slice(1, -1);
  }
  const zoneIndex = value.indexOf("%");
  if (zoneIndex !== -1) {
    value = value.slice(0, zoneIndex);
  }
  return value;
}

function parseIpv4(raw: string): readonly [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw);
  if (!match) return null;
  const octets = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
  ] as const;
  for (const octet of octets) {
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
  }
  return octets;
}

function isPrivateOrReservedIpv4(a: number, b: number, c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
  return false;
}

function parseIpv6(raw: string): readonly number[] | null {
  if (!raw.includes(":")) return null;
  let working = raw;
  let embeddedIpv4Words: [number, number] | null = null;
  const lastColon = working.lastIndexOf(":");
  const tail = working.slice(lastColon + 1);
  if (tail.includes(".")) {
    const ipv4 = parseIpv4(tail);
    if (!ipv4) return null;
    embeddedIpv4Words = [(ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]];
    working = working.slice(0, lastColon);
    if (working.endsWith(":")) {
      // Preserve trailing `::` compression marker (e.g. `::127.0.0.1` -> `::`)
      working = `${working}:`;
    }
  }

  const targetGroups = embeddedIpv4Words ? 6 : 8;
  const doubleColonParts = working.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(":");
    const result: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      result.push(Number.parseInt(part, 16));
    }
    return result;
  };

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseSegmentList(doubleColonParts[0]);
    const right = parseSegmentList(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = targetGroups - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    const parsed = parseSegmentList(working);
    if (!parsed || parsed.length !== targetGroups) return null;
    groups = parsed;
  }

  if (embeddedIpv4Words) {
    groups.push(embeddedIpv4Words[0], embeddedIpv4Words[1]);
  }
  return groups.length === 8 ? groups : null;
}

function isPrivateOrReservedIpv6(groups: readonly number[]): boolean {
  const allZeroPrefix5 =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0;

  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix5 && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix5 && groups[5] === 0xffff) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isPrivateOrReservedIpv4(a, b, c, d);
  }

  // ::/96 (deprecated IPv4-compatible IPv6)
  if (allZeroPrefix5 && groups[5] === 0) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isPrivateOrReservedIpv4(a, b, c, d);
  }

  // 64:ff9b::/96 (NAT64)
  if (
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isPrivateOrReservedIpv4(a, b, c, d);
  }

  // fc00::/7 (Unique Local Address)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local)
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated site-local)
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((groups[0] & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (Documentation)
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
  // 100::/64 (Discard-only)
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = stripBracketsAndZone(ip);
  const ipv4 = parseIpv4(cleaned);
  if (ipv4) {
    return isPrivateOrReservedIpv4(ipv4[0], ipv4[1], ipv4[2], ipv4[3]);
  }
  const ipv6 = parseIpv6(cleaned);
  if (ipv6) {
    return isPrivateOrReservedIpv6(ipv6);
  }
  return false;
}

export function isLoopbackHost(hostname: string): boolean {
  const cleaned = stripBracketsAndZone(hostname);
  return cleaned === "localhost" || cleaned === "127.0.0.1" || cleaned === "::1";
}

function isIpLiteral(hostname: string): boolean {
  const cleaned = stripBracketsAndZone(hostname);
  return parseIpv4(cleaned) !== null || parseIpv6(cleaned) !== null;
}

export function validateSafeBaseUrl(
  raw: string,
): { ok: true; url: URL; isLoopback: boolean } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: "Base URL is required." };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Invalid base URL." };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "Base URL must use https:// (or http:// for localhost)." };
  }

  if (url.username || url.password) {
    return { ok: false, reason: "Base URL must not include embedded credentials." };
  }

  const host = url.hostname.toLowerCase();
  if (!host) {
    return { ok: false, reason: "Base URL must include a host." };
  }

  if (host === "openfilm.dev" || host.endsWith(".openfilm.dev")) {
    return { ok: false, reason: "Host openfilm.dev is not allowed." };
  }

  const isLoopback = isLoopbackHost(host);
  if (!isLoopback && url.protocol !== "https:") {
    return { ok: false, reason: "Non-loopback base URL must use https://." };
  }

  if (isIpLiteral(host) && !isLoopback && isPrivateOrReservedIp(host)) {
    return { ok: false, reason: "Private or reserved IP addresses are not allowed." };
  }

  return { ok: true, url, isLoopback };
}

export function parseByokModelId(model: string): { service: ByokServiceId; upstreamModel: string } | null {
  const trimmed = model.trim();
  const slash = trimmed.indexOf("/");
  if (slash <= 0) return null;
  const prefix = trimmed.slice(0, slash);
  const upstreamModel = trimmed.slice(slash + 1).trim();
  if (!upstreamModel || !isByokServiceId(prefix)) return null;
  return { service: prefix, upstreamModel };
}

export function maskApiKeyHint(key: string): string {
  const trimmed = key.trim();
  return trimmed.length >= 8 ? `••••${trimmed.slice(-4)}` : "••••";
}
