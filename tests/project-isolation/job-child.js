// A real application service host without Electron, credentials or live providers.
import { stopAtCheckpoint } from './fixture-process';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { promises as fs, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import sharp from 'sharp';
import { createNode, applyCommand } from '../../packages/shared/domain/domain';
import { defaultCanvasGrant } from '../../packages/shared/domain/canvas-agent';
import { CanvasAgentTools, canvasGenerationFingerprint } from '../../apps/desktop/main/agent/canvas-agent-tools';
import { ProjectTurn } from '../../apps/desktop/main/agent/project-turn';
import { HistoryService } from '../../apps/desktop/main/canvas/history';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { GenerationService } from '../../apps/desktop/main/generation/providers';
import { importClipboardPng } from '../../apps/desktop/main/media/media';
import { OpenkinoMediaClient } from '../../apps/desktop/main/generation/openkino-cloud-client';
import { offlineTransport, gatewayFetch } from './job-client';
import design from './pr5.json';

const [, , root, port, id, mode, extra] = process.argv;
assert.equal(root, process.env.HOME);
const {
  group,
  params: { variant, pause },
} = design.cases.find(row => row.id === id);
const initial = mode === 'start';
const turnContext = new AsyncLocalStorage();
const config = {
  provider: 'openkino',
  model: 'openkino/nano-banana-3',
  mode: '标准',
  ratio: '1:1',
  resolution: '1K',
  duration: 0,
  count: 1,
};
const read = async file => JSON.parse(await fs.readFile(join(root, file), 'utf8'));
const events = [];
const log = (type, data = {}) => events.push({ type, ...data });
const report = extra =>
  writeFileSync(join(root, mode + '.json'), JSON.stringify({ id, mode, pid: process.pid, events, ...extra }));
const stop = (point, data = {}) => {
  report({ point, ...data });
  stopAtCheckpoint();
};
const store = new ProjectStore(root);
const runFor = (project, action) => turnContext.run(project, action);
const signal = () => Promise.withResolvers();
const reached = signal(),
  resume = signal(),
  delivery = signal();
const timeout = () => AbortSignal.timeout(design.fixture.deadlineMs.integration);
const dropForEdit = ['J05-delete', 'J05-sameId', 'J05-sameName', 'T13-removed'].includes(id);
const production = extra?.startsWith('prod-');
const point = production
  ? extra.split('-')[1]
  : (pause ??
    { T10: 'before', T13: 'receive', J04: 'receive', J05: 'receive', J07: 'poll' }[group] ??
    (id === 'T12-stop' ? 'receive' : null));
const patch = (id, patch) => ({ type: 'patch_node', id, patch });
const op = 'operation-one';
const tasks = p =>
  p.tasks.map(t => ({
    id: t.id,
    remote: t.providerRequestId,
    status: t.status,
    phase: t.jobPhase,
    assets: t.resultAssetIds,
    conflict: t.writeConflict,
  }));
const view = p => ({
  project: p.id,
  revision: p.revision,
  tasks: tasks(p),
  output: p.nodes.find(n => n.id === 'probe')?.assetId,
  inputs: p.edges.length,
});
const image = async color =>
  sharp({ create: { width: 128, height: 128, channels: 3, background: color } })
    .png()
    .toBuffer();

async function seed(project, marker) {
  const source = await importClipboardPng(await image(marker === 'A0' ? 'red' : 'blue'), store.assetDirectory);
  const node = { ...createNode('image'), id: 'probe', title: 'probe', prompt: marker, config };
  const ref = { ...createNode('image'), id: 'ref', assetId: source.id };
  await store.updateDocument(project.id, p =>
    applyCommand(p, {
      type: 'batch',
      commands: [
        { type: 'add_asset', asset: source },
        { type: 'create_node', node: ref },
        { type: 'create_node', node },
        { type: 'connect', edge: { id: 'input', source: 'ref', target: 'probe', role: 'reference' } },
      ],
    }),
  );
  return project.id;
}

async function run() {
  const localFetch = globalThis.fetch;
  globalThis.fetch = (input, ...args) => {
    assert.ok(String(input).startsWith('http://127.0.0.1:' + port + '/'));
    return localFetch(input, ...args);
  };
  await store.initialize();
  if (initial) {
    const x = await seed(await store.create('A'), 'A0'),
      y = await seed(await store.create('B'), 'B0');
    await store.select(x);
    await fs.writeFile(join(root, 'ids.json'), JSON.stringify({ x, y }));
  }
  const { x, y } = await read('ids.json');
  const selection = { currentId: store.currentId };
  const registry = store.runtimes;
  const closeWindow = registry.attachWindow(selection);
  await registry.readWindow(selection);
  let writeAllowed = true;
  let account =
    mode === 'restart' && ['account', 'prod-claim-account', 'prod-sent-account', 'prod-sealed-account'].includes(extra)
      ? 'second'
      : 'first';
  let price = 2;
  const blocked = [];
  const background = [];
  const hasX = () => [...store.readOnlyProjects()].some(p => p.id === x);
  const at = async (name, abort, data = {}) => {
    log('checkpoint', { name, ...data });
    if (name === 'ready' && id === 'J05-race') {
      log('arrival', registry.inspect(x));
      delivery.resolve();
    }
    if (!initial) return false;
    if (id === 'J03-partial' && name === 'receive') stop(name, data);
    if (id === 'J02-lease' && name === 'before') stop('claimed');
    if (
      name === 'receive' &&
      (dropForEdit || id === 'T12-double' || extra === 'prod-broken') &&
      !events.some(e => e.type === 'disconnect')
    ) {
      log('disconnect', { name });
      throw new TypeError('Connection lost during download');
    }
    if (name !== point) return false;
    reached.resolve(name);
    await resume.promise;
    if (abort?.aborted) delivery.resolve();
    abort?.throwIfAborted();
    return true;
  };
  const service = new GenerationService(store, root, {
    openkinoSessionToken: () => 'offline-session-' + account + (extra === 'prod-known' && !initial ? '-renewed' : ''),
    accountId: () => account,
    openkinoClientFactory: token => {
      if (extra === 'prod-known') log('credential', { renewed: token.endsWith('-renewed'), account });
      const transport = production
        ? new OpenkinoMediaClient(token, {
            dnsLookup: async () => ['93.184.216.34'],
            fetchImpl: gatewayFetch(port, mode, at, log),
          })
        : offlineTransport(port, mode, at);
      if (extra === 'unsupported') {
        delete transport.lookup;
        delete transport.cancel;
      }
      log('capabilities', {
        production: transport instanceof OpenkinoMediaClient,
        lookup: !!transport.lookup,
        cancel: !!transport.cancel,
      });
      return transport;
    },
    canApplyAgentResult: (origin, limited) => {
      const valid = writeAllowed && [x, y].includes(origin.projectId) && origin.sessionId === 'author';
      log('writeGrant', { project: origin.projectId, session: origin.sessionId, limited, valid });
      return valid;
    },
    maxTransientPollErrors: 0,
    pollIntervalMs: 10,
    onBackgroundFailure: (_project, task, error) => background.push([task, error.message]),
  });
  const quote = async () => {
    log('quote', { price });
    return { credits: price };
  };
  const tools = new CanvasAgentTools({
    store,
    receiptRoot: join(root, 'receipts'),
    imageDefaults: () => config,
    quoteNonVideo: quote,
    quoteGeneration: quote,
    credentialVersion: () => service.paidCredentialVersion(),
    authorizeNonVideoGeneration: async confirm => assert.equal(await confirm(), true),
    generate: ({ project, nodeId, taskId, signal, validate, origin, paidCredentialVersion, paymentCheck }) => {
      log('generate', { project: project.id, taskId, origin });
      const refresh = paymentCheck.refresh.bind(paymentCheck);
      paymentCheck.refresh = async () => {
        await at('before', signal);
        await refresh();
      };
      return service.generateForRun({
        projectId: project.id,
        nodeId,
        taskId,
        baseline: project,
        canvasAgent: true,
        canvasAgentOrigin: origin,
        allowPaid: true,
        paidCredentialVersion,
        signal,
        validateProject: validate,
        paymentCheck,
      });
    },
    isTaskActive: taskId => service.isTaskActive(taskId),
    canReadTask: task => service.canReadTask(task),
    cancelTask: (task, project) => service.cancel(task, project),
    recoverTask: (task, project) => service.resume(task, project),
  });
  const bindings = [];

  async function bind(project, owner = 'author', access = 'edit') {
    const identity = { projectId: project, chatId: owner + '-chat', turnId: randomUUID() };
    const turn = new ProjectTurn(registry, identity, () => store.navigationToken);
    await turn.ready();
    log('issued', identity);
    const grant = defaultCanvasGrant(project, access);
    grant.generation.image = access === 'edit';
    const bound = tools.bind(
      {
        id: owner,
        title: owner,
        cwd: root,
        permissionMode: access === 'edit' ? 'acceptEdits' : 'plan',
        canvasContext: { projectId: project, selectedNodeIds: [], access, grant },
      },
      {
        approve: async request => {
          turn.assert(true);
          log('approved', { approvalId: request.id, owner });
          return { allow: true };
        },
      },
      turn.signal,
      undefined,
      write => turn.assert(write),
    );
    const call = (name, input) =>
      runFor(project, () =>
        turn.run(store, true, async () => {
          const reply = await bound.call(name, input);
          const data = reply.structuredContent ?? JSON.parse(reply.content[0].text);
          log('reply', {
            name,
            owner,
            ok: !reply.isError,
            task: data.taskId ?? data.task?.id ?? data.result?.task?.id,
            state: data.state,
            code: data.code,
          });
          return { ok: !reply.isError, data };
        }),
      );
    const args = {
      kind: 'image',
      operationId: op,
      nodeId: 'probe',
      expectedFingerprint: canvasGenerationFingerprint(store.get(project), 'probe'),
    };
    const close = () => {
      turn.revoke();
      bound.dispose();
    };
    bindings.push(close);
    return {
      turn,
      close,
      submit: (extra = {}) => call('canvas_generate_media', { ...args, ...extra }),
      query: () => call('track_progress', { operationId: op }),
      get: taskId => call('track_progress', { action: 'get', taskId }),
      list: () => call('track_progress', { action: 'list' }),
    };
  }

  const taskFor = project => store.get(project).tasks[0];
  const deliver = async (project = x) => {
    const task = taskFor(project);
    if (task && service.isTaskActive(task.id))
      await service.waitForTask(task.id, project).catch(e => blocked.push(e.message));
    await store.flush();
  };
  const recover = async (project = x) => {
    const task = taskFor(project);
    const requests = Array.from({ length: 2 }, () => runFor(project, () => service.resume(task.id, project)));
    const observed = await Promise.allSettled(requests);
    log('observers', {
      task: task.id,
      replies: observed.map(r => (r.status === 'fulfilled' ? r.value?.id : r.reason.message)),
    });
    await deliver(project);
  };
  const switchToY = async () => {
    log('requested', { project: y });
    await store.withSelection(selection, () => store.select(y));
    assert.equal((await registry.readWindow(selection)).id, y);
    log('selected', { project: selection.currentId });
  };
  const invalidate = () => {
    writeAllowed = false;
    log('revoked');
    service.revokeAgentResults('author', x);
  };
  const oldSelect = store.select.bind(store);
  store.select = async project => {
    log('select', { project });
    return oldSelect(project);
  };
  for (const method of ['get', 'snapshot', 'update', 'updateDocument', 'recordTaskProgress']) {
    const original = store[method].bind(store);
    store[method] = (project, ...rest) => {
      log('access', { method, project, scope: turnContext.getStore() });
      return original(project, ...rest);
    };
  }
  const live = new Set();
  const acquire = registry.acquire.bind(registry);
  registry.acquire = async (...args) => {
    const lease = await acquire(...args);
    if (args[1] === 'turn') log('turnLease', { project: args[0] });
    if (args[0] === x && !live.has(lease.runtime)) {
      live.add(lease.runtime);
      lease.onDispose(() => {
        live.delete(lease.runtime);
        log('disposed', { live: live.size });
      });
      log('runtime', { live: live.size });
    }
    return lease;
  };
  const originalInstances = new Map([x, y].map(project => [project, registry.instanceId(project)]));
  const published = new Map();
  store.subscribeCommitted(p => {
    const output = p.nodes.find(n => n.id === 'probe')?.assetId;
    if (output && published.get(p.id) !== output)
      log('binding', {
        project: p.id,
        output,
        original: originalInstances.get(p.id) === registry.instanceId(p.id),
        allowed: writeAllowed,
        scope: turnContext.getStore(),
      });
    published.set(p.id, output);
    log('commit', view(p));
    if (!initial || p.id !== x) return;
    const task = p.tasks[0];
    if ((group === 'J01' || extra === 'prod-claim-account') && task?.status === 'queued')
      stop('intent', { queued: view(p) });
    if (
      (id === 'T12-restart' || extra === 'account' || extra === 'prod-known' || extra === 'prod-sent-restart') &&
      task?.providerRequestId
    )
      stop('accepted', { handle: task.providerRequestId });
  });
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (
      initial &&
      group === 'J03' &&
      variant !== 'partial' &&
      dirname(to) === store.assetDirectory &&
      to.endsWith('.png')
    ) {
      const bytes = await fs.readFile(from);
      const sha = createHash('sha256').update(bytes).digest('hex');
      if (variant === 'verified') stop('verified', { sha });
      await rename(from, to);
      stop('registered', { sha });
    }
    return rename(from, to);
  };
  const persist = store.persistProject.bind(store);
  store.persistProject = (p, opts, counter) => {
    if (initial && id === 'J05-race' && p.id === x && p.nodes.find(n => n.id === 'probe')?.assetId) {
      return persist(
        p,
        {
          ...opts,
          beforePublish: () => {
            log('publishBarrier');
            invalidate();
            opts?.beforePublish?.();
          },
        },
        counter,
      );
    }
    return persist(p, opts, counter);
  };
  const progress = store.recordTaskProgress.bind(store);
  store.recordTaskProgress = async (project, task, change) => {
    await progress(project, task, change);
    if (production && change.jobPhase === 'submit_unknown' && !change.status) {
      const primary = await read('projects/' + project + '.json');
      const files = await fs.readdir(join(root, 'generation-requests'));
      const receipt = await read('generation-requests/' + files.find(f => f.endsWith('.json')));
      log('sealed', { task, phase: primary.tasks.find(t => t.id === task)?.jobPhase, persisted: Boolean(receipt.key) });
      await at('sealed');
    }
    if (change.providerRequestId && id === 'T10-accepted')
      await at('accepted', undefined, { remote: change.providerRequestId });
  };
  const update = store.updateDocument.bind(store);
  store.updateDocument = async (project, action) => {
    if (initial && point === 'commit' && turnContext.getStore() === x) await at('commit');
    return update(project, action);
  };
  const snapshots = () => [...store.readOnlyProjects()].filter(p => p.id === x || p.id === y).map(view);
  log('start', { selection: selection.currentId, projects: snapshots() });
  if (id === 'J06-boundary' && initial) {
    await fs.writeFile(
      join(root, 'pending.json'),
      JSON.stringify({ operationId: op, target: x, action: 'rename', expectedTitle: 'downstream' }),
    );
  }
  let replacement;
  try {
    if (!initial && group !== 'J01' && id !== 'J02-lease') {
      if (production && ['pause', 'resume', 'restart'].includes(extra.split('-')[2])) {
        assert.deepEqual(store.backgroundWrites, await read('background-writes.json'));
        log('policyRestart', store.backgroundWrites);
      }
      if (extra === 'reopen') log('reloaded', { writable: writeAllowed });
      if (extra === 'account') log('changedAccount');
      if (production && account === 'second') {
        const other = await bind(x);
        const task = taskFor(x);
        const receipt = await other.query();
        const get = await other.get(task.id);
        const list = await other.list();
        const submit = await other.submit();
        let claimed;
        try {
          await service.resume(task.id, x);
          claimed = true;
        } catch {
          claimed = false;
        }
        let backgroundRead;
        try {
          await tools.backgroundProgress('author', x, { taskId: task.id, action: 'get' }, new AbortController().signal);
          backgroundRead = true;
        } catch {
          backgroundRead = false;
        }
        const history = new HistoryService(store, undefined, t => service.canReadTask(t));
        const page = await history.query({ scope: 'all', projectId: x });
        log('foreign', {
          history: page.total,
          project: service.projectForAccount(store.get(x)).tasks.length,
          backgroundRead,
          receipt: receipt.ok && receipt.data.state !== 'not_found',
          get: get.ok,
          list: list.data.tasks?.length,
          submitted: submit.ok,
          claimed,
        });
      }
      if (group === 'J06') log('pendingStep', await read('pending.json'));
      if (group === 'T12' && ['offline', 'restart'].includes(variant)) await recover();
      await Promise.all([service.checkCloudRecovery(true), service.checkCloudRecovery(true)]);
      await deliver();

      await service.checkCloudRecovery(true, Date.now() + 120000);
      await deliver();
    } else {
      const owner = await bind(x, 'author', id === 'J01-invalid' && !initial ? 'read' : 'edit');
      const many = group === 'J02' && !['scope', 'twoUsers'].includes(variant) && !(initial && variant === 'lease');
      const count = many ? 20 : group === 'J01' && !initial ? 2 : 1;
      const batch = Array.from({ length: count }, () => owner.submit());
      let changed;
      const different = () => owner.submit({ expectedFingerprint: '0'.repeat(64) });
      if (many && variant === 'changed') changed = different();
      const answers = await Promise.all(batch);
      log('contenders', {
        count,
        answers: answers.map(a => ({ ok: a.ok, task: a.data.taskId ?? a.data.task?.id ?? a.data.result?.task?.id })),
      });
      if (id === 'J01-invalid' && !initial) {
        assert.ok(answers.every(a => !a.ok || a.data.replayed));
      } else
        assert.ok(
          answers.every(a => a.ok),
          JSON.stringify(answers[0]),
        );
      const task = taskFor(x);
      if (dropForEdit || id === 'T12-double') await deliver();
      if (point && initial && !dropForEdit && (!production || ['sealed', 'sent', 'poll'].includes(point))) {
        const gate = timeout();
        const hit = await Promise.race([
          reached.promise,
          new Promise((_, reject) => gate.addEventListener('abort', () => reject(Error('missed ' + point)))),
        ]);
        log('paused', { hit, task: task?.id });
      }
      let cleanup, retiring, competing, ending;
      if (production) {
        const action = extra.split('-')[2];
        if (action === 'kill') stop(point, { task: task.id });
        if (['pause', 'resume', 'restart'].includes(action)) {
          const set = async paused => {
            await store.setBackgroundWrites({ paused, revision: store.backgroundWrites.revision }, () => {});
            const saved = await read('background-writes.json');
            assert.deepEqual(saved, store.backgroundWrites);
            log('policy', saved);
          };
          await set(true);
          if (action === 'resume') await set(false);
        }
        if (action === 'revoke') {
          invalidate();
          owner.turn.restrictToRead();
        }
        if (action === 'account') {
          account = 'second';
          log('accountChanged');
        }
        if (action === 'price') price = 9;
        if (action === 'cancel') {
          ending = service.cancel(task.id, x);
          log('cancelRequested');
        }
      } else if (group === 'T10') {
        if (variant === 'cancel') {
          ending = service.cancel(task.id, x);
          log('cancelRequested');
        }
        await switchToY();
      }
      if (id === 'T12-stop') {
        owner.close();
        log('turnStopped');
        ending = recover();
      }
      if (group === 'T13') {
        const command = {
          locked: patch('probe', { locked: true }),
          changed: patch('ref', { title: 'changed' }),
          detached: { type: 'delete_edges', ids: ['input'] },
          removed: { type: 'delete_nodes', ids: ['probe'] },
        }[variant];
        if (variant === 'changed') {
          const asset = await importClipboardPng(await image('green'), store.assetDirectory);
          await store.updateDocument(x, p =>
            applyCommand(p, {
              type: 'batch',
              commands: [{ type: 'add_asset', asset }, patch('ref', { assetId: asset.id })],
            }),
          );
        } else await store.dispatch(command, x);
        log('manual', view(store.get(x)));
        await switchToY();
      }
      if (group === 'J04' || group === 'J05') {
        await switchToY();
        if (id === 'J05-revoke') {
          invalidate();
          if (extra === 'reopen') stop('revoked');
        }
        if (group === 'J04' || variant === 'race') {
          owner.close();
          log('turnEnded');
          await store.flush();
          if (variant === 'race') {
            const pin = await registry.acquire(x, 'query'),
              began = signal();
            cleanup = signal();
            pin.onDispose(() => {
              began.resolve();
              return cleanup.promise;
            });
            pin.release();
            retiring = registry.disposeIdle(x);
            await began.promise;
            log('disposing', registry.inspect(x));
            competing = registry.acquire(x, 'query');
          } else {
            await registry.disposeIdle(x);
            log('beforeReturn', registry.inspect(x));
          }
        }
        if (['delete', 'sameId', 'sameName'].includes(variant)) {
          await store.trashProject(x, () => {});
          log('deleted', { hasX: hasX() });
          if (variant === 'sameId') {
            await store.restoreProject(x);
            replacement = x;
          }
          if (variant === 'sameName') {
            replacement = await seed(await store.create('A'), 'A0');
            await switchToY();
          }
          if (replacement) log('replacement', view(store.get(replacement)));
          if (extra === 'reopen') stop('restored', { replacement: view(store.get(replacement)) });
        }
      }
      if (group === 'J07' && !production) {
        ending = service.cancel(task.id, x);
        log('cancelRequested');
      }
      resume.resolve();
      if (cleanup) {
        await delivery.promise;
        cleanup.resolve();
      }
      await retiring;
      if (competing) (await competing).release();
      await ending;
      if (hasX()) await deliver();
      if (group === 'J02') {
        if (variant === 'scope') {
          const other = await bind(y);
          assert.ok((await other.submit()).ok);
          await deliver(y);
          for (const [project, caller] of [
            [x, owner],
            [y, other],
          ]) {
            const receipt = await caller.query();
            log('ownReceipt', { project, task: receipt.data.taskId });
          }
        } else if (variant === 'twoUsers') {
          const other = await bind(x, 'observer', 'read');
          const result = await other.submit();
          const receipt = await other.query();
          log('unauthorized', { accepted: result.ok, receipt: receipt.data });
        } else if (many) {
          if (variant === 'replay') log('replay', { reply: (await owner.submit()).data });
          log('changed', { accepted: (await (changed ?? different())).ok });
        }
      }
      if (id === 'T13-removed' || id === 'T12-double') await recover();
      if (!production && (group === 'J07' || group === 'J05')) {
        for (let delivery = 0; delivery < 2; delivery++) {
          log('redelivery', { delivery });
          await service.checkCloudRecovery(true, Date.now() + 90000 * (delivery + 1));
          if (hasX()) {
            await recover();
            log('afterDelivery', view(store.get(x)));
          } else await service.resume(task.id, x).catch(error => log('deletedDenied', { error: error.message }));
        }
      }
      if (group === 'J04') {
        await registry.disposeIdle(x);
        log('afterIdle', registry.inspect(x));
      }
      if (id === 'J06-boundary') {
        const step = await read('pending.json');
        const downstream = () =>
          owner.turn.run(store, true, () => store.dispatch(patch('ref', { title: step.expectedTitle }), step.target));
        const saved = taskFor(x);
        assert.equal(saved.status, 'succeeded');
        stop('upstream', { task: saved.id, turn: owner.turn.identity, remaining: 'rename' });
        await downstream();
      }
      if (group === 'J05' && variant === 'race') {
        const receipt = await tools.backgroundProgress('author', x, { operationId: op }, new AbortController().signal);
        log('originalReceipt', receipt);
      }
    }
    if (production && !initial) {
      const task = taskFor(x);
      if (account === 'second' || ['submit_unknown', 'cancel_pending'].includes(task.jobPhase)) {
        const history = new HistoryService(store, undefined, t => service.canReadTask(t));
        const page = await history.query({ scope: 'current', projectId: x });
        let refused;
        try {
          await service.retryOne(task.id, x, service.paidCredentialVersion());
          refused = false;
        } catch (error) {
          refused = error.message;
        }
        log('retryGuard', { refused, cards: page.items.map(card => ({ retry: card.canRetry })) });
      }
    }
    await service.dispose();
    await store.flush();
    report({ selection: selection.currentId, projects: snapshots(), replacement, blocked, background });
  } finally {
    resume.resolve();
    fs.rename = rename;
    bindings.forEach(close => close());
    closeWindow();
    tools.disposeQueries();
    await service.dispose();
    await registry.close();
  }
}

const timer = setTimeout(() => {
  report({ error: 'child stalled' });
  process.exit(2);
}, 7000);
run()
  .finally(() => clearTimeout(timer))
  .catch(error => {
    report({ error: String(error.stack) });
    console.error(error);
    process.exitCode = 1;
  });
