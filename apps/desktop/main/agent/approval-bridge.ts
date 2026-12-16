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
    update: { state: ApprovalState; feedback?: string; decidedAt: number; decidedBy?: AgentApprovalDecider },
  ): void | Promise<unknown>;
  /** Called whenever the number of cards awaiting the user changes, with the chat whose card changed it; a turn blocked on one makes no progress until someone answers. */
  onWaiting?(count: number, chatId: string): void;
}

/** `adjust` is a refusal that carries the user's instructions for the agent. */
export type ApprovalDecision = boolean | 'always' | { adjust: string };

type PendingApproval = {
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

  request(chatId: string, kind: ApprovalPart['kind'], payload: ApprovalPart['payload']): Promise<ApprovalDecision> {
    const id = randomUUID();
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

  /** `decidedBy`: an outside Agent answered for the user; it is kept on the card. */
  resolve(id: string, approved: boolean, always = false, feedback?: string, decidedBy?: AgentApprovalDecider): void {
    const pending = this.pending.get(id);
    if (!pending) throw new Error(`Approval ${id} is not pending`);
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
    // An outside Agent can answer before the card reaches the transcript; record the answer once it has.
    void pending.written.then(written => {
      if (written) return this.options.updatePart(pending.chatId, id, update);
    });
    pending.resolve(feedback !== undefined ? { adjust: feedback } : approved && always ? 'always' : approved);
  }

  cancelChat(chatId: string, reason: unknown = new ApprovalCancelled('Agent chat cancelled')): void {
    const cancelled = [...this.pending.entries()].filter(([, pending]) => pending.chatId === chatId);
    for (const [id, pending] of cancelled) {
      this.pending.delete(id);
      pending.reject(reason);
    }
    if (cancelled.length) this.options.onWaiting?.(this.pending.size, chatId);
    for (const [id, pending] of cancelled)
      void pending.written.then(written => {
        if (written) return this.options.updatePart(chatId, id, { state: 'cancelled', decidedAt: Date.now() });
      });
  }
}
