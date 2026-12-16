// Build only upstream LGPL code and Apple system frameworks; no Homebrew libraries.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';

const root = fileURLToPath(new URL('../..', import.meta.url)),
  cache = path.join(root, 'release/media-build'),
  out = path.join(root, 'release/media');
const deploymentTarget = (await fs.readFile(path.join(root, 'scripts', 'macos-deployment-target.txt'), 'utf8')).trim();
if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw Error('媒体运行时目前只支持在 macOS arm64 本机构建');
// Official tarball signature verified with FCF986EA15E6E293A5644F10B4322F04D67658D8.
const version = '8.1.3',
  sha256 = '7138d28c96d9d3e3af4ee3d8cad72741f8ffb40da90c1112235dea3ecd3178a3';
const sourceURL = `https://ffmpeg.org/releases/ffmpeg-${version}.tar.xz`;
const configure = [
  '--arch=arm64',
  '--target-os=darwin',
  '--cc=/usr/bin/clang',
  '--disable-gpl',
  '--disable-nonfree',
  '--disable-autodetect',
  '--enable-zlib',
  '--enable-videotoolbox',
  '--enable-audiotoolbox',
  '--disable-doc',
  '--disable-ffplay',
  '--disable-shared',
  '--enable-static',
  '--disable-debug',
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fingerprint = hash(JSON.stringify({ version, sha256, configure, deploymentTarget }));
const exists = file =>
  fs
    .access(file)
    .then(() => true)
    .catch(() => false);
const capture = (name, args, cwd = root) => execFileSync(name, args, { cwd, encoding: 'utf8' });
const run = (name, args, cwd = root) => execFileSync(name, args, { cwd, stdio: 'inherit' });
const digest = async file => hash(await fs.readFile(file));

async function verify(directory) {
  const files = {};
  for (const name of ['ffmpeg', 'ffprobe']) {
    const file = path.join(directory, 'bin', name);
    await fs.access(file, 1);
    if (!capture(file, ['-version']).startsWith(`${name} version ${version} `)) throw Error('媒体运行时版本不匹配');
    const dependencies = capture('/usr/bin/otool', ['-L', file]);
    for (const line of dependencies.trim().split('\n').slice(1)) {
      const dependency = line.trim().split(' (')[0];
      if (!dependency.startsWith('/System/') && !dependency.startsWith('/usr/lib/'))
        throw Error(`发现非系统动态库：${dependency}`);
    }
    const license = capture(file, ['-L']);
    if (
      !/GNU\s+Lesser\s+General\s+Public\s+License/.test(license) ||
      license.includes('--enable-gpl') ||
      license.includes('--enable-nonfree')
    )
      throw Error('媒体运行时许可证不是 LGPL');
    if (!capture('/usr/bin/lipo', ['-archs', file]).trim().split(/\s+/).includes('arm64'))
      throw Error('媒体运行时架构不匹配');
    files[name] = { sha256: await digest(file), bytes: (await fs.stat(file)).size };
    console.log(dependencies.trim());
  }
  const encoders = capture(path.join(directory, 'bin/ffmpeg'), ['-hide_banner', '-encoders']);
  // PNG frames (code drafts, stills, cutouts) need the system zlib.
  const decoders = capture(path.join(directory, 'bin/ffmpeg'), ['-hide_banner', '-decoders']);
  if (!/^\s*V\S*\s+png\s/m.test(encoders) || !/^\s*V\S*\s+png\s/m.test(decoders))
    throw Error('媒体运行时缺少 PNG 编解码');
  for (const name of ['h264_videotoolbox', 'aac_at'])
    if (!new RegExp(`\\b${name}\\b`).test(encoders)) throw Error(`缺少编码器：${name}`);
  console.log(
    encoders
      .split('\n')
      .filter(line => /h264_videotoolbox|aac_at/.test(line))
      .join('\n'),
  );
  return files;
}

await fs.mkdir(cache, { recursive: true });
const lock = path.join(cache, '.prepare-lock');
await fs.mkdir(lock).catch(() => {
  throw Error(`媒体运行时构建锁已存在，请先检查是否有构建任务：${lock}`);
});
try {
  const previous = (await exists(out)) ? JSON.parse(await fs.readFile(path.join(out, 'manifest.json'), 'utf8')) : null;
  if (previous && previous.owner !== 'openkino-media-runtime') throw Error('现有媒体运行时来源不同，请保留并检查');
  if (previous && previous.fingerprint === fingerprint) {
    const files = await verify(out);
    if (JSON.stringify(files) !== JSON.stringify(previous.files)) throw Error('现有媒体二进制校验失败，请保留并检查');
    for (const [name, expected] of Object.entries(previous.notices))
      if ((await digest(path.join(out, name))) !== expected) throw Error('媒体许可证或构建记录校验失败');
    console.log('媒体运行时已就绪（复用已校验缓存）：' + JSON.stringify(files));
  } else {
    const downloads = path.join(cache, 'downloads'),
      archive = path.join(downloads, `ffmpeg-${version}.tar.xz`);
    await fs.mkdir(downloads, { recursive: true });
    if (!(await exists(archive))) {
      const partial = archive + '.download';
      if (!(await exists(partial)) || (await digest(partial)) !== sha256)
        run('/usr/bin/curl', ['--fail', '--location', '--show-error', sourceURL, '-o', partial]);
      if ((await digest(partial)) !== sha256) throw Error('FFmpeg 源码 SHA-256 校验失败');
      await fs.rename(partial, archive);
    }
    if ((await digest(archive)) !== sha256) throw Error('FFmpeg 源码缓存 SHA-256 校验失败');
    const source = path.join(cache, `source-${sha256}`),
      sourceMarker = path.join(source, '.openkino-source');
    if (!(await exists(source))) {
      const staging = await fs.mkdtemp(path.join(cache, 'source-staging-'));
      run('/usr/bin/tar', ['-xf', archive, '-C', staging, '--strip-components=1']);
      await fs.writeFile(path.join(staging, '.openkino-source'), sha256);
      await fs.rename(staging, source);
    }
    if ((await fs.readFile(sourceMarker, 'utf8')) !== sha256) throw Error('源码目录来源不匹配，请保留并检查');
    const build = path.join(cache, `build-${fingerprint}`),
      buildMarker = path.join(build, '.openkino-build');
    await fs.mkdir(build, { recursive: true });
    if (await exists(buildMarker)) {
      if ((await fs.readFile(buildMarker, 'utf8')) !== fingerprint) throw Error('构建缓存来源不匹配');
    } else {
      if ((await fs.readdir(build)).length) throw Error('构建目录包含未知文件，请保留并检查');
      await fs.writeFile(buildMarker, fingerprint);
    }
    // Ignore host package/configuration search paths, including custom linker flags.
    const buildEnv = {
      ...process.env,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LC_ALL: 'C',
      MACOSX_DEPLOYMENT_TARGET: deploymentTarget,
    };
    for (const key of [
      'CFLAGS',
      'CPPFLAGS',
      'CXXFLAGS',
      'LDFLAGS',
      'CPATH',
      'LIBRARY_PATH',
      'DYLD_LIBRARY_PATH',
      'PKG_CONFIG_PATH',
      'SDKROOT',
    ])
      delete buildEnv[key];
    const buildRun = (name, args) => execFileSync(name, args, { cwd: build, env: buildEnv, stdio: 'inherit' });
    if (!(await exists(path.join(build, 'ffbuild/config.mak')))) buildRun(path.join(source, 'configure'), configure);
    buildRun('/usr/bin/make', ['-j', String(os.availableParallelism()), 'ffmpeg', 'ffprobe']);
    const staging = await fs.mkdtemp(path.join(cache, 'runtime-staging-'));
    await fs.mkdir(path.join(staging, 'bin'));
    for (const name of ['ffmpeg', 'ffprobe'])
      await fs.copyFile(path.join(build, name), path.join(staging, 'bin', name));
    await fs.copyFile(path.join(source, 'COPYING.LGPLv2.1'), path.join(staging, 'LICENSE'));
    await fs.copyFile(path.join(source, 'LICENSE.md'), path.join(staging, 'LICENSE-FFmpeg.md'));
    await fs.writeFile(
      path.join(staging, 'BUILD.txt'),
      `FFmpeg ${version}\nPlatform: macOS arm64\nMinimum macOS: ${deploymentTarget}\nLicense: LGPL-2.1-or-later\nSource: ${sourceURL}\nSource SHA-256: ${sha256}\nConfigure: ${configure.join(' ')}\nCompiler: ${capture('/usr/bin/clang', ['--version']).split('\n')[0]}\nSDK: ${capture('/usr/bin/xcrun', ['--show-sdk-version']).trim()}\nLibraries: static FFmpeg; Apple system libraries/frameworks only\n`,
    );
    const files = await verify(staging),
      notices = {};
    for (const name of ['BUILD.txt', 'LICENSE', 'LICENSE-FFmpeg.md'])
      notices[name] = await digest(path.join(staging, name));
    await fs.writeFile(
      path.join(staging, 'manifest.json'),
      JSON.stringify(
        {
          owner: 'openkino-media-runtime',
          version,
          sha256,
          sourceURL,
          configure,
          deploymentTarget,
          fingerprint,
          license: 'LGPL-2.1-or-later',
          files,
          notices,
        },
        null,
        2,
      ) + '\n',
    );
    run('/usr/bin/python3', [path.join(root, 'scripts/swap-prepared-directory.py'), staging, out]);
    await fs.rm(staging, { recursive: true, force: true });
    console.log('媒体运行时构建完成：' + out + '\n' + JSON.stringify(files));
  }
} finally {
  await fs.rmdir(lock);
}
