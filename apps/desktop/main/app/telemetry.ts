import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_TELEMETRY_ORIGIN = 'https://desktop.openkino.app';
export const TELEMETRY_TIMEOUT_MS = 5_000;
export const TELEMETRY_MAX_STRING_LENGTH = 120;

const SENSITIVE_KEY_PATTERN = /prompt|text|path|file|email|token|key|secret|url|cookie/i;
const INSTALL_ID_PATTERN = /^desktop-[a-f0-9-]{8,64}$/i;

export const RENDERER_TELEMETRY_EVENTS = [
  'home_banner_impression',
  'home_banner_clicked',
  'generation_model_selected',
  'view_switched',
  'agent_error_upgrade_clicked',
  'update_prompt_shown',
  'update_prompt_accepted',
] as const;

export type RendererTelemetryEvent = (typeof RENDERER_TELEMETRY_EVENTS)[number];

const ALLOWED_RENDERER_EVENTS = new Set<string>(RENDERER_TELEMETRY_EVENTS);

export type TelemetryPropertyValue = string | number | boolean;
export type TelemetryProperties = Record<string, unknown>;

export interface DesktopTelemetryOptions {
  dataRoot: string;
  appVersion: string;
  platformOrigin?: string;
  isEnabled: () => boolean;
  isSignedIn?: () => boolean;
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  platform?: string;
  arch?: string;
}

export function isAllowedRendererTelemetryEvent(event: unknown): event is RendererTelemetryEvent {
  return typeof event === 'string' && ALLOWED_RENDERER_EVENTS.has(event);
}

export function sanitizeTelemetryProperties(raw?: TelemetryProperties): Record<string, TelemetryPropertyValue> {
  const clean: Record<string, TelemetryPropertyValue> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
  for (const [key, value] of Object.entries(raw)) {
    if (!key || SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (typeof value === 'string') {
      clean[key] = value.slice(0, TELEMETRY_MAX_STRING_LENGTH);
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) clean[key] = value;
    } else if (typeof value === 'boolean') {
      clean[key] = value;
    }
  }
  return clean;
}

export function hashDesktopUserId(userId: string): string {
  return createHash('sha256').update(`openkino-desktop-uid:${userId}`).digest('hex');
}

function loadOrCreateInstallId(dataRoot: string): { id: string; firstLaunch: boolean } {
  const file = path.join(dataRoot, 'telemetry-id');
  try {
    const existing = readFileSync(file, 'utf8').trim();
    if (INSTALL_ID_PATTERN.test(existing)) {
      return { id: existing, firstLaunch: false };
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Unreadable file: generate an in-memory anonymous ID rather than breaking app startup.
      return { id: `desktop-${randomUUID()}`, firstLaunch: false };
    }
  }
  const id = `desktop-${randomUUID()}`;
  try {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(tmp, `${id}\n`, { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    // Non-fatal: startup must never fail if the telemetry ID file cannot be written.
  }
  return { id, firstLaunch: true };
}

export class DesktopTelemetry {
  readonly anonymousId: string;

  readonly isFirstLaunch: boolean;

  private identifiedId?: string;

  private lastIdentifiedSent?: string;

  private readonly endpoint: string;

  private readonly fetchImpl: typeof fetch;

  private readonly env: NodeJS.ProcessEnv;

  private readonly platform: string;

  private readonly arch: string;

  constructor(private readonly options: DesktopTelemetryOptions) {
    const loaded = loadOrCreateInstallId(options.dataRoot);
    this.anonymousId = loaded.id;
    this.isFirstLaunch = loaded.firstLaunch;
    const origin = (options.platformOrigin || DEFAULT_TELEMETRY_ORIGIN).replace(/\/+$/, '');
    this.endpoint = `${origin}/ph/e`;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.env = options.env ?? process.env;
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
  }

  get distinctId(): string {
    return this.identifiedId ?? this.anonymousId;
  }

  get enabled(): boolean {
    if (this.env.OPENKINO_TELEMETRY === '0') return false;
    return this.options.isEnabled() === true;
  }

  /** Associates events with a salted/pseudonymous ID (never raw email or raw userId). */
  identify(saltedDistinctId: string | undefined): void {
    const next =
      typeof saltedDistinctId === 'string' && saltedDistinctId.trim()
        ? saltedDistinctId.trim().slice(0, TELEMETRY_MAX_STRING_LENGTH)
        : undefined;
    this.identifiedId = next;
    if (!next || next === this.lastIdentifiedSent || !this.enabled) return;
    this.lastIdentifiedSent = next;
    this.send({
      event: '$identify',
      distinct_id: next,
      properties: {
        ...this.baseProperties(next),
        $anon_distinct_id: this.anonymousId,
      },
      timestamp: new Date().toISOString(),
    });
  }

  /** Identifies a signed-in platform user using server analyticsDistinctId or a salted SHA-256 hash. */
  identifyUser(userId: string | undefined, analyticsDistinctId?: string): void {
    if (typeof analyticsDistinctId === 'string' && analyticsDistinctId.trim()) {
      this.identify(analyticsDistinctId.trim());
      return;
    }
    if (typeof userId === 'string' && userId.trim()) {
      this.identify(hashDesktopUserId(userId.trim()));
      return;
    }
    this.identify(undefined);
  }

  captureStartup(): void {
    if (this.isFirstLaunch) this.capture('desktop_first_launch');
    this.capture('desktop_opened');
  }

  capture(event: string, properties?: TelemetryProperties): void {
    if (!this.enabled) return;
    if (typeof event !== 'string' || !event.trim() || event.length > TELEMETRY_MAX_STRING_LENGTH) return;
    const distinctId = this.distinctId;
    this.send({
      event: event.trim(),
      distinct_id: distinctId,
      properties: {
        ...sanitizeTelemetryProperties(properties),
        ...this.baseProperties(distinctId),
      },
      timestamp: new Date().toISOString(),
    });
  }

  captureRendererEvent(event: unknown, properties?: TelemetryProperties): boolean {
    if (!isAllowedRendererTelemetryEvent(event)) return false;
    this.capture(event, properties);
    return true;
  }

  private baseProperties(distinctId: string): Record<string, TelemetryPropertyValue> {
    return {
      distinct_id: distinctId,
      surface: 'desktop',
      app_version: this.options.appVersion.slice(0, TELEMETRY_MAX_STRING_LENGTH),
      os_platform: this.platform,
      os_arch: this.arch,
      signed_in: Boolean(this.options.isSignedIn?.()),
    };
  }

  private send(payload: Record<string, unknown>): void {
    try {
      const result = this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TELEMETRY_TIMEOUT_MS),
      });
      void Promise.resolve(result).catch(() => undefined);
    } catch {
      // Telemetry is strictly fire-and-forget; never propagate errors.
    }
  }
}
