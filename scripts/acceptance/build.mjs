import { sharedInputs, treeDigest, digest } from './manifest.mjs';
import { bundleTextService } from './cli-bundle.mjs';
import { materialize, previous } from './phase-b.mjs';
import { randomUUID } from 'node:crypto';
import { beforeSubtitleFix } from './desktop.mjs';
import { build } from 'vite';
import { buildSync } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const spec = JSON.parse(readFileSync(join(here, 'cases-v1.json')));
const out = resolve(process.argv[2]);
mkdirSync(out, { recursive: true });
symlinkSync(resolve('node_modules'), join(out, 'node_modules'), 'junction');
const buildId = randomUUID();
const suite = treeDigest(resolve('scripts/acceptance'));
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
await materialize(out, spec.fixtures.附件);
const tool = resolve('.local-data/test-media/bin/ffmpeg' + (process.platform === 'win32' ? '.exe' : ''));
const { durationSec } = spec.fixtures.视频;
const mp4 = join(out, 'clock.mp4'),
  poster = join(out, 'poster.jpg');
const ff = (...args) => execFileSync(tool, ['-v', 'error', '-y', ...args]);
if (process.env.ACCEPTANCE_MEDIA) {
  const dir = process.env.ACCEPTANCE_MEDIA;
  const ref = JSON.parse(readFileSync(join(dir, 'reference.json')));
  if (
    !ref.batch ||
    ref.batch !== process.env.ACCEPTANCE_BATCH ||
    ref.ref !== commit ||
    dir !== process.env.ACCEPTANCE_MASK_REFERENCE
  )
    throw Error('Wrong shared inputs');
  for (const file of ['clock.mp4', 'band.png', 'poster.jpg', 'frames.bin', 'frames.json'])
    if (ref.files[file] !== digest(readFileSync(join(dir, file)))) throw Error('Corrupt ' + file);
  for (const f of ['clock.mp4', 'band.png', 'poster.jpg'])
    copyFileSync(join(process.env.ACCEPTANCE_MEDIA, f), join(out, f));
} else {
  ff(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=640x360:rate=24',
    '-f',
    'lavfi',
    '-i',
    'sine=f=220',
    '-t',
    String(durationSec),
    '-vf',
    "drawbox=x=0:y=204:w=640:h=42:c=cyan:t=fill,drawtext=fontfile=/System/Library/Fonts/Helvetica.ttc:text='SUBTITLE':fontcolor=black:fontsize=28:x=240:y=210,drawtext=fontfile=/System/Library/Fonts/Helvetica.ttc:timecode='00\\:00\\:00\\:00':r=24:fontcolor=white:fontsize=32:x=200:y=50",
    '-c:v',
    'libx264',
    '-crf',
    '28',
    '-c:a',
    'aac',
    '-movflags',
    '+faststart',
    mp4,
  );
  ff('-i', mp4, '-frames:v', '1', poster);
  // Independent decoded reference: stationary band, no compositor overlays.
  ff('-i', mp4, '-frames:v', '1', '-vf', 'crop=640:42:0:204', join(out, 'band.png'));
}
const asset = f => readFileSync(f).toString('base64');
for (const name of process.argv.slice(3)) {
  const root = join(out, name + '-src');
  mkdirSync(root);
  const ref = name.startsWith('previous')
    ? previous
    : name === 'base'
      ? spec.diagnosticBaseline
      : name === 'prior'
        ? beforeSubtitleFix
        : execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const tree = execFileSync(
    'git',
    [
      'archive',
      ref,
      'apps',
      'packages/shared',
      'assets',
      'vite.config.ts',
      'package.json',
      'tsconfig.json',
      'scripts/build',
      'skills',
    ],
    { maxBuffer: 256 * 1024 ** 2 },
  );
  execFileSync('tar', ['xf', '-', '-C', root], { input: tree });
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction');
  const fixture = join(root, 'fixture.js');
  writeFileSync(
    fixture,
    readFileSync(join(here, 'fixture.js'), 'utf8').replace('DEMO_MP4', asset(mp4)).replace('DEMO_JPEG', asset(poster)),
  );
  await build({
    configFile: join(root, 'vite.config.ts'),
    cacheDir: join(out, 'cache'),
    logLevel: 'error',
    define: { __OPENKINO_DISTRIBUTION__: 'true', ...(name.endsWith('-dev') ? { 'import.meta.env.DEV': 'true' } : {}) },
    plugins: [
      {
        name: 'offline',
        enforce: 'pre',
        transform(code, id) {
          // The real selection includes virtualized, offscreen cards. Observe
          // committed props after layout without changing any state or inputs.
          const source = id.replaceAll('\\', '/');
          if (source.endsWith('/renderer/canvas/Canvas.tsx'))
            return code.replace(
              'const latestSelection = useRef(selection);',
              'useLayoutEffect(() => { window.mock?.observeCanvas?.(project.id, selection, viewport); }); $&',
            );
          if (source.endsWith('/renderer/main.tsx'))
            return (
              "import '../../../fixture.js';\n" +
              code.replace(
                "createRoot(document.getElementById('root')!).render(",
                "(window.mock.root = createRoot(document.getElementById('root')!)).render(",
              )
            );
        },
      },
    ],
    build: { outDir: join(out, name), minify: false },
  });
  const entries = [
    'apps/desktop/main/agent/acp-runtime',
    'apps/desktop/main/agent/chat-store',
    'apps/desktop/main/agent/turn-context',
    'apps/desktop/main/agent/ipc-hub',
    'packages/shared/domain/domain',
  ];
  if (name !== 'base')
    entries.push(
      'apps/desktop/renderer/agent-chat/outbox',
      'apps/desktop/main/app/renderer-commands',
      'apps/desktop/main/canvas/storage',
      'packages/shared/models/text-models',
      'packages/shared/models/mock-provider',
    );
  buildSync({
    stdin: { contents: entries.map(f => "export * from './" + f + "'").join('\n'), resolveDir: root, loader: 'ts' },
    platform: 'node',
    bundle: true,
    format: 'cjs',
    external: ['electron', 'sharp', 'draco3dgltf', '@anthropic-ai/claude-agent-sdk', 'pdfjs-dist', '@napi-rs/canvas'],
    logLevel: 'error',
    define: { 'import.meta.env': JSON.stringify({ DEV: name.endsWith('-dev') }), __OPENKINO_DISTRIBUTION__: 'true' },
    outfile: join(out, name, 'agent.cjs'),
  });
  if (name === 'head' || name === 'previous') await bundleTextService(root, join(out, name, 'text-service.cjs'), false);
  writeFileSync(
    join(out, name, 'revision.json'),
    JSON.stringify({
      ref,
      buildId,
      suite: execFileSync('git', ['rev-parse', 'HEAD:scripts/acceptance'], { encoding: 'utf8' }).trim(),
    }),
  );
}

if (
  suite !== treeDigest(resolve('scripts/acceptance')) ||
  commit !== execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
)
  throw Error('Source changed during build');
writeFileSync(
  join(out, 'build.json'),
  JSON.stringify(
    {
      id: buildId,
      suite,
      inputs: sharedInputs(out),
      bundles: Object.fromEntries(process.argv.slice(3).map(name => [name, treeDigest(join(out, name))])),
    },
    null,
    2,
  ),
);
