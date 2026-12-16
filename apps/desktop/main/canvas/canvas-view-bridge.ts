import { randomUUID } from 'node:crypto';
import {
  canvasViewStateSchema,
  parseCanvasView,
  type CanvasViewHandler,
} from '../../../../packages/shared/domain/canvas-view';

// The host chooses the originating window; model arguments cannot route requests.
export class CanvasViewBridge {
  private pending = new Map<string, { sender: number; finish: (value?: unknown, error?: string) => void }>();

  bind(source: {
    sender: number;
    currentProject: () => string | undefined;
    send: (id: string, projectId: string, request: unknown) => void;
    cancel: (id: string) => void;
    onClose: (callback: () => void) => () => void;
  }): CanvasViewHandler {
    return async (projectId, input, signal) => {
      const request = parseCanvasView(input);
      signal.throwIfAborted();
      if (source.currentProject() !== projectId) throw new Error('发起操作的画布窗口已关闭或切换项目');
      return new Promise((resolve, reject) => {
        const id = randomUUID();
        let removeClose = () => {};
        const finish = (value?: unknown, error?: string) => {
          if (!this.pending.delete(id)) return;
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          removeClose();
          try {
            if (error) {
              try {
                source.cancel(id);
              } catch {}
              throw new Error(error);
            }
            signal.throwIfAborted();
            if (source.currentProject() !== projectId) throw new Error('发起操作的画布窗口已关闭或切换项目');
            const state = canvasViewStateSchema.parse(value);
            if (state.projectId !== projectId) throw new Error('画布回执项目不匹配');
            if (request.action === 'video_compare') {
              const target = request.comparison!,
                actual = state.comparison;
              if (
                !actual ||
                actual.comparisonId !== target.comparisonId ||
                actual.open !== (target.command !== 'close')
              )
                throw Error('同步比较回执标识或打开状态不匹配，请重读');
              if (
                target.command === 'open' &&
                (JSON.stringify(actual.config.left) !== JSON.stringify(target.left) ||
                  JSON.stringify(actual.config.right) !== JSON.stringify(target.right) ||
                  actual.config.duration !== target.duration ||
                  actual.config.fps !== target.fps)
              )
                throw Error('同步比较回执范围不匹配，请重读');
            }
            resolve(state);
          } catch (failure) {
            reject(failure);
          }
        };
        const abort = () => finish(undefined, '画布视图操作已停止');
        const timer = setTimeout(() => finish(undefined, '画布视图操作超时，请读取状态后再操作'), 15000);
        this.pending.set(id, { sender: source.sender, finish });
        signal.addEventListener('abort', abort, { once: true });
        removeClose = source.onClose(() => finish(undefined, '发起操作的画布窗口已关闭'));
        try {
          signal.throwIfAborted();
          source.send(id, projectId, request);
        } catch (error) {
          finish(undefined, error instanceof Error ? error.message : '画布窗口不可用');
        }
      });
    };
  }

  reply(sender: number, id: string, value: unknown, error?: string) {
    const pending = this.pending.get(id);
    if (pending?.sender === sender) pending.finish(value, error);
  }
}
