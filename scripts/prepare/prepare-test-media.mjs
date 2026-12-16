// Downloads the pinned prebuilt ffmpeg/ffprobe used only by the test suite.
// Both local `pnpm test` and CI go through this script, so tests exercise the
// same binaries on every platform. The packaged app keeps its own
// `prepare:media` runtime (macOS arm64, LGPL build).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const VERSION = 'b6.1.1';
const URL_ROOT = `https://github.com/eugeneware/ffmpeg-static/releases/download/${VERSION}`;
const root = fileURLToPath(new URL('../..', import.meta.url));
const output = path.join(root, '.local-data', 'test-media');
const bin = path.join(output, 'bin');
const manifestPath = path.join(output, 'manifest.json');
const target = `${process.platform}-${process.arch}`;
const tools = ['ffmpeg', 'ffprobe'];

// SHA-256 of the compressed release assets from the pinned ffmpeg-static tag.
const checksums = {
  'darwin-arm64': {
    ffmpeg: '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
    ffprobe: 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be',
  },
  'darwin-x64': {
    ffmpeg: '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
    ffprobe: 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186',
  },
  'linux-arm64': {
    ffmpeg: '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
    ffprobe: '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8',
  },
  'linux-x64': {
    ffmpeg: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
    ffprobe: '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067',
  },
  'win32-x64': {
    ffmpeg: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
    ffprobe: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d',
  },
};
const expected = checksums[target];
if (!expected) throw Error(`No pinned FFmpeg test binaries for ${target}`);

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const executableName = tool => (process.platform === 'win32' ? `${tool}.exe` : tool);
const destination = tool => path.join(bin, executableName(tool));

async function current() {
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (manifest.version !== VERSION || manifest.target !== target) return false;
    for (const tool of tools) {
      const hash = manifest.files?.[tool];
      if (typeof hash !== 'string' || digest(await readFile(destination(tool))) !== hash) return false;
    }
    return true;
  } catch {
    return false;
  }
}

if (!(await current())) {
  await mkdir(bin, { recursive: true });
  const files = {};
  for (const tool of tools) {
    const url = `${URL_ROOT}/${tool}-${target}.gz`;
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw Error(`Could not download ${url}: HTTP ${response.status}`);
    const archive = Buffer.from(await response.arrayBuffer());
    if (digest(archive) !== expected[tool]) throw Error(`SHA-256 mismatch for ${url}`);
    const bytes = gunzipSync(archive);
    const file = destination(tool);
    const temporary = `${file}.${process.pid}.download`;
    try {
      await writeFile(temporary, bytes, { mode: 0o755 });
      if (process.platform !== 'win32') await chmod(temporary, 0o755);
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
    execFileSync(file, ['-version'], { stdio: 'ignore' });
    files[tool] = digest(bytes);
  }
  await writeFile(manifestPath, JSON.stringify({ version: VERSION, target, files }, null, 2) + '\n');
  console.log(`Prepared FFmpeg test binaries (${VERSION}, ${target}): ${path.relative(root, bin)}`);
} else {
  console.log(`FFmpeg test binaries ready (${VERSION}, ${target})`);
}
