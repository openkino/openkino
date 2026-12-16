// Pin the engine and multilingual base model. No project media leaves this machine.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const root = new URL('../..', import.meta.url).pathname,
  source = path.join(root, 'release/asr-whisper-cpp'),
  out = path.join(root, 'release/asr');
// Retry a dropped TLS handshake (curl exit 35) instead of failing the prepare.
const curlArgs = (url, file, seconds) => [
  '-L',
  '--fail',
  '--silent',
  '--show-error',
  '--retry',
  '5',
  '--retry-all-errors',
  '--retry-delay',
  '2',
  '--max-time',
  String(seconds),
  url,
  '-o',
  file,
];
if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw Error('Local ASR packaging currently verified only on macOS arm64');
// Optional model-only preparation leaves the default engine/package recipe intact.
if (process.argv.length > 2) {
  const hashes = {
    base: '465707469ff3a37a2b9b8d8f89f2f99de7299dac',
    small: '55356645c2b361a969dfd0ef2c5a50d530afd8d5',
  };
  const [flag, name, ...extra] = process.argv.slice(2);
  if (flag !== '--model' || !Object.hasOwn(hashes, name) || extra.length)
    throw Error('用法：npm run prepare:asr -- --model small（或 base）');
  await fs.mkdir(out, { recursive: true });
  const file = path.join(out, `ggml-${name}.bin`),
    partial = file + `.${process.pid}.download`;
  const verify = async file =>
    createHash('sha1')
      .update(await fs.readFile(file))
      .digest('hex') === hashes[name];
  if (
    await fs
      .access(file)
      .then(() => true)
      .catch(() => false)
  ) {
    if (!(await verify(file))) throw Error('本地模型校验失败，请检查已有文件：' + file);
  } else
    try {
      execFileSync(
        'curl',
        curlArgs('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-' + name + '.bin', partial, 180),
        { cwd: root, stdio: 'inherit' },
      );
      if (!(await verify(partial))) throw Error('下载的模型校验失败');
      await fs.rename(partial, file);
    } finally {
      await fs.rm(partial, { force: true });
    }
  console.log('已准备并校验本地多语言模型：' + file);
  process.exit(0);
}
const commit = '927cfce34f31707e17f2bff35c349632fb9e2c3a';
const run = (name, args) => execFileSync(name, args, { cwd: root, stdio: 'inherit', timeout: 600000 });
await fs.mkdir(path.join(root, 'release'), { recursive: true });
try {
  await fs.access(path.join(source, '.git'));
} catch {
  run('git', ['clone', '--depth', '1', '--branch', 'v1.9.4', 'https://github.com/ggml-org/whisper.cpp.git', source]);
}
if (execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== commit)
  throw Error('Unexpected whisper source revision');
if (execFileSync('git', ['-C', source, 'status', '--porcelain'], { encoding: 'utf8' }).trim())
  throw Error('Whisper source has local changes; preserve and inspect before preparing');
const patch = path.join(root, 'scripts/asr-source-time-json.patch'),
  patchSha256 = createHash('sha256')
    .update(await fs.readFile(patch))
    .digest('hex');
const buildSource = path.join(root, 'release/asr-source-runtime'),
  marker = path.join(buildSource, '.canvas-asr-source.json');
if (
  await fs
    .access(buildSource)
    .then(() => true)
    .catch(() => false)
) {
  const previous = JSON.parse(await fs.readFile(marker, 'utf8'));
  if (previous.owner !== 'canvas-asr-generated-source')
    throw Error('Unrecognized ASR build source; preserve directory');
  await fs.rm(buildSource, { recursive: true, force: true });
}
await fs.cp(source, buildSource, {
  recursive: true,
  verbatimSymlinks: true,
  filter: p => !['.git', 'build', 'models'].some(name => p === path.join(source, name)),
});
await fs.writeFile(marker, JSON.stringify({ owner: 'canvas-asr-generated-source', commit, patchSha256 }));
// Narrow JSON adapter in an owned generated copy; official engine/model unchanged.
run('git', ['apply', '--check', '--directory', path.relative(root, buildSource), patch]);
run('git', ['apply', '--directory', path.relative(root, buildSource), patch]);
const deploymentTarget = (await fs.readFile(path.join(root, 'scripts', 'macos-deployment-target.txt'), 'utf8')).trim();
run('cmake', [
  '-S',
  buildSource,
  '-B',
  path.join(buildSource, 'build'),
  '-DCMAKE_BUILD_TYPE=Release',
  `-DCMAKE_OSX_DEPLOYMENT_TARGET=${deploymentTarget}`,
  '-DGGML_NATIVE=OFF',
  '-DWHISPER_BUILD_TESTS=OFF',
  '-DWHISPER_BUILD_SERVER=OFF',
]);
run('cmake', ['--build', path.join(buildSource, 'build'), '--target', 'whisper-cli', '-j', '4']);
const model = path.join(source, 'models/ggml-base.bin');
try {
  await fs.access(model);
} catch {
  const partial = model + '.download';
  try {
    run('curl', curlArgs('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin', partial, 180));
    if (
      createHash('sha1')
        .update(await fs.readFile(partial))
        .digest('hex') !== '465707469ff3a37a2b9b8d8f89f2f99de7299dac'
    )
      throw Error('Model checksum mismatch');
    await fs.rename(partial, model);
  } finally {
    await fs.rm(partial, { force: true });
  }
}
if (
  createHash('sha1')
    .update(await fs.readFile(model))
    .digest('hex') !== '465707469ff3a37a2b9b8d8f89f2f99de7299dac'
)
  throw Error('Model checksum mismatch');
const vad = path.join(source, 'models/ggml-silero-v6.2.0.bin'),
  vadHash = '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987';
try {
  await fs.access(vad);
} catch {
  const partial = vad + '.download';
  try {
    // Reuse a complete pending download only after verifying the pinned public model hash.
    if (
      !(await fs
        .readFile(partial)
        .then(b => createHash('sha256').update(b).digest('hex') === vadHash)
        .catch(() => false))
    )
      run(
        'curl',
        curlArgs('https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin', partial, 180),
      );
    if (
      createHash('sha256')
        .update(await fs.readFile(partial))
        .digest('hex') !== vadHash
    )
      throw Error('VAD model checksum mismatch');
    await fs.rename(partial, vad);
  } finally {
    await fs.rm(partial, { force: true });
  }
}
if (
  createHash('sha256')
    .update(await fs.readFile(vad))
    .digest('hex') !== vadHash
)
  throw Error('VAD model checksum mismatch');
// Prepare the complete runtime before swapping it into place.
const staging = await fs.mkdtemp(path.join(root, 'release/asr.stage-'));
try {
  await fs.mkdir(path.join(staging, 'bin'), { recursive: true });
  const bin = path.join(buildSource, 'build/bin');
  // Electron packager rewrites symlinks to absolute source targets. Materialize
  // aliases so the installed bundle never depends on a build directory.
  for (const name of await fs.readdir(bin))
    if (name === 'whisper-cli' || name.endsWith('.dylib'))
      await fs.cp(path.join(bin, name), path.join(staging, 'bin', name), { dereference: true });
  for (const name of await fs.readdir(path.join(staging, 'bin'))) {
    const file = path.join(staging, 'bin', name);
    if ((await fs.lstat(file)).isSymbolicLink()) continue;
    const load = execFileSync('otool', ['-l', file], { encoding: 'utf8' });
    for (const match of load.matchAll(/cmd LC_RPATH[\s\S]*?path ([^\n]+) \(offset/g))
      run('install_name_tool', ['-rpath', match[1], '@loader_path', file]);
    run('codesign', ['--force', '--sign', '-', file]);
  }
  await fs.copyFile(model, path.join(staging, 'ggml-base.bin'));
  await fs.copyFile(path.join(source, 'LICENSE'), path.join(staging, 'LICENSE-whisper.txt'));
  await fs.copyFile(vad, path.join(staging, 'ggml-silero-v6.2.0.bin'));
  await fs.copyFile(
    path.join(root, 'apps/desktop/renderer/shared-ui/vendor/silero/LICENSE'),
    path.join(staging, 'LICENSE-silero.txt'),
  );
  await fs.writeFile(
    path.join(staging, 'manifest.json'),
    JSON.stringify(
      {
        commit,
        sourceTimeJsonPatchSha256: patchSha256,
        tokenTimeSpace: 'original-source',
        model: 'base multilingual',
        modelSha1: '465707469ff3a37a2b9b8d8f89f2f99de7299dac',
        source: 'https://github.com/ggml-org/whisper.cpp',
        modelSource: 'https://huggingface.co/ggerganov/whisper.cpp',
        vadModel: 'Silero 6.2.0',
        vadSha256: vadHash,
        vadSource: 'https://huggingface.co/ggml-org/whisper-vad',
        license: 'MIT',
      },
      null,
      2,
    ),
  );
  run('/usr/bin/python3', [path.join(root, 'scripts/swap-prepared-directory.py'), staging, out]);
} finally {
  await fs.rm(staging, { recursive: true, force: true });
}
console.log('Prepared portable offline ASR runtime: ' + out);
