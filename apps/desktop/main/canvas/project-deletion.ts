import type { MessageBoxOptions } from 'electron';
import { assertNoActiveProjectGeneration, type ProjectStore } from './storage';

export function projectDeletionBlocker(state: {
  windowOpen: boolean;
  desktopOpen: boolean;
  localWorkRunning: boolean;
}): string | undefined {
  if (state.windowOpen) return '项目正在窗口中打开，请先将该窗口切换到其他项目，再删除。';
  if (state.desktopOpen) return '项目仍由桌面使用，请先将该桌面切换到其他项目，再删除。';
  if (state.localWorkRunning) return '项目有运行中或排队中的本地媒体任务，请等待任务结束后再删除。';
  return undefined;
}

/** Renderer IPC only. Intentionally absent from the Agent tool catalog. */
export async function deleteProjectFromUI(
  store: ProjectStore,
  id: unknown,
  blocker: (id: string) => string | undefined,
  confirm: (options: MessageBoxOptions) => Promise<number>,
  beforeTrash?: (projectId: string) => Promise<void>,
): Promise<boolean> {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error('项目 ID 无效');
  const project = store.snapshot(id);
  const check = () => {
    const reason = blocker(id);
    if (reason) throw new Error(reason);
    const current = store.snapshot(id);
    if (current.name !== project.name) throw new Error('项目名已变化，请重新确认删除。');
    return current;
  };
  check();
  const response = await confirm({
    type: 'warning',
    title: '删除项目',
    message: `确定删除项目「${project.name}」？`,
    detail: '项目将移到回收站，可从项目菜单的“打开其他项目…”进入“最近删除”恢复。资产文件会保留。',
    buttons: ['取消', '删除项目'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (response !== 1) return false;
  if (beforeTrash) {
    assertNoActiveProjectGeneration(check());
    await beforeTrash(id);
  }
  await store.trashProject(id, check);
  return true;
}
