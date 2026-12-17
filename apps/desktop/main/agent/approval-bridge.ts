import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
import type { PaymentCheck } from '../../../../packages/shared/domain/canvas-tool-runtime';
import { randomUUID } from 'node:crypto';
import type { AgentApprovalDecider, AgentPart } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { PaymentApproval } from '../../../../packages/shared/ipc/payment-approval';

type ApprovalPart = Extract<AgentPart, { type: 'approval' }>;
type ApprovalState = ApprovalPart['state'];

export interface ApprovalBridgeOptions {
  appendPart(chatId: string, part: ApprovalPart): unknown;
  updatePart(
    chatId: string,
    partId: string,
    update: {
      cancellationReason?: ApprovalPart['cancellationReason'];
      state: ApprovalState;
      feedback?: string;
      decidedAt?: number;
      decidedBy?: AgentApprovalDecider;
    },
  ): void | Promise<unknown>;
  /** Called whenever the number of cards awaiting the user changes, with the chat whose card changed it; a turn blocked on one makes no progress until someone answers. */
  onWaiting?(count: number, chatId: string): void;
}

/** `adjust` is a refusal that carries the user's instructions for the agent. */
export type ApprovalDecision = boolean | 'always' | { adjust: string };

interface ApprovalOwner {
  turnId: string;
  validate(): void;
  payment?: PaymentCheck;
}

type PendingApproval = {
  owner?: ApprovalOwner;
  fingerprint: string;
  deciding?: boolean;
  saving?: Promise<unknown>;
  chatId: string;
  kind: ApprovalPart['kind'];
  payload: ApprovalPart['payload'];
  allowAdjust: boolean;
  written: Promise<boolean>;
  resolve: (decision: ApprovalDecision) => void;
  reject: (error: unknown) => void;
};

/** The chat stopped waiting for this answer; unlike a store failure, the user never decided. */
export class ApprovalCancelled extends Error {}

export class ApprovalBridge {
  private readonly pending = new Map<string, PendingApproval>();

  constructor(private readonly options: ApprovalBridgeOptions) {}

  request(
    chatId: string,
    kind: ApprovalPart['kind'],
    payload: ApprovalPart['payload'],
    owner?: ApprovalOwner,
  ): Promise<ApprovalDecision> {
    const id = randomUUID();
    const fingerprint = JSON.stringify(payload);
    let settle!: Pick<PendingApproval, 'resolve' | 'reject'>;
    const promise = new Promise<ApprovalDecision>((resolve, reject) => {
      settle = { resolve, reject };
    });
    // A turn can end while the card is still being written, so state updates wait for that write.
    const written = Promise.resolve(
      this.options.appendPart(
        chatId,
        kind === 'payment'
          ? { type: 'approval', id, kind, payload: payload as PaymentApproval, state: 'pending' }
          : {
              type: 'approval',
              id,
              kind,
              payload: payload as Extract<ApprovalPart, { kind: 'permission' }>['payload'],
              state: 'pending',
            },
      ),
    ).then(
      () => true,
      (error: unknown) => {
        // A card that could not be written can never be answered, so the tool gets the store's error.
        this.pending.delete(id);
        this.options.onWaiting?.(this.pending.size, chatId);
        settle.reject(error);
        return false;
      },
    );
    this.pending.set(id, {
      owner,
      fingerprint,
      chatId,
      kind,
      payload,
      written,
      allowAdjust:
        kind === 'payment' ||
        (payload as Extract<ApprovalPart, { kind: 'permission' }>['payload']).allowAdjust === true,
      ...settle,
    });
    this.options.onWaiting?.(this.pending.size, chatId);
    return promise;
  }

  /** The cards of this chat still waiting on the user, oldest first. */
  pendingIn(chatId: string): { id: string; kind: ApprovalPart['kind']; payload: ApprovalPart['payload'] }[] {
    return [...this.pending.entries()]
      .filter(([, pending]) => pending.chatId === chatId)
      .map(([id, { kind, payload }]) => ({ id, kind, payload }));
  }

  /** Cards of this chat still waiting on the user. */
  waitingFor(chatId: string): number {
    return [...this.pending.values()].filter(pending => pending.chatId === chatId).length;
  }

  /** A quote check can yield to revocation or a concurrent decision. The
   * final identity check, policy check and claim must be synchronous. */
  async decide(
    chatId: string,
    id: string,
    approved: boolean,
    options: {
      turnId?: string;
      always?: boolean;
      feedback?: string;
      decidedBy?: AgentApprovalDecider;
      validate?: () => void;
    } = {},
  ) {
    const pending = this.pending.get(id);
    if (
      !pending ||
      pending.chatId !== chatId ||
      (options.turnId !== undefined && pending.owner?.turnId !== options.turnId)
    )
      throw new Error('No pending approval for this chat and turn');
    const validate = () => {
      pending.owner?.validate();
      options.validate?.();
      if (JSON.stringify(pending.payload) !== pending.fingerprint) throw new Error('Approval parameters changed');
    };
    if (!(await pending.written)) throw new Error('Approval could not be saved');
    if (this.pending.get(id) !== pending) throw new Error('Approval already consumed or cancelled');
    if (pending.deciding) throw new Error('This approval is being checked.');
    if (options.feedback !== undefined && (approved || !pending.allowAdjust))
      throw new Error(`Approval ${id} cannot be adjusted`);
    pending.deciding = true;
    try {
      validate();
      if (approved && pending.owner?.payment) await pending.owner.payment.refresh();
      if (this.pending.get(id) !== pending) throw new Error('Approval already consumed or cancelled');
      validate();
      // Keep the card claimed but cancellable through the transcript write.
      // A cancellation must be appended after this write, never before it.
      const save = async (update: Parameters<ApprovalBridgeOptions['updatePart']>[2]) => {
        pending.saving = Promise.resolve(this.options.updatePart(chatId, id, update));
        await pending.saving;
      };
      let restore = false;
      try {
        await save({
          state: approved ? 'approved' : 'denied',
          decidedAt: Date.now(),
          feedback: options.feedback,
          decidedBy: options.decidedBy,
        });
        if (this.pending.get(id) !== pending) throw new ApprovalCancelled('Approval cancelled during write');
        pending.owner?.validate();
        if (JSON.stringify(pending.payload) !== pending.fingerprint) throw new Error('Approval parameters changed');
        try {
          options.validate?.();
        } catch (error) {
          // The delegate lost access while the decision was being recorded.
          // The requesting turn still owns this card and may answer it itself.
          await save({ state: 'pending', feedback: undefined, decidedAt: undefined, decidedBy: undefined });
          restore = true;
          throw error;
        }
        if (approved) pending.owner?.payment?.bindDecision(validate);
      } catch (error) {
        if (!restore && this.pending.delete(id)) {
          pending.reject(error);
          this.options.onWaiting?.(this.pending.size, chatId);
          await Promise.resolve(
            this.options.updatePart(chatId, id, {
              state: 'cancelled',
              decidedAt: Date.now(),
              feedback: undefined,
              decidedBy: undefined,
            }),
          ).catch(() => console.warn('Could not persist approval cancellation'));
        }
        throw error;
      }
      this.pending.delete(id);
      this.options.onWaiting?.(this.pending.size, chatId);
      pending.resolve(
        options.feedback !== undefined
          ? { adjust: options.feedback }
          : approved && options.always
            ? 'always'
            : approved,
      );
    } finally {
      pending.deciding = false;
    }
  }

  /** Synchronous compatibility API only. All IPC answers use decide(). */
  resolve(id: string, approved: boolean, always = false, feedback?: string, decidedBy?: AgentApprovalDecider): void {
    const pending = this.pending.get(id);
    if (!pending || pending.deciding) throw new Error(`Approval ${id} is not pending`);
    if (pending.owner) throw new Error('Use a turn-bound decision');
    if (feedback !== undefined && (approved || !pending.allowAdjust))
      throw new Error(`Approval ${id} cannot be adjusted`);
    this.pending.delete(id);
    this.options.onWaiting?.(this.pending.size, pending.chatId);
    const update = {
      state: approved ? ('approved' as const) : ('denied' as const),
      decidedAt: Date.now(),
      ...(feedback === undefined ? {} : { feedback }),
      ...(decidedBy ? { decidedBy } : {}),
    };
    void pending.written
      .then(written => {
        if (written) return this.options.updatePart(pending.chatId, id, update);
      })
      .catch(() => console.warn('Could not persist approval decision'));
    pending.resolve(feedback !== undefined ? { adjust: feedback } : approved && always ? 'always' : approved);
  }

  cancelChat(chatId: string, reason: unknown = new ApprovalCancelled('Agent chat cancelled')): void {
    this.cancelPending(chatId, reason);
  }

  // Only a change to the requesting turn can invalidate its cards. Losing a
  // delegated approver invalidates that actor's answer, never the request.
  cancelForAccess(chatId: string, turnId: string) {
    this.cancelPending(chatId, new ApprovalCancelled('Operation cancelled because project access changed'), turnId);
  }

  private cancelPending(chatId: string, reason: unknown, restrictedTurn?: string) {
    const cancelled = [...this.pending.entries()].filter(
      ([, pending]) =>
        pending.chatId === chatId && (restrictedTurn === undefined || pending.owner?.turnId === restrictedTurn),
    );
    for (const [id, pending] of cancelled) {
      this.pending.delete(id);
      pending.reject(
        restrictedTurn !== undefined && pending.kind === 'payment'
          ? new ToolRecoveryError('PERMISSION_CHANGED', 'Payment cancelled because project access changed.')
          : reason,
      );
    }
    if (cancelled.length) this.options.onWaiting?.(this.pending.size, chatId);
    for (const [id, pending] of cancelled)
      void pending.written
        .then(async written => {
          await pending.saving?.catch(() => undefined);
          if (written)
            await this.options.updatePart(chatId, id, {
              state: 'cancelled',
              feedback: undefined,
              decidedBy: undefined,
              decidedAt: Date.now(),
              ...(restrictedTurn === undefined ? {} : { cancellationReason: 'access_changed' as const }),
            });
        })
        .catch(() => console.warn('Could not persist approval cancellation'));
  }
}
