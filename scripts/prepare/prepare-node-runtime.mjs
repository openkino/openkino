// Stages the standalone Node the packaged app runs its CLIs on (ACP adapters, the MCP launcher; see
// electron/bundled-node.ts) into release/node-runtime/node. The official darwin-arm64 build, pinned by SHA-256,
// downloaded once into ~/OpenKinoTest/cache. Windows stages node.exe in scripts/package-windows-phase1.mjs.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const destination = path.join(root, 'release', 'node-runtime');
const cache = path.join(os.homedir(), 'OpenKinoTest/cache');
const archiveName = 'node-v22.23.1-darwin-arm64.tar.gz';
const archive = path.join(cache, archiveName);
const archiveHash = 'ef28d8fab2c0e4314522d4bb1b7173270aa3937e93b92cb7de79c112ac1fa953';
const nodeHash = '2e3f1286a7eb3736346ed1803e458a0ff909e2b2d5bc746144dcb76970e9b99d';

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

mkdirSync(cache, { recursive: true });
if (!existsSync(archive))
  execFileSync(
    'curl',
    [
      '--fail',
      '--location',
      '--show-error',
      '--max-time',
      '300',
      '--output',
      archive,
      `https://nodejs.org/dist/v22.23.1/${archiveName}`,
    ],
    { stdio: 'inherit', timeout: 310000 },
  );
if ((await digest(archive)) !== archiveHash) throw new Error(`Node archive SHA-256 mismatch: ${archive}`);

const stage = `${destination}.stage`;
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
const node = path.join(stage, 'node'),
  fd = openSync(node, 'w', 0o755);
try {
  execFileSync('tar', ['-xOf', archive, 'node-v22.23.1-darwin-arm64/bin/node'], { stdio: ['ignore', fd, 'inherit'] });
} finally {
  closeSync(fd);
}
if ((await digest(node)) !== nodeHash) throw new Error('Node executable SHA-256 mismatch');
execFileSync('tar', ['-xf', archive, '-C', stage, '--strip-components=1', 'node-v22.23.1-darwin-arm64/LICENSE']);
rmSync(destination, { recursive: true, force: true });
renameSync(stage, destination);
console.log(`Prepared node runtime: ${destination}`);
