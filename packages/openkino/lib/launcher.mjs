import { accessSync, constants, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { delimiter, dirname, join, resolve } from 'node:path';

export function launcherArguments(args) {
  return args.length === 0 ? ['guide'] : args;
}

/** cmd.exe /s /c strips the outer quotes and runs the rest as typed, so every part (the launcher sits under "OpenKino Desktop") is quoted. */
export function windowsCommandLine(launcher, args) {
  return `"${[launcher, ...args].map(part => `"${part.replace(/"/g, '""')}"`).join(' ')}"`;
}

export function findLauncher(env = process.env, home = homedir(), platform = process.platform) {
  const windows = platform === 'win32';
  const launcherName = windows ? 'openkino-mcp.cmd' : 'openkino-mcp';
  const pathDelimiter = windows ? ';' : delimiter;
  const pathApi = windows ? path.win32 : path;
  const candidates = env.STUDIO_DATA_DIR
    ? [pathApi.join(windows ? env.STUDIO_DATA_DIR : resolve(env.STUDIO_DATA_DIR), 'desktop-control', launcherName)]
    : [
        ...(env.PATH ?? '').split(pathDelimiter).filter(Boolean).map(folder => pathApi.join(folder, launcherName)),
        pathApi.join(home, ...(windows ? ['AppData', 'Roaming', 'OpenKino Desktop', 'desktop-control', launcherName] : ['Library', 'Application Support', 'OpenKino Desktop', 'desktop-control', launcherName])),
      ];
  for (const candidate of candidates) {
    try {
      accessSync(candidate, windows ? constants.F_OK : constants.X_OK);
      const { executable } = JSON.parse(readFileSync(join(dirname(candidate), 'launch.json'), 'utf8'));
      accessSync(executable, windows ? constants.F_OK : constants.X_OK);
      return resolve(candidate);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }
}
