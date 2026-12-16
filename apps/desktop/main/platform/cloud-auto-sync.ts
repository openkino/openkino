import type { ProjectStore } from '../canvas/storage';
import type { Project } from '../../../../packages/shared/ipc/types';
import type { CloudSync } from './cloud-sync';
import type { CloudCommands, CloudOperation } from './cloud-commands';

export class CloudAutoSync {
  private timer?: ReturnType<typeof setTimeout>;

  private projectId?: string;

  private waitingForOperation = false;

  private readonly unsubscribe: () => void;

  constructor(
    private readonly deps: {
      store: ProjectStore;
      sync: CloudSync;
      commands: CloudCommands;
      loggedIn: () => boolean;
      delayMs?: number;
    },
  ) {
    this.unsubscribe = deps.store.subscribeCommitted(project => {
      void this.changed(project);
    });
  }

  async changed(project: Project) {
    this.projectId = project.id;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const status = await this.deps.sync.status(project);
    if (!status.autoSync || !this.deps.loggedIn() || !status.dirty) return;
    this.timer = setTimeout(() => {
      void this.fire(project.id);
    }, this.deps.delayMs ?? 120_000);
  }

  notifyOperation(operation: CloudOperation | undefined) {
    if (operation || !this.waitingForOperation || !this.projectId) return;
    this.waitingForOperation = false;
    void this.changed(this.deps.store.current);
  }

  projectChanged(project: Project) {
    if (this.projectId === project.id) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.projectId = project.id;
    this.waitingForOperation = false;
  }

  private async fire(projectId: string) {
    this.timer = undefined;
    if (this.deps.commands.cloudOperation()) {
      this.waitingForOperation = true;
      return;
    }
    if (this.deps.store.currentId !== projectId) return;
    const project = this.deps.store.current;
    const status = await this.deps.sync.status(project);
    if (!status.autoSync || !this.deps.loggedIn() || !status.dirty) return;
    try {
      await this.deps.commands.cloudSync();
      await this.deps.sync.recordAutoSyncSuccess(projectId, Date.now());
    } catch (error) {
      await this.deps.sync.recordAutoSyncFailure(projectId, error instanceof Error ? error.message : String(error));
    }
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.unsubscribe();
  }
}
