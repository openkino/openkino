// Child fixtures get no login environment. Keep the system DLL search path
// on Windows, but send roaming, local, profile and temporary files to the test.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs, writeSync } from 'node:fs';
import path from 'node:path';

const windows = process.platform === 'win32';

export function profileEnv(root) {
  const env = { HOME: root, USERPROFILE: root, TMPDIR: root, TEMP: root, TMP: root };
  if (windows) {
    const system = process.env.SystemRoot;
    assert.ok(system && path.isAbsolute(system));
    Object.assign(env, {
      SystemRoot: system,
      WINDIR: system,
      PATH: [path.join(system, 'System32'), system].join(path.delimiter),
      APPDATA: root,
      LOCALAPPDATA: root,
    });
  }
  return env;
}

export const disposeProfile = root => fs.rm(root, { recursive: true, force: true, maxRetries: windows ? 5 : 0 });

export const stoppedExit = windows ? 1 : 'SIGKILL';

// Child stdout is a private pipe. Freeze the exact synchronous filesystem
// boundary until the parent terminates this child. A normal error exit on
// Windows can have the same code as TerminateProcess, so require both the
// matching PID marker and a successful kill by the owning parent.
const marker = pid => '\nopenkino-checkpoint-' + pid + '\n';
export function stopAtCheckpoint() {
  const message = marker(process.pid);
  assert.equal(writeSync(1, message), message.length);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
  throw Error('Parent did not terminate the fixture at its checkpoint');
}

export function fixtureProcess(script, root, args, timeout) {
  return new Promise((resolve, reject) => {
    let stopped = false;
    let output = '';
    const child = execFile(
      process.execPath,
      [script, root, ...args],
      {
        env: { PATH: process.env.PATH, ...profileEnv(root), NODE_PATH: path.resolve('node_modules') },
        timeout,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const exit = error?.signal ?? error?.code ?? 0;
        if (stopped ? exit !== stoppedExit : error)
          return reject(Error(stderr || error?.message || 'Checkpoint missed'));
        resolve({ exit, stopped, pid: child.pid, signal: child.signalCode, code: child.exitCode });
      },
    );
    child.stdout.on('data', chunk => {
      output += chunk;
      if (!child.killed && output.includes(marker(child.pid))) {
        stopped = child.kill('SIGKILL');
      }
    });
  });
}
