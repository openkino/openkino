import { AsyncLocalStorage } from 'node:async_hooks';
import type { Command, Project } from '../../../../packages/shared/ipc/types';
import type { ProjectStore } from './storage';

type Holder = 'window' | 'turn' | 'approval' | 'writer' | 'query';
type Listener = (project: Readonly<Project>) => void;
type Cleanup = () => void | Promise<void>;
type Selection = { currentId: string };

export interface ProjectRuntime {
  readonly projectId: string;
  /** Stable across idle eviction, replaced on deletion, restore or process restart. */
  readonly instanceId: symbol;
}

export interface ProjectLease {
  readonly runtime: ProjectRuntime;
  read(): Readonly<Project>;
  subscribe(listener: Listener): () => void;
  /** Register cleanup for a runtime-owned resource. Never wait for a new lease inside cleanup. */
  onDispose(cleanup: Cleanup): void;
  /** Internal writer only. A lease pins lifetime, it is not an authorization. */
  commit(command: Command, validate: (project: Project) => undefined): Promise<Project>;
  release(): void;
}

interface Entry {
  runtime: ProjectRuntime;
  ready: Promise<void>;
  holders: Map<symbol, Holder>;
  listeners: Set<Listener>;
  cleanups: Set<Cleanup>;
  unsubscribe?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  closing?: Promise<void>;
}

const expired = () => new Error('Project runtime lease expired');

/** One registry per shared ProjectStore. No duplicate document, history, or
 * selection cache. A live runtime is identified by object identity and holds
 * only the resources needed while a project is in use. */
export class ProjectRuntimeRegistry {
  private static readonly registries = new WeakMap<ProjectStore, ProjectRuntimeRegistry>();

  static forStore(store: ProjectStore): ProjectRuntimeRegistry {
    let registry = this.registries.get(store);
    if (!registry) {
      registry = new ProjectRuntimeRegistry(store);
      this.registries.set(store, registry);
    }
    return registry;
  }

  readonly idleMs = 60_000;

  private readonly instances = new Map<string, symbol>();

  private readonly entries = new Map<string, Entry>();

  private readonly cleaning = new AsyncLocalStorage<Entry>();

  private readonly windows = new WeakMap<Selection, Promise<ProjectLease>>();

  private closed = false;

  private constructor(private readonly store: ProjectStore) {}

  /** A cleanup hook may release resources, but must not wait on the queue
   * whose next writer may already be waiting for this cleanup to complete. */
  assertOutsideCleanup() {
    const current = this.cleaning.getStore();
    if (current && this.entries.get(current.runtime.projectId) === current) throw expired();
  }

  /** Only registered BrowserWindows own a pin. A scoped background operation
   * using an explicit ID or a temporary selection cannot change that pin. */
  attachWindow(selection: Selection): () => void {
    if (this.windows.has(selection)) throw new Error('Window already attached');
    this.pin(selection);
    return () => {
      const current = this.windows.get(selection);
      this.windows.delete(selection);
      void current?.then(
        lease => lease.release(),
        () => {},
      );
    };
  }

  selectionChanged(selection: Selection) {
    if (this.windows.has(selection)) this.pin(selection);
  }

  private pin(selection: Selection) {
    const previous = this.windows.get(selection);
    const next = this.acquire(selection.currentId, 'window');
    this.windows.set(selection, next);
    // readWindow surfaces a failed load and retries on the next request.
    void next.catch(() => {});
    void previous?.then(
      lease => lease.release(),
      () => {},
    );
  }

  async readWindow(selection: Selection): Promise<Readonly<Project>> {
    for (;;) {
      const current = this.windows.get(selection);
      if (!current) throw expired();
      try {
        const lease = await current;
        if (this.windows.get(selection) !== current) continue;
        if (lease.runtime.projectId !== selection.currentId) throw expired();
        return lease.read();
      } catch (error) {
        if (this.windows.get(selection) !== current) continue;
        this.pin(selection);
        throw error;
      }
    }
  }

  get backgroundWrites() {
    return this.store.backgroundWrites;
  }

  permitsBackgroundWrite(revision: string) {
    return this.store.permitsBackgroundWrite(revision);
  }

  instanceId(id: string): symbol {
    if (this.closed) throw expired();
    this.store.queryMetadata(id);
    let key = this.instances.get(id);
    if (!key) {
      key = Symbol('project-instance');
      this.instances.set(id, key);
    }
    return key;
  }

  inspect(id: string) {
    const entry = this.entries.get(id);
    const holders = entry ? [...entry.holders.values()] : [];
    return {
      state: !entry ? 'absent' : entry.closing ? 'disposing' : entry.unsubscribe ? 'ready' : 'loading',
      leases: holders.length,
      holders,
    };
  }

  private create(projectId: string, instanceId: symbol): Entry {
    const entry: Entry = {
      runtime: Object.freeze({ projectId, instanceId }),
      holders: new Map(),
      listeners: new Set(),
      cleanups: new Set(),
      // Publish the pending entry before reading. Concurrent callers share
      // both the load and any failure, without seeing a half-created context.
      ready: Promise.resolve()
        .then(() => {
          if (entry.closing || this.instances.get(projectId) !== instanceId) throw expired();
          this.store.snapshot(projectId);
          entry.unsubscribe = this.store.subscribeCommitted(project => {
            if (project.id !== projectId || entry.closing) return;
            for (const listener of entry.listeners) {
              try {
                listener(this.store.snapshot(projectId));
              } catch {
                console.warn('Project runtime observer failed after commit');
              }
            }
          });
        })
        .catch(error => {
          if (this.entries.get(projectId) === entry && !entry.closing) this.entries.delete(projectId);
          throw error;
        }),
    };
    this.entries.set(projectId, entry);
    return entry;
  }

  async acquire(id: string, holder: Holder, instanceId = this.instanceId(id)): Promise<ProjectLease> {
    this.assertOutsideCleanup();
    for (;;) {
      if (this.closed || this.instances.get(id) !== instanceId) throw expired();
      const entry = this.entries.get(id) ?? this.create(id, instanceId);
      if (entry.closing) {
        await entry.closing;
        continue;
      }
      // Reserve before any await. An idle timer cannot retire an in-flight acquire.
      clearTimeout(entry.timer);
      entry.timer = undefined;
      const token = Symbol(holder);
      entry.holders.set(token, holder);
      try {
        await entry.ready;
        const check = () => {
          if (entry.closing || this.entries.get(id) !== entry || !entry.holders.has(token)) throw expired();
        };
        check();
        const subscriptions = new Set<Listener>();
        return {
          runtime: entry.runtime,
          read: () => {
            check();
            return this.store.snapshot(id);
          },
          subscribe: listener => {
            check();
            const notify: Listener = p => listener(p);
            subscriptions.add(notify);
            entry.listeners.add(notify);
            return () => {
              subscriptions.delete(notify);
              entry.listeners.delete(notify);
            };
          },
          onDispose: cleanup => {
            check();
            entry.cleanups.add(cleanup);
          },
          commit: async (command, validate) => {
            check();
            if (holder !== 'writer' || typeof validate !== 'function')
              throw new Error('A validated writer is required');
            return this.store.dispatch(command, id, undefined, false, project => {
              check();
              const result: unknown = validate(project);
              if (result !== undefined) {
                if (result instanceof Promise) void result.catch(() => {});
                throw new Error('Writer validation must complete synchronously and throw on rejection');
              }
              check();
            });
          },
          release: () => {
            if (!entry.holders.delete(token)) return;
            for (const callback of subscriptions) entry.listeners.delete(callback);
            subscriptions.clear();
            if (!entry.holders.size && !entry.closing) {
              entry.timer = setTimeout(() => {
                if (this.entries.get(id) === entry) void this.disposeIdle(id);
              }, this.idleMs);
              entry.timer.unref?.();
            }
          },
        };
      } catch (error) {
        entry.holders.delete(token);
        throw error;
      }
    }
  }

  private retire(entry: Entry): Promise<void> {
    if (entry.closing) return entry.closing;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.holders.clear();
    entry.listeners.clear();
    entry.closing = this.cleaning.run(entry, async () => {
      await entry.ready.catch(() => {});
      entry.unsubscribe?.();
      const results = await Promise.allSettled([...entry.cleanups].map(async cleanup => cleanup()));
      if (results.some(result => result.status === 'rejected')) console.warn('Project runtime cleanup failed');
      entry.cleanups.clear();
      const id = entry.runtime.projectId;
      if (this.entries.get(id) === entry) this.entries.delete(id);
    });
    return entry.closing;
  }

  async disposeIdle(id: string) {
    this.assertOutsideCleanup();
    const entry = this.entries.get(id);
    if (entry && !entry.holders.size) await this.retire(entry);
  }

  private readonly invalidations = new Map<string, Set<() => void>>();

  onInvalidation(id: string, dispose: () => void) {
    const listeners = this.invalidations.get(id) ?? new Set();
    listeners.add(dispose);
    this.invalidations.set(id, listeners);
    return () => {
      listeners.delete(dispose);
      if (!listeners.size && this.invalidations.get(id) === listeners) this.invalidations.delete(id);
    };
  }

  invalidate(id: string) {
    const listeners = this.invalidations.get(id);
    this.invalidations.delete(id);
    for (const notify of listeners ?? []) notify();
    this.instances.delete(id);
    const entry = this.entries.get(id);
    if (entry) void this.retire(entry);
  }

  async close() {
    this.assertOutsideCleanup();
    this.closed = true;
    for (const id of [...this.invalidations.keys()]) this.invalidate(id);
    this.instances.clear();
    await Promise.all([...this.entries.values()].map(entry => this.retire(entry)));
  }
}
