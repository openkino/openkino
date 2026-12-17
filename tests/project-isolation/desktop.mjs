// Build with OPENKINO_FAST_BUILD=1 pnpm build. Use only the offline entrypoint.
import { _electron } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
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

async function run(root, headless, test, legacy = false) {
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
      HOME: root,
      TMPDIR: root,
      USERPROFILE: root,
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
  app.process().stderr.on('data', chunk => {
    if (String(chunk).includes('Error occurred in handler')) ipcErrors.push(String(chunk).split('\n')[0]);
    if (/Error|failed to start|initialization failed/.test(String(chunk))) console.error(String(chunk).slice(0, 600));
  });
  const events = () => app.evaluate(() => globalThis.routing.events);
  const until = (type, key) => app.evaluate((_, { type, key }) => globalThis.routing.until(type, key), { type, key });
  const raw = (name, args) => client.callTool({ name, arguments: args }, undefined, { timeout });
  const call = async (name, args) => ok(await raw(name, args));
  const pid = app.process().pid;
  let result;
  try {
    assert.equal(await app.evaluate(() => globalThis.routing.ready()), path.join(root, 'electron'));
    const { url, token } = await descriptor(root, pid);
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
    result = await test({ app, page, raw, call, prompts, events, until, pid, port: new URL(url).port });
  } catch (e) {
    console.error('Failed profile', root, JSON.stringify(await events().catch(() => [])));
    throw e;
  } finally {
    await client.close().catch(() => {});
    await app.evaluate(() => globalThis.routing.flush()).catch(() => {});
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    if (app.process().exitCode === null && !app.process().signalCode)
      await new Promise(resolve => app.process().once('exit', resolve));
  }
  assert.deepEqual(ipcErrors, []);
  return result;
}

async function checkDesktop(spec, root, { app, page, raw, call, prompts, events, until, pid, port }) {
  assert.deepEqual(spec.phases, ['selectY', 'connectOrQuery', 'inspectNavigation']);
  const { variant } = spec.params;
  const current = () => page.evaluate(async () => (await window.studio.loadProject()).id);
  const setup = async label => {
    const projectId = await current();
    const clientId = randomUUID();
    await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
    const target = await call('target_project', { projectId, clientId, access: 'edit' });
    const { bindingId } = target;
    const view = await call('target_project', { projectId, clientId, access: 'read' });
    const operationId = randomUUID();
    await call('canvas_create_node', { bindingId, operationId, kind: 'text', title: 'probe', text: label + '0' });
    const turn = await call('agent_chat_send', {
      bindingId,
      source: 'cloud',
      clientRequestId: randomUUID(),
      text: variant,
    });
    await until('paused', turn.chatId);
    await page.evaluate(id => window.studio.setRemoteEditAllowed(id, false), projectId);
    return { projectId, clientId, bindingId, windowId: target.windowId, readId: view.bindingId, operationId, ...turn };
  };
  const X = await setup('A');
  await page.evaluate(() => window.studio.newProject('B'));
  const Y = await setup('B');
  const pair = [X, Y];
  const holders = () =>
    app.evaluate(
      (_, ids) => globalThis.routing.holders(ids),
      pair.map(p => p.projectId),
    );
  const role = id => (id === X.projectId ? 'X' : id === Y.projectId ? 'Y' : id);
  const snapshot = async p => read(path.join(root, 'projects', p.projectId + '.json'));
  const before = await Promise.all(pair.map(snapshot));
  for (const [i, p] of before.entries())
    assert.deepEqual(
      p.nodes.map(n => [n.title, n.text]),
      [['probe', i === 0 ? 'A0' : 'B0']],
    );
  // The foreground commit completes before the external observer is released.
  await call('canvas_update_node', {
    bindingId: Y.bindingId,
    nodeId: before[1].nodes[0].id,
    operationId: randomUUID(),
    patch: { text: 'B1' },
  });
  const saved = await Promise.all(pair.map(snapshot));
  assert.equal(saved[1].nodes[0].text, 'B1');
  assert.equal(await current(), Y.projectId);
  const initial = await events();
  const atGate = await holders();
  const windows = usage => usage.map(owners => owners.filter(owner => owner === 'window').length);
  assert.deepEqual(windows(atGate), [0, 1]);
  for (const e of initial.filter(e => e.type === 'commit')) assert.ok(e.holders.includes('writer'));
  assert.deepEqual(
    initial.filter(e => e.type === 'selection').map(e => role(e.projectId)),
    ['X', 'Y'],
  );
  assert.deepEqual(
    initial.filter(e => e.type === 'paused').map(e => [e.projectId, e.chatId]),
    pair.map(p => [p.projectId, p.chatId]),
  );
  assert.equal(initial.filter(e => e.type === 'commit').at(-1).projectId, Y.projectId);
  const observations = [];
  const pending = [];
  const release = async () => {
    for (const p of pair) {
      assert.equal(await app.evaluate((_, id) => globalThis.routing.running(id), p.chatId), true);
      await app.evaluate((_, id) => globalThis.routing.release(id), p.chatId);
      await until('released', p.chatId);
    }
  };
  let authorizedResult;
  const base = { projectId: X.projectId, access: 'read' };
  const requests = {
    omit: { ...base, bindingId: X.readId },
    none: { ...base, bindingId: X.readId, navigation: 'none' },
    mismatch: { ...base, windowId: Y.windowId, navigation: 'focus' },
    denied: { ...base, access: 'edit', clientId: randomUUID(), navigation: 'focus' },
    unknown: { projectId: randomUUID(), navigation: 'focus' },
    show: { ...base, navigation: 'show' },
    focus: { ...base, navigation: 'focus' },
  };
  if (Object.hasOwn(requests, variant)) {
    const response = await raw('target_project', requests[variant]);
    const data = body(response);
    authorizedResult = !response.isError;
    if (response.isError) {
      assert.equal(data.snapshot, undefined);
      assert.equal(data.bindingId, undefined);
      assert.equal(data.committed, false);
      if (variant === 'denied') {
        assert.equal(data.code, 'APPROVAL_DENIED');
        assert.equal(prompts.length, 1);
      }
      if (variant === 'mismatch' || variant === 'unknown') assert.equal(data.code, 'PROJECT_NOT_OPEN');
      observations.push({ code: data.code, committed: data.committed });
    } else {
      assert.equal(data.projectId, X.projectId);
      assert.equal(data.snapshot.id, X.projectId);
      assert.equal(data.snapshot.revision, saved[0].revision);
      assert.equal(data.access, 'read');
      if (variant === 'omit' || variant === 'none') {
        assert.equal(data.bindingId, X.readId);
        assert.equal(data.background, true);
      }
      observations.push({ projectId: data.projectId, access: data.access, revision: data.snapshot.revision });
    }
  } else {
    for (const p of pair) {
      const { projectId, chatId, operationId, readId } = p;
      const bindingId = readId;
      let data;
      switch (variant) {
        case 'status':
          data = await call('agent_chat_list', { bindingId });
          assert.ok(data.chats.some(c => c.chatId === chatId && c.running));
          assert.ok(data.chats.every(c => !pair.some(q => q !== p && c.chatId === q.chatId)));
          if (p === X)
            assert.deepEqual(Object.keys(data.chats.find(c => c.chatId === chatId)).sort(), ['chatId', 'running']);
          observations.push({
            projectId: data.projectId,
            chats: data.chats.map(c => ({ chatId: c.chatId, running: c.running })),
          });
          break;
        case 'pending':
          data = await call('agent_chat_pending_approvals', { bindingId, chatId });
          assert.equal(data.chatId, chatId);
          assert.equal(data.cards.length, 1);
          assert.equal(data.cards[0].kind, 'permission');
          assert.equal(data.cards[0].approvable, false);
          if (p === X) assert.deepEqual(Object.keys(data.cards[0]).sort(), ['approvable', 'id', 'kind', 'paid']);
          pending.push({ chatId, id: data.cards[0].id });
          observations.push({ projectId: data.projectId, chatId, id: data.cards[0].id, kind: data.cards[0].kind });
          break;
        case 'snapshot':
          data = await call('target_project', { bindingId, projectId, access: 'read', navigation: 'none' });
          assert.equal(data.snapshot.id, projectId);
          assert.equal(data.snapshot.revision, saved[p === X ? 0 : 1].revision);
          assert.equal(data.snapshot.nodeCount, 1);
          observations.push({ projectId: data.snapshot.id, revision: data.snapshot.revision });
          break;
        case 'receipts': {
          const own = await call('track_progress', { bindingId: p.bindingId, operationId });
          assert.equal(own.state, 'completed');
          const other = await call('track_progress', { bindingId, operationId });
          assert.equal(other.state, 'not_found');
          const foreign = await call('track_progress', {
            bindingId: p.bindingId,
            operationId: p === X ? Y.operationId : X.operationId,
          });
          assert.equal(foreign.state, 'not_found');
          if (p === X) assert.deepEqual(Object.keys(own).sort(), ['operationId', 'projectId', 'state']);
          observations.push({
            projectId: own.projectId,
            operationId: own.operationId,
            state: own.state,
            read: other.state,
            foreign: foreign.state,
          });
          break;
        }
        case 'wait':
          break;
        default:
          throw Error('No adapter for ' + variant);
      }
    }
    // Wait registration is a real IPC-hub subscription, not a timer.
    const waits = pair.map(p => call('agent_chat_wait', { bindingId: p.readId, chatId: p.chatId, timeoutSeconds: 30 }));
    if (variant === 'pending') {
      assert.notEqual(pending[0].id, pending[1].id);
      for (const [i, card] of pending.entries()) {
        const denied = await raw('agent_chat_respond_approval', {
          bindingId: pair[i].readId,
          chatId: card.chatId,
          approvalId: card.id,
          approved: true,
        });
        assert.equal(denied.isError, true);
        assert.equal(body(denied).code, i === 0 ? 'PROJECT_NOT_OPEN' : 'PERMISSION_DENIED');
      }
      const replies = await Promise.all(waits);
      for (const [i, r] of replies.entries()) {
        assert.equal(r.status, 'waiting_user');
        assert.equal(r.turnId, pair[i].turnId);
      }
      for (const card of pending) await app.evaluate((_, card) => globalThis.routing.refuse(card), card);
    } else {
      await Promise.all(pair.map(p => until('waitRegistered', p.chatId)));
      await release();
      const replies = await Promise.all(waits);
      for (const [i, r] of replies.entries()) {
        assert.equal(r.status, 'done');
        assert.equal(r.chatId, pair[i].chatId);
        assert.equal(r.turnId, pair[i].turnId);
        assert.equal(r.projectId, pair[i].projectId);
        if (variant === 'wait')
          observations.push({ projectId: r.projectId, chatId: r.chatId, turnId: r.turnId, status: r.status });
      }
    }
  }
  if (variant === 'none') {
    const denied = async (name, response, code) => {
      const result = await response;
      const failure = body(result);
      assert.equal(result.isError, true, name);
      if (code) assert.equal(failure.code, code, name);
      for (const field of ['bindingId', 'chats', 'snapshot', 'reply', 'cards', 'state', 'turnId', 'tasks', 'messages'])
        assert.equal(failure[field], undefined, name);
      observations.push({ denied: name, code: failure.code });
    };
    await denied(
      'clientId alone',
      raw('target_project', { projectId: X.projectId, clientId: X.clientId }),
      'PROJECT_NOT_OPEN',
    );
    await denied(
      'binding mismatch',
      raw('target_project', { projectId: Y.projectId, bindingId: X.readId }),
      'BINDING_REVOKED',
    );
    await denied(
      'read upgrade',
      raw('target_project', { ...base, bindingId: X.readId, access: 'edit', navigation: 'focus' }),
      'BINDING_REVOKED',
    );
    await denied(
      'dormant transcript',
      raw('agent_chat_read', { bindingId: X.readId, chatId: X.chatId }),
      'PROJECT_NOT_OPEN',
    );
    await denied(
      'dormant edit',
      raw('canvas_create_node', { bindingId: X.bindingId, operationId: randomUUID(), kind: 'text', title: 'blocked' }),
      'PROJECT_NOT_OPEN',
    );
    await denied(
      'dormant approval',
      raw('agent_chat_respond_approval', {
        bindingId: X.readId,
        chatId: X.chatId,
        approvalId: 'blocked',
        approved: true,
      }),
      'PROJECT_NOT_OPEN',
    );
    await denied(
      'read write',
      raw('canvas_create_node', { bindingId: Y.readId, operationId: randomUUID(), kind: 'text', title: 'blocked' }),
    );
    await denied(
      'read cancel',
      raw('agent_chat_cancel', { bindingId: Y.readId, chatId: Y.chatId }),
      'PERMISSION_DENIED',
    );
    for (const p of pair) {
      const bindingId = p.readId;
      const waiting = raw('agent_chat_wait', { bindingId, chatId: p.chatId, timeoutSeconds: 30 });
      await until('waitRegistered', p.chatId);
      await page.evaluate(id => window.studio.revokeExternalAgent(id), bindingId);
      await denied('revoked pending wait ' + role(p.projectId), waiting, 'BINDING_REVOKED');
      await denied(
        'revoked summary ' + role(p.projectId),
        raw('target_project', { bindingId, projectId: p.projectId }),
        'BINDING_REVOKED',
      );
      await denied('revoked chats ' + role(p.projectId), raw('agent_chat_list', { bindingId }), 'BINDING_REVOKED');
      await denied(
        'revoked receipt ' + role(p.projectId),
        raw('track_progress', { bindingId, operationId: p.operationId }),
        'BINDING_REVOKED',
      );
    }
    assert.equal(prompts.length, 0);
  }
  if (Object.hasOwn(requests, variant) || variant === 'pending') await release();
  await app.evaluate(() => globalThis.routing.flush());
  const foreground = role(await current());
  const all = await events(),
    during = all.slice(initial.length);
  const selected = during.filter(e => e.type === 'selection');
  const navigations = selected.length;
  const forcedFocus = during.filter(e => ['focus', 'moveTop', 'appFocus', 'nativeFocus'].includes(e.type)).length;
  const grantRefreshes = during.filter(e => ['reauthorize', 'grant'].includes(e.type)).length;
  const facts = Object.hasOwn(requests, variant)
    ? { authorizedResult, navigations, forcedFocus, foreground }
    : { responseTargets: observations.map(r => role(r.projectId)), navigations, forcedFocus, grantRefreshes };
  const after = await Promise.all(pair.map(snapshot));
  assert.deepEqual(
    after.map(p => p.nodes),
    saved.map(p => p.nodes),
  );
  if (variant === 'show') assert.equal(during.filter(e => e.type === 'showInactive').length, 1);
  if (variant === 'focus') assert.equal(during.filter(e => e.type === 'show').length, 1);
  assert.equal(all.filter(e => e.type === 'window').length, 1);
  assert.equal(all.filter(e => e.type === 'nativeFocus').length, 0);
  const explicit = ['show', 'focus'].includes(variant);
  const atEnd = await holders();
  assert.deepEqual(windows(atEnd), explicit ? [1, 0] : [0, 1]);
  if (!explicit) assert.equal(grantRefreshes, 0);
  else
    assert.deepEqual(
      during.filter(e => e.type === 'grant').map(e => [e.projectId, e.access]),
      [[X.projectId, 'read']],
    );
  if (!explicit)
    assert.equal(during.filter(e => ['show', 'showInactive', 'restore', 'appShow'].includes(e.type)).length, 0);
  assert.equal(foreground, explicit ? 'X' : 'Y');
  assert.deepEqual(
    {
      crossProjectAccess: during.filter(e => e.type === 'access' && e.target && e.projectId !== e.target).length,
      unauthorizedWrites: during.filter(e => e.type === 'commit').length,
      unrequestedNavigation: selected.filter(e => !explicit || e.projectId !== X.projectId).length,
      duplicateCharges: all.filter(e => e.type === 'createRequest').length,
    },
    design.globalExpect,
  );
  assert.deepEqual(facts, spec.expect);
  const probes = [before, saved, after].map(stage =>
    stage.map(p => ({ projectId: p.id, revision: p.revision, text: p.nodes[0].text })),
  );
  console.log(
    JSON.stringify({
      id: spec.id,
      pid,
      port,
      observations,
      facts,
      probes,
      atGate,
      atEnd,
      setupEnd: initial.length,
      all,
    }),
  );
}

await mkdir('.local-data', { recursive: true });
await access(path.resolve('release/node-runtime', process.platform === 'win32' ? 'node.exe' : 'node'));
const selected = process.argv.slice(2);
for (const id of selected)
  assert.ok(
    design.cases.some(
      c =>
        c.id === id &&
        (c.group === 'T07' || ['T08-headless', 'T08-restart', 'T08-oldServer', 'T08-oldClient'].includes(id)),
    ),
    'Unknown desktop case ' + id,
  );
for (const spec of design.cases.filter(c => c.group === 'T07' && (!selected.length || selected.includes(c.id)))) {
  const root = await profile();
  await run(root, false, ctx => checkDesktop(spec, root, ctx));
  await rm(root, { recursive: true, force: true });
}

if (!selected.length || selected.includes('T08-headless')) {
  const root = await profile();
  const desktop = await run(root, false, async ({ call, raw, events, pid, port }) => {
    const {
      windows: [{ projectId }],
    } = await call('list_projects', {});
    const start = (await events()).length;
    const result = await raw('target_project', { projectId, windowId: 0, access: 'edit', navigation: 'focus' });
    assert.equal(body(result).code, 'INVALID_INPUT');
    const all = await events();
    assert.ok(!all.some(e => e.type === 'grant' && e.access === 'edit'));
    assert.ok(
      !all.slice(start).some(e => ['window', 'selection', 'show', 'focus', 'access', 'commit'].includes(e.type)),
    );
    return { projectId, pid, port, windowZeroBypass: !result.isError, code: body(result).code, start, all };
  });
  await run(root, true, async ({ call, events, pid, port }) => {
    assert.notEqual(desktop.pid, pid);
    assert.deepEqual((await call('list_projects', {})).windows, []);
    const { bindingId, windowId } = await call('target_project', {
      projectId: desktop.projectId,
      access: 'read',
      clientId: randomUUID(),
    });
    assert.equal(windowId, 0);
    const data = await call('canvas_get_context', { bindingId, overview: true });
    const facts = { headlessRead: data.projectId === desktop.projectId, windowZeroBypass: desktop.windowZeroBypass };
    assert.deepEqual(facts, design.cases.find(c => c.id === 'T08-headless').expect);
    const all = await events();
    assert.ok(!all.some(e => ['window', 'selection', 'focus', 'commit', 'createRequest'].includes(e.type)));
    console.log(JSON.stringify({ id: 'T08-headless', desktop, pid, port, facts, all }));
  });
  await rm(root, { recursive: true, force: true });
}

if (!selected.length || selected.includes('T08-restart')) {
  const root = await profile();
  const previous = await run(root, false, async ({ call, page, events, pid, port }) => {
    const {
      windows: [{ projectId, windowId }],
    } = await call('list_projects', {});
    const { bindingId } = await call('target_project', { windowId, projectId, clientId: randomUUID() });
    assert.equal((await call('canvas_get_context', { bindingId, overview: true })).projectId, projectId);
    const other = await page.evaluate(() => window.studio.newProject('B'));
    const status = await page.evaluate(() => window.studio.externalAgentStatus());
    assert.equal(status.bindings.find(b => b.bindingId === bindingId)?.projectId, projectId);
    return { bindingId, projectId, otherId: other.id, pid, port, all: await events() };
  });
  await run(root, false, async ({ call, raw, page, events, pid, port }) => {
    assert.notEqual(previous.pid, pid);
    assert.equal((await call('list_projects', {})).windows[0].projectId, previous.otherId);
    await page.evaluate(id => window.studio.selectProject(id), previous.projectId);
    const start = (await events()).length;
    const replies = await Promise.all(
      [1, 2].map(() => raw('canvas_get_context', { bindingId: previous.bindingId, overview: true })),
    );
    for (const reply of replies) assert.equal(body(reply).code, 'BINDING_REVOKED');
    const status = await page.evaluate(() => window.studio.externalAgentStatus());
    const all = await events(),
      during = all.slice(start);
    const facts = {
      restores: during.filter(e => e.type === 'grant').length,
      oldIdActive: status.bindings.some(b => b.bindingId === previous.bindingId),
      implicitOpens: during.filter(e => e.type === 'selection' || e.type === 'window').length,
    };
    assert.deepEqual(facts, design.cases.find(c => c.id === 'T08-restart').expect);
    assert.ok(
      !during.some(e => ['commit', 'createRequest', 'focus', 'show', 'showInactive', 'access'].includes(e.type)),
    );
    console.log(
      JSON.stringify({
        id: 'T08-restart',
        previousPid: previous.pid,
        previousPort: previous.port,
        previous: previous.all,
        pid,
        port,
        facts,
        all,
      }),
    );
  });
  await rm(root, { recursive: true, force: true });
}

for (const id of ['T08-oldServer', 'T08-oldClient']) {
  if (!selected.includes(id)) continue;
  const { verifyLegacy } = await import('./legacy.mjs');
  const root = await profile();
  await verifyLegacy(
    root,
    run,
    design.cases.find(c => c.id === id),
  );
  await rm(root, { recursive: true, force: true });
}
