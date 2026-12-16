/** Text nodes backed by an installed official agent CLI (the same CLIs the
 * Agent panel runs). The CLI owns its login, model and quota; OpenKino sends one
 * prompt and reads back one text answer. */
export type LocalTextCli = 'claude' | 'codex' | 'antigravity';

export interface LocalTextModel {
  id: string;
  aliases: string[];
  label: string;
  cli: LocalTextCli;
  kind: 'text';
  provider: 'local_cli';
  ratios: string[];
  resolutions: string[];
  durations: number[];
  counts: number[];
  modes: string[];
  /** Only text references are folded into the prompt; no media is attached. */
  references: 'none';
}

const model = (cli: LocalTextCli, label: string): LocalTextModel => ({
  id: `local/${cli}/text`,
  aliases: [],
  label,
  cli,
  kind: 'text',
  provider: 'local_cli',
  ratios: ['文本'],
  resolutions: ['文本'],
  durations: [0],
  counts: [1],
  modes: ['标准'],
  references: 'none',
});

export const LOCAL_TEXT_MODELS: readonly LocalTextModel[] = [
  model('claude', 'Claude Code'),
  model('codex', 'Codex'),
  model('antigravity', 'Antigravity'),
];

export function localTextModel(id: string): LocalTextModel | undefined {
  return LOCAL_TEXT_MODELS.find(item => item.id === id);
}

export function localTextCliOf(id: string): LocalTextCli | undefined {
  return localTextModel(id)?.cli;
}

export function isLocalTextModel(id: string): boolean {
  return localTextModel(id) !== undefined;
}

/** Owner name used in stages and errors, e.g. "本机 Claude Code". */
export function localTextOwner(id: string): string {
  const item = localTextModel(id);
  return item ? `本机 ${item.label}` : '本机 CLI';
}
