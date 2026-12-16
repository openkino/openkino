import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AgentElicitation, AgentPart } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { ExternalApprovalPolicy } from '../../../../packages/shared/ipc/external-approvals';

/**
 * Lets an Agent outside OpenKino (through the desktop-control MCP tools) answer the approval cards a built-in Agent
 * turn is blocked on. Off by default; paid cards need their own switch and stay under a per-card credit ceiling.
 */

type ApprovalPart = Extract<AgentPart, { type: 'approval' }>;

/** One card or form a chat is waiting on, as outside Agents and the turn webhook see it. */
export type PendingCard = {
  id: string;
  kind: 'payment' | 'permission' | 'form';
  /** Approving may spend credits. */
  paid: boolean;
  /** Quoted credits for the whole card; absent when nothing (or not everything) has a platform quote. */
  credits?: number;
  /** Paid items billed by their supplier without a platform quote. */
  unpricedCount?: number;
  title: string;
  description?: string;
  /** Tool that asked (permission cards from a local agent CLI). */
  toolName?: string;
  target?: string;
  nodeIds?: string[];
  items?: { nodeId: string; title: string; kind: string; model: string; count: number; credits?: number }[];
  /** Field names of a form; forms are answered in the app. */
  fields?: string[];
  /** Whether agent_chat_respond_approval can answer it at all (forms cannot). */
  respondable: boolean;
};

/** Words a paid card title uses; a permission card that says them counts as paid even without a `paid` marker. */
const PAID_WORDS = /费用|积分|扣费|付费|credit|charge|cost|paid|billing/i;

export function summarizeApproval(card: {
  id: string;
  kind: ApprovalPart['kind'];
  payload: ApprovalPart['payload'];
}): PendingCard {
  if (card.kind === 'payment') {
    const payment = card.payload as Extract<ApprovalPart, { kind: 'payment' }>['payload'];
    const nodeIds = [...new Set([payment.anchorNodeId, ...payment.items.map(item => item.nodeId)].filter(Boolean))];
    return {
      id: card.id,
      kind: 'payment',
      paid: true,
      // A total that leaves out unpriced items is not the cost of approving the card.
      ...(payment.totalCredits !== undefined && payment.unpricedCount === 0 ? { credits: payment.totalCredits } : {}),
      unpricedCount: payment.unpricedCount,
      title: payment.heading,
      ...(payment.note ? { description: payment.note.slice(0, 1000) } : {}),
      nodeIds,
      items: payment.items.map(item => ({
        nodeId: item.nodeId,
        title: item.title,
        kind: item.kind,
        model: item.model,
        count: item.count,
        ...(item.credits !== undefined ? { credits: item.credits } : {}),
      })),
      respondable: true,
    };
  }
  const permission = card.payload as Extract<ApprovalPart, { kind: 'permission' }>['payload'];
  const title = permission.title || permission.toolName || 'Permission';
  const paid = Boolean(permission.paid) || PAID_WORDS.test(`${title} ${permission.description ?? ''}`);
  return {
    id: card.id,
    kind: 'permission',
    paid,
    ...(paid && permission.paid?.credits !== undefined ? { credits: permission.paid.credits } : {}),
    title,
    ...(permission.description ? { description: permission.description.slice(0, 1000) } : {}),
    ...(permission.toolName ? { toolName: permission.toolName } : {}),
    ...(permission.target ? { target: permission.target.slice(0, 1000) } : {}),
    respondable: true,
  };
}

export function summarizeForm(id: string, request: Omit<AgentElicitation, 'id'> | undefined): PendingCard {
  return {
    id,
    kind: 'form',
    paid: false,
    title: request?.message.slice(0, 500) || 'Form',
    ...(request ? { fields: Object.keys(request.requestedSchema.properties) } : {}),
    respondable: false,
  };
}

export const DEFAULT_EXTERNAL_APPROVAL_POLICY: ExternalApprovalPolicy = {
  nonPaid: false,
  paid: false,
  maxCreditsPerCard: 0,
};

/** Why an outside Agent may not give this answer, or undefined when the policy allows it. */
export function externalApprovalRefusal(
  card: PendingCard,
  approved: boolean,
  policy: ExternalApprovalPolicy,
): string | undefined {
  const where = 'OpenKino Settings → Agent → External Agent approvals';
  if (!card.respondable) return 'Forms are answered by the user in the OpenKino Agent panel; nothing was answered.';
  if (!policy.nonPaid && !policy.paid)
    return `External Agents may not answer approval cards: the user has not turned this on (${where}). Ask the user to answer it in OpenKino.`;
  if (!card.paid) {
    if (!policy.nonPaid)
      return `External Agents may only answer paid cards here; non-paid cards are off (${where}). Ask the user to answer it in OpenKino.`;
    return undefined;
  }
  if (!policy.paid)
    return `This card may spend credits and external Agents may not answer paid cards (${where}). Ask the user to answer it in OpenKino.`;
  // Refusing spends nothing; only approval is held to the ceiling.
  if (!approved) return undefined;
  if (card.credits === undefined)
    return `This paid card has no complete platform quote${card.unpricedCount ? ` (${card.unpricedCount} unpriced item(s))` : ''}, so it cannot be checked against the ${policy.maxCreditsPerCard}-credit limit. Ask the user to answer it in OpenKino.`;
  if (card.credits > policy.maxCreditsPerCard)
    return `This card costs ${card.credits} credits, above the ${policy.maxCreditsPerCard}-credit limit per card the user set for external Agents (${where}). Ask the user to answer it in OpenKino.`;
  return undefined;
}

export function parseExternalApprovalPolicy(input: unknown, base: ExternalApprovalPolicy): ExternalApprovalPolicy {
  if (!input || typeof input !== 'object') throw new Error('Invalid external approval settings');
  const value = input as Record<string, unknown>;
  const next = { ...base };
  for (const key of ['nonPaid', 'paid'] as const) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'boolean') throw new Error(`Invalid external approval switch: ${key}`);
    next[key] = value[key];
  }
  if (value.maxCreditsPerCard !== undefined) {
    const credits = value.maxCreditsPerCard;
    if (typeof credits !== 'number' || !Number.isFinite(credits) || credits < 0 || credits > 1_000_000)
      throw new Error('The credit limit per card must be between 0 and 1,000,000');
    next.maxCreditsPerCard = Math.floor(credits);
  }
  return next;
}

/** <dataRoot>/agent/external-approvals.json; written only from the desktop Settings window, never from MCP. */
export class ExternalApprovalSettings {
  private value: ExternalApprovalPolicy = { ...DEFAULT_EXTERNAL_APPROVAL_POLICY };

  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  async load(): Promise<ExternalApprovalPolicy> {
    try {
      this.value = parseExternalApprovalPolicy(
        JSON.parse(await readFile(this.file, 'utf8')),
        DEFAULT_EXTERNAL_APPROVAL_POLICY,
      );
    } catch (error) {
      this.value = { ...DEFAULT_EXTERNAL_APPROVAL_POLICY };
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        console.warn('[external-approvals] settings could not be read; external approvals stay off');
    }
    return this.get();
  }

  get(): ExternalApprovalPolicy {
    return { ...this.value };
  }

  save(input: unknown): Promise<ExternalApprovalPolicy> {
    const run = async () => {
      const next = parseExternalApprovalPolicy(input, this.value);
      await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temp = `${this.file}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(next) + '\n', { mode: 0o600 });
      await rename(temp, this.file);
      this.value = next;
      return this.get();
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }
}
