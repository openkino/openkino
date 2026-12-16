import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
export interface ClaudeModelCatalog {
  defaultModel: string;
  models: { id: string; label: string }[];
  notice?: string;
}

export function claudeModelLabel(id: string) {
  const match = id.match(/claude-(sonnet|opus|haiku)-(\d+)(?:-(\d+))?/i);
  return match
    ? `Claude ${match[1][0].toUpperCase() + match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}`
    : /^(sonnet|opus|haiku)$/i.test(id)
      ? `Claude ${id[0].toUpperCase() + id.slice(1)}`
      : id;
}

// Only model identifiers/labels cross IPC, never the underlying config or env.
export function claudeModelCatalog(
  settings: { env?: Record<string, string | undefined>; model?: unknown },
  inherited: NodeJS.ProcessEnv = {},
): ClaudeModelCatalog {
  const env = { ...inherited, ...settings?.env };
  const models = new Map<string, string>();
  const add = (id: unknown, label?: string) => {
    if (typeof id === 'string' && id.trim() && id.length <= 200) models.set(id, label ?? claudeModelLabel(id));
  };
  const resolve = (id: unknown): string => {
    if (typeof id !== 'string') return '';
    return env[`ANTHROPIC_DEFAULT_${id.toUpperCase()}_MODEL`] || id;
  };
  for (const alias of ['sonnet', 'opus', 'haiku']) {
    const id = resolve(alias);
    // Aliases remain valid for direct Anthropic connections. Custom gateways
    // show only explicitly configured aliases instead of invented model IDs.
    if (!env.ANTHROPIC_BASE_URL || id !== alias) add(id);
  }
  const configured = resolve(settings?.model);
  const effective = resolve(env.ANTHROPIC_MODEL || settings?.model || env.ANTHROPIC_DEFAULT_MODEL);
  add(effective);
  add(configured);
  const defaultModel = configured || effective;
  return {
    defaultModel,
    models: [...models].map(([id, label]) => ({ id, label })),
    ...(configured && effective && configured !== effective
      ? {
          notice: `设置默认：${configured}；环境变量默认：${effective}。新会话选择设置默认，仅覆盖本会话，不修改全局配置。`,
        }
      : {}),
  };
}

export async function readClaudeModels(): Promise<ClaudeModelCatalog> {
  try {
    const settings = JSON.parse(
      await readFile(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'), 'utf8'),
    );
    return claudeModelCatalog(settings, process.env);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return claudeModelCatalog({}, process.env);
    return {
      defaultModel: '',
      models: [],
      notice: '本机 Claude 设置读取失败；可沿用 CLI 原始默认，不会覆盖配置。',
    };
  }
}
