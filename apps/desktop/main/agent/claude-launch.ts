import path from 'node:path';
import {
  discoverExecutable,
  localCliPath,
  loginShellClaudeConfigDir,
  loginShellPath,
} from '../app/discover-executable';
import type { RuntimeResources } from '../app/runtime-resources';
import { RUNTIME_RESOURCES } from '../../../../packages/shared/ipc/runtime-resources';
import { platformFeatures } from '../../../../packages/shared/ipc/platform-features';

/** One host-owned choice for chat and login, as for Codex: the user's own CLI, else the downloaded component.
 * The package ships no Claude Code binary (the SDK's platform packages are left out); discovery never downloads. */
export async function resolveClaudeExecutable(resources: RuntimeResources) {
  const local = await discoverExecutable('claude', await loginShellPath());
  if (local) return local;
  if (!platformFeatures(process.platform).localRuntimes)
    throw new Error('未找到本机 Claude Code，请先安装 Claude Code（npm install -g @anthropic-ai/claude-code）后重试');
  const directory = await resources.installed('claude');
  if (!directory)
    throw new Error(
      `需要先下载 Claude Code 组件（${(RUNTIME_RESOURCES.claude.source.bytes / 1e6).toFixed(0)} MB）才能使用 Claude Code`,
    );
  return path.join(directory, 'claude');
}

/** Chat and explicit sign-in use the same CLI and its existing config directory. */
export async function claudeLaunchEnvironment(executable: string): Promise<Record<string, string>> {
  const configDir = process.env.CLAUDE_CONFIG_DIR || (await loginShellClaudeConfigDir());
  return {
    CLAUDE_CODE_EXECUTABLE: executable,
    PATH: await localCliPath(executable),
    ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}),
  };
}
