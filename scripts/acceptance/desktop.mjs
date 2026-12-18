import { desktopEnvironment, requireIsolatedJob } from './desktop-session.mjs';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, openSync, closeSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import limits from './desktop-deadline.cjs';
// A reproducible comparison against the first title-bar fix.
export const beforeSubtitleFix = 'b0b2f02f13a8b19d3757464f7c773906092f9c87';
export const spec = JSON.parse(readFileSync(new URL('cases-v1.json', import.meta.url)));
export function desktop(root, name, dir, item, extras = {}) {
  requireIsolatedJob();
  const { locale, viewportCssPx: viewport, dpr } = spec.environment;
  const { id, params, fixture } = item;
  const test = { id, params, fixture: spec.fixtures[fixture], locale, viewport, ...extras };
  const scale = params.dpr ?? dpr;
  mkdirSync(dir, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), 'kino-window-'));
  const log = openSync(join(dir, 'electron.log'), 'w');
  try {
    const r = spawnSync(
      electron,
      [
        '--user-data-dir=' + profile,
        '--disable-background-networking',
        '--no-first-run',
        '--force-device-scale-factor=' + scale,
        fileURLToPath(new URL('window.cjs', import.meta.url)),
      ],
      {
        env: {
          ...desktopEnvironment(profile),
          // Only the hosted Linux job has a private, mapped Xvfb display.
          CASE: JSON.stringify({ root, name, dir, test, scale, xvfb: process.platform === 'linux' }),
        },
        stdio: ['ignore', log, log],
        timeout: limits.processLimit(id.startsWith('R01-')),
      },
    );
    if (r.error) throw r.error;
    if (r.status !== 0) throw Error('Electron failed ' + dir + ' (exit ' + (r.signal || r.status) + ')');
  } finally {
    closeSync(log);
    rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , root, name, id, sub] = process.argv;
  desktop(
    resolve(root),
    name,
    resolve(root, sub ?? id),
    spec.cases.find(c => c.id === id),
  );
}
