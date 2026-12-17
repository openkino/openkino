import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  ActivitySignal,
  ActivityTurn,
  ActivityJob,
  ProjectActivity,
} from '../../../../packages/shared/ipc/project-activity';
import type { Project } from '../../../../packages/shared/ipc/types';
import type { ProjectStore } from '../canvas/storage';
import type { GenerationService } from '../generation/providers';
import type { createAgentChatService, TurnActivity } from './ipc-hub';

const id = z.string().min(1).max(512);
const base = { projectId: id, instanceId: id };
const turn = { ...base, turnId: id, chatId: id };
const actionSchema = z.union([
  z.object({ ...base, action: z.literal('cancel'), taskId: id }).strict(),
  z.object({ ...turn, action: z.literal('stop') }).strict(),
  z
    .object({
      ...turn,
      action: z.enum(['approve', 'deny']),
      approvalId: id,
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
]);
type TurnSummary = Omit<ActivityTurn, 'canStop' | 'cards'>;
type Scope = {
  projectId: string;
  generation: symbol;
  instanceId: string;
  sequence: number;
  turns: Map<string, TurnSummary>;
  jobs?: string;
  detach: () => void;
};
type Agent = Pick<ReturnType<typeof createAgentChatService>, 'activityState' | 'actOnTurn'>;

/** The main process keeps only the last turn per chat, like agent_chat_wait.
 * Tasks come from the committed project, approval payloads from live cards.
 * Nothing here restores a grant or retains a ProjectRuntime lease. */
export class ProjectActivityCenter {
  private readonly scopes = new Map<string, Scope>();

  private owner?: string;

  constructor(
    private readonly store: ProjectStore,
    private readonly agent: Agent,
    private readonly jobs: GenerationService,
    private readonly account: () => string | undefined,
    private readonly publish: (notice: ActivitySignal | null) => void,
  ) {
    this.owner = account();
    store.subscribeCommitted(project => {
      if (!project.tasks.length && !this.scopes.has(project.id)) return;
      const tasks = this.tasks(project);
      if (!tasks.length && !this.scopes.has(project.id)) return;
      const scope = this.scope(project.id);
      const next = JSON.stringify([project.name, tasks]);
      if (next === scope.jobs) return;
      const previous = scope.jobs;
      scope.jobs = next;
      if (tasks.length || previous) this.emit(scope);
    });
  }

  policyChanged() {
    this.publish(null);
  }

  reset() {
    for (const scope of this.scopes.values()) scope.detach();
    this.scopes.clear();
    this.owner = this.account();
    this.publish(null);
  }

  private scope(projectId: string) {
    if (this.owner !== this.account()) throw Error('Account changed');
    const generation = this.store.runtimes.instanceId(projectId);
    const scope = this.scopes.get(projectId);
    if (scope?.generation === generation) return scope;
    const next: Scope = {
      projectId,
      generation,
      instanceId: randomUUID(),
      sequence: 0,
      turns: new Map(),
      detach: this.store.runtimes.onInvalidation(projectId, () => {
        this.scopes.delete(projectId);
        this.publish(null);
      }),
    };
    this.scopes.set(projectId, next);
    return next;
  }

  private current(scope: Scope) {
    return (
      this.owner === this.account() &&
      this.scopes.get(scope.projectId) === scope &&
      this.store.runtimes.instanceId(scope.projectId) === scope.generation
    );
  }

  private emit(scope: Scope, eventId: string = randomUUID()) {
    const activity = { instanceId: scope.instanceId, eventId, sequence: ++scope.sequence };
    this.publish(activity);
    return activity;
  }

  change(event: TurnActivity) {
    const { projectId, chatId, turnId, startedAt, status } = event;
    const scope = event.first ? this.scope(projectId) : this.scopes.get(projectId);
    if (!scope || !this.current(scope)) return;
    const previous = scope.turns.get(chatId);
    if (!event.first && previous?.turnId !== turnId) return;
    if (status === 'revoked') {
      scope.turns.delete(chatId);
      this.publish(null);
      return;
    }
    if (status === 'restricted') {
      // Keep the ongoing turn visible, but invalidate earlier notification
      // retries and all stale actionable snapshots, including IPC in flight.
      scope.turns.set(chatId, { ...previous!, readOnly: true });
      this.publish(null);
      return;
    }
    const eventId = randomUUID();
    const waitIds = event.first ? [] : previous!.waitIds;
    if (event.newWait) waitIds.push(eventId);
    const readOnly = event.first ? false : previous!.readOnly;
    scope.turns.set(chatId, { chatId, turnId, startedAt, status, waitIds, readOnly });
    const activity = this.emit(scope, eventId);
    return {
      activity,
      current: () => {
        const latest = scope.turns.get(chatId);
        return this.current(scope) && latest?.turnId === turnId && latest.readOnly === readOnly;
      },
    };
  }

  private tasks(project: Readonly<Project>): ActivityJob[] {
    if (!project.tasks.length) return [];
    const instance = this.store.jobInstance(project.id);
    const visible = project.tasks.filter(
      task =>
        task.jobInstance === instance &&
        this.jobs.canReadTask(task) &&
        (task.jobPrincipal || (!this.account() && task.config.provider !== 'openkino')),
    );
    if (!visible.length) return [];
    const labels = new Map(project.nodes.map(node => [node.id, node.title]));
    return visible.map(t => ({
      id: t.id,
      nodeId: t.nodeId,
      name: labels.get(t.nodeId) ?? t.kind,
      kind: t.kind,
      status: t.status,
      progress: t.progress,
      createdAt: t.createdAt,
      jobPhase: t.jobPhase,
      writeConflict: t.writeConflict,
      agentDeliveryPending: t.agentDeliveryPending,
      canCancel: this.jobs.canCancelTask(project.id, t),
    }));
  }

  list() {
    const result: ProjectActivity[] = [];
    for (const project of this.store.readOnlyProjects()) {
      const jobs = this.tasks(project);
      if (!jobs.length && !this.scopes.has(project.id)) continue;
      const scope = this.scope(project.id);
      const turns: ActivityTurn[] = [];
      for (const turn of scope.turns.values()) {
        const state = this.agent.activityState({ projectId: project.id, chatId: turn.chatId, turnId: turn.turnId });
        if (!state && (turn.status === 'running' || turn.status === 'waiting_user')) continue;
        turns.push({
          ...turn,
          readOnly: turn.readOnly || state?.write === false,
          waitIds: [...turn.waitIds],
          cards: state?.cards ?? [],
          canStop: !!state?.write,
        });
      }
      if (!turns.length && !jobs.length) continue;
      result.push({
        projectId: project.id,
        name: project.name,
        instanceId: scope.instanceId,
        sequence: scope.sequence,
        turns,
        jobs,
      });
    }
    return result;
  }

  async act(raw: unknown, checkSender: () => void) {
    const request = actionSchema.parse(raw);
    const scope = this.scopes.get(request.projectId);
    const validate = () => {
      checkSender();
      if (!scope || scope.instanceId !== request.instanceId || !this.current(scope))
        throw Error('Activity unavailable');
    };
    validate();
    if (request.action === 'cancel') {
      const project = this.store.get(request.projectId);
      if (!this.tasks(project).some(job => job.id === request.taskId && job.canCancel)) throw Error('Job unavailable');
      await this.jobs.cancel(request.taskId, request.projectId);
      return;
    }
    if (scope?.turns.get(request.chatId)?.turnId !== request.turnId) throw Error('Turn unavailable');
    await this.agent.actOnTurn(request, validate);
  }
}
