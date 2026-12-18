import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const install = JSON.parse(read('package.json')).scripts.postinstall;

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
      const first = runs.findIndex(command => /^(pnpm (?:run build|test)|node scripts\/acceptance\/)/.test(command));
      expect(setup).toBeGreaterThanOrEqual(0);
      expect(runs.filter(c => c === install)).toHaveLength(1);
      expect(runs.indexOf(install)).toBeGreaterThan(setup);
      expect(runs.indexOf(install)).toBeLessThan(first);
    }
  });
}
