import type { CanvasAgentContext } from './canvas-agent';
import type { CanvasVideoPlan } from './canvas-generation-plan';
import type { PaymentApproval } from '../ipc/payment-approval';

/** Native MCP binding identity and authorization, independent of a chat engine. */
export interface CanvasToolSession {
  id: string;
  title?: string;
  cwd?: string;
  permissionMode?: string;
  canvasContext?: CanvasAgentContext;
}
export interface CanvasToolApproval {
  id: string;
  title: string;
  detail: string;
  description?: string;
  videoPlan?: CanvasVideoPlan;
  /** Paid generation: the host shows one in-canvas payment card for all items. */
  payment?: PaymentApproval;
  /** Approving may spend credits though there is no payment card; `credits` is the gateway quote when there is one. */
  paid?: { credits?: number };
}
/** In-process callbacks only. Never serialized in a card or exposed to a model. */
export interface PaymentCheck {
  check(): void;
  refresh(): Promise<void>;
  bindDecision(validate: () => void): void;
}
export interface CanvasToolSink {
  requestForm?(
    request: import('../ipc/agent-reply-form').AgentReplyFormRequest,
    signal: AbortSignal,
  ): Promise<import('../ipc/agent-reply-form').AgentReplyFormResult>;
  approve(request: CanvasToolApproval, paymentCheck?: PaymentCheck): Promise<{ allow: boolean }>;
}
