import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { digest, treeDigest } from './manifest.mjs';
export function packageProof(app, candidate) {
  const contents = join(app, 'Contents'),
    root = join(contents, 'Resources/app');
  const meta = JSON.parse(readFileSync(join(root, 'package.json')));
  if (
    !meta.canvasStudioBuildCommit ||
    meta.canvasStudioBuildCommit.length < 7 ||
    !candidate.startsWith(meta.canvasStudioBuildCommit) ||
    meta.canvasStudioDistribution !== 'openkino' ||
    meta.canvasStudioAcceptanceId ||
    meta.canvasStudioAcceptanceDataDirectory ||
    meta.canvasStudioLinkScheme
  )
    throw Error('Wrong package identity');
  if (['tests', 'scripts/acceptance', 'fixture.js'].some(p => existsSync(join(root, p))))
    throw Error('Shipped acceptance entry');
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' });
  return {
    candidate,
    commit: meta.canvasStudioBuildCommit,
    distribution: meta.canvasStudioDistribution,
    binary: digest(readFileSync(join(contents, 'MacOS/OpenKino'))),
    resources: digest(readFileSync(join(contents, '_CodeSignature/CodeResources'))),
    renderer: treeDigest(join(root, 'dist')),
    main: treeDigest(join(root, 'dist-electron')),
  };
}
