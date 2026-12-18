import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { profile } from './offline-desktop.mjs';
import design from './pr6.json' with { type: 'json' };

export const digest = data => createHash('sha256').update(data).digest('hex');
export const rows = p =>
  p.nodes.flatMap(node => (node.editOutput?.exports ?? []).map(item => ({ ...item, nodeId: node.id })));
// Read versions from the actual saved media lists independently of the
// append-only export receipts. A card refresh is not a publication.
export function versions(project) {
  return project.nodes
    .filter(n => n.editOutput)
    .flatMap(n => {
      const ids = n.mediaVersionAssetIds;
      assert.ok(ids.includes(n.assetId));
      for (const id of ids) assert.equal(project.assets[id].kind, 'video');
      return ids;
    });
}
export function counts(events, project) {
  const commits = events.filter(e => e.type === 'commit' && e.projectId === project.id);
  return {
    requests: events.filter(e => e.type === 'publicationRequested').length,
    writes: commits.filter((e, i) => e.outputs.some(item => !commits[i - 1]?.outputs.some(old => old.id === item.id)))
      .length,
    versions: versions(project).length,
  };
}

export const ops = [
  { op: 'stage', w: 320, h: 180 },
  { op: 'insert', clip: { src: 'assets/probe.png', time: [0, 0.4] }, at: 0, track: { insert: 0 } },
];

export async function image(dir, background = '#de1234') {
  const file = path.join(dir, 'assets', 'probe.png');
  await mkdir(path.dirname(file), { recursive: true });
  await sharp({ create: { width: 320, height: 180, channels: 3, background } })
    .png()
    .toFile(file);
}

// Decode the entire movie independently of Studio. A nonempty file and a
// correct ffprobe header alone would not detect missing or wrong frames.
export async function movie(root, file) {
  assert.ok(path.resolve(file).startsWith(root + path.sep));
  const env = { HOME: root, TMPDIR: root, PATH: '/opt/homebrew/bin:/usr/bin:/bin' };
  const run = (name, args) =>
    execFileSync(name, ['-v', 'error', ...args], { env, timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
  const {
    streams: [stream],
  } = JSON.parse(run('ffprobe', ['-select_streams', 'v:0', '-show_streams', '-of', 'json', file]));
  const video = run('ffmpeg', ['-xerror', '-i', file, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  const bytes = await readFile(file);
  const stride = 320 * 180 * 3;
  const proof = {
    sha256: digest(bytes),
    size: bytes.length,
    width: stream.width,
    height: stream.height,
    duration: Number(stream.duration),
    frames: video.length / stride,
    pixel: [...video.subarray(stride / 2, stride / 2 + 3)],
  };
  assert.equal(proof.width, 320);
  assert.equal(proof.height, 180);
  assert.equal(proof.frames, 12);
  assert.equal(proof.duration, 0.4);
  proof.red = [];
  for (let offset = 0; offset < video.length; offset += stride) {
    let red = 0;
    for (let i = offset; i < offset + stride; i += 3)
      if (video[i] > 190 && video[i + 1] < 48 && video[i + 2] < 85) red++;
    proof.red.push(red);
  }
  assert.ok(
    proof.red.every(count => count === 320 * 180),
    JSON.stringify(proof),
  );
  return proof;
}

export async function setupBrowser(root) {
  assert.equal(path.dirname(root), path.resolve('.local-data'));
  assert.match(path.basename(root), /^routing-/);
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  const registry = JSON.parse(await readFile('packages/film/node_modules/playwright-core/browsers.json', 'utf8'));
  const { revision } = registry.browsers.find(b => b.name === 'chromium-headless-shell');
  assert.match(revision, /^[0-9]+$/);
  const file = path.join(
    root,
    'browsers',
    'chromium_headless_shell-' + revision,
    'chrome-headless-shell-mac-arm64',
    'chrome-headless-shell',
  );
  await mkdir(path.dirname(file), { recursive: true });
  await copyFile(new URL('./export-browser.sh', import.meta.url), file);
  await chmod(file, 0o700);
}

export async function proofFiles(root) {
  const dir = path.join(root, 'export-receipts');
  const files = await readdir(dir).catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return [];
  });
  return Promise.all(
    files.filter(f => f.endsWith('.json')).map(async name => JSON.parse(await readFile(path.join(dir, name), 'utf8'))),
  );
}

export async function exercise(desktop, scenario) {
  await mkdir('.local-data', { recursive: true });
  const cases = design.cases.filter(
    c =>
      (c.layer === '桌面') === desktop &&
      (process.argv.length === 2 || process.argv.slice(2).some(f => c.id === f || c.group === f)),
  );
  assert.ok(cases.length);
  const failures = [];
  for (const test of cases) {
    const root = await profile();
    const trace = { id: test.id, phases: [] };
    try {
      await setupBrowser(root);
      const { facts, global } = await scenario(root, test, trace);
      assert.deepEqual(trace.phases, test.phases);
      assert.deepEqual(facts, test.expect);
      assert.deepEqual(global, design.globalExpect);
      const launches = (await readFile(path.join(root, 'browser.log'), 'utf8')).trim().split('\n');
      assert.ok(launches.every(l => l === 'headless temporary-profile loopback'));
      console.log(JSON.stringify({ ...trace, launches: launches.length, facts, global, passed: true }));
    } catch (e) {
      failures.push(test.id);
      console.error(JSON.stringify({ ...trace, passed: false }), e);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  assert.deepEqual(failures, []);
}
