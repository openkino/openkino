/** Media generation backed by an installed official CLI (Codex, ...).
 *
 * The CLI owns its login and quota; OpenKino only invokes the unmodified binary
 * and never reads credentials. Each CLI contributes one descriptor here and one
 * adapter in electron/local-cli-media; nothing else should branch on the CLI.
 */
import type { GenerationConfig, GenerationReference } from '../ipc/types';
import { CODEX_LOCAL_CLI } from '../models/codex-image';
import { ANTIGRAVITY_LOCAL_CLI } from '../models/antigravity-image';

export const LOCAL_CLI_PROVIDER = 'local_cli' as const;
/** Extension point: add a CLI here, then its descriptor and electron adapter. */
export type LocalCli = 'codex' | 'antigravity';

export interface LocalCliStatus {
  available: boolean;
  detail: string;
  model?: string;
}

export interface LocalCliPreset {
  id: string;
  aliases: string[];
  label: string;
  kind: 'image' | 'video';
  provider: typeof LOCAL_CLI_PROVIDER;
  ratios: string[];
  resolutions: string[];
  durations: number[];
  counts: number[];
  modes: string[];
  references: 'images';
}

export interface LocalCliMediaDescriptor {
  cli: LocalCli;
  /** Short owner name used in stages and errors, e.g. "本机 Codex". */
  label: string;
  presets: readonly LocalCliPreset[];
  assertInput(kind: string, config: GenerationConfig, prompt: string, references: readonly GenerationReference[]): void;
  billingText(config: GenerationConfig, referenceCount: number): string;
}

export const LOCAL_CLI_MEDIA: readonly LocalCliMediaDescriptor[] = [CODEX_LOCAL_CLI, ANTIGRAVITY_LOCAL_CLI];
export const LOCAL_CLI_PRESETS = LOCAL_CLI_MEDIA.flatMap(descriptor => descriptor.presets);

export function localCliOf(model: string): LocalCliMediaDescriptor | undefined {
  return LOCAL_CLI_MEDIA.find(descriptor => descriptor.presets.some(preset => preset.id === model));
}

export function isLocalCliProvider(provider: unknown): provider is typeof LOCAL_CLI_PROVIDER {
  return provider === LOCAL_CLI_PROVIDER;
}
