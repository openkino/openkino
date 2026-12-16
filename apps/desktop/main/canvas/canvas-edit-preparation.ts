import { randomUUID } from 'node:crypto';
import type { CanvasEditPreparation } from '../../../../packages/shared/domain/canvas-edit-preparation';

export class CanvasEditPreparationError extends Error {
  readonly code: string;

  readonly retrySafe: boolean;

  readonly nextAction: string;

  constructor(readonly reason: Exclude<CanvasEditPreparation, 'ready'>) {
    super(
      reason === 'busy'
        ? '画布窗口忙或保存仍在进行，准备编辑暂未完成；本次操作未执行。请稍候，重新读取节点后重试。'
        : reason === 'drafts'
          ? '画布有未保存或冲突的草稿，请保存后重新读取节点'
          : '画布窗口不可用或已切换项目，未执行操作；请打开目标项目后重新读取节点。',
    );
    this.code =
      reason === 'busy'
        ? 'CANVAS_PREPARE_TIMEOUT'
        : reason === 'drafts'
          ? 'CANVAS_DRAFTS_BLOCKED'
          : 'CANVAS_WINDOW_UNAVAILABLE';
    this.retrySafe = reason === 'busy';
    this.nextAction =
      reason === 'busy'
        ? 'Wait for the canvas/save to finish, reread the current node state, then explicitly retry this uncommitted operation. Do not replay an uncertain earlier operation.'
        : reason === 'drafts'
          ? 'Save or resolve the editor draft, then reread the node before an explicit retry.'
          : 'Open the target project window, then reread the node before an explicit retry.';
  }
}

export function assertCanvasEditPrepared(results: readonly CanvasEditPreparation[]): void {
  // A known draft rejection is more informative than another window timing out.
  for (const reason of ['drafts', 'unavailable', 'busy'] as const)
    if (results.includes(reason)) throw new CanvasEditPreparationError(reason);
}

/** A timeout only ends this barrier, never cancels or replays a renderer save. */
export class CanvasEditPreparations {
  private pending = new Map<string, { sender: number; resolve: (result: CanvasEditPreparation) => void }>();

  request(sender: number, send: (id: string) => void, timeoutMs = 15_000): Promise<CanvasEditPreparation> {
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = (result: CanvasEditPreparation) => {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(result);
      };
      const timer = setTimeout(() => finish('busy'), timeoutMs);
      this.pending.set(id, { sender, resolve: finish });
      try {
        send(id);
      } catch {
        finish('unavailable');
      }
    });
  }

  ready(sender: number | undefined, id: string, result: unknown): void {
    const pending = this.pending.get(id);
    if (!pending || pending.sender !== sender) return;
    // Legacy booleans remain fail-closed during a renderer reload.
    pending.resolve(
      result === true || result === 'ready'
        ? 'ready'
        : result === 'busy' || result === 'unavailable'
          ? result
          : 'drafts',
    );
  }
}
