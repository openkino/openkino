import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

export function assertAppStopped(app) {
  const executablePrefix = `${resolve(app)}/Contents/MacOS/`;
  const processes = execFileSync('/bin/ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' });
  if (
    processes.split('\n').some(line =>
      line
        .trim()
        .replace(/^\d+\s+/, '')
        .startsWith(executablePrefix),
    )
  )
    throw new Error('Quit the app completely before updating or signing it; its main process is still running');
}
