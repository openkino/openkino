import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { bundledNodeExecutable } from './bundled-node';
import { batchQuote, windowsScriptHeader } from './script-launcher';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
let launcher: Promise<{ command: string; bin: string; version: string }> | undefined;

/** App-owned launcher; no PATH lookup, credentials, or system Node dependency. */
async function nodeLauncher() {
  if (!launcher) {
    launcher = (async () => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openkino-node-'));
      await fs.chmod(directory, 0o700);
      const bin = path.join(directory, 'bin');
      await fs.mkdir(bin, { mode: 0o700 });
      const command = path.join(bin, process.platform === 'win32' ? 'node.cmd' : 'node');
      const executable = bundledNodeExecutable();
      const script =
        process.platform === 'win32'
          ? `${windowsScriptHeader}set "NODE_OPTIONS="\r\nset "ELECTRON_NO_ASAR="\r\n${batchQuote(executable)} %*\r\n`
          : `#!/bin/sh\n# OpenKino app Node; data scripts only. Save project changes through canvas tools.\nunset NODE_OPTIONS ELECTRON_NO_ASAR\nexec ${quote(executable)} "$@"\n`;
      await fs.writeFile(command, script, { flag: 'wx', mode: 0o700 });
      const { NODE_OPTIONS, ELECTRON_NO_ASAR, ...env } = process.env;
      const { stdout } = await promisify(execFile)(executable, ['-p', 'process.versions.node'], {
        env,
        windowsHide: true,
      });
      return { command, bin, version: stdout.trim() };
    })();
    void launcher.catch(() => {
      launcher = undefined;
    });
  }
  return launcher;
}

export async function localNodeRuntime(workspace?: string) {
  const { command, bin, version } = await nodeLauncher();
  // Internal sessions already own cwd. External bindings may lack one: expose
  // a private writable scratch workspace instead of the application's data.
  const cwd = workspace ?? path.join(bin, '..', 'workspace');
  if (!workspace) await fs.mkdir(cwd, { recursive: true, mode: 0o700 });
  let writable = false;
  try {
    writable = (await fs.stat(cwd)).isDirectory();
    if (writable) await fs.access(cwd, constants.W_OK);
  } catch {
    writable = false;
  }
  return {
    command,
    bin,
    version,
    engine: 'node',
    workspace: path.resolve(cwd),
    writable,
    temporaryDirectory: os.tmpdir(),
    usage:
      '"$OPENKINO_NODE" -e \'console.log(process.version)\'; use OPENKINO_MEDIA_BIN/ffmpeg for local media. Write outputs in workspace and import with canvas_import_files; never edit App project JSON.',
  };
}
