#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { findLauncher, launcherArguments, windowsCommandLine } from '../lib/launcher.mjs';

const rawArgs = process.argv.slice(2);
const launcher = findLauncher();
if (!launcher) {
  console.error('Download OpenKino at https://openkino.app and open the App once to install its local launcher.');
  process.exitCode = 1;
} else {
  const args = launcherArguments(rawArgs);
  const child = process.platform === 'win32' && launcher.endsWith('.cmd')
    ? spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', windowsCommandLine(launcher, args)], { stdio: 'inherit', windowsVerbatimArguments: true })
    : spawn(launcher, args, { stdio: 'inherit' });
  child.on('error', error => { throw error; });
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code;
  });
}
