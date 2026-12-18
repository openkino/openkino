import { build } from 'esbuild';
import { join } from 'node:path';
export const localTextPath = /[\\/]generation[\\/]local-text\.ts$/;

// Keep the service, job ledger, preflight and prompt compiler. Replace only
// executable discovery and the process adapter. Fail closed if it moves.
export async function bundleTextService(root, outfile, dev) {
  let replacements = 0;
  await build({
    entryPoints: [join(root, 'apps/desktop/main/generation/providers.ts')],
    platform: 'node',
    format: 'cjs',
    outfile,
    bundle: true,
    packages: 'external',
    logLevel: 'error',
    define: { 'import.meta.env': JSON.stringify({ DEV: dev }), __OPENKINO_DISTRIBUTION__: 'true' },
    plugins: [
      {
        name: 'offline-text',
        setup(b) {
          b.onLoad({ filter: localTextPath }, () => {
            replacements++;
            return {
              contents: `
          export const localTextStatus=cli=>globalThis.offlineText.status(cli);
          export const runLocalText=(cli,request)=>globalThis.offlineText.run(cli,request);
          export const readLocalTextResult=()=>{throw Error('Unexpected resume')};
        `,
            };
          });
        },
      },
    ],
  });
  if (replacements !== 1) throw Error('Offline adapter unavailable');
}
