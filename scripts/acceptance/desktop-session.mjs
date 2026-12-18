// Hiding a BrowserWindow (or inhibiting activation once Electron is running)
// cannot prevent the operating system from activating the process at startup.
// Keep the process boundary closed on interactive hosts, including local CI
// emulation. This is an accident guard, never attestation for promotion.
import { resolve } from 'node:path';

export const desktopBlock = 'Native desktop launch blocked. Requires a disposable isolated desktop job.';
export function isolatedJob(env = process.env) {
  const id = env.GITHUB_RUN_ID,
    attempt = env.GITHUB_RUN_ATTEMPT;
  return (
    env.CI === 'true' &&
    env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    !!env.RUNNER_TEMP &&
    !!env.GITHUB_WORKSPACE &&
    resolve(env.GITHUB_WORKSPACE) === process.cwd() &&
    /^[1-9]\d*$/.test(id) &&
    /^[1-9]\d*$/.test(attempt) &&
    env.OPENKINO_DESKTOP_TEST_JOB === id + '-' + attempt
  );
}
export function requireIsolatedJob() {
  if (!isolatedJob()) throw Object.assign(new Error(desktopBlock), { code: 'DESKTOP_BLOCKED' });
}
