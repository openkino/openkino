import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CanvasAgentTaskOrigin } from '../../../../packages/shared/domain/canvas-generation-plan';

export type JobOrigin = CanvasAgentTaskOrigin & { writeGrant?: string };
const hash = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/**
 * Only an already admitted job may carry this stamp. It survives idle
 * disposal and process restart but does not grant project access, start
 * another task, or allow a caller to recreate the originating turn.
 */
export class JobAuthority {
  private readonly epochs = new Map<string, string>();

  constructor(private readonly root: string) {}

  private file(projectId: string, sessionId?: string) {
    return join(this.root, 'job-access-' + hash([projectId, sessionId ?? '']) + '.epoch');
  }

  private epoch(file: string) {
    const cached = this.epochs.get(file);
    if (cached !== undefined) return cached;
    let value: string;
    try {
      value = readFileSync(file, 'utf8');
      if (!/^[a-f0-9-]{36}$/.test(value)) throw Error('Job permission record is corrupt');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      value = '';
    }
    this.epochs.set(file, value);
    return value;
  }

  stamp({ projectId, sessionId }: CanvasAgentTaskOrigin, instance: string) {
    return hash([
      instance,
      projectId,
      sessionId,
      this.epoch(this.file(projectId)),
      this.epoch(this.file(projectId, sessionId)),
    ]);
  }

  revoke(projectId: string, sessionId?: string) {
    const file = this.file(projectId, sessionId);
    const value = randomUUID();
    // Invalidate in memory first. A failed/truncated write cannot silently
    // restore the old grant, and a failed revocation must reach the caller.
    this.epochs.set(file, value);
    writeFileSync(file, value, { mode: 0o600, flush: true });
  }
}
