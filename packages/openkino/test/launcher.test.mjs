import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { findLauncher, launcherArguments, windowsCommandLine } from '../lib/launcher.mjs';
import { checkByokEnvConnection, readByokEnv } from '../lib/byok-env.mjs';

const root = mkdtempSync(join(tmpdir(), 'openkino-npm-test-'));
function launcher(file, body = 'exit 0') {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  writeFileSync(join(dirname(file), 'launch.json'), JSON.stringify({ executable: process.execPath }));
  chmodSync(file, 0o700);
  return file;
}

test('empty invocation requests guide; explicit arguments pass unchanged', () => {
  assert.deepEqual(launcherArguments([]), ['guide']);
  for (const args of [['skills'], ['skill', 'openkino-canvas'], ['tools', '--summary'],
    ['call', 'canvas_get_context', '--input', 'input file.json'], ['setup'], ['doctor']]) {
    assert.equal(launcherArguments(args), args);
  }
});

test('locates PATH launcher and the released profile', () => {
  const bin = join(root, 'bin');
  const file = launcher(join(bin, 'openkino-mcp'));
  assert.equal(findLauncher({ PATH: bin }, root), file);
  const home = join(root, 'home');
  const released = launcher(join(home, 'Library/Application Support/OpenKino Desktop/desktop-control/openkino-mcp'));
  assert.equal(findLauncher({ PATH: join(root, 'missing') }, home), released);
});

test('explicit data directory never switches to another profile', () => {
  const profile = join(root, 'chosen');
  assert.equal(findLauncher({ STUDIO_DATA_DIR: profile, PATH: join(root, 'bin') }, root), undefined);
  const file = launcher(join(profile, 'desktop-control/openkino-mcp'));
  assert.equal(findLauncher({ STUDIO_DATA_DIR: profile }, root), file);
});
test('CLI preserves input arguments and nonzero exit code', () => {
  const profile = join(root, 'forward');
  launcher(join(profile, 'desktop-control/openkino-mcp'), 'printf "%s\\n" "$@"\nexit 7');
  const args = ['call', 'canvas_get_context', '--input', 'file with spaces.json'];
  const child = spawnSync(process.execPath, [resolve('bin/openkino.mjs'), ...args], {
    env: { ...process.env, STUDIO_DATA_DIR: profile }, encoding: 'utf8',
  });
  assert.equal(child.status, 7);
  assert.deepEqual(child.stdout.trimEnd().split('\n'), args);
});

test('missing launcher exits 1 with the download link', () => {
  const child = spawnSync(process.execPath, [resolve('bin/openkino.mjs')], {
    env: { ...process.env, STUDIO_DATA_DIR: join(root, 'absent'), PATH: '/nonexistent' }, encoding: 'utf8',
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /https:\/\/openkino\.app/);
});

test('missing App behind an installed launcher exits 1 with the download link', () => {
  const profile = join(root, 'uninstalled');
  const file = launcher(join(profile, 'desktop-control/openkino-mcp'));
  writeFileSync(join(dirname(file), 'launch.json'), JSON.stringify({ executable: join(root, 'missing.app/Contents/MacOS/OpenKino') }));
  const child = spawnSync(process.execPath, [resolve('bin/openkino.mjs')], {
    env: { ...process.env, STUDIO_DATA_DIR: profile }, encoding: 'utf8',
  });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /https:\/\/openkino\.app/);
});

test('quotes the Windows launcher under a path with spaces for cmd.exe /s /c', () => {
  assert.equal(
    windowsCommandLine('C:\\Users\\a b\\AppData\\Roaming\\OpenKino Desktop\\desktop-control\\openkino-mcp.cmd', ['call', 'list_projects', '--input', '{"x":"y"}']),
    '""C:\\Users\\a b\\AppData\\Roaming\\OpenKino Desktop\\desktop-control\\openkino-mcp.cmd" "call" "list_projects" "--input" "{""x"":""y""}""',
  );
});

test('headless BYOK reads environment variables only, masks hints, and rejects unsafe custom URLs', async () => {
  const secret = 'ok_live_aabbccddeeff00112233445566774321';
  const falSecret = 'falid:abcdef99887766';
  const summary = readByokEnv({
    OPENKINO_API_KEY: secret,
    FAL_KEY: falSecret,
    OPENKINO_CUSTOM_API_KEY: 'sk-custom-9999',
    OPENKINO_CUSTOM_BASE_URL: 'http://remote.example.com/v1',
  });
  assert.equal(summary.source, 'environment-only');
  assert.deepEqual(summary.configured, ['openkino', 'fal']);
  assert.equal(summary.services.openkino.keyHint, '••••4321');
  assert.equal(summary.services.fal.keyHint, '••••7766');
  assert.match(summary.services['openai-compatible'].baseUrlError, /https/i);
  assert.equal(JSON.stringify(summary).includes(secret), false);
  assert.equal(JSON.stringify(summary).includes(falSecret), false);

  let seenAuth = '';
  let seenRedirect = '';
  const falCheck = await checkByokEnvConnection('fal', { FAL_KEY: falSecret }, {
    fetchImpl: async (_url, init) => {
      seenAuth = init.headers.Authorization;
      seenRedirect = init.redirect;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    },
  });
  assert.equal(falCheck.ok, true);
  assert.equal(seenAuth, `Key ${falSecret}`);
  assert.equal(seenRedirect, 'manual');

  const redirectCheck = await checkByokEnvConnection('openkino', { OPENKINO_API_KEY: secret }, {
    fetchImpl: async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example' } }),
  });
  assert.equal(redirectCheck.ok, false);
  assert.match(redirectCheck.error, /redirect/i);

  const cli = spawnSync(process.execPath, [resolve('bin/openkino.mjs'), 'byok', 'status'], {
    env: { PATH: process.env.PATH, OPENKINO_API_KEY: secret }, encoding: 'utf8',
  });
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout.includes(secret), false);
  assert.match(cli.stdout, /••••4321/);
});
