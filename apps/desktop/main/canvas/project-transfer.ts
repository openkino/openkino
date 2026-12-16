import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { Project } from '../../../../packages/shared/ipc/types';
import type { ProjectStore } from './storage';
import { exportPortableProject, installPortableProject, type PortableProjectControl } from './portable-project';

export interface ProjectTransferDialogs {
  chooseExport(suggestedName: string): Promise<string | undefined>;
  chooseImport(): Promise<string | undefined>;
}
/** Both renderer and Agents use these native-owned dialogs and transfer services.
 * No Agent-provided file paths or renderer serialization of project contents. */
export class ProjectTransfer {
  private busy = false;

  constructor(
    private store: ProjectStore,
    private dialogs: ProjectTransferDialogs,
  ) {}

  private check(control?: PortableProjectControl) {
    control?.signal?.throwIfAborted();
    control?.validate?.();
    control?.signal?.throwIfAborted();
  }

  private async run<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('另一个项目正在导出或导入，请等待完成');
    this.busy = true;
    try {
      return await action();
    } finally {
      this.busy = false;
    }
  }

  save(snapshot: Project, control?: PortableProjectControl) {
    return this.run(async () => {
      this.check(control);
      const safeBase = snapshot.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '') || 'OpenKino';
      const selected = await this.dialogs.chooseExport(`${safeBase}.canvas.json`);
      if (!selected) return { status: 'cancelled' as const };
      this.check(control);
      // Exports must never overwrite native settings, journals or managed assets.
      const target = path.join(await fs.realpath(path.dirname(selected)), path.basename(selected)),
        data = await fs.realpath(this.store.root);
      const rel = path.relative(data, target);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)))
        throw new Error('请选择应用数据目录之外的交付位置');
      return exportPortableProject(snapshot, this.store.assetDirectory, selected, control);
    });
  }

  open(control?: PortableProjectControl, activate = true): Promise<Project | null> {
    return this.run(async () => {
      this.check(control);
      const selected = await this.dialogs.chooseImport();
      if (!selected) return null;
      this.check(control);
      // Agents get an independent project without changing the bound desktop.
      return installPortableProject(selected, this.store, { ...control, activate });
    });
  }
}
