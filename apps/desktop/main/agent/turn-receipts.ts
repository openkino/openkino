import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { isNotCommitted, notCommitted } from '../../../../packages/shared/ipc/agent-tool-errors';
import { syncDirectory } from '../app/durable-fs';
import { atomicWrite } from '../canvas/storage';
import type { ExternalSendInput, ExternalSendResult } from './ipc-hub';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const receipt = z
  .object({
    signature: z.string(),
    result: z
      .object({ chatId: z.string().uuid(), turnId: z.string().uuid(), status: z.enum(['running', 'steered']) })
      .strict(),
  })
  .strict();
const mismatch = () => notCommitted(new Error('clientRequestId is already in use for another request.'));
const uncertain = () =>
  new Error('The previous send has no confirmed receipt. Check chat history before proceeding. Do not resend.');

/** One start or steer per request. Claim the ID on disk before side effects.
 * An interrupted claim is deliberately not permission to launch another turn.
 * Receipt files contain neither the message nor any authority to resume work. */
export class TurnReceipts {
  private readonly requests = new Map<string, { signature: string; result: Promise<ExternalSendResult> }>();

  constructor(private readonly directory?: string) {}

  private signature(projectId: string, input: ExternalSendInput) {
    return hash([projectId, input.clientId, input.chatId, input.source, input.model, input.text, input.clientName]);
  }

  async status(projectId: string, input: ExternalSendInput) {
    const key = hash(input.clientRequestId);
    const signature = this.signature(projectId, input);
    const pending = this.requests.get(key);
    if (pending) {
      if (pending.signature !== signature) throw mismatch();
      return 'unknown' as const;
    }
    if (!this.directory) return 'absent' as const;
    const contents = await readFile(join(this.directory, key + '.json'), 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return undefined;
      throw e;
    });
    if (contents === undefined) return 'absent' as const;
    const saved = receipt.safeParse(JSON.parse(contents));
    if (!saved.success) return 'unknown' as const;
    if (saved.data.signature !== signature) throw mismatch();
    return 'accepted' as const;
  }

  async send(
    projectId: string,
    input: ExternalSendInput,
    start: () => Promise<ExternalSendResult>,
    present: (chatId: string) => Promise<void>,
  ): Promise<ExternalSendResult> {
    const key = hash(input.clientRequestId);
    const signature = this.signature(projectId, input);
    const prior = this.requests.get(key);
    if (prior) {
      if (prior.signature !== signature) throw mismatch();
      return prior.result;
    }
    const result = this.dispatch(key, signature, start, present);
    this.requests.set(key, { signature, result });
    try {
      return await result;
    } catch (error) {
      if (!this.directory && isNotCommitted(error)) this.requests.delete(key);
      throw error;
    } finally {
      // Persistent receipts remain authoritative after eviction or restart.
      if (this.directory) this.requests.delete(key);
    }
  }

  private async dispatch(
    key: string,
    signature: string,
    start: () => Promise<ExternalSendResult>,
    present: (chatId: string) => Promise<void>,
  ) {
    const file = this.directory && join(this.directory, key + '.json');
    if (file && this.directory) {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      try {
        const claim = await open(file, 'wx', 0o600);
        try {
          await claim.writeFile(JSON.stringify({ signature }));
          await claim.sync();
          await syncDirectory(this.directory);
        } finally {
          await claim.close();
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const saved = receipt.safeParse(
          await readFile(file, 'utf8')
            .then(text => JSON.parse(text))
            .catch(() => undefined),
        );
        if (!saved.success) throw uncertain();
        if (saved.data.signature !== signature) throw mismatch();
        return saved.data.result;
      }
    }
    let result: ExternalSendResult;
    try {
      result = await start();
    } catch (error) {
      if (isNotCommitted(error) && file) await rm(file);
      throw error;
    }
    if (file) await atomicWrite(file, { signature, result }, { backupValue: undefined });
    // Presentation never determines whether a turn was admitted.
    try {
      await present(result.chatId);
    } catch {
      console.warn('Agent turn started but its panel could not be shown');
    }
    return result;
  }
}
