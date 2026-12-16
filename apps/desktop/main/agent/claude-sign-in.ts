import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { localCliEnvironment } from '../app/discover-executable';
import { claudeLaunchEnvironment } from './claude-launch';

/** Run Anthropic's CLI directly. Its browser callback and credentials stay with Claude Code. */
export async function signInClaude(executable: string, timeoutMs = 10 * 60_000) {
  const env = { ...(await localCliEnvironment(executable)), ...(await claudeLaunchEnvironment(executable)) };
  const detached = process.platform !== 'win32';
  const child = spawn(executable, ['auth', 'login', '--claudeai'], {
    env,
    stdio: 'ignore',
    windowsHide: true,
    detached,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        // Signal the group while its launcher is still alive so shims cannot orphan Claude's callback server.
        if (detached && child.pid !== undefined) process.kill(-child.pid, 'SIGTERM');
        else child.kill();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
          reject(error);
          return;
        }
      }
      reject(new Error('Claude Code browser sign-in timed out'));
    }, timeoutMs);
  });
  try {
    const [code, signal] = await Promise.race([once(child, 'exit'), timeout]);
    if (code !== 0) throw new Error(`Claude Code sign-in was not completed (${code ?? signal})`);
  } finally {
    clearTimeout(timer);
  }
}
