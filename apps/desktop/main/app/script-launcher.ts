import { execFile, type ExecFileOptions } from 'node:child_process';
import { promisify } from 'node:util';

/** Literal text inside a quoted batch-script value. */
export const batchLiteral = (value: string) => value.replaceAll('%', '%%');
export const batchQuote = (value: string) => `"${batchLiteral(value)}"`;
export const windowsScriptHeader = '@echo off\r\nchcp 65001>nul 2>nul\r\nsetlocal DisableDelayedExpansion\r\n';

// CRT backslash/quote encoding, followed by cmd escaping for the initial
// command and the launcher's %* forwarding (the cross-spawn algorithm).
function cmdArgument(value: string): string {
  const quoted = `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1')}"`;
  const escape = (text: string) => text.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1');
  return escape(escape(quoted));
}

/** Env expansion happens once; embedded literal %TEMP% is not expanded again. */
export function launcherInvocation(
  file: string,
  args: string[] = [],
  platform: string = process.platform,
  start = false,
) {
  if (platform !== 'win32') return { file, args, options: { shell: false as const } };
  const command = start ? `start "" "${file}"` : [`"${file}"`, ...args.map(cmdArgument)].join(' ');
  return {
    file: 'cmd.exe',
    args: ['/d', '/v:off', '/s', '/c', '"%OPENKINO_LAUNCH_COMMAND%"'],
    options: {
      shell: false as const,
      windowsVerbatimArguments: true,
      windowsHide: !start,
      env: { OPENKINO_LAUNCH_COMMAND: command },
    },
  };
}

/** Shared by setup, doctor/prune and the UI's read-only diagnostic. */
export function executeLauncher(file: string, args: string[], options: ExecFileOptions = {}) {
  const invocation = launcherInvocation(file, args);
  return promisify(execFile)(invocation.file, invocation.args, {
    ...options,
    ...invocation.options,
    env: { ...process.env, ...options.env, ...invocation.options.env },
    encoding: 'utf8',
  });
}
