// Build with OPENKINO_FAST_BUILD=1 pnpm build. Use only the offline entrypoint.
import { requireIsolatedJob } from '../../scripts/acceptance/desktop-session.mjs';
import { _electron } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import assert from 'node:assert/strict';
import { watch } from 'node:fs';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { electronPid, profileEnv } from './fixture-process.js';
import guard from './fixture-network.cjs';
import design from './pr1.json' with { type: 'json' };

const timeout = design.fixture.deadlineMs.desktopStep;
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const profile = async () => {
  const root = await mkdtemp(path.resolve('.local-data/routing-'));
  await writeFile(path.join(root, 'session.json'), JSON.stringify({ access_token: 'offline-test-token' }));
  return root;
};

async function descriptor(root, pid) {
  const directory = path.join(root, 'desktop-control');
  await mkdir(directory, { recursive: true });
  return new Promise((resolve, reject) => {
    const watcher = watch(directory, () => void inspect());
    const timer = setTimeout(() => {
      watcher.close();
      reject(Error('No isolated MCP descriptor'));
    }, timeout);

    async function inspect() {
      try {
        const info = await read(path.join(directory, 'connection.json'));
        if (info.pid !== pid) return;
        guard.endpoint(new URL(info.url));
        assert.equal(new URL(info.url).hostname, '127.0.0.1');
        clearTimeout(timer);
        watcher.close();
        resolve(info);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          clearTimeout(timer);
          watcher.close();
          reject(error);
        }
      }
    }

    void inspect();
  });
}

function body(response) {
  return response.structuredContent ?? JSON.parse(response.content[0].text);
}

function ok(response) {
  const data = body(response);
  assert.ok(!response.isError, data.message ?? data.code);
  return data;
}

// For the first export in a fresh profile, account for all launches including
// Studio's asynchronous browser probe, posters and the dedicated render worker.
function checkRetirement(stages, drawing) {
  const completed = (rows, stage, child) => {
    const list = rows.filter(e => e.stage === stage && e.child === child);
    assert.equal(list.length, 1, stage + ' ' + child);
    return list[0];
  };
  const clean = (rows, stage, child) => {
    const event = completed(rows, stage, child);
    assert.equal(event.code, 0);
    assert.equal(event.signal, null);
    return event.at;
  };
  const studio = stages.filter(e => e.stage === 'studioChild');
  assert.equal(studio.length, 1);
  const exit = clean(stages, 'studioChildExit', studio[0].child);
  assert.ok(clean(stages, 'studioChildClose', studio[0].child) >= exit);
  const started = drawing.filter(e => e.stage === 'spawn');
  assert.equal(started.filter(e => e.kind === 'render-worker').length, 1);
  assert.ok(started.some(e => e.kind === 'chrome' && e.role === 'render'));
  for (const { kind, child } of started) {
    assert.ok(clean(drawing, 'exit', child) <= clean(drawing, 'close', child));
    assert.ok(completed(drawing, 'close', child).at <= exit);
    if (kind === 'chrome') {
      for (const pipe of ['stdoutClosed', 'stderrClosed']) assert.ok(completed(drawing, pipe, child).at <= exit);
    }
  }
}

async function run(root, headless, test, legacy = false) {
  requireIsolatedJob();
  const args = [
    'tests/e2e/offline-main.cjs',
    '--use-mock-keychain',
    '--disable-background-networking',
    ...(headless ? ['--headless'] : []),
  ];
  const app = await _electron.launch({
    args,
    timeout,
    env: {
      PATH: '/usr/bin:/bin',
      OPENFILM_LIBRARY_URL: '',
      ...profileEnv(root),
      STUDIO_EXTERNAL_CONTROL: '1',
      STUDIO_DATA_DIR: root,
      OPENKINO_E2E_SESSION_FILE: path.join(root, 'session.json'),
      OPENKINO_TEST_NAVIGATION: '1',
      OPENKINO_TEST_LEGACY: legacy ? '1' : '0',
      OPENKINO_DESKTOP_DISABLE_AUTO_REGISTER: '1',
      VITE_DEV_SERVER_URL: '',
    },
  });
  const client = new Client({ name: 'Isolation', version: '1' }, { capabilities: { elicitation: { form: {} } } });
  const prompts = [];
  client.setRequestHandler(ElicitRequestSchema, async request => {
    prompts.push(request.params.message);
    return { action: 'decline' };
  });
  const ipcErrors = [];
  const child = app.process();
  child.stderr.on('data', chunk => {
    // Concurrent rejections can share one stderr chunk.
    ipcErrors.push(...(String(chunk).match(/^Error occurred in handler[^\n]*/gm) ?? []));
    if (/Error|failed to start|initialization failed/.test(String(chunk)))
      console.error(
        String(chunk)
          .replace(/([?&]key=)[^&\s]+/gi, '$1[redacted]')
          .slice(0, 600),
      );
  });
  const events = () => app.evaluate(() => globalThis.routing.events);
  const until = (type, key) => app.evaluate((_, { type, key }) => globalThis.routing.until(type, key), { type, key });
  const clientClock = [];
  const raw = async (name, args) => {
    if (name !== 'export_edit') return client.callTool({ name, arguments: args }, undefined, { timeout });
    const request = { sent: Date.now(), timeout };
    clientClock.push(request);
    try {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
      request.received = Date.now();
      request.error = !!result.isError;
      return result;
    } catch (e) {
      request.rejected = Date.now();
      request.code = e.code;
      throw e;
    }
  };
  const call = async (name, args) => ok(await raw(name, args));
  let pid = child.pid;
  let result, interrupted;
  // Only an S01 fixture may terminate the child returned by this launch.
  // A timed-out test never counts as a controlled interruption.
  const interrupt = async point => {
    assert.equal(interrupted, undefined);
    assert.equal(path.dirname(root), path.resolve('.local-data'));
    assert.match(path.basename(root), /^routing-/);
    const test = await read(path.join(root, 'offline-orders.json'));
    assert.match(test.id, /^S01-(recover|unknown)$/);
    assert.ok(
      (test.mode === 'start' && point === 'threeOrders') ||
        (test.id === 'S01-recover' && test.mode === 'restart' && point === 'published'),
    );
    assert.equal(app.process(), child);
    assert.equal(child.pid, pid);
    assert.equal(child.exitCode, null);
    const { pid: owner } = await descriptor(root, pid);
    const check = await app.evaluate(({ app }) => ({
      pid: process.pid,
      root: app.getPath('userData'),
      stages: globalThis.routing.exportClock,
      events: globalThis.routing.events,
    }));
    assert.equal(owner, pid);
    assert.equal(check.pid, pid);
    assert.equal(check.root, path.join(root, 'electron'));
    if (point === 'threeOrders') {
      assert.equal(check.events.filter(e => e.type === 'worker').length, 3);
      assert.equal(check.events.filter(e => e.type === 'workerFinished').length, 2);
    } else {
      assert.equal(check.events.filter(e => e.type === 'exportPublished').length, 1);
      assert.equal(check.events.filter(e => e.type === 'publicationReturned').length, 1);
      assert.equal(check.events.filter(e => e.type === 'exportPublishedReleased').length, 0);
    }
    for (const launch of check.stages.filter(s => s.stage === 'studioChild')) {
      for (const stage of ['studioChildExit', 'studioChildClose']) {
        assert.ok(
          check.stages.some(s => s.stage === stage && s.child === launch.child && s.code === 0 && s.signal === null),
        );
      }
    }
    const stopped = once(child, 'exit', { signal: AbortSignal.timeout(timeout) });
    assert.ok(child.kill('SIGKILL'));
    interrupted = { point, pid, owner, stages: check.stages, events: check.events };
    assert.deepEqual(await stopped, [null, 'SIGKILL']);
    interrupted.stoppedAt = Date.now();
    // The MCP transport can keep the interrupted SSE request open even
    // after its server has exited. Close this dead connection explicitly
    // after the OS reports the exit, before opening a new desktop.
    await client.close();
    return interrupted;
  };
  try {
    assert.equal(await app.evaluate(() => globalThis.routing.ready()), path.join(root, 'electron'));
    const { ppid, ...runtime } = await app.evaluate(({ app }) => ({
      pid: process.pid,
      ppid: process.ppid,
      platform: process.platform,
      arch: process.arch,
      version: process.versions.electron,
      packaged: app.isPackaged,
    }));
    pid = electronPid(child, { pid: runtime.pid, ppid });
    assert.deepEqual(runtime, {
      pid,
      platform: process.platform,
      arch: process.arch,
      version: (await read('package.json')).devDependencies.electron,
      packaged: false,
    });
    if (process.env.OPENKINO_TEST_EVIDENCE === '1')
      console.log(JSON.stringify({ runtime, launcherPid: child.pid, ppid }));
    const { url, token } = await descriptor(root, pid);
    const port = Number(new URL(url).port);
    assert.equal(await app.evaluate((_, port) => globalThis.routing.listens(port), port), true);
    if (process.env.OPENKINO_TEST_EVIDENCE === '1')
      console.log(JSON.stringify({ loopback: { pid, port, profile: path.basename(root) } }));
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { authorization: 'Bearer ' + token, 'x-openkino-elicitation': 'form' } },
      }),
    );
    const page = headless ? undefined : await app.firstWindow({ timeout });
    if (page) {
      await page.getByTestId('canvas').waitFor({ state: 'attached', timeout });
      // The canvas mounts before the panel's initial view query resolves.
      // Do not destroy or switch that window mid-query in the short host tests.
      // The initial focus request in initialize() runs after loadRenderer,
      // independently of the panel. Both must precede the test request.
      await Promise.all([until('prepare'), until('focus')]);
    }
    result = await test({
      app,
      page,
      raw,
      call,
      prompts,
      events,
      until,
      pid,
      interrupt,
      mainErrors: ipcErrors,
      port: new URL(url).port,
    });
    if (interrupted) {
      assert.deepEqual(ipcErrors, []);
      assert.equal(result.interrupted, interrupted);
      return result;
    }
    // Turn admission can rename the project. Drain the resulting desktop and
    // tab-list messages before destroying the frame that sent their IPC.
    await app.evaluate(() => globalThis.routing.flush());
    if (page)
      await page.evaluate(async () => {
        await window.studio.loadProject();
        await window.studio.listProjects();
      });
  } catch (e) {
    console.error('Failed profile', root, JSON.stringify(await events().catch(() => [])));
    throw e;
  } finally {
    // The child belongs to this launch. A timed-out teardown must fail
    // the case and must never leave an orphaned host or affect another PID.
    let forced = false;
    const deadline = setTimeout(() => {
      forced = true;
      console.error('Offline host teardown timed out', { pid: child.pid });
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    }, timeout);
    try {
      await client.close().catch(() => {});
      if (!interrupted) await app.evaluate(() => globalThis.routing.flush()).catch(() => {});
      const track =
        process.env.OPENKINO_TEST_EVIDENCE === '1' &&
        (await readFile(path.join(root, 'browser.log')).then(
          () => true,
          () => false,
        ));
      const stages = interrupted
        ? interrupted.stages
        : track
          ? await app.evaluate(() => globalThis.routing.exportClock).catch(() => undefined)
          : undefined;
      if (!interrupted) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      if (child.exitCode === null && !child.signalCode) await new Promise(resolve => child.once('exit', resolve));
      // cmd.exe waits for the app. Check that Electron has also exited
      // before reporting a clean shutdown or removing the profile.
      if (pid !== child.pid) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      if (process.env.OPENKINO_TEST_EVIDENCE === '1') {
        const exited = Date.now();
        console.log(JSON.stringify({ cleanup: { pid, code: child.exitCode, signal: child.signalCode, forced } }));
        if (track) {
          const browser = await readFile(path.join(root, 'browser-timing.jsonl'), 'utf8').catch(e => {
            if (e.code !== 'ENOENT') throw e;
            return '';
          });
          const drawing = browser
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(l => JSON.parse(l));
          console.log(JSON.stringify({ exportTiming: { pid, clientClock, stages, drawing, exited } }));
          assert.ok(stages?.length);
          if (['legacy', 'disconnected-cleanupHeld'].includes(result?.id)) checkRetirement(stages, drawing);
        }
      }
      assert.equal(forced, false, 'Watchdog terminated the isolated host');
      if (interrupted) {
        assert.equal(child.exitCode, null);
        assert.equal(child.signalCode, 'SIGKILL');
        interrupted.exit = { code: child.exitCode, signal: child.signalCode, forced };
      } else assert.equal(child.exitCode, 0, 'Offline host failed to exit cleanly');
    } finally {
      clearTimeout(deadline);
    }
  }
  // A stale UI CAS is returned by ipcMain.handle as a rejected invocation.
  // Require the exact errors observed by that renderer, with no extras.
  assert.deepEqual(ipcErrors, result?.dispatchConflicts ?? []);
  return result;
}

export { timeout, read, profile, body, ok, run, descriptor };

// Use the exact original model endpoint. No project, binding, or window argument
// is added to any call, including after navigation.
export async function model(app, chatId, transportFetch) {
  const { url, token } = await app.evaluate((_, id) => globalThis.routing.connection(id), chatId);
  guard.endpoint(new URL(url));
  assert.equal(new URL(url).hostname, '127.0.0.1');
  const client = new Client({ name: 'ScriptedModel', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      fetch: transportFetch,
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  );
  return {
    close: () => client.close(),
    raw: (name, args) => client.callTool({ name, arguments: args }, undefined, { timeout }),
  };
}
