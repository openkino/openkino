import { createHash, randomBytes } from 'node:crypto';
import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
import type { ElicitRequestFormParams, ElicitResult } from '@modelcontextprotocol/sdk/types.js';

/** Two-step confirmation for clients that cannot show an MCP form (e.g. a shell-driven phone bot):
 * the request is parked under a short code, the human approves it in their own chat, and the
 * identical request then consumes that approval exactly once. */
export function createChatConfirmations(ttlMs = 300_000, now = Date.now) {
  const pending = new Map<string, { key: string; summary: string; expiresAt: number; approved: boolean }>();
  const prune = () => {
    for (const [id, entry] of pending) if (entry.expiresAt <= now()) pending.delete(id);
  };
  const keyFor = (message: string, detail: string, label: string) =>
    createHash('sha256')
      .update(JSON.stringify([message, detail, label]))
      .digest('hex');
  return {
    async confirmInClient(
      message: string,
      detail: string,
      label: string,
      signal: AbortSignal,
      elicit?: (params: ElicitRequestFormParams, signal: AbortSignal) => Promise<ElicitResult>,
    ): Promise<boolean> {
      signal.throwIfAborted();
      prune();
      if (elicit && ![...pending.values()].some(entry => entry.key === keyFor(message, detail, label))) {
        try {
          const result = await elicit(
            {
              message: `${message}\n\n${detail}`,
              requestedSchema: {
                type: 'object',
                properties: { allow: { type: 'boolean', title: label } },
                required: ['allow'],
              },
            },
            signal,
          );
          // An explicit decision must not turn into a second confirmation path.
          if (result.action === 'decline' || result.action === 'cancel') return false;
          if (result.action === 'accept') return result.content?.allow === true;
        } catch {
          // Elicitation is an external-client boundary; failed forms use explicit chat consent.
          signal.throwIfAborted();
        }
      }
      return this.require(message, detail, label);
    },
    require(message: string, detail: string, label: string): true {
      prune();
      const key = keyFor(message, detail, label);
      for (const [id, entry] of pending)
        if (entry.key === key && entry.approved) {
          pending.delete(id);
          return true;
        }
      let id = [...pending].find(([, entry]) => entry.key === key)?.[0];
      if (!id) {
        id = randomBytes(4).toString('hex');
        pending.set(id, {
          key,
          summary: `${label}：${message}${detail ? `\n${detail}` : ''}`,
          expiresAt: now() + ttlMs,
          approved: false,
        });
      }
      throw new ToolRecoveryError(
        'CONFIRMATION_REQUIRED',
        `需要用户确认（确认码 ${id}，5 分钟内有效）：\n${pending.get(id)!.summary}`,
      );
    },
    approve(id: string) {
      prune();
      const entry = pending.get(id);
      if (!entry) throw new Error('确认码不存在或已过期，请重新发起原操作');
      entry.approved = true;
      return { confirmationId: id, summary: entry.summary };
    },
  };
}
