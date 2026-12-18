import type { Command } from '../../../../packages/shared/ipc/types';
import { assertMockProviderAvailable } from '../../../../packages/shared/models/mock-provider';

/** Publication is host-owned: renderer callers never register arbitrary files. */
export function safeUserCommand(command: Command): void {
  if (!command || typeof command !== 'object') throw new Error('无效命令');
  if (['add_asset', 'set_task'].includes(command.type)) throw new Error('资源和任务记录只能由原生服务写入');
  if (command.type === 'create_node' && command.node.dismissedSlotTaskId !== undefined)
    throw new Error('Cannot create a dismissed result');
  if (command.type === 'create_node') assertMockProviderAvailable(command.node.config?.provider);
  if (command.type === 'patch_node') assertMockProviderAvailable(command.patch.config?.provider);
  if (command.type === 'batch') {
    if (!Array.isArray(command.commands) || command.commands.length > 1000) throw new Error('命令批次无效');
    command.commands.forEach(safeUserCommand);
  }
}
