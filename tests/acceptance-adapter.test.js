import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { bundleTextService, localTextPath } from '../scripts/acceptance/cli-bundle.mjs';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Use esbuild's actual plugin filter, including its Go regexp engine, even
// when the test host has the other platform's path separators.
it('matches both source path styles and leaves similarly named modules alone', async () => {
  const paths = [
    'D:\\a\\src\\generation\\local-text.ts',
    '/tmp/src/generation/local-text.ts',
    '/tmp/src/not-generation/local-text.ts',
    'D:\\src\\generation\\local-text.ts.bak',
  ];
  const hits = [];
  await build({
    stdin: { contents: paths.map((_, i) => 'import "file-' + i + '"').join('\n') },
    bundle: true,
    write: false,
    plugins: [
      {
        name: 'path-probe',
        setup(b) {
          b.onResolve({ filter: /^file-/ }, ({ path }) => ({
            path: paths[Number(path.slice(5))],
            namespace: 'fixture',
          }));
          b.onLoad({ filter: localTextPath }, ({ path }) => {
            hits.push(path);
            return { contents: '' };
          });
          b.onLoad({ filter: /.*/ }, () => ({ contents: '' }));
        },
      },
    ],
  });
  expect(hits.sort()).toEqual(paths.slice(0, 2).sort());
});

it('rejects missing and duplicate offline adapters during bundling', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kino-adapter-'));
  try {
    const entry = join(root, 'apps/desktop/main/generation');
    mkdirSync(join(entry, 'other/generation'), { recursive: true });
    const outfile = join(root, 'service.cjs');
    for (const prefix of ['', 'other/generation/'])
      writeFileSync(join(entry, prefix + 'local-text.ts'), 'export const localTextStatus = "unexpected live module";');
    const bundle = contents => {
      writeFileSync(join(entry, 'providers.ts'), contents);
      return bundleTextService(root, outfile, false);
    };
    await expect(bundle('export const empty = true;')).rejects.toThrow('Offline adapter unavailable');
    await expect(bundle('export * from "./local-text";')).resolves.toBeUndefined();
    await expect(bundle('import "./local-text"; import "./other/generation/local-text";')).rejects.toThrow(
      'Offline adapter unavailable',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
