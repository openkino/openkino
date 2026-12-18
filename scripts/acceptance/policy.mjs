// Read only from a separately protected checkout when issuing a verdict.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashFiles, digest, treeDigest } from './manifest.mjs';
import { inventory } from './registry.mjs';
export const releasePolicyDigest = root =>
  digest(
    JSON.stringify({
      workflows: hashFiles(join(root, '.github/workflows')),
      tests: hashFiles(join(root, 'tests')),
      scripts: hashFiles(join(root, 'scripts')),
      package: digest(readFileSync(join(root, 'package.json'))),
      lock: digest(readFileSync(join(root, 'pnpm-lock.yaml'))),
    }),
  );
export function policy(root, binding, hardware) {
  const suite = join(root, 'scripts/acceptance');
  const pin = releasePolicyDigest(root);
  return {
    ...inventory(),
    binding: {
      ...binding,
      suiteDigest: treeDigest(suite),
      planDigest: digest(readFileSync(join(suite, 'cases-v1.json'))),
      policyDigest: pin,
    },
    hardware,
    review: pin,
  };
}
