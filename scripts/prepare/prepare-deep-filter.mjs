import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = fileURLToPath(new URL('../..', import.meta.url));
const sourceRoot = process.env.OPENKINO_DEEP_FILTER_SOURCE;
if (!sourceRoot)
  throw new Error('Set OPENKINO_DEEP_FILTER_SOURCE to the local DeepFilterNet3 v0.5.4 binary directory.');
const sourceBinary = path.join(sourceRoot, 'deep-filter-0.5.4-aarch64-apple-darwin');
const outputRoot = path.join(root, 'release', 'deep-filter');
const expectedSha256 = 'a7b4f3f63deeb8c5018ff5cd2d521b7190ff0f2a9902130cd32973b91724a096';
const digest = async file =>
  createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex');
await fs.access(sourceBinary, 1).catch(() => {
  throw new Error(`Missing DeepFilterNet3 source binary: ${sourceBinary}`);
});
if ((await digest(sourceBinary)) !== expectedSha256) throw new Error('DeepFilterNet3 v0.5.4 arm64 checksum mismatch');
for (const notice of ['LICENSE', 'NOTICE'])
  await fs.access(path.join(sourceRoot, notice)).catch(() => {
    throw new Error(`Missing DeepFilterNet3 ${notice}: ${path.join(sourceRoot, notice)}`);
  });
await fs.rm(outputRoot, { recursive: true, force: true });
await fs.mkdir(path.join(outputRoot, 'bin'), { recursive: true });
await fs.copyFile(sourceBinary, path.join(outputRoot, 'bin', 'deep-filter'));
await fs.chmod(path.join(outputRoot, 'bin', 'deep-filter'), 0o755);
for (const notice of ['LICENSE', 'NOTICE'])
  await fs.copyFile(path.join(sourceRoot, notice), path.join(outputRoot, notice));
await fs.writeFile(
  path.join(outputRoot, 'manifest.json'),
  `${JSON.stringify({ project: 'Rikorose/DeepFilterNet', version: '0.5.4', tag: 'v0.5.4', target: 'aarch64-apple-darwin', binary: 'bin/deep-filter', sha256: expectedSha256, license: 'MIT OR Apache-2.0', licenseFile: 'LICENSE', noticeFile: 'NOTICE', source: 'https://github.com/Rikorose/DeepFilterNet/releases/tag/v0.5.4' }, null, 2)}\n`,
);
console.log(`Prepared portable offline DeepFilterNet3 runtime: ${outputRoot}`);
