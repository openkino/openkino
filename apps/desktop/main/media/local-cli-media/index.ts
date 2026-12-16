import { hostMessage } from '../../app/host-message';
import type { LocalCli, LocalCliStatus } from '../../../../../packages/shared/media/local-cli-media';
import { codexAdapter } from './codex';
import { antigravityAdapter } from './antigravity';
import type { LocalCliAdapter } from './types';
import { localTextStatus } from '../../generation/local-text';

export type { LocalCliAdapter, LocalCliReference, LocalCliRunRequest, LocalCliRunResult } from './types';

const adapters: Record<LocalCli, LocalCliAdapter> = { codex: codexAdapter, antigravity: antigravityAdapter };

export function adapterFor(cli: LocalCli): LocalCliAdapter {
  return adapters[cli];
}

export async function localCliMediaStatus(cli: unknown): Promise<LocalCliStatus> {
  if (cli === 'claude') return localTextStatus('claude');
  if (typeof cli !== 'string' || !Object.hasOwn(adapters, cli))
    return { available: false, detail: hostMessage('localCli.unknownCli') };
  return adapters[cli as LocalCli].status();
}
