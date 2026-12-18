import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AgentSource } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { TurnWebhookStatus } from '../../../../packages/shared/ipc/turn-webhook';
import type { ActivitySignal } from '../../../../packages/shared/ipc/project-activity';
import type { PendingCard } from './external-approvals';

/**
 * Notifies an external URL when a built-in Agent turn ends or stops on a card the user must answer, so a supervising
 * bot (for example an Orca reviewer) wakes up at once instead of polling agent_chat_wait on a timer.
 */

/** What the chat service reports, once per turn end and once per stretch of cards/forms waiting on the user. */
export type AgentTurnEvent = {
  activity?: ActivitySignal;
  current?: () => boolean;
  event: 'turn_finished' | 'waiting_user';
  status: 'done' | 'failed' | 'stopped' | 'waiting_user';
  projectId: string;
  chatId: string;
  turnId: string;
  source: AgentSource;
  model: string;
  startedAt: number;
  endedAt?: number;
  /** The turn's last assistant message so far, untruncated; the payload trims it. */
  reply: string;
  /** waiting_user only: the cards and forms the turn is blocked on. */
  cards?: PendingCard[];
};

/** What the webhook tells about a waiting card: enough to decide, never local paths or tool targets. */
export type TurnWebhookCard = Pick<PendingCard, 'id' | 'kind' | 'paid' | 'title' | 'respondable'> &
  Partial<Pick<PendingCard, 'credits' | 'unpricedCount' | 'toolName'>>;

export type TurnWebhookPayload = Partial<ActivitySignal> & {
  event: AgentTurnEvent['event'];
  status: AgentTurnEvent['status'];
  projectId: string;
  projectName?: string;
  chatId: string;
  turnId: string;
  source: AgentSource;
  model: string;
  timestamp: string;
  startedAt: string;
  endedAt?: string;
  reply: string;
  replyTruncated: boolean;
  cards?: TurnWebhookCard[];
};

export const TURN_WEBHOOK_REPLY_LIMIT = 500;

export function buildTurnWebhookPayload(
  event: AgentTurnEvent,
  projectName: string | undefined,
  now: number = Date.now(),
): TurnWebhookPayload {
  const reply = event.reply.trim();
  // Count code points, not UTF-16 units, so CJK and emoji are not split in half.
  const chars = Array.from(reply);
  return {
    ...event.activity,
    event: event.event,
    status: event.status,
    projectId: event.projectId,
    ...(projectName ? { projectName } : {}),
    chatId: event.chatId,
    turnId: event.turnId,
    source: event.source,
    model: event.model,
    timestamp: new Date(now).toISOString(),
    startedAt: new Date(event.startedAt).toISOString(),
    ...(event.endedAt ? { endedAt: new Date(event.endedAt).toISOString() } : {}),
    reply: chars.length > TURN_WEBHOOK_REPLY_LIMIT ? chars.slice(0, TURN_WEBHOOK_REPLY_LIMIT).join('') : reply,
    replyTruncated: chars.length > TURN_WEBHOOK_REPLY_LIMIT,
    ...(event.cards
      ? {
          cards: event.cards.map(card => ({
            id: card.id,
            kind: card.kind,
            paid: card.paid,
            ...(card.credits !== undefined ? { credits: card.credits } : {}),
            ...(card.unpricedCount ? { unpricedCount: card.unpricedCount } : {}),
            title: card.title.slice(0, 200),
            ...(card.toolName ? { toolName: card.toolName } : {}),
            respondable: card.respondable,
          })),
        }
      : {}),
  };
}

/** Accepts only absolute http(s) URLs; returns the normalized URL or throws without echoing the input. */
export function validateTurnWebhookUrl(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Webhook URL must be a string');
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) throw new Error('Webhook URL is empty or too long');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Webhook URL is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Webhook URL must use http or https');
  return url.toString();
}

type Cipher = { encryptString(text: string): Buffer; decryptString(data: Buffer): string };
type StoredWebhook = { enabled?: boolean; url?: string };

/**
 * The webhook settings in <dataRoot>/agent/turn-webhook.json: `enabled` (default false) and `url`, sealed with the
 * local cipher because a webhook URL often carries its own token. The URL never goes back to the renderer.
 */
export class TurnWebhookSettings {
  private enabled = false;

  private url: string | undefined;

  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher,
  ) {}

  async load(): Promise<TurnWebhookStatus> {
    try {
      const stored = JSON.parse(await readFile(this.file, 'utf8')) as StoredWebhook;
      this.enabled = stored.enabled === true;
      this.url = undefined;
      if (typeof stored.url === 'string' && stored.url) {
        try {
          this.url = validateTurnWebhookUrl(this.cipher.decryptString(Buffer.from(stored.url, 'base64')));
        } catch {
          console.warn('[turn-webhook] stored webhook URL could not be read; set it again in Settings');
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        console.warn('[turn-webhook] settings file could not be read; webhook stays off');
    }
    return this.status();
  }

  status(): TurnWebhookStatus {
    return { enabled: this.enabled, configured: Boolean(this.url) };
  }

  /** The URL to post to, only while the webhook is on. */
  target(): string | undefined {
    return this.enabled ? this.url : undefined;
  }

  /** `url: ""` clears the stored URL; an omitted field keeps its value. */
  save(input: { enabled?: unknown; url?: unknown }): Promise<TurnWebhookStatus> {
    const run = async () => {
      if (input.enabled !== undefined && typeof input.enabled !== 'boolean') throw new Error('Invalid webhook switch');
      const enabled = input.enabled ?? this.enabled;
      const url =
        input.url === undefined
          ? this.url
          : typeof input.url === 'string' && !input.url.trim()
            ? undefined
            : validateTurnWebhookUrl(input.url);
      const stored: StoredWebhook = {
        enabled,
        ...(url ? { url: this.cipher.encryptString(url).toString('base64') } : {}),
      };
      await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temp = `${this.file}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(stored) + '\n', { mode: 0o600 });
      await rename(temp, this.file);
      this.enabled = enabled;
      this.url = url;
      return this.status();
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }
}

export type TurnWebhookNotifierOptions = {
  target(): string | undefined;
  projectName?(projectId: string): string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Delays before each retry; its length is the number of retries. */
  retryDelaysMs?: number[];
  warn?(message: string): void;
  now?(): number;
};

/**
 * Returns a notify function that never throws and never blocks: it posts in the background with a short timeout and
 * a couple of retries, then logs one warning that names neither the URL nor the response body.
 */
export function createTurnWebhookNotifier({
  target,
  projectName,
  fetch: fetchImpl = fetch,
  timeoutMs = 5_000,
  retryDelaysMs = [1_000, 3_000],
  warn = message => console.warn(message),
  now = Date.now,
}: TurnWebhookNotifierOptions) {
  const deliver = async (url: string, body: string, current?: () => boolean) => {
    let reason = 'unknown error';
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      if (attempt > 0) await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt - 1]));
      try {
        if ((current && !current()) || target() !== url) return;
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'user-agent': 'OpenKino-TurnWebhook/1' },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        // Drain the body so the socket is released; its content is never read or logged.
        await response.body?.cancel().catch(() => {});
        if (response.ok) return;
        reason = `HTTP ${response.status}`;
        // A client error other than timeout/rate-limit will not change on retry.
        if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429)
          break;
      } catch (error) {
        // Only the error class: network errors can carry the host name in their message or cause.
        reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
      }
    }
    warn(`[turn-webhook] delivery failed after ${retryDelaysMs.length + 1} attempts: ${reason}`);
  };
  return (event: AgentTurnEvent): void => {
    let url: string | undefined;
    let body: string;
    try {
      url = target();
      if (!url) return;
      let name: string | undefined;
      try {
        name = projectName?.(event.projectId);
      } catch {
        name = undefined;
      }
      body = JSON.stringify(buildTurnWebhookPayload(event, name, now()));
    } catch {
      warn('[turn-webhook] could not build the notification');
      return;
    }
    void deliver(url, body, event.current).catch(() => warn('[turn-webhook] delivery failed: unexpected error'));
  };
}
