import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { discoverExecutable, localCliEnvironment, loginShellPath } from '../app/discover-executable';
import type { RuntimeResources } from '../app/runtime-resources';
import { RUNTIME_RESOURCES } from '../../../../packages/shared/ipc/runtime-resources';
import { platformFeatures } from '../../../../packages/shared/ipc/platform-features';

let resources: RuntimeResources | undefined;
let home: string | undefined;
/** Main wires the app's component store and data directory once; chat, sign-in, text and image runs all resolve through them. */
export function configureAntigravityResource(store: RuntimeResources, dataRoot: string) {
  resources = store;
  home = path.join(dataRoot, 'agent', 'antigravity-home');
  // It holds the Google sign-in: private to the user.
  mkdirSync(path.join(home, '.gemini'), { recursive: true, mode: 0o700 });
}

/** OpenKino's own agy home. By default every agy keeps its Google sign-in in one login-keychain item, whatever its Gemini directory,
 * and each running agy writes its refreshed token back there: the user's terminal agy (or another app's) put its account back over the one
 * chosen here. agy runs from OpenKino keep the token as a file in this home instead (see antigravityEnvironment). */
export const antigravityHome = () => home!;
/** `agy acp` in OpenKino's own Gemini directory; print mode has no such flag and takes it as $HOME/.gemini instead. */
export const antigravityAcpArgs = () => ['acp', '--gemini-dir', path.join(home!, '.gemini')];

const managedExecutable = (directory: string) => path.join(directory, RUNTIME_RESOURCES.antigravity.files[0].path);

/** One host-owned choice for every agy run: the user's own CLI first, then OpenKino's downloaded component; discovery never downloads. */
export async function findAntigravityExecutable() {
  const local = await discoverExecutable('agy', await loginShellPath());
  if (local) return local;
  const directory = await resources!.installed('antigravity');
  return directory && managedExecutable(directory);
}

export async function resolveAntigravityExecutable() {
  const executable = await findAntigravityExecutable();
  if (!executable) {
    if (!platformFeatures(process.platform).localRuntimes)
      throw new Error('未找到本机 Antigravity CLI，请先安装 agy 后重试');
    throw new Error(
      `需要先下载 Antigravity 组件（${(RUNTIME_RESOURCES.antigravity.source.bytes / 1e6).toFixed(0)} MB）才能使用 Antigravity`,
    );
  }
  return executable;
}

/** The component is a pinned, checksummed version: agy's background self-update would replace it and fail verification, so it is off there. The user's own CLI keeps updating itself.
 * Every run keeps its sign-in as a file in its Gemini directory rather than the shared keychain item, so OpenKino's account is its own. */
export async function antigravityEnvironment(executable: string): Promise<NodeJS.ProcessEnv> {
  const env = await localCliEnvironment(executable);
  env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1';
  const installedDir = resources ? await resources.installed('antigravity') : undefined;
  if (installedDir && executable === managedExecutable(installedDir)) env.AGY_CLI_DISABLE_AUTO_UPDATE = '1';
  return env;
}
