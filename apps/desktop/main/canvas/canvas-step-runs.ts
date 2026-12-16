import { createHash } from 'node:crypto';
import { mkdir, open, readFile, opendir, stat, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { atomicWrite } from './storage';
import { isDiskFull } from '../generation/composition-resources';
import { stepProgressSchema, type StepProgress } from '../../../../packages/shared/domain/canvas-step-runs';
import {
  parseStepRunRequest,
  type CanvasStep,
  type StepPlan,
  type StepTarget,
  type DesktopStepRun,
  type DesktopStepRunList,
} from '../../../../packages/shared/domain/canvas-step-runs';

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const safeError = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .replace(/(?:[A-Za-z]:[\\/]|\/)(?:[^\s"'<>\\/]+[\\/])+[^\s"'<>]*/g, '[local file]')
    .slice(0, 1200);
// Named canvas receipts carry presentation metadata as well as exact identities.
// Keep legacy receipts readable and reject fields outside the shared output shape.
const outputSchema = z
  .object({
    nodeId: z.string(),
    title: z.string().optional(),
    kind: z.string().optional(),
    parentId: z.string().optional(),
    assetId: z.string().optional(),
    version: z.string().regex(/^[a-f0-9]{64}$/),
    deepLink: z.string(),
  })
  .strict();
type Output = z.infer<typeof outputSchema>;
const state = z.enum(['pending', 'running', 'completed', 'failed', 'cancelled', 'interrupted', 'uncertain']);
const stepState = z
  .object({
    stepId: z.string(),
    operationId: z.string(),
    status: state,
    outputs: z.array(outputSchema).optional(),
    progress: stepProgressSchema.optional(),
    technicalChecks: z.array(z.record(z.string(), z.unknown())).optional(),
    error: z.string().optional(),
  })
  .strict();
const journalSchema = z
  .object({
    schemaVersion: z.literal(1),
    projectId: z.string(),
    runId: z.string(),
    signature: z.string(),
    plan: z.unknown(),
    revision: z.number().int().nonnegative(),
    status: state,
    cancelRequested: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
    error: z.string().optional(),
    items: z.array(z.object({ itemId: z.string(), status: state, steps: z.array(stepState) }).strict()),
  })
  .strict();
type Journal = Omit<z.infer<typeof journalSchema>, 'plan'> & { plan: StepPlan };
type RunSummary = Pick<Journal, 'runId' | 'updatedAt' | 'status'>;
type StepState = z.infer<typeof stepState>;
export interface StepRunHost {
  signal: AbortSignal;
  check(): void;
  inspect(target: StepTarget): { kind: string; duration?: number };
  outputStates(outputs: Output[]): {
    projectRevision: number;
    states: { nodeId: string; status: 'current' | 'changed' | 'missing' }[];
  };
  execute(
    step: CanvasStep,
    target: StepTarget,
    operationId: string,
    itemTitle: string | undefined,
    signal: AbortSignal,
    resume: boolean,
    progress: (value: StepProgress) => void,
  ): Promise<void>;
  receipt(operationId: string): Promise<{ state: string; result?: unknown } | undefined>;
}
type Entry = {
  journal: Journal;
  saving: Promise<void>;
  flushing?: boolean;
  pendingSave?: boolean;
  saveFailed?: unknown;
  work?: Promise<void>;
  controller?: AbortController;
  listeners: Set<() => void>;
};
// One native process owns a journal; multiple tool bindings/services share admission.
const entries = new Map<string, Entry>();
const admissions = new Map<string, Promise<unknown>>();
const loads = new Map<string, Promise<Entry | undefined>>();
const terminal = (status: string) => ['completed', 'failed', 'cancelled', 'interrupted', 'uncertain'].includes(status);
const lastOutputs = (items: Journal['items']) =>
  items.flatMap(item => {
    const step = [...item.steps].reverse().find(step => step.status === 'completed');
    return step?.outputs?.map(output => ({ ...output, itemId: item.itemId, stepId: step.stepId })) ?? [];
  });

// Guards against corrupt files only; batches have no item cap, so a large run's journal must still load.
const journalByteBudget = 64 * 1024 * 1024;
export class CanvasStepRuns {
  private owned = new Set<Entry>();

  private inventory?: Promise<{ runs: Map<string, RunSummary[]>; truncated: boolean; unreadable: number }>;

  constructor(
    private root: string,
    private changed?: (projectId: string) => void,
  ) {}

  hasActiveWork(projectId: string): boolean {
    return [...entries].some(
      ([file, entry]) => dirname(file) === this.root && entry.journal.projectId === projectId && Boolean(entry.work),
    );
  }

  private file(projectId: string, runId: string) {
    return join(this.root, digest([projectId, runId]) + '.json');
  }

  private scan() {
    return (this.inventory ??= (async () => {
      const result = { runs: new Map<string, RunSummary[]>(), truncated: false, unreadable: 0 };
      const directory = await opendir(this.root).catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (!directory) return result;
      let count = 0;
      for await (const file of directory) {
        if (!file.isFile() || !/^[a-f0-9]{64}\.json$/.test(file.name)) continue;
        if (++count > 1000) {
          result.truncated = true;
          break;
        }
        try {
          const path = join(this.root, file.name);
          if ((await stat(path)).size > journalByteBudget) throw new Error('budget');
          const saved = journalSchema.parse(JSON.parse(await readFile(path, 'utf8')));
          if (this.file(saved.projectId, saved.runId) !== path) throw new Error('identity');
          const group = result.runs.get(saved.projectId) ?? [];
          group.push({ runId: saved.runId, updatedAt: saved.updatedAt, status: saved.status });
          result.runs.set(saved.projectId, group);
        } catch {
          result.unreadable++;
        }
      }
      return result;
    })().catch(error => {
      this.inventory = undefined;
      throw error;
    }));
  }

  /** Desktop-only observation/cancellation. Never authorizes or resumes steps. */
  async desktopList(projectId: string, hostFor: (runId: string) => StepRunHost): Promise<DesktopStepRunList> {
    const inventory = await this.scan(),
      candidates = new Map((inventory.runs.get(projectId) ?? []).map(run => [run.runId, run]));
    for (const [file, entry] of entries)
      if (dirname(file) === this.root && entry.journal.projectId === projectId)
        candidates.set(entry.journal.runId, {
          runId: entry.journal.runId,
          updatedAt: entry.journal.updatedAt,
          status: entry.journal.status,
        });
    // Keep a slow running/cancelling task visible even after many newer runs
    // finish. Disk records that still say running are reconciled on load.
    const ordered = [...candidates.values()].sort(
        (a, b) =>
          Number(terminal(a.status)) - Number(terminal(b.status)) ||
          b.updatedAt.localeCompare(a.updatedAt) ||
          a.runId.localeCompare(b.runId),
      ),
      runs: DesktopStepRun[] = [];
    let unreadable = inventory.unreadable;
    for (const { runId } of ordered.slice(0, 20)) {
      const host = hostFor(runId);
      host.check();
      let entry: Entry | undefined;
      try {
        await admissions.get(this.file(projectId, runId));
        entry = await this.load(projectId, runId, host);
      } catch {
        unreadable++;
        continue;
      }
      host.check();
      if (!entry) continue;
      // This read-only activity list does not offer resume. Avoid validating
      // every historical run's inputs on each progress event; tool status and
      // explicit resume still perform their full checks. Outputs stay live.
      const snapshot = entry.journal,
        outputs = lastOutputs(snapshot.items),
        checked = host.outputStates(outputs);
      runs.push({
        projectId,
        runId,
        status: snapshot.status,
        revision: snapshot.revision,
        updatedAt: snapshot.updatedAt,
        cancelRequested: snapshot.cancelRequested,
        items: snapshot.items.map(item => ({
          itemId: item.itemId,
          status: item.status,
          steps: item.steps.map((step, i) => {
            const plan = entry.journal.plan.steps[i];
            return {
              stepId: step.stepId,
              operation: plan.operation,
              ...(plan.operation === 'edit_image' ? { edit: plan.edit } : {}),
              status: step.status,
              ...(step.progress ? { progress: step.progress } : {}),
              ...(step.error ? { error: step.error } : {}),
            };
          }),
        })),
        outputs: outputs.map((output, i) => ({
          nodeId: output.nodeId,
          deepLink: output.deepLink,
          status: checked.states[i].status,
        })),
      });
    }
    return { runs, truncated: inventory.truncated || ordered.length > 20, unreadable };
  }

  private save(entry: Entry) {
    return this.queueSave(entry);
  }

  private queueSave(entry: Entry) {
    if (entry.saveFailed) return entry.saving;
    entry.journal.revision++;
    entry.journal.updatedAt = new Date().toISOString();
    entry.pendingSave = true;
    if (entry.flushing) return entry.saving;
    entry.flushing = true;
    // One immutable snapshot is being written; all newer mutations share the
    // live journal as the pending latest snapshot. Awaiters share this drain,
    // so status transitions still reach disk before admitting subsequent work.
    entry.saving = (async () => {
      try {
        while (entry.pendingSave) {
          entry.pendingSave = false;
          const snapshot = structuredClone(entry.journal);
          await atomicWrite(this.file(snapshot.projectId, snapshot.runId), snapshot);
          for (const listener of entry.listeners) listener();
          this.notify(snapshot.projectId);
        }
      } catch (error) {
        entry.saveFailed = error;
        throw error;
      } finally {
        entry.flushing = false;
      }
    })();
    // Progress is fire-and-forget; attach one failure handler per drain rather
    // than retaining one promise/closure for every frame notification.
    void entry.saving.catch(() => entry.controller?.abort());
    return entry.saving;
  }

  private notify(projectId: string) {
    try {
      this.changed?.(projectId);
    } catch {
      /* UI observation cannot alter a persisted operation. */
    }
  }

  private async load(projectId: string, runId: string, host: StepRunHost): Promise<Entry | undefined> {
    const file = this.file(projectId, runId),
      cached = entries.get(file);
    if (cached) return cached;
    const pending = loads.get(file);
    if (pending) return pending;
    const loading = this.loadFile(projectId, runId, host);
    loads.set(file, loading);
    try {
      return await loading;
    } finally {
      if (loads.get(file) === loading) loads.delete(file);
    }
  }

  private async loadFile(projectId: string, runId: string, host: StepRunHost): Promise<Entry | undefined> {
    const file = this.file(projectId, runId);
    let raw;
    try {
      const bytes = await readFile(file);
      if (bytes.length > journalByteBudget) throw new Error('运行记录超出预算');
      raw = journalSchema.parse(JSON.parse(bytes.toString()));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('运行记录无法读取；禁止重新提交，请核查原运行');
    }
    const parsed = parseStepRunRequest({ action: 'start', runId, ...(raw.plan as object) });
    const plan: StepPlan = {
      steps: parsed.steps!,
      ...(parsed.items ? { items: parsed.items } : {}),
      concurrency: parsed.concurrency ?? 1,
    };
    if (raw.projectId !== projectId || raw.runId !== runId || raw.signature !== digest(plan))
      throw new Error('运行计划身份不匹配');
    const entry: Entry = { journal: { ...raw, plan }, saving: Promise.resolve(), listeners: new Set() };
    const itemIds = plan.items?.map(item => item.itemId) ?? ['single'];
    if (
      entry.journal.items.length !== itemIds.length ||
      entry.journal.items.some(
        (item, i) =>
          item.itemId !== itemIds[i] ||
          item.steps.length !== plan.steps.length ||
          item.steps.some(
            (step, j) =>
              step.stepId !== plan.steps[j].stepId ||
              step.operationId !== 'step-' + digest([projectId, runId, item.itemId, step.stepId]),
          ),
      )
    )
      throw new Error('运行步骤记录与原计划不匹配');
    // No execution on load. Reconcile exact operation receipts after a stopped host.
    for (const item of entry.journal.items)
      for (const step of item.steps)
        if (step.status === 'running' || step.status === 'uncertain') {
          const receipt = await host.receipt(step.operationId);
          if (receipt?.state === 'completed') this.capture(step, receipt.result);
          else step.status = receipt?.state === 'failed' ? 'failed' : receipt ? 'uncertain' : 'interrupted';
        }
    if (['running', 'pending', 'uncertain'].includes(entry.journal.status)) {
      for (const item of entry.journal.items) item.status = this.itemStatus(item.steps, 'interrupted');
      entry.journal.status = entry.journal.items.every(item => item.status === 'completed')
        ? 'completed'
        : entry.journal.items.some(item => item.status === 'uncertain')
          ? 'uncertain'
          : entry.journal.items.some(item => item.status === 'failed')
            ? 'failed'
            : 'interrupted';
      try {
        await this.save(entry);
      } catch (error) {
        if (!isDiskFull(error)) throw error;
      }
    }
    entries.set(file, entry);
    return entry;
  }

  private capture(step: StepState, result: unknown) {
    const parsed = z
      .object({
        outputs: z.array(outputSchema).length(1),
        technicalChecks: z.array(z.record(z.string(), z.unknown())).optional(),
      })
      .passthrough()
      .safeParse(result);
    if (!parsed.success) {
      step.status = 'uncertain';
      step.error = '已提交操作缺少精确输出版本；禁止自动重跑';
      return;
    }
    step.status = 'completed';
    step.outputs = parsed.data.outputs;
    step.technicalChecks = parsed.data.technicalChecks ?? [];
    delete step.error;
  }

  private itemStatus(
    steps: StepState[],
    fallback: 'interrupted' | 'cancelled' | 'pending' = 'pending',
  ): Journal['status'] {
    if (steps.some(step => step.status === 'uncertain')) return 'uncertain';
    if (steps.every(step => step.status === 'completed')) return 'completed';
    if (steps.some(step => step.status === 'failed')) return 'failed';
    return fallback;
  }

  private target(entry: Entry, itemIndex: number, step: CanvasStep): StepTarget {
    if ('nodeId' in step.target) return step.target;
    if ('input' in step.target) return entry.journal.plan.items![itemIndex].target;
    const reference = step.target;
    const producer = entry.journal.items[itemIndex].steps.find(s => s.stepId === reference.fromStep);
    if (producer?.status !== 'completed' || !producer.outputs?.[reference.index])
      throw new Error('前一步没有已确认的输出');
    const output = producer.outputs[reference.index];
    return { nodeId: output.nodeId, expectedVersion: output.version };
  }

  private validate(plan: StepPlan, host: StepRunHost) {
    const items = plan.items ?? [{ itemId: 'single', target: undefined }];
    for (const item of items) {
      const kinds = new Map<string, string>();
      for (const step of plan.steps) {
        const target = 'nodeId' in step.target ? step.target : 'input' in step.target ? item.target : undefined;
        const inspected = target ? host.inspect(target) : undefined;
        const kind = inspected?.kind ?? ('fromStep' in step.target ? kinds.get(step.target.fromStep) : undefined);
        if (
          (step.operation === 'extract_audio' && kind !== 'video') ||
          (step.operation === 'trim_audio' && kind !== 'audio') ||
          (step.operation === 'edit_image' && kind !== 'image')
        )
          throw new Error(`步骤 ${step.stepId} 的媒体类型不匹配`);
        if (step.operation === 'trim_audio' && inspected?.duration !== undefined && step.range.out > inspected.duration)
          throw new Error(`步骤 ${step.stepId} 的截取范围超出时长`);
        if (step.operation === 'analyze_subjects' && kind !== 'video') throw new Error('主体分析需要视频素材');
        if (step.operation === 'analyze_audio' && !['audio', 'video'].includes(kind!))
          throw new Error('音频分析需要音频或视频素材');
        if (step.operation === 'analyze_audio' && step.lipSync && kind !== 'video')
          throw new Error('视觉口型测量需要视频素材');
        if (
          step.operation === 'analyze_audio' &&
          step.alignTo &&
          !['audio', 'video'].includes(host.inspect(step.alignTo).kind)
        )
          throw new Error('对齐参考需要音频或视频素材');
        if (
          step.operation === 'analyze_audio' &&
          step.drumStem &&
          !['audio', 'video'].includes(host.inspect(step.drumStem).kind)
        )
          throw new Error('鼓轨需要音频或视频素材');
        if (
          step.operation === 'analyze_audio' &&
          step.riserStem &&
          !['audio', 'video'].includes(host.inspect(step.riserStem).kind)
        )
          throw new Error('上升音效参考轨需要音频或视频素材');
        if (step.operation === 'quality_report') {
          if (host.inspect(step.render).kind !== 'video') throw new Error('质量报告需要已保存的视频成片');
          for (const evidence of [
            ...(step.lyrics && typeof step.lyrics !== 'string' ? [step.lyrics] : []),
            ...(step.songAnalysis ? [step.songAnalysis] : []),
            ...(step.alignments ?? []),
          ])
            if (host.inspect(evidence).kind !== 'text') throw new Error('质量报告证据需要文本节点');
        }
        kinds.set(
          step.stepId,
          step.operation === 'rename'
            ? kind!
            : step.operation === 'edit_image'
              ? 'image'
              : ['analyze_subjects', 'analyze_audio', 'quality_report'].includes(step.operation)
                ? 'text'
                : step.operation === 'render_composition'
                  ? step.frames
                    ? 'image'
                    : 'video'
                  : step.operation === 'process_media'
                    ? step.output.kind
                    : 'audio',
        );
      }
    }
  }

  private launch(entry: Entry, host: StepRunHost, resume: boolean) {
    if (entry.work) return;
    const controller = new AbortController();
    entry.controller = controller;
    this.owned.add(entry);
    const signal = AbortSignal.any([controller.signal, host.signal]);
    const work = async () => {
      let index = 0;
      const worker = async () => {
        while (!signal.aborted && !entry.journal.cancelRequested) {
          try {
            host.check();
          } catch (error) {
            entry.journal.error = safeError(error);
            controller.abort();
            break;
          }
          const itemIndex = index++,
            item = entry.journal.items[itemIndex];
          if (!item) return;
          if (item.status === 'completed') continue;
          item.status = 'running';
          await this.save(entry);
          for (let i = 0; i < item.steps.length; i++) {
            const state = item.steps[i],
              step = entry.journal.plan.steps[i];
            if (state.status === 'completed') continue;
            if (signal.aborted || entry.journal.cancelRequested) break;
            try {
              host.check();
              const target = this.target(entry, itemIndex, step);
              host.inspect(target);
              state.status = 'running';
              delete state.error;
              await this.save(entry);
              signal.throwIfAborted();
              host.check();
              await host.execute(
                step,
                target,
                state.operationId,
                entry.journal.plan.items?.[itemIndex].title,
                signal,
                resume,
                value => {
                  if (signal.aborted || state.status !== 'running') return;
                  state.progress = stepProgressSchema.parse(value);
                  void this.queueSave(entry);
                },
              );
              const receipt = await host.receipt(state.operationId);
              if (receipt?.state !== 'completed') throw new Error('步骤未产生已完成回执');
              this.capture(state, receipt.result);
            } catch (error) {
              state.error = safeError(error);
              const receipt = await host
                .receipt(state.operationId)
                .catch(() => ({ state: 'uncertain', result: undefined }));
              if (receipt?.state === 'completed') this.capture(state, receipt.result);
              else
                state.status =
                  receipt && receipt.state !== 'failed' ? 'uncertain' : signal.aborted ? 'interrupted' : 'failed';
            }
            await this.save(entry);
            // capture() may have set the status to completed, but the earlier branch narrowed it.
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            if ((state as StepState).status !== 'completed') break;
          }
          item.status = this.itemStatus(
            item.steps,
            entry.journal.cancelRequested ? 'cancelled' : signal.aborted ? 'interrupted' : 'pending',
          );
          await this.save(entry);
        }
      };
      // Workers beyond the item count would only idle, so the agent's concurrency is honoured up to that.
      const workers = await Promise.allSettled(
        Array.from({ length: Math.min(entry.journal.plan.concurrency, entry.journal.items.length) }, async () => {
          try {
            await worker();
          } catch (error) {
            controller.abort();
            throw error;
          }
        }),
      );
      const rejected = workers.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (rejected) throw rejected.reason;
      for (const item of entry.journal.items)
        if (item.status === 'pending' || item.status === 'running')
          item.status = this.itemStatus(item.steps, entry.journal.cancelRequested ? 'cancelled' : 'interrupted');
      const statuses = entry.journal.items.map(item => item.status);
      entry.journal.status = statuses.every(s => s === 'completed')
        ? 'completed'
        : statuses.includes('uncertain')
          ? 'uncertain'
          : entry.journal.cancelRequested
            ? 'cancelled'
            : statuses.includes('failed')
              ? 'failed'
              : 'interrupted';
      await this.save(entry);
    };
    // A journal persistence failure stops admission. Never re-run from an unsaved state.
    entry.work = work()
      .catch(error => {
        controller.abort();
        entry.journal.status = isDiskFull(error) ? 'interrupted' : 'uncertain';
        entry.journal.error = isDiskFull(error)
          ? '磁盘空间不足，运行记录尚未保存；释放空间后 resume 同一 runId，将先核对原操作回执，已完成输出不会重复提交。'
          : safeError(error);
        for (const listener of entry.listeners) listener();
      })
      .finally(() => {
        entry.work = undefined;
        entry.controller = undefined;
        this.owned.delete(entry);
        this.notify(entry.journal.projectId);
      });
  }

  private snapshot(entry: Entry, host: StepRunHost) {
    const { plan: _plan, signature: _signature, ...state } = structuredClone(entry.journal);
    const resumable = ['failed', 'cancelled', 'interrupted'].includes(state.status) || isDiskFull(entry.saveFailed);
    let canResume = !entry.work && resumable;
    const resumeBlockedBy: string[] = [];
    if (resumable)
      for (let i = 0; i < state.items.length; i++) {
        const next = state.items[i].steps.findIndex(step => step.status !== 'completed');
        if (next >= 0)
          try {
            host.inspect(this.target(entry, i, entry.journal.plan.steps[next]));
          } catch {
            canResume = false;
            resumeBlockedBy.push(state.items[i].itemId);
          }
      }
    const finalOutputs = lastOutputs(state.items);
    const checked = host.outputStates(finalOutputs),
      stopped = terminal(state.status);
    const nextAction = isDiskFull(entry.saveFailed)
      ? 'free_space_then_resume_same_run_receipts_first'
      : state.status === 'uncertain'
        ? 'inspect_receipts_do_not_resubmit'
        : state.status === 'completed'
          ? checked.states.some(output => output.status !== 'current')
            ? 'reconcile_changed_outputs_do_not_resubmit'
            : 'inspect_outputs_and_review_effect'
          : stopped
            ? canResume
              ? 'review_failure_then_explicit_resume'
              : 'resolve_inputs_before_resume'
            : 'get_same_run';
    return {
      ...state,
      counts: Object.fromEntries(
        ['pending', 'running', 'completed', 'failed', 'cancelled', 'interrupted', 'uncertain'].map(status => [
          status,
          state.items.filter(item => item.status === status).length,
        ]),
      ),
      canResume,
      resumeBlockedBy,
      finalOutputs,
      outputStates: checked.states,
      persistence: {
        state: isDiskFull(entry.saveFailed) ? 'blocked_enospc' : 'saved',
        recovery: 'free_space_then_resume_same_run_receipts_first',
      },
      outputValidation: {
        checkedAt: new Date().toISOString(),
        projectRevision: checked.projectRevision,
        scope: 'project_records_only',
      },
      effectReview: { status: 'not_reviewed' },
      nextAction,
      pollAfterMs: stopped ? null : 1000,
    };
  }

  async call(projectId: string, input: unknown, host: StepRunHost): Promise<unknown> {
    const args = parseStepRunRequest(input),
      key = this.file(projectId, args.runId);
    host.check();
    if (args.action === 'start' || args.action === 'resume') {
      const pending = admissions.get(key);
      if (pending) {
        await pending;
        return this.call(projectId, input, host);
      }
      const admission = this.startOrResume(projectId, args, host);
      admissions.set(key, admission);
      try {
        return await admission;
      } finally {
        if (admissions.get(key) === admission) admissions.delete(key);
      }
    }
    await admissions.get(key);
    const entry = await this.load(projectId, args.runId, host);
    host.check();
    if (!entry) throw new Error('运行不存在，请核对项目和 runId');
    if (args.action === 'cancel') {
      if (!terminal(entry.journal.status)) {
        entry.journal.cancelRequested = true;
        entry.controller?.abort();
        await this.save(entry);
      }
      return this.snapshot(entry, host);
    }
    if (args.afterRevision !== undefined && args.afterRevision > entry.journal.revision)
      throw new Error('状态游标领先于运行版本');
    if (args.afterRevision === entry.journal.revision && !terminal(entry.journal.status) && args.waitMs) {
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timer);
          entry.listeners.delete(finish);
          host.signal.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, args.waitMs);
        entry.listeners.add(finish);
        host.signal.addEventListener('abort', finish, { once: true });
      });
    }
    host.check();
    await entry.saving.catch(error => {
      if (!isDiskFull(error)) throw error;
    });
    const snapshot = this.snapshot(entry, host);
    if (args.afterRevision !== entry.journal.revision) return snapshot;
    // A run cursor covers the journal, not user edits to its outputs. Recheck
    // project records even when returning the compact, unchanged journal view.
    const {
      runId,
      revision,
      status,
      counts,
      canResume,
      resumeBlockedBy,
      outputStates,
      outputValidation,
      nextAction,
      pollAfterMs,
      persistence,
      error,
    } = snapshot;
    return {
      runId,
      projectId,
      revision,
      status,
      counts,
      unchanged: true,
      unchangedScope: 'run_journal',
      canResume,
      resumeBlockedBy,
      outputStates,
      outputValidation,
      nextAction,
      pollAfterMs,
      persistence,
      error,
    };
  }

  private async startOrResume(projectId: string, args: ReturnType<typeof parseStepRunRequest>, host: StepRunHost) {
    let entry = await this.load(projectId, args.runId, host);
    host.check();
    if (args.action === 'start') {
      const plan: StepPlan = {
        steps: args.steps!,
        ...(args.items ? { items: args.items } : {}),
        concurrency: args.concurrency ?? 1,
      };
      if (entry) {
        if (entry.journal.signature !== digest(plan)) throw new Error('runId 已用于另一份计划');
        return { ...this.snapshot(entry, host), replayed: true };
      }
      this.validate(plan, host);
      const now = new Date().toISOString();
      const journal: Journal = {
        schemaVersion: 1,
        projectId,
        runId: args.runId,
        signature: digest(plan),
        plan,
        revision: 0,
        status: 'running',
        cancelRequested: false,
        createdAt: now,
        updatedAt: now,
        items: (plan.items ?? [{ itemId: 'single' }]).map(item => ({
          itemId: item.itemId,
          status: 'pending',
          steps: plan.steps.map(step => ({
            stepId: step.stepId,
            operationId: 'step-' + digest([projectId, args.runId, item.itemId, step.stepId]),
            status: 'pending',
          })),
        })),
      };
      const file = this.file(projectId, args.runId);
      await mkdir(dirname(file), { recursive: true });
      host.check();
      const handle = await open(file, 'wx', 0o600);
      let initialized = false;
      try {
        await handle.writeFile(JSON.stringify(journal));
        await handle.sync();
        initialized = true;
      } finally {
        await handle.close();
        if (!initialized) await rm(file, { force: true });
      }
      entry = { journal, saving: Promise.resolve(), listeners: new Set() };
      entries.set(file, entry);
    } else {
      if (!entry) throw new Error('运行不存在');
      if (entry.work || (entry.journal.status === 'completed' && !entry.saveFailed)) return this.snapshot(entry, host);
      // A failed journal acknowledgement is not an unknown media submission.
      // Reconcile exact receipts before validating/resuming the uncommitted suffix.
      if (entry.saveFailed && !isDiskFull(entry.saveFailed)) await entry.saving;
      if (entry.saveFailed || entry.journal.status === 'uncertain') {
        for (const item of entry.journal.items) {
          for (const step of item.steps)
            if (step.status !== 'completed' && step.status !== 'pending') {
              const receipt = await host.receipt(step.operationId);
              if (receipt?.state === 'completed') this.capture(step, receipt.result);
              else step.status = receipt?.state === 'failed' ? 'failed' : receipt ? 'uncertain' : 'interrupted';
            }
          item.status = this.itemStatus(item.steps, 'interrupted');
        }
        entry.journal.status = entry.journal.items.every(item => item.status === 'completed')
          ? 'completed'
          : entry.journal.items.some(item => item.status === 'uncertain')
            ? 'uncertain'
            : 'interrupted';
        if (entry.journal.status === 'completed') delete entry.journal.error;
        entry.saveFailed = undefined;
        entry.saving = Promise.resolve();
        entry.pendingSave = false;
        await this.save(entry); // Must succeed before admitting any execution.
        if (entry.journal.status === 'completed') return this.snapshot(entry, host);
      }
      if (entry.journal.status === 'uncertain') throw new Error('运行存在未知提交状态，请核查原回执，禁止自动重跑');
      // Validate the next unresolved input of every unfinished item before any resume.
      for (let i = 0; i < entry.journal.items.length; i++) {
        const next = entry.journal.items[i].steps.findIndex(s => s.status !== 'completed');
        if (next >= 0) host.inspect(this.target(entry, i, entry.journal.plan.steps[next]));
      }
      entry.journal.cancelRequested = false;
      entry.journal.status = 'running';
      delete entry.journal.error;
      for (const item of entry.journal.items)
        if (item.status !== 'completed') {
          item.status = 'pending';
          for (const step of item.steps) if (step.status !== 'completed') step.status = 'pending';
        }
      await this.save(entry);
    }
    const result = this.snapshot(entry, host);
    this.launch(entry, host, args.action === 'resume');
    return result;
  }

  async dispose() {
    const owned = [...this.owned];
    for (const entry of owned) entry.controller?.abort();
    await Promise.allSettled(owned.map(entry => entry.work ?? Promise.resolve()));
    for (const [file, entry] of entries) if (dirname(file) === this.root && !entry.work) entries.delete(file);
  }
}
