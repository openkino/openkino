import { it, expect, vi, afterEach } from 'vitest';
import { desktopEnvironment, isolatedJob, requireIsolatedJob } from '../scripts/acceptance/desktop-session.mjs';
import { desktop } from '../scripts/acceptance/desktop.mjs';
import { journey } from '../scripts/acceptance/journey.mjs';
import { withOfflineCanvas } from './e2e/offline-canvas.mjs';
import { run } from './project-isolation/offline-desktop.mjs';

// No browser, native runtime or real subprocess, including on a regression.
const launch = vi.hoisted(() =>
  vi.fn(() => {
    throw Error('unexpected native launch');
  }),
);
vi.mock('node:child_process', async load => ({
  ...(await load()),
  spawn: launch,
  spawnSync: launch,
  execFile: launch,
  execFileSync: launch,
}));
vi.mock('electron', () => ({ default: 'unavailable' }));
vi.mock('@playwright/test', () => ({ _electron: { launch }, expect: {} }));
vi.mock('./project-isolation/fixture-network.cjs', () => ({ default: {} }));
afterEach(() => vi.unstubAllEnvs());

it('requires an isolated hosted job bound to its own workspace and attempt', () => {
  const job = {
    GITHUB_WORKSPACE: process.cwd(),
    GITHUB_RUN_ID: '12456',
    GITHUB_RUN_ATTEMPT: '2',
    CI: 'true',
    GITHUB_ACTIONS: 'true',
    RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_TEMP: 'scratch',
    OPENKINO_DESKTOP_TEST_JOB: '12456-2',
  };
  expect(isolatedJob(job)).toBe(true);
  for (const field of Object.keys(job)) expect(isolatedJob({ ...job, [field]: undefined })).toBe(false);
  for (const change of [
    { GITHUB_WORKSPACE: 'another-checkout' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { GITHUB_RUN_ATTEMPT: '3' },
    { GITHUB_RUN_ID: '5278' },
    { CI: 'false' },
  ])
    expect(isolatedJob({ ...job, ...change })).toBe(false);
  expect(isolatedJob({ CI: 'true', STUDIO_HIDDEN_ACCEPTANCE: '1', OPENKINO_TEST_EVIDENCE: '1' })).toBe(false);
});

it('blocks direct, packaged, Playwright and follow-on launches before touching a profile', async () => {
  vi.stubEnv('OPENKINO_DESKTOP_TEST_JOB', undefined);
  const denied = { code: 'DESKTOP_BLOCKED' };
  expect(requireIsolatedJob).toThrow(/Native desktop launch blocked/);
  expect(() => desktop()).toThrow(/Native desktop launch blocked/);
  await expect(journey()).rejects.toMatchObject(denied);
  await expect(run()).rejects.toMatchObject(denied);
  await expect(withOfflineCanvas()).rejects.toMatchObject(denied);
  await expect(import('../scripts/acceptance/share-inputs.mjs')).rejects.toMatchObject(denied);
  await expect(import('../scripts/browser-electron-smoke.mjs')).rejects.toMatchObject(denied);
  await expect(import('./e2e/single-desktop.mjs')).rejects.toMatchObject(denied);
  await expect(import('./e2e/live-quote.mjs')).rejects.toMatchObject(denied);
  expect(launch).not.toHaveBeenCalled();
});

it('passes only local Xvfb connection details to the isolated Linux renderer', () => {
  const profile = 'scratch',
    env = {
      PATH: '/bin',
      DISPLAY: ':123.0',
      XAUTHORITY: process.cwd() + '/Xauthority',
      HOME: 'runner',
      DBUS_SESSION_BUS_ADDRESS: 'private',
      NODE_OPTIONS: '--inspect',
      GITHUB_TOKEN: 'private',
    };
  expect(desktopEnvironment(profile, 'linux', env)).toEqual({
    PATH: env.PATH,
    HOME: profile,
    TMPDIR: profile,
    DISPLAY: env.DISPLAY,
    XAUTHORITY: env.XAUTHORITY,
  });
  for (const change of [
    { DISPLAY: undefined },
    { DISPLAY: 'other:0' },
    { XAUTHORITY: undefined },
    { XAUTHORITY: '../x' },
  ])
    expect(() => desktopEnvironment(profile, 'linux', { ...env, ...change })).toThrow(/Xvfb/);
  expect(desktopEnvironment(profile, 'darwin', env)).toEqual({ PATH: env.PATH, HOME: profile, TMPDIR: profile });
});

it('keeps Windows application data and temporary files in the test profile', () => {
  const env = { SystemRoot: 'Windows', PATH: 'bin', USERPROFILE: 'other', APPDATA: 'other', TEMP: 'other' };
  expect(desktopEnvironment('scratch', 'win32', env)).toEqual({
    PATH: 'bin',
    SystemRoot: 'Windows',
    HOME: 'scratch',
    USERPROFILE: 'scratch',
    APPDATA: 'scratch',
    LOCALAPPDATA: 'scratch',
    TEMP: 'scratch',
    TMP: 'scratch',
    TMPDIR: 'scratch',
  });
});
