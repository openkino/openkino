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

import type { CanvasNode, Project, GenerationConfig, GenerationReference } from '../../../../packages/shared/ipc/types';
import { orderedReferences } from '../../../../packages/shared/domain/references';
import { textAdmission } from '../../../../packages/shared/models/text-admission';
import type { LocalTextCli } from '../../../../packages/shared/models/text-models';

type Probe = (cli: LocalTextCli) => Promise<{ available: boolean }>;
export async function verifyTextInputs(
  config: GenerationConfig,
  prompt: string,
  refs: GenerationReference[],
  probe: Probe,
  selecting = false,
) {
  const first = textAdmission(config, prompt, refs);
  const available =
    first.cli && first.selectable
      ? await probe(first.cli).then(
          x => x.available,
          () => false,
        )
      : true;
  const result = textAdmission(config, prompt, refs, available);
  if (!(selecting ? result.selectable : result.canSubmit)) throw Error('TEXT_ADMISSION_' + result.code);
}

export async function verifyTextGeneration(project: Project, node: CanvasNode | undefined, probe: Probe) {
  if (node?.kind === 'text' && node.config)
    await verifyTextInputs(node.config, node.prompt ?? '', orderedReferences(project, node.id), probe);
}

export async function verifyTextSelection(project: Project, command: Command, probe: Probe) {
  if (command.type === 'patch_node' && command.patch.config) {
    const node = project.nodes.find(n => n.id === command.id);
    if (node?.kind === 'text')
      await verifyTextInputs(command.patch.config, node.prompt ?? '', orderedReferences(project, node.id), probe, true);
  }
}
