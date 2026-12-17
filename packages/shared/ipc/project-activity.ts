import type { GenerationTask } from './types';

export type BackgroundWrites = { paused: boolean; revision: string; sessionOnly?: true };

/** Invalidations have no task data or authorization. A scope lasts only for
 * the current desktop account and project instance. */
export type ActivitySignal = { instanceId: string; eventId: string; sequence: number };
export type ActivityCard = {
  id: string;
  kind: 'payment' | 'permission' | 'form';
  title: string;
  paid: boolean;
  credits?: number;
  description?: string;
  target?: string;
  toolName?: string;
  items?: { nodeId: string; title: string; kind: string; model: string; count: number; credits?: number }[];
  fingerprint?: string;
};
export type ActivityTurn = {
  chatId: string;
  turnId: string;
  startedAt: number;
  status: 'running' | 'waiting_user' | 'stopping' | 'done' | 'stopped' | 'failed';
  waitIds: string[];
  cards: ActivityCard[];
  canStop: boolean;
  readOnly: boolean;
};
export type ActivityJob = Pick<
  GenerationTask,
  'id' | 'nodeId' | 'kind' | 'status' | 'progress' | 'jobPhase' | 'agentDeliveryPending' | 'writeConflict' | 'createdAt'
> & {
  name: string;
  canCancel: boolean;
};
export type ProjectActivity = {
  projectId: string;
  name: string;
  instanceId: string;
  sequence: number;
  turns: ActivityTurn[];
  jobs: ActivityJob[];
};
export type ActivityAction = { projectId: string; instanceId: string } & (
  | { action: 'stop'; chatId: string; turnId: string }
  | { action: 'cancel'; taskId: string }
  | { action: 'approve' | 'deny'; chatId: string; turnId: string; approvalId: string; fingerprint: string }
);
