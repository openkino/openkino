// Cross-packages OpenKino for Windows x64 on macOS (also runnable on Windows 11 ARM via Prism):
// canvas, built-in Pi Agent + OpenKino Cloud, local CLIs, and Film Studio with its Windows headless browser.
// Unsigned portable zip: extract and launch OpenKino.exe.
//
// Usage:
//   node --use-env-proxy scripts/package/package-windows.mjs [--staging <dir>] [--out <dir>] [--out-name <zip>]
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, cp, lstat, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildElectron } from '../build/build-electron.mjs';
import { pruneStagedNodeModules, stageProductionNodeModules } from './stage-node-modules.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { values: args } = parseArgs({
  options: {
    staging: { type: 'string' },
    out: { type: 'string' },
    version: { type: 'string' },
    'out-name': { type: 'string' },
  },
});

const staging = args.staging || join(root, '.local-data', 'win-staging');
const out = args.out || join(root, 'release', 'win-test');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const electronVersion = pkg.devDependencies.electron;

const sha256 = async file =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
const sha512 = async file =>
  `sha512-${createHash('sha512')
    .update(await readFile(file))
    .digest('base64')}`;

async function downloadIfMissing(urls, dest) {
  if (existsSync(dest)) return;
  const list = Array.isArray(urls) ? urls : [urls];
  await mkdir(join(dest, '..'), { recursive: true });
  const tmp = `${dest}.part`;
  let lastError;
  for (const entry of list) {
    const url = typeof entry === 'string' ? entry : entry.url;
    const noProxy = typeof entry === 'object' && entry.noProxy === true;
    await rm(tmp, { force: true });
    console.log(`Downloading ${url} -> ${dest}`);
    try {
      execFileSync(
        'curl',
        [
          ...(noProxy ? ['--noproxy', '*'] : []),
          '--fail',
          '--location',
          '--show-error',
          '--connect-timeout',
          '20',
          '--max-time',
          '600',
          '--output',
          tmp,
          url,
        ],
        { stdio: 'inherit', timeout: 610_000 },
      );
      execFileSync('/bin/mv', [tmp, dest]);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error(`Failed to download ${dest}`);
}

// 1. Stage pinned Windows x64 archives (cached under .local-data/win-staging).
const electronDir = join(staging, 'electron');
const electronZip = join(electronDir, `electron-v${electronVersion}-win32-x64.zip`);
const electronSumsFile = join(electronDir, 'SHASUMS256.txt');
await downloadIfMissing(
  [
    `https://github.com/electron/electron/releases/download/v${electronVersion}/SHASUMS256.txt`,
    { url: `https://npmmirror.com/mirrors/electron/${electronVersion}/SHASUMS256.txt`, noProxy: true },
  ],
  electronSumsFile,
);
await downloadIfMissing(
  [
    {
      url: `https://npmmirror.com/mirrors/electron/${electronVersion}/electron-v${electronVersion}-win32-x64.zip`,
      noProxy: true,
    },
    `https://github.com/electron/electron/releases/download/v${electronVersion}/electron-v${electronVersion}-win32-x64.zip`,
  ],
  electronZip,
);

const nodeZip = join(staging, 'node', 'node-v22.23.1-win-x64.zip');
await downloadIfMissing(
  [
    { url: 'https://npmmirror.com/mirrors/node/v22.23.1/node-v22.23.1-win-x64.zip', noProxy: true },
    'https://nodejs.org/dist/v22.23.1/node-v22.23.1-win-x64.zip',
  ],
  nodeZip,
);

const prebuiltFfmpegDir = join(staging, 'ffmpeg-bin');
const hasPrebuiltFfmpeg =
  existsSync(join(prebuiltFfmpegDir, 'ffmpeg.exe')) && existsSync(join(prebuiltFfmpegDir, 'ffprobe.exe'));
const ffmpegArchiveName = 'ffmpeg-n8.1-latest-win64-lgpl-8.1.zip';
const ffmpegZip = join(staging, 'ffmpeg', ffmpegArchiveName);
if (!hasPrebuiltFfmpeg) {
  const ffmpegUrl =
    'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-win64-lgpl-8.1.zip';
  await downloadIfMissing(ffmpegUrl, ffmpegZip);
}

const electronSums = await readFile(electronSumsFile, 'utf8');
const electronSumMatch = electronSums.match(
  new RegExp(`^([0-9a-f]{64}) \\*electron-v${electronVersion}-win32-x64\\.zip$`, 'm'),
);
if (!electronSumMatch) throw new Error(`Missing SHASUMS256 entry for electron-v${electronVersion}-win32-x64.zip`);

const pinnedChecks = {
  [electronZip]: electronSumMatch[1],
  [nodeZip]: '7df0bc9375723f4a86b3aa1b7cc73342423d9677a8df4538aca31a049e309c29',
};
for (const [file, expected] of Object.entries(pinnedChecks)) {
  if ((await sha256(file)) !== expected) throw new Error(`Checksum mismatch: ${file}`);
}

// 2. Stage win32-x64 native npm dependencies matching package-lock.json.
const packsDir = join(staging, 'packs');
await mkdir(packsDir, { recursive: true });
const nativePackages = [
  {
    name: '@img/sharp-win32-x64',
    version: '0.35.5',
    into: 'node_modules/@img/sharp-win32-x64',
    integrity: 'sha512-x76eH0vEiHlcMQu8Y8IenntaACtddpT6W0wmXtWrnKcnKI7ME5DdgqhAD6SEWOEl1v2zDvkZDhFA9KnURwpfqg==',
  },
  {
    name: '@napi-rs/canvas-win32-x64-msvc',
    version: '1.1.0',
    into: 'node_modules/@napi-rs/canvas-win32-x64-msvc',
    integrity: 'sha512-08575bFk7iiadxap4h+JxgGut9xDCHAGum6wh0eInN53zEMImkmEHi5MushX2FOmNO7qRNX7BPiDC5ZYBwHeEg==',
  },
  {
    name: '@anthropic-ai/claude-agent-sdk-win32-x64',
    version: '0.3.319',
    into: 'node_modules/@anthropic-ai/claude-agent-sdk-win32-x64',
    integrity: 'sha512-UC27x+8gfCS2OjNGJWrueP0gLOOKsLEsJ/kg0p6aa8GToZcJYjJ8KeAapHHRYMUAIB6Sarqe49Itm5P1wswCcQ==',
  },
];

for (const entry of nativePackages) {
  const filename = `${entry.name.replace(/^@/, '').replace('/', '-')}-${entry.version}.tgz`;
  entry.tarball = join(packsDir, filename);
  if (!existsSync(entry.tarball)) {
    console.log(`Fetching npm pack ${entry.name}@${entry.version}`);
    execFileSync('npm', ['pack', `${entry.name}@${entry.version}`, '--pack-destination', packsDir], {
      cwd: root,
      stdio: 'inherit',
    });
  }
  if ((await sha512(entry.tarball)) !== entry.integrity) {
    throw new Error(`Integrity mismatch: ${entry.tarball}`);
  }
}

// 3. Build renderer & main process targeting win32 (skip macOS Swift helpers).
process.env.CANVAS_STUDIO_DISTRIBUTION = 'openkino';
process.env.OPENKINO_FAST_BUILD = '1';
execFileSync('npx', ['vite', 'build'], { cwd: root, stdio: 'inherit', env: process.env });
await buildElectron({ platform: 'win32' });
execFileSync(process.execPath, [join(root, 'scripts/build/assert-no-dev-mock-provider.mjs')], {
  cwd: root,
  stdio: 'inherit',
});

// 4. Extract Windows ffmpeg/ffprobe & node.exe into temporary resources dir.
const resources = await mkdtemp(join(tmpdir(), 'openkino-win-resources-'));
const unzipEntry = async (archive, member, destination) => {
  await mkdir(destination, { recursive: true });
  execFileSync('/usr/bin/unzip', ['-q', '-o', '-j', archive, member, '-d', destination]);
};

// Discover top-level directory inside ffmpeg zip so autobuild names stay resilient.
if (hasPrebuiltFfmpeg) {
  await mkdir(join(resources, 'media', 'bin'), { recursive: true });
  for (const name of await readdir(prebuiltFfmpegDir)) {
    execFileSync('/bin/cp', [join(prebuiltFfmpegDir, name), join(resources, 'media', 'bin', name)]);
  }
} else {
  const ffmpegListing = execFileSync('/usr/bin/unzip', ['-Z1', ffmpegZip], { encoding: 'utf8' }).split('\n');
  const ffmpegPrefix = ffmpegListing.find(line => line.endsWith('/bin/ffmpeg.exe'))?.replace(/\/bin\/ffmpeg\.exe$/, '');
  if (!ffmpegPrefix) throw new Error(`Could not locate bin/ffmpeg.exe inside ${ffmpegZip}`);
  for (const member of ['bin/ffmpeg.exe', 'bin/ffprobe.exe', 'LICENSE.txt']) {
    await unzipEntry(ffmpegZip, `${ffmpegPrefix}/${member}`, join(resources, 'media', 'bin'));
  }
}
for (const member of ['node.exe', 'LICENSE']) {
  await unzipEntry(nodeZip, `node-v22.23.1-win-x64/${member}`, join(resources, 'node-runtime'));
}

// Stage Film Studio + Windows headless shell.
execFileSync(process.execPath, [join(root, 'scripts/prepare/stage-film.mjs')], { cwd: root, stdio: 'inherit' });
execFileSync(
  process.execPath,
  [join(root, 'scripts/prepare/stage-film-browser.mjs'), '--platform', 'win32', '--arch', 'x64'],
  { cwd: root, stdio: 'inherit' },
);

// The repo installs with pnpm's isolated linker; the packager gets a throwaway flat production tree.
const stagedRuntime = await stageProductionNodeModules({ platform: 'win32', arch: 'x64' });
await pruneStagedNodeModules(stagedRuntime.nodeModules, [
  /^\/node_modules\/@openai\/codex(?:-[^/]+)?(?:\/|$)/,
  /^\/node_modules\/pdfjs-dist\/(?:build|web)(?:\/|$)/,
  /^\/node_modules\/@modelcontextprotocol\/sdk\/dist\/(?:esm|cjs)\/examples(?:\/|$)/,
  /^\/node_modules\/@stablelib\/[^/]+\/(?:lib\/)?[^/]+\.test\.[jt]s$/,
  /\/node_modules\/(?:@[^/]+\/)?[^/]*(?:darwin|linux)[^/]*(?:\/|$)/,
  /\/node_modules\/fsevents(?:\/|$)/,
  /\/node_modules\/@earendil-works\/pi-tui\/native\/(?:darwin|linux)(?:\/|$)/,
]);
for (const requiredModule of [
  'openai/package.json',
  'openai/index.mjs',
  '@earendil-works/pi-ai/dist/api/openai-completions.js',
]) {
  await access(join(stagedRuntime.nodeModules, requiredModule)).catch(() => {
    throw new Error(
      `Missing required cloud Agent runtime module after staging/pruning: node_modules/${requiredModule}`,
    );
  });
}

await mkdir(out, { recursive: true });
const [appDir] = await packager({
  dir: root,
  name: 'OpenKino',
  executableName: 'OpenKino',
  icon: join(root, 'assets/brand/openkino-icon.ico'),
  platform: 'win32',
  arch: 'x64',
  electronVersion,
  electronZipDir: electronDir,
  out,
  overwrite: true,
  asar: false,
  prune: false,
  appCopyright: 'OpenKino Contributors',
  win32metadata: {
    CompanyName: 'OpenKino',
    ProductName: 'OpenKino',
    FileDescription: 'OpenKino — Open-source AI Film Studio',
    InternalName: 'OpenKino',
    OriginalFilename: 'OpenKino.exe',
  },
  extraResource: [
    join(resources, 'media'),
    join(resources, 'node-runtime'),
    join(root, 'release/film'),
    join(root, 'release/film-browsers'),
  ],
  afterCopy: [
    async ({ buildPath }) => {
      const metadataPath = join(buildPath, 'package.json');
      const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
      metadata.canvasStudioDistribution = 'openkino';
      if (args.version) metadata.version = args.version;
      metadata.canvasStudioBuildTime = new Date().toISOString();
      metadata.canvasStudioBuildCommit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
      }).trim();
      await writeFile(metadataPath, JSON.stringify(metadata, null, 2) + '\n');
      await cp(stagedRuntime.nodeModules, join(buildPath, 'node_modules'), { recursive: true });
      for (const entry of nativePackages) {
        const target = join(buildPath, entry.into);
        await mkdir(target, { recursive: true });
        execFileSync('/usr/bin/tar', ['-xzf', entry.tarball, '-C', target, '--strip-components', '1']);
      }
    },
  ],
  ignore: [
    /^\/(?!dist(?:\/|$)|dist-electron(?:\/|$)|assets(?:\/|$)|package\.json$).+/,
    /^\/assets\/(?!brand(?:\/|$)|fonts(?:\/|$)).+/,
    /^\/dist-electron\/native(?:\/|$)/,
  ],
});

// Trim Vite-bundled frontend packages from runtime node_modules.
for (const name of ['lucide-react', 'react', 'react-dom', 'elkjs', 'three', 'postprocessing']) {
  const code = await Promise.all(
    (await readdir(join(appDir, 'resources/app/dist-electron')))
      .filter(file => file.endsWith('.cjs'))
      .map(file => readFile(join(appDir, 'resources/app/dist-electron', file), 'utf8')),
  );
  if (code.some(text => new RegExp(`(?:require|import)\\s*\\(\\s*['"]${name}(?:/[^'"]*)?['"]`).test(text))) {
    throw new Error(`Cannot trim external runtime dependency: ${name}`);
  }
  await rm(join(appDir, 'resources/app/node_modules', name), { recursive: true, force: true });
}

async function removeEmptyDirectories(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await removeEmptyDirectories(join(directory, entry.name));
  }
  if ((await readdir(directory)).length === 0) await rm(directory, { recursive: true });
}

await removeEmptyDirectories(join(appDir, 'resources/app/node_modules'));

// Verify zero Mach-O binaries, zero symlinks, and 100% valid PE images.
const machO = new Set(['feedfacf', 'cffaedfe', 'feedface', 'cefaedfe', 'cafebabe', 'bebafeca']);
const report = { pe: { exe: 0, dll: 0, node: 0 }, machO: [], nonPe: [], symlinks: [] };

async function scan(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      report.symlinks.push(file);
      continue;
    }
    if (entry.isDirectory()) {
      await scan(file);
      continue;
    }
    const handle = await open(file, 'r');
    const head = Buffer.alloc(4);
    await handle.read(head, 0, 4, 0);
    await handle.close();
    const magic = head.toString('hex');
    const extension = entry.name.split('.').pop().toLowerCase();
    if (machO.has(magic) && extension !== 'class') report.machO.push(file);
    if (['exe', 'dll', 'node'].includes(extension)) {
      if (head.subarray(0, 2).toString('latin1') === 'MZ') report.pe[extension] += 1;
      else report.nonPe.push(file);
    }
  }
}

await scan(appDir);
if (report.machO.length || report.nonPe.length || report.symlinks.length) {
  throw new Error(`Windows package check failed: ${JSON.stringify(report, null, 2)}`);
}
execFileSync(
  process.execPath,
  [
    join(root, 'scripts/package/check-windows-startup-imports.mjs'),
    join(appDir, 'resources/app/dist-electron/main.cjs'),
  ],
  { cwd: root, stdio: 'inherit' },
);

const zipName = args['out-name'] || `OpenKino-${args.version || pkg.version}-win32-x64.zip`;
const zipPath = join(out, zipName);
await rm(zipPath, { force: true });
execFileSync('/usr/bin/zip', ['-q', '-r', '-X', zipPath, 'OpenKino-win32-x64'], { cwd: out });
await rm(resources, { recursive: true, force: true });

// Restore host-platform film-browsers staging so local macOS packaging stays clean.
if (process.platform === 'darwin') {
  execFileSync(process.execPath, [join(root, 'scripts/prepare/stage-film-browser.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });
}

await stagedRuntime.cleanup();
console.log(
  JSON.stringify(
    { appDir, zip: zipPath, sha256: await sha256(zipPath), size: (await lstat(zipPath)).size, scan: report.pe },
    null,
    2,
  ),
);
