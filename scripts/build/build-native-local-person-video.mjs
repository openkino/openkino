import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function buildNativeLocalPersonVideo(outdir = 'dist-electron/native') {
  if (process.platform !== 'darwin') return;
  await mkdir(outdir, { recursive: true });
  const destination = path.resolve(outdir, 'openkino-local-person-video');
  const minimum = (await readFile(new URL('../macos-deployment-target.txt', import.meta.url), 'utf8')).trim();
  execFileSync(
    '/usr/bin/xcrun',
    [
      'swiftc',
      '-O',
      '-target',
      `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx${minimum}`,
      '-framework',
      'Vision',
      '-framework',
      'AVFoundation',
      '-framework',
      'CoreImage',
      path.resolve('native/OpenKinoLocalPersonVideo.swift'),
      '-o',
      destination,
    ],
    { stdio: 'inherit' },
  );
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', destination], { stdio: 'inherit' });
  return destination;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildNativeLocalPersonVideo(process.argv[2]);
