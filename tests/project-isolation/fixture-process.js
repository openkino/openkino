// Child fixtures get no login environment. Keep the system DLL search path
// on Windows, but send roaming, local, profile and temporary files to the test.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs, writeSync } from 'node:fs';
import path from 'node:path';

const windows = process.platform === 'win32';

// Playwright launches Electron through cmd.exe on Windows. Its ChildProcess
// handle belongs to the shell, while the app and its MCP descriptor use the
// Electron PID. Never infer ownership from the descriptor alone.
export function electronPid(launcher, { pid, ppid }, platform = process.platform) {
  assert.equal(launcher.exitCode, null);
  assert.equal(launcher.signalCode, null);
  assert.ok(Number.isInteger(pid) && pid > 0);
  if (pid !== launcher.pid) {
    assert.equal(platform, 'win32');
    assert.equal(path.win32.basename(launcher.spawnfile).toLowerCase(), 'cmd.exe');
    assert.equal(ppid, launcher.pid);
  }
  return pid;
}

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

// Child stdout is a private pipe. Freeze the exact synchronous filesystem
// boundary until the parent terminates this child. Node reports the signal
// sent through ChildProcess.kill even on Windows. Exit code 1 alone could
// also be an ordinary error and must never satisfy the checkpoint.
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
      (error, _stdout, stderr) => {
        const { pid, signalCode: signal, exitCode: code } = child;
        const killedAtCheckpoint = stopped && signal === 'SIGKILL' && code === null;
        if (stopped ? !killedAtCheckpoint : error) {
          const status = `Fixture pid=${pid}, code=${code}, signal=${signal}, stopped=${stopped}`;
          return reject(Error([status, error?.message, stderr].filter(Boolean).join('\n')));
        }
        resolve({ exit: signal ?? code, stopped, pid, signal, code });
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
