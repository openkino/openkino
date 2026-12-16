import { findPackageJSON } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('cloud Agent pi-ai openai-completions runtime packaging', () => {
  it('never marks openai as an unused pi provider package and resolves openai-completions cleanly', async () => {
    const filterUrl = pathToFileURL(resolve('scripts/package/pi-provider-package-filter.mjs')).href;
    const { unusedPiPackages } = (await import(filterUrl)) as { unusedPiPackages: (lock: unknown) => string[] };
    const fakeLock = {
      packages: {
        '': { dependencies: { '@earendil-works/pi-ai': '1.0.0' } },
        'node_modules/@earendil-works/pi-ai': {
          dependencies: {
            openai: '7.59.0',
            '@anthropic-ai/sdk': '0.1.0',
            '@google/genai': '0.1.0',
          },
        },
        'node_modules/openai': {},
        'node_modules/@anthropic-ai/sdk': {},
        'node_modules/@google/genai': {},
      },
    };
    const omitted = unusedPiPackages(fakeLock);
    expect(omitted).not.toContain('node_modules/openai');
    expect(omitted).toContain('node_modules/@google/genai');

    const piPackage = findPackageJSON('@earendil-works/pi-ai', import.meta.resolve('@earendil-works/pi-coding-agent'));
    const piCompletionsUrl = pathToFileURL(resolve(dirname(piPackage!), 'dist/api/openai-completions.js')).href;
    const mod = (await import(piCompletionsUrl)) as { streamSimple?: unknown };
    expect(typeof mod.streamSimple).toBe('function');
  });
});
