import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { prepareElectron } from '../scripts/acceptance/prepare-electron.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const install = 'node scripts/acceptance/prepare-electron.mjs';

// A Node import of Electron on a clean --ignore-scripts checkout can run
// install.js implicitly without proxy support, even in a non-UI build.
// Check the order of the repository's single-command setup steps per job.
for (const workflow of ['ci', 'openkino-full-acceptance']) {
  it('prepares pinned Electron before any consumers in ' + workflow, () => {
    const source = read('.github/workflows/' + workflow + '.yml');
    const jobs = source.split(/^ {2}[\w-]+:\s*$/m);
    const clean = jobs.filter(job => job.includes('pnpm install --frozen-lockfile --ignore-scripts'));
    expect(clean.length).toBeGreaterThan(0);
    for (const job of clean) {
      const runs = [...job.matchAll(/^\s*(?:- )?run: (.+)$/gm)].map(m => m[1].trim());
      const setup = runs.indexOf('pnpm install --frozen-lockfile --ignore-scripts');
      const first = runs.findIndex(
        command => command !== install && /^(pnpm (?:run build|test)|node scripts\/acceptance\/)/.test(command),
      );
      expect(setup).toBeGreaterThanOrEqual(0);
      expect(runs.filter(c => c === install)).toHaveLength(1);
      expect(runs.indexOf(install)).toBeGreaterThan(setup);
      expect(runs.indexOf(install)).toBeLessThan(first);
    }
  });
}

const failure = message => ({
  status: 1,
  stderr: message + '\n    at async FetchDownloader.download (FetchDownloader.js:46:30)',
});
const offline = failure('TypeError: fetch failed');
it('retries the pinned installer on a failed fetch and a temporary HTTP response', async () => {
  const run = vi
    .fn()
    .mockReturnValueOnce(offline)
    .mockReturnValueOnce(failure('HTTPError: Response code 503 (Unavailable)'))
    .mockReturnValue({ status: 0 });
  const wait = vi.fn();
  await prepareElectron(run, wait, vi.fn());
  expect(run).toHaveBeenCalledTimes(3);
  for (const [node, args] of run.mock.calls) {
    expect(node).toBe(process.execPath);
    expect(['node', ...args].join(' ')).toBe(JSON.parse(read('package.json')).scripts.postinstall);
  }
  expect(wait.mock.calls).toEqual([[5000], [15000]]);
});

it('surfaces a persistent transport failure after three attempts', async () => {
  const run = vi.fn(() => offline);
  await expect(prepareElectron(run, vi.fn(), vi.fn())).rejects.toThrow(/fetch failed/);
  expect(run).toHaveBeenCalledTimes(3);
});

it.each([
  failure('HTTPError: Response code 404 (Not Found)'),
  failure('Error: checksum mismatch'),
  { status: 1, stderr: 'TypeError: fetch failed' },
  { status: null, signal: 'SIGTERM', stderr: offline.stderr },
  { error: Error('spawn failed') },
])('fails immediately on other installer errors', async result => {
  const run = vi.fn(() => result);
  const wait = vi.fn();
  await expect(prepareElectron(run, wait, vi.fn())).rejects.toThrow();
  expect(run).toHaveBeenCalledOnce();
  expect(wait).not.toHaveBeenCalled();
});
