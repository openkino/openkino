import type { MessageBoxOptions } from 'electron';
import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
import { randomUUID } from 'node:crypto';
import type { ExternalEditApproval } from '../../../../packages/shared/ipc/external-agent';

// Return a recovery receipt before the usual 60s MCP client deadline (our CLI uses 10min).
export const externalEditApprovalTimeoutMs = 45_000;

/** Both user surfaces settle this one request. Closing the native dialog cannot
 * overwrite an earlier panel decision, timeout, or requester cancellation. */
export class ExternalEditApprovals {
  private pending = new Map<
    string,
    {
      info: ExternalEditApproval;
      valid: () => boolean;
      settle: (allow: boolean) => void;
      cancel: () => void;
      expire: () => void;
    }
  >();

  constructor(private changed: () => void) {}

  snapshot() {
    for (const request of this.pending.values()) {
      if (!request.valid()) request.cancel();
      else if (Date.now() >= Date.parse(request.info.expiresAt)) request.expire();
    }
    return [...this.pending.values()].map(request => ({ ...request.info }));
  }

  respond(requestId: string, allow: boolean, windowId: number) {
    this.snapshot();
    const request = this.pending.get(requestId);
    if (!request || request.info.windowId !== windowId || !request.valid())
      throw Error('授权请求已结束或目标已变化，请刷新连接状态');
    request.settle(allow);
  }

  async request(
    info: Omit<ExternalEditApproval, 'requestId' | 'requestedAt' | 'expiresAt'>,
    open: (signal: AbortSignal) => Promise<{ response: number }>,
    valid: () => boolean,
    signal: AbortSignal,
    timeoutMs = externalEditApprovalTimeoutMs,
  ) {
    const controller = new AbortController();
    const requestId = randomUUID(),
      now = Date.now();
    let finish!: (result: { response: number }) => void, fail!: (error: unknown) => void;
    const result = new Promise<{ response: number }>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    let settled = false;
    const cleanup = () => {
      this.pending.delete(requestId);
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      controller.abort();
      this.changed();
    };
    // A native response / IPC can arrive before a delayed timer callback after
    // main-thread load. Both surfaces must obey the same absolute deadline.
    const settle = (allow: boolean) => {
      if (settled) return;
      if (Date.now() >= now + timeoutMs) {
        expire();
        return;
      }
      settled = true;
      finish({ response: allow ? 1 : 0 });
      cleanup();
    };
    const reject = (error: unknown) => {
      if (settled) return;
      settled = true;
      fail(error);
      cleanup();
    };
    const cancel = () => reject(new ToolRecoveryError('BINDING_REVOKED', '授权请求已取消或连接已结束；未授予权限'));
    const expire = () => reject(new DOMException('等待编辑授权超时', 'TimeoutError'));
    const timer = setTimeout(expire, timeoutMs);
    this.pending.set(requestId, {
      info: {
        ...info,
        requestId,
        requestedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + timeoutMs).toISOString(),
      },
      valid,
      settle,
      cancel,
      expire,
    });
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted || !valid()) cancel();
    else {
      this.changed();
      void Promise.resolve()
        .then(() => {
          if (controller.signal.aborted) return;
          return open(controller.signal).then(value => settle(value.response === 1), reject);
        })
        .catch(reject);
    }
    await requestExternalEditApproval(() => result, valid);
  }
}

export function externalEditApprovalOptions(
  clientName: string | undefined,
  projectName: string,
  desktopName: string,
): MessageBoxOptions & { detail: string } {
  return {
    type: 'question',
    message: `允许 ${clientName || '外部 MCP / CLI'} 编辑当前项目 ${projectName}？`,
    detail: `桌面：${desktopName}\n允许此客户端读取、编辑当前项目的节点和本地作品；可在连接管理中撤销。\n\n图片、音乐、配音、音效和人声分离等非视频 AI 操作默认每次单独确认（可能收费），设置里打开自动允许后不再询问；生成视频、口型、数字人和视频翻译仍须逐次确认。`,
    buttons: ['取消', '允许编辑'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
}

/** A declined dialog is not a transport failure or an expired binding. */
export async function requestExternalEditApproval(
  open: () => Promise<{ response: number }>,
  valid: () => boolean,
): Promise<void> {
  let result: { response: number };
  try {
    result = await open();
  } catch (error) {
    if (error instanceof ToolRecoveryError) throw error;
    if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', '编辑授权期间窗口或项目已失效；未授予权限');
    if (error instanceof Error && error.name === 'TimeoutError')
      throw new ToolRecoveryError('APPROVAL_TIMEOUT', '等待外部画布编辑授权超时；未授予权限');
    throw new ToolRecoveryError('APPROVAL_FAILED', '外部画布编辑授权窗口未能完成；未授予权限');
  }
  if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', '编辑授权期间窗口或项目已失效；未授予权限');
  if (result.response !== 1)
    throw new ToolRecoveryError('APPROVAL_DENIED', '用户拒绝了外部画布编辑授权；不要立即重试，请先询问用户');
}
