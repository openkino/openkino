#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { findLauncher, launcherArguments, windowsCommandLine } from '../lib/launcher.mjs';
import { checkByokEnvConnection, readByokEnv } from '../lib/byok-env.mjs';

const rawArgs = process.argv.slice(2);
if (rawArgs[0] === 'byok') {
  const action = rawArgs[1] ?? 'status';
  if (action === 'status') {
    const summary = readByokEnv(process.env);
    console.log(JSON.stringify(summary, null, 2));
    if (summary.services['openai-compatible']?.baseUrlError) process.exitCode = 1;
  } else if (action === 'check') {
    const target = rawArgs[2];
    const summary = readByokEnv(process.env);
    const targets = target ? [target] : summary.configured;
    if (!targets.length) {
      console.error('No BYOK environment variables configured (set OPENKINO_API_KEY, FAL_KEY, OPENROUTER_API_KEY, or OPENKINO_CUSTOM_API_KEY + OPENKINO_CUSTOM_BASE_URL).');
      process.exitCode = 1;
    } else {
      const results = [];
      for (const id of targets) results.push(await checkByokEnvConnection(id, process.env));
      console.log(JSON.stringify({ source: 'environment-only', results }, null, 2));
      if (results.some(item => !item.ok)) process.exitCode = 1;
    }
  } else {
    console.error(`Unknown byok subcommand: ${action}. Use "openkino byok status" or "openkino byok check [service]".`);
    process.exitCode = 1;
  }
} else {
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
}
