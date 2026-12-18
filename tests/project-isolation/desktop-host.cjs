// Loaded only by the offline Electron test entrypoint. Exercise the production
// bundle, with a scripted model and native window effects intercepted at the OS boundary.
const { app, BrowserWindow, net } = require('electron');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const root = process.env.STUDIO_DATA_DIR;
assert.equal(path.dirname(root), path.resolve('.local-data'));
assert.match(path.basename(root), /^(routing|single-window)-/);
assert.equal(process.env.HOME, root);
app.setActivationPolicy?.('prohibited');
const events = [];
const browserRoot = path.join(root, 'browsers');
const rendering = fs.existsSync(browserRoot);
if (fs.existsSync(path.join(root, 'fixture.mp4'))) process.env.OPENKINO_MEDIA_BIN = '/opt/homebrew/bin';
if (rendering) {
  // Keep the product's Studio fork. Override only the path of its headless
  // browser, isolated by the test wrapper, and use the local media binaries.
  process.env.OPENKINO_MEDIA_BIN = '/opt/homebrew/bin';
  const processes = require('node:child_process');
  const launch = processes.spawn;
  processes.spawn = function (file, args, options) {
    if (args?.[0] === path.resolve('dist-electron/film-studio-process.mjs')) {
      assert.equal(options.env.HOME, root);
      assert.equal(options.env.OPENFILM_LIBRARY_URL, '');
      options.env.PLAYWRIGHT_BROWSERS_PATH = browserRoot;
      options.env.NODE_OPTIONS =
        '--require=' + JSON.stringify(path.resolve('tests/project-isolation/export-screen.cjs'));
    }
    const proc = launch.call(this, file, args, options);
    if (args?.[0] === path.resolve('dist-electron/film-studio-process.mjs')) {
      stamp('studioChild', { child: proc.pid });
      proc.once('exit', (code, signal) => stamp('studioChildExit', { child: proc.pid, code, signal }));
      proc.once('close', (code, signal) => stamp('studioChildClose', { child: proc.pid, code, signal }));
    }
    if (
      ['ffmpeg', 'ffprobe'].includes(path.basename(file)) &&
      args?.some(
        value =>
          typeof value === 'string' &&
          value.startsWith(path.join(root, 'export-builds') + path.sep) &&
          path.basename(value).startsWith('artifact.'),
      )
    ) {
      const details = { binary: path.basename(file), child: proc.pid };
      stamp('validationStarted', details);
      proc.once('close', (code, signal) => stamp('validationClosed', { ...details, code, signal }));
    }
    return proc;
  };
}
const { performance: clock } = require('node:perf_hooks');
const { loadavg } = require('node:os');
const exportClock = [];
const stamp = (stage, fields = {}) => {
  if (!rendering) return;
  exportClock.push({
    stage,
    at: Date.now(),
    elapsed: clock.now(),
    cpu: process.cpuUsage(),
    load: loadavg()[0],
    ...fields,
  });
};
const signal = new EventEmitter();
const log = (type, data = {}) => {
  if (rendering) {
    if (
      [
        'render',
        'publicationRequested',
        'validatedForImport',
        'publicationReturned',
        'studioExit',
        'requestDisconnected',
        'requestFinished',
      ].includes(type)
    )
      stamp(type, data);
    if (type === 'commit' && data.outputs?.length)
      stamp('projectCommit', { revision: data.revision, outputs: data.outputs });
  }
  events.push({ type, ...data });
  signal.emit('change');
};

function until(type, key) {
  const found = () => events.some(e => e.type === type && (key === undefined || e.chatId === key));
  if (found()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      signal.off('change', check);
    };
    const timer = setTimeout(() => {
      done();
      reject(Error('Missing ' + type + ' ' + key));
    }, 30000);
    const check = () => {
      if (found()) {
        done();
        resolve();
      }
    };
    signal.on('change', check);
  });
}

// Keep all windows off screen. Count app and BrowserWindow focus calls,
// including transient attempts, even if a later operation reverses them.
const electron = require('electron');
const sandboxed = Object.defineProperty(Object.create(electron), 'BrowserWindow', {
  value: new Proxy(BrowserWindow, {
    construct(target, [options]) {
      return new target({ ...options, show: false });
    },
  }),
});
const nativeRestore = BrowserWindow.prototype.restore;
const nativeInactive = BrowserWindow.prototype.showInactive;
for (const method of ['focus', 'moveTop', 'show', 'showInactive', 'restore'])
  BrowserWindow.prototype[method] = function () {
    log(method, { windowId: this.id });
  };
app.focus = () => log('appFocus');
app.show = () => log('appShow');
app.on('browser-window-focus', (_, win) => log('nativeFocus', { windowId: win.id }));
app.on('browser-window-created', (_, win) => log('window', { windowId: win.id }));
const fetchOffline = globalThis.fetch;
net.fetch = globalThis.fetch = (url, init) => {
  const { pathname } = new URL(url);
  if (rendering && pathname === '/api/auth/get-session' && fs.existsSync(path.join(root, 'alternate'))) {
    log('alternateAccount');
    return Promise.resolve(Response.json({ user: { id: 'local-other', email: 'other@example.invalid' } }));
  }
  if (rendering && pathname === '/api/auth/sign-out') {
    log('signedOut');
    return Promise.resolve(Response.json({}));
  }
  if (/\/generations$/.test(pathname)) log('createRequest');
  return fetchOffline(url, init);
};
const gates = new Map();
const modelConnections = new Map();
// Observe the native server itself. A failed fetch alone cannot distinguish
// a revoked bearer from a transient transport error.
const endpoints = new Map();
const { Server } = require('node:http');
const listenHttp = Server.prototype.listen;
Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    const address = this.address();
    if (address?.address !== '127.0.0.1') return;
    endpoints.set(address.port, this);
    this.once('close', () => endpoints.delete(address.port));
  });
  return listenHttp.apply(this, args);
};
const trace = new AsyncLocalStorage();
const mark = (method, projectId) => {
  const call = trace.getStore();
  if (call) log('access', { ...call, method, projectId });
};
const listen = EventEmitter.prototype.on;
EventEmitter.prototype.on = function (name, ...args) {
  const result = listen.call(this, name, ...args);
  if (gates.has(name) && trace.getStore()?.tool === 'agent_chat_wait') log('waitRegistered', { chatId: name });
  return result;
};
// The executable is unchanged. Append an observer in a private, disposable
// copy so neither test facilities nor model substitutions ship in the app.
const entry = path.resolve('dist-electron', randomUUID() + '.cjs');
const observer = `
globalThis.installRoutingObserver({OpenkinoMediaClient,PlatformService:typeof PlatformService==="undefined"?undefined:PlatformService,ProjectTurn:typeof ProjectTurn==="undefined"?undefined:ProjectTurn,GenerationService,ApprovalBridge,AcpRuntime, ProjectStore, ChatStore, CanvasAgentTools,
  fingerprint:(pid,id)=>generationFingerprint(store.get(pid),id),edits:()=>editNodes,studio:()=>filmHost,editor:()=>videoEditor, jobs:()=>jobs,store:()=>store, chats:()=>agentChatService, windows, externalGrants,
  setTextProbe: fn => { localTextStatus=fn },
  observeControl: wrap => { createDesktopControl=wrap(createDesktopControl) }});
`;
globalThis.installRoutingObserver = ({
  OpenkinoMediaClient,
  PlatformService,
  ProjectTurn,
  GenerationService,
  ApprovalBridge,
  AcpRuntime,
  ProjectStore,
  ChatStore,
  CanvasAgentTools,
  store,
  jobs,
  fingerprint,
  edits,
  studio,
  editor,
  chats,
  windows,
  externalGrants,
  setTextProbe,
  observeControl,
}) => {
  const holds = new Map();
  const hold = name => {
    assert.ok(!holds.has(name));
    let release;
    const wait = new Promise(resolve => {
      release = resolve;
    });
    holds.set(name, { wait, release });
  };
  const resume = name => {
    const gate = holds.get(name);
    assert.ok(gate, name);
    holds.delete(name);
    gate.release();
  };

  async function barrier(name) {
    const gate = holds.get(name);
    if (gate) {
      log(name);
      await gate.wait;
      log(name + 'Released');
    }
  }

  const ledger = {};
  // Switch between fixture identities through the normal offline session
  // loader, persistence and onAccountChanged hook. No desktop sign-in.
  let currentPlatform;
  if (PlatformService) {
    const load = PlatformService.prototype.load;
    PlatformService.prototype.load = function (...args) {
      currentPlatform = () => this;
      return load.apply(this, args);
    };
  }
  const buffered = new Map();
  const register = electron.ipcMain.handle.bind(electron.ipcMain);
  electron.ipcMain.handle = (name, handler) => {
    if (!name.startsWith('studio:activity:')) return register(name, handler);
    return register(name, async (event, ...args) => {
      if (!ledger.activity) return handler(event, ...args);
      if (name === 'studio:activity:policy') return handler(event, ...args);
      if (name === 'studio:activity:setPolicy') {
        const result = await handler(event, ...args);
        log('writePolicy', store().backgroundWrites);
        return result;
      }
      const [input] = args;
      if (input) log('activityAction', input);
      try {
        const result = await handler(event, ...args);
        if (input) log('activityActed', input);
        else {
          log('activityRead', { snapshot: result.projects, generation: result.generation });
          await barrier('reading');
        }
        return result;
      } catch (e) {
        log('activityRefused', {
          message: e.message,
          // Capture the same Node error heading Electron sends to stderr.
          kind: require('node:util').inspect(e).split(': ', 1)[0],
          action: input?.action,
        });
        throw e;
      }
    });
  };
  const permission = new Map();
  const decisions = new Map();
  // Isolate even the dock badge in this hidden test application.
  if (app.dock) {
    app.dock.setBadge = text => log('badge', { text });
    app.dock.bounce = () => {
      log('bounce');
      return -1;
    };
  }
  // The offline adapters live in this process, not on the host's PATH.
  // Model their availability at discovery so admission, job ownership,
  // persistence, input and result checks still run on the real service.
  if (process.env.OPENKINO_TEST_LEGACY !== '1') {
    setTextProbe(async cli => ({
      available: cli === 'codex' || cli === 'claude',
      detail: 'Offline project isolation fixture',
    }));
  }
  const fakeTextAdapter = model => ({
    cli: model === 'local/claude/text' ? 'claude' : 'codex',
    async run(request) {
      assert.equal(request.prompt, 'offline probe');
      request.beforeSubmit();
      log('computeStarted', { taskId: request.taskId });
      if (ledger.receivedText) {
        log('textAccepted', { taskId: request.taskId, requestId: 'synthetic-result' });
        await request.onIdentity('synthetic-result');
      }
      if (ledger.activity && !ledger.draining) {
        const name = 'task-' + request.taskId;
        hold(name);
        const stop = () => {
          if (holds.has(name)) resume(name);
        };
        request.signal?.addEventListener('abort', stop, { once: true });
        try {
          await barrier(name);
          request.signal?.throwIfAborted();
        } finally {
          request.signal?.removeEventListener('abort', stop);
        }
      } else await barrier('compute');
      return { text: 'job', requestId: 'synthetic-result' };
    },
  });
  GenerationService.prototype.localCliTextAdapter = fakeTextAdapter;

  // An independently running loopback provider, configured before the
  // production startup scan. No tokens or cookies leave the desktop.
  const ordersFile = path.join(root, 'offline-orders.json');
  const orders = fs.existsSync(ordersFile) ? JSON.parse(fs.readFileSync(ordersFile, 'utf8')) : undefined;
  if (orders) {
    assert.ok(['start', 'restart', 'audit'].includes(orders.mode));
    assert.match(orders.id, /^S01-(unknown|recover)$/);
    assert.ok(Number.isInteger(orders.port) && orders.port > 1024 && orders.port !== 5178 && orders.port < 65536);
    const { offlineTransport } = require('./job-client.js');
    const http = require('node:http');
    const local = (url, init) =>
      new Promise((resolve, reject) => {
        const target = new URL(url);
        assert.equal(target.origin, 'http://127.0.0.1:' + orders.port);
        assert.match(target.pathname, /^\/(upload|create|lookup|status|result|download)$/);
        assert.equal(init.method, 'POST');
        assert.equal(init.headers, undefined);
        const req = http.request(target, { method: 'POST', signal: init.signal, agent: false }, res => {
          const chunks = [];
          res.on('data', data => chunks.push(data));
          res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode })));
          res.on('error', reject);
        });
        req.on('error', reject);
        req.end(init.body);
      });
    net.isOnline = () => true;
    GenerationService.prototype.createOpenkinoClient = function (token) {
      assert.equal(token, 'offline-test-token');
      const adapter = offlineTransport(String(orders.port), orders.mode, async () => false, local);
      if (orders.id === 'S01-unknown') delete adapter.lookup;
      log('offlineTransport', { lookup: Boolean(adapter.lookup), mode: orders.mode });
      return adapter;
    };
    const scan = GenerationService.prototype.checkCloudRecovery;
    GenerationService.prototype.checkCloudRecovery = async function (...args) {
      log('startupScan', { online: args[0] });
      const result = await scan.apply(this, args);
      log('scanDone');
      return result;
    };
  }
  const resolveFetch = OpenkinoMediaClient.prototype.resolveFetch;
  OpenkinoMediaClient.prototype.resolveFetch = async function (...args) {
    const fetch = await resolveFetch.apply(this, args);
    await barrier('beforeFetch');
    return fetch;
  };
  const save = ChatStore.prototype.saveAttachments;
  ChatStore.prototype.saveAttachments = async function (...args) {
    await barrier('attachments');
    return save.apply(this, args);
  };
  const fakeGateway = net.fetch;
  net.fetch = globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(url);
    if (ledger.syntheticPort) {
      const response = require('./synthetic-fetch.cjs')(ledger.syntheticPort, url, init);
      if (response) return response;
    }
    if (new URL(url).origin === 'https://activity.invalid') {
      assert.equal(ledger.activity, true);
      const message = JSON.parse(init.body);
      const { event, status, projectId, chatId, turnId, instanceId, eventId, sequence, cards } = message;
      const ids = cards?.map(c => c.id) ?? [];
      log('webhook', { event, status, projectId, chatId, turnId, instanceId, eventId, sequence, ids });
      log('delivered-' + (ids[0] ?? turnId));
      return Response.json({ ok: true });
    }
    if (ledger.activity && ledger.otherAccount && pathname === '/api/auth/get-session') {
      log('otherAccount');
      return Response.json({ user: { id: 'local-other', email: 'other@example.invalid' } });
    }
    if (ledger.activity && ledger.success && String(url) === 'https://cdn.example.com/fixture.mp4') {
      const bytes = fs.readFileSync(path.join(root, 'fixture.mp4'));
      log('activityDownload', { bytes: bytes.length, digest: createHash('sha256').update(bytes).digest('hex') });
      return new Response(bytes, { headers: { 'content-type': 'video/mp4' } });
    }
    if (ledger.credits !== undefined) {
      if (pathname === '/v1/quotes') {
        const body = JSON.parse(init.body);
        assert.equal(body.model, 'happywan');
        const { credits } = ledger;
        log('quote', { credits, model: body.model, prompt: body.prompt });
        await barrier('quoting');
        return Response.json({
          credits,
          breakdown: {
            unit_credits: credits / 5,
            quantity: 5,
            input_seconds: 0,
            input_billing: 'input',
            reference_count: 0,
            reference_credits: 0,
            markup_bps: 10000,
            internal_units: credits * 10,
          },
        });
      }
      if (pathname.endsWith('/generations')) {
        const body = JSON.parse(init.body);
        const operation = new Headers(init.headers).get('Idempotency-Key');
        log('createRequest', { operation, model: body.model, prompt: body.prompt });
        assert.equal(body.prompt, 'probe video');
        assert.ok(operation);
        log('accepted', { operation, credits: ledger.credits });
        await barrier('sent');
        if (ledger.loseResponse) throw new TypeError('Synthetic lost response');
        return Response.json({ id: 'synthetic-job', status: 'queued' });
      }
      if (pathname.includes('synthetic-job')) {
        log('polled');
        if (ledger.activity && ledger.success) {
          log('completedRemote', { requestId: 'synthetic-job' });
          return Response.json({ status: 'completed', data: [{ url: 'https://cdn.example.com/fixture.mp4' }] });
        }
        return Response.json({ status: 'failed', error: 'Synthetic terminal status after acceptance' });
      }
    }
    return fakeGateway(url, init);
  };
  electron.dialog.showErrorBox = () => log('backgroundError');
  const worker = GenerationService.prototype.run;
  GenerationService.prototype.run = async function (...args) {
    log('worker', { projectId: args[0], taskId: args[1].id });
    await barrier('beforeWorker');
    try {
      return await worker.apply(this, args);
    } finally {
      log('workerFinished', { projectId: args[0] });
      if (orders || ledger.syntheticPort) log('completed-' + args[1].id);
    }
  };
  const card = ApprovalBridge.prototype.request;
  ApprovalBridge.prototype.request = function (chatId, kind, payload, ...rest) {
    if (ledger.missing && kind === 'payment') payload = { ...payload, totalCredits: undefined, unpricedCount: 1 };
    const result = card.call(this, chatId, kind, payload, ...rest);
    log('card', { chatId, kind });
    return result;
  };
  const append = ChatStore.prototype.appendMessage;
  ChatStore.prototype.appendMessage = async function (projectId, chatId, message) {
    const result = await append.apply(this, arguments);
    if (message.parts.some(p => p.type === 'approval')) log('cardSaved', { projectId, chatId });
    return result;
  };
  const appendRecord = ChatStore.prototype.appendRecord;
  ChatStore.prototype.appendRecord = async function (projectId, chatId, record) {
    if (ledger.activity && record.part?.state === 'approved') {
      await barrier('savingAnswer');
      if (ledger.failAnswer) throw Error('Offline transcript failure');
    }
    return appendRecord.apply(this, arguments);
  };
  const updatePart = ChatStore.prototype.updatePart;
  ChatStore.prototype.updatePart = async function (projectId, chatId, messageId, partId, patch) {
    const result = await updatePart.apply(this, arguments);
    if (['approved', 'denied', 'cancelled'].includes(patch.state))
      log('decision', { projectId, chatId, partId, state: patch.state });
    if (patch.state === 'cancelled') log('cancelSaved', { chatId });
    return result;
  };
  const bind = CanvasAgentTools.prototype.bind;
  CanvasAgentTools.prototype.bind = function (session, sink, signal, view, ...rest) {
    const wrapped =
      view &&
      (async (...args) => {
        if (args[1].action === 'focus' && trace.getStore()?.internal) await barrier('beforeView');
        return view(...args);
      });
    return bind.call(this, session, sink, signal, wrapped, ...rest);
  };
  const activeTurns = new Map();
  if (ProjectTurn) {
    const ready = ProjectTurn.prototype.ready;
    ProjectTurn.prototype.ready = async function () {
      await ready.call(this);
      const { projectId, chatId, turnId } = this.identity;
      activeTurns.set(chatId, this);
      log('issued', { projectId, chatId, turnId });
      this.signal.addEventListener(
        'abort',
        () => {
          log('revoked', { projectId, chatId, turnId });
          activeTurns.delete(chatId);
        },
        { once: true },
      );
    };
  }
  const originalDialog = electron.dialog.showMessageBox;
  electron.dialog.showMessageBox = async (win, options) => {
    if (ledger.syntheticPort && options.type === 'warning') {
      assert.equal(options.defaultId, 0);
      assert.equal(options.cancelId, 0);
      assert.match(options.detail, /9 credits/);
      assert.equal(win.isFocused(), false);
      log('syntheticConfirmation');
      return { response: 1 };
    }
    if (rendering && options.buttons?.[1] === 'Publish this export') {
      assert.ok(ledger.recovery);
      const { projectId, nodeId, exportId, base, digest, choices } = ledger.recovery;
      assert.equal(win.isFocused(), false);
      assert.equal(win.isVisible(), false);
      assert.equal(options.defaultId, 0);
      assert.equal(options.cancelId, 0);
      assert.deepEqual(options.detail.split('\n').slice(-5), [projectId, nodeId, exportId, base, 'SHA-256 ' + digest]);
      const choice = choices.shift();
      assert.ok(['close', 'decline', 'publish'].includes(choice));
      log('exportDecision', { projectId, nodeId, exportId, base, digest, choice });
      await barrier('confirmExport');
      return { response: choice === 'close' ? options.cancelId : choice === 'publish' ? 1 : 0 };
    }
    if (ledger.close && options.buttons?.[1] === 'Close project') {
      log('confirmed');
      return { response: 1 };
    }
    return originalDialog(win, options);
  };
  if (rendering) {
    const copy = fs.promises.copyFile;
    fs.promises.copyFile = async function (from, to, ...rest) {
      if (
        typeof to !== 'string' ||
        !to.startsWith(path.join(root, 'export-builds') + path.sep) ||
        !path.basename(to).startsWith('artifact.')
      )
        return copy.call(this, from, to, ...rest);
      stamp('registeringArtifact');
      await copy.call(this, from, to, ...rest);
      stamp('artifactCopied', { bytes: fs.statSync(to).size });
    };
  }
  const rename = fs.promises.rename;
  fs.promises.rename = async function (from, to) {
    if (ledger.failPolicy && to === path.join(root, 'background-writes.json')) {
      log('policyIO');
      throw Object.assign(Error('Synthetic policy I/O failure'), { code: 'EIO' });
    }
    await rename.call(this, from, to);
    if (typeof to !== 'string') return;
    if (rendering && path.dirname(to) === path.join(root, 'export-receipts') && to.endsWith('.json')) {
      const row = JSON.parse(fs.readFileSync(to, 'utf8'));
      stamp('receipt', { key: row.key, status: row.status, jobId: row.jobId, digest: row.artifact?.sha256 });
    }
    const context = trace.getStore();
    if (
      ledger.probes &&
      context?.tool === 'canvas_update_node' &&
      path.dirname(to) === path.join(root, 'canvas-agent-operations') &&
      to.endsWith('.json')
    ) {
      const row = JSON.parse(fs.readFileSync(to, 'utf8'));
      log('probeReceipt', { operationId: context.operationId, turnId: context.turnId, state: row.state });
    }
    if (
      rendering &&
      context?.tool === 'resume_export' &&
      to === path.join(root, 'projects', context.target + '.json.bak')
    )
      await barrier('beforeExportCommit');
    if (
      [path.join(root, 'timeline-pending'), path.join(root, 'timeline-receipts')].includes(path.dirname(to)) &&
      to.endsWith('.json')
    ) {
      const proof = JSON.parse(fs.readFileSync(to, 'utf8'));
      log('timelineReceipt', { rev: proof.rev, committed: proof.committed === true });
      if (!proof.committed) await barrier('timelineStaged');
    }
    if (to.endsWith('/film.html') && to.startsWith(root + '/films/'))
      log('timelineRename', { film: path.basename(path.dirname(to)) });
  };
  const enqueue = ProjectStore.prototype.enqueue;
  ProjectStore.prototype.enqueue = function (operation, ...args) {
    const [projectId] = args;
    const queued =
      projectId &&
      projectId === ledger.probeGate &&
      trace.getStore()?.tool === 'canvas_update_node' &&
      holds.has('probeQueued');
    const result = enqueue.call(
      this,
      queued
        ? async () => {
            const holders = this.runtimes.inspect(projectId).holders;
            log('queuedHolders', { projectId, holders });
            assert.ok(!holders.includes('writer') && this.writers.has(projectId));
            await barrier('probeQueued');
            return operation();
          }
        : operation,
      ...args,
    );
    if (trace.getStore()?.tool === 'canvas_update_node' && trace.getStore().internal) {
      log('queued');
      result.then(
        () => log('persisted'),
        () => log('rejected'),
      );
    }
    return result;
  };
  let recycling;
  const recreate = id => {
    const original = store().runtimes.instanceId(id);
    const deletion = store().trashProject(id, () => log('trashGuard'));
    const restoration = store().restoreProject(id);
    recycling = Promise.all([deletion, restoration]).then(() => {
      const changed = original !== store().runtimes.instanceId(id);
      log('recreated', { projectId: id, changed });
      return changed;
    });
    recycling.catch(() => {});
  };
  const dispatch = ProjectStore.prototype.dispatch;
  ProjectStore.prototype.dispatch = async function (...args) {
    if (trace.getStore()?.internal) await barrier('beforeDispatch');
    const stop =
      ledger.probeGate &&
      trace.getStore()?.target === ledger.probeGate &&
      trace.getStore()?.tool === 'canvas_update_node';
    if (stop) await barrier('probeBound');
    const result = await dispatch.apply(this, args);
    if (stop) await barrier('probeDurable');
    if (trace.getStore()?.internal) await barrier('beforeReply');
    return result;
  };
  let failPresentation = false;
  const createChat = ChatStore.prototype.createChat;
  ChatStore.prototype.createChat = async function (projectId, ...args) {
    if (trace.getStore()?.tool === 'agent_chat_send') await barrier('beforeStart');
    const chat = await createChat.call(this, projectId, ...args);
    log('created', { projectId, chatId: chat.sessionId });
    return chat;
  };
  AcpRuntime.prototype.steer = async function (text) {
    log('steer', { projectId: this.projectId, text });
    return true;
  };
  AcpRuntime.prototype.prepare = async function (chatId, context) {
    log('prepare', { chatId, endpoint: Boolean(context.mcpToken || context.mcpUrl) });
    await barrier('warming');
  };
  AcpRuntime.prototype.startTurn = async function (chatId, text, context) {
    const projectId = this.projectId;
    assert.ok(context.mcpUrl && context.mcpToken);
    let release;
    const paused = new Promise(resolve => {
      release = resolve;
    });
    gates.set(chatId, release);
    if (ledger.activity) permission.set(chatId, context.requestPermission);
    modelConnections.set(chatId, { url: context.mcpUrl, token: context.mcpToken });
    const approval =
      text === 'T09-form'
        ? context.requestElicitation({
            message: 'probe',
            requestedSchema: { type: 'object', properties: { probe: { type: 'string' } } },
          })
        : text === 'pending'
          ? context.requestPermission({ title: projectId, toolName: 'probe' })
          : undefined;
    log('paused', { projectId, chatId, holders: store().runtimes?.inspect(projectId).holders });
    await paused;
    if (approval) await approval;
    modelConnections.delete(chatId);
    gates.delete(chatId);
    permission.delete(chatId);
    log('released', { projectId, chatId });
  };
  const set = externalGrants.set;
  externalGrants.set = function (key, value) {
    log('grant', { projectId: value.projectId, access: value.access, internal: key.startsWith('internal-') });
    return set.call(this, key, value);
  };
  observeControl(create => options => {
    const control = create(options);
    const refresh = control.reauthorizeImplicit;
    control.reauthorizeImplicit = () => {
      log('reauthorize', { projectId: options.implicit?.projectId });
      return refresh();
    };
    const call = control.call;
    const targets = new Map();
    control.call = async (tool, args, ...rest) => {
      const exportRequest = rendering && tool === 'export_edit';
      const stop = () => log('requestDisconnected');
      if (exportRequest) {
        stamp('request', { named: !!args.editNodeId, numbered: !!args.operationId });
        if (exportClock.filter(e => e.stage === 'request').length === 2) log('secondExport');
        rest[0]?.addEventListener('abort', stop, { once: true });
      }
      const reply = await trace.run(
        {
          tool,
          target: options.implicit?.projectId ?? args.projectId ?? targets.get(args.bindingId),
          internal: !!options.implicit,
          ...(ledger.probes && options.implicit
            ? { turnId: options.implicit.clientId, operationId: args.operationId }
            : {}),
        },
        () => call(tool, args, ...rest),
      );
      if (exportRequest) {
        rest[0]?.removeEventListener('abort', stop);
        let answer = reply.structuredContent;
        if (!answer) {
          try {
            answer = JSON.parse(reply.content[0].text);
          } catch {
            answer = { code: 'UNSTRUCTURED_RESPONSE' };
          }
        }
        log('requestFinished', {
          error: !!reply.isError,
          code: answer.code,
          committed: answer.committed,
          exportId: answer.exportId,
        });
      }
      if (ledger.probes && options.implicit) {
        if (tool === 'canvas_read_nodes' && !reply.isError) {
          const payload = reply.structuredContent ?? JSON.parse(reply.content[0].text);
          const last = events.findLast(
            e => e.type === 'access' && e.tool === tool && e.turnId === options.implicit.clientId,
          );
          log('probeRead', {
            turnId: options.implicit.clientId,
            projectId: last?.projectId,
            value: payload.nodes[0].text,
          });
        }
        if (tool === 'canvas_update_node') {
          log('probeReply', {
            turnId: options.implicit.clientId,
            operationId: args.operationId,
            error: !!reply.isError,
          });
          if (options.implicit.projectId === ledger.probeGate) await barrier('probeAwaiting');
        }
      }
      if (tool === 'target_project' && !reply.isError)
        targets.set(reply.structuredContent.bindingId, reply.structuredContent.projectId);
      return reply;
    };
    return control;
  });
  for (const [cls, methods] of [
    [ProjectStore, ['get', 'snapshot']],
    [ChatStore, ['state', 'listChats']],
  ]) {
    for (const method of methods) {
      const original = cls.prototype[method];
      cls.prototype[method] = function (projectId, ...args) {
        if (method === 'state' && trace.getStore()?.tool === 'admission' && holds.has('admission'))
          return barrier('admission').then(() => original.call(this, projectId, ...args));
        const result = original.call(this, projectId, ...args);
        mark(method, projectId);
        return result;
      };
    }
  }
  const readProgress = CanvasAgentTools.prototype.backgroundProgress;
  CanvasAgentTools.prototype.backgroundProgress = function (session, projectId, ...rest) {
    mark('progress', projectId);
    return readProgress.call(this, session, projectId, ...rest);
  };
  const add = windows.set;
  windows.set = function (win, selection) {
    const send = win.webContents.send.bind(win.webContents);
    win.webContents.send = (channel, ...args) => {
      if (channel === 'studio:activity' && ledger.activity) {
        const [notice] = args;
        log('activitySignal', { notice });
        if (notice && ledger.pauseSignals) {
          log('activityBuffered', { notice });
          buffered.set(notice.eventId, () => {
            log('activityReplay', { notice });
            return send(channel, ...args);
          });
          return;
        }
        log('activityDelivery', { notice });
      }
      if (channel === 'agent:show-chat' && failPresentation) {
        failPresentation = false;
        log('presentationFailed', {
          projectId: args[0],
          chatId: args[1].sessionId,
          running: chats().isRunning(args[1].sessionId),
        });
        throw new Error('Synthetic chat presentation failure');
      }
      if (channel === 'studio:window-inactive') log('inactive');
      if (channel === 'studio:canvas-view') log('view', { projectId: args[1], action: args[2].action });
      return send(channel, ...args);
    };
    let current = selection.currentId;
    log('selection', { windowId: win.id, projectId: current });
    Object.defineProperty(selection, 'currentId', {
      get() {
        return current;
      },
      set(id) {
        if (current !== id) log('selection', { windowId: win.id, projectId: id });
        current = id;
      },
    });
    return add.call(this, win, selection);
  };
  for (const method of ['saveTextDraft', 'readTextDraft', 'discardTextDraft']) {
    const original = ProjectStore.prototype[method];
    if (!original) continue;
    ProjectStore.prototype[method] = async function (projectId, nodeId, ...args) {
      const result = await original.call(this, projectId, nodeId, ...args);
      if (ledger.watch && nodeId === 'probe')
        log(method, { projectId, nodeId, base: result?.base.text, text: result?.value.text });
      return result;
    };
  }
  const initialize = ProjectStore.prototype.initialize;
  ProjectStore.prototype.initialize = async function (...args) {
    const result = await initialize.apply(this, args);
    this.subscribeCommitted(p =>
      log('commit', {
        ...(ledger.probes ? trace.getStore() : {}),
        projectId: p.id,
        revision: p.revision,
        ...(rendering || orders ? { outputs: p.nodes.flatMap(n => n.editOutput?.exports ?? []) } : {}),
        ...(ledger.watch
          ? {
              probes: p.nodes.map(n => [n.id, n.text, n.textFormat]),
              tasks: p.tasks.map(t => [t.id, t.status, t.resultText, t.writeConflict]),
              ...(ledger.activity
                ? {
                    taskDigests: p.tasks.map(t => [t.id, createHash('sha256').update(JSON.stringify(t)).digest('hex')]),
                  }
                : {}),
            }
          : {}),
        holders: this.runtimes?.inspect(p.id).holders,
        content: createHash('sha256')
          .update(JSON.stringify([p.nodes, p.edges, p.assets, p.trash]))
          .digest('hex'),
        taskId: p.tasks[0]?.id,
        prompt: p.nodes.find(n => n.id === 'probe-video')?.prompt,
        empty: !p.nodes.length && !p.edges.length && !p.tasks.length && !Object.keys(p.assets).length,
      }),
    );
    return result;
  };
  globalThis.routing = {
    events,
    listens: port => endpoints.get(port)?.listening === true,
    fingerprint: ({ projectId, id }) => fingerprint(projectId, id),
    foreground: () => windows.values().next().value.currentId,
    exportClock,
    async startStudio() {
      assert.equal(process.env.OPENFILM_LIBRARY_URL, '');
      assert.ok(!fs.existsSync(path.resolve('release/film-browsers')));
      if (rendering) {
        const host = studio();
        const finish = host.finishExport.bind(host);
        const list = host.exports.bind(host);
        host.exports = async (...args) => {
          const jobs = await list(...args);
          for (const job of jobs) {
            stamp('queue', { jobId: job.id, status: job.status, phase: job.phase, progress: job.progress });
            if (job.status === 'running' && fs.existsSync(path.join(root, 'paused-render')))
              log('renderActive', { jobId: job.id });
            if (job.status === 'running' && job.phase === 'finishing' && fs.existsSync(path.join(root, 'paused-close')))
              log('cleanupHeld', { jobId: job.id });
          }
          return jobs;
        };
        host.finishExport = async (dir, jobId, ...args) => {
          const files = await finish(dir, jobId, ...args);
          stamp('renderCompleted', { jobId });
          return files;
        };
        const start = host.startExport.bind(host);
        host.startExport = async (dir, ...rest) => {
          stamp('submit');
          const job = await start(dir, ...rest);
          const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
          log('render', {
            jobId: job.id,
            rev: digest(path.join(dir, 'film.html')).slice(0, 16),
            ...(orders || ledger.syntheticPort
              ? {
                  sources: fs
                    .readdirSync(path.join(dir, 'assets'))
                    .filter(name => name.endsWith(orders ? '.png' : '.mp4'))
                    .map(name => digest(path.join(dir, 'assets', name))),
                }
              : { probe: digest(path.join(dir, 'assets', 'probe.png')) }),
            snapshot: !dir.startsWith(path.join(root, 'films') + path.sep),
          });
          await barrier('exportStarted');
          return job;
        };
        const service = edits();
        const recover = service.recoverExport.bind(service);
        service.recoverExport = (args, ...rest) =>
          trace.run({ tool: args.action, target: args.projectId, internal: false }, () => recover(args, ...rest));
        const publish = service.addExport.bind(service);
        service.addExport = async (projectId, nodeId, input, ...rest) => {
          log('publicationRequested', {
            projectId,
            nodeId,
            revision: input.revision,
            sha256: createHash('sha256').update(fs.readFileSync(input.file)).digest('hex'),
          });
          if (holds.has('exportBuilt')) {
            await barrier('exportBuilt');
            throw Error('Offline publication interrupted after the render');
          }
          await barrier('afterExportConfirmation');
          // A request can fail the live film check before importing any bytes.
          const receipt = await publish(
            projectId,
            nodeId,
            {
              ...input,
              beforeImport: async () => {
                await input.beforeImport();
                log('validatedForImport', { projectId, nodeId, revision: input.revision });
              },
            },
            ...rest,
          );
          log('publicationReturned', { projectId, nodeId, ...receipt });
          await barrier('exportPublished');
          return receipt;
        };
      }
      const { origin } = await studio().ensure();
      assert.equal(new URL(origin).hostname, '127.0.0.1');
      this.studioOrigin = origin;
      log('studioStart', { port: new URL(origin).port });
    },
    async studioField(action) {
      const [win] = windows.keys();
      const entry = editor().views.get(win);
      assert.ok(entry && entry.attached);
      assert.equal(win.isVisible(), false);
      assert.equal(win.isFocused(), false);
      const field = await entry.view.webContents.executeJavaScript(`(async()=>{
        const field=[...document.querySelectorAll('input[data-insp-field]')].find(el=>el.value==='1920'||el.value==='1440');
        if(!field)throw Error('No stage width field '+JSON.stringify([...document.querySelectorAll('input')].map(el=>[el.getAttribute('aria-label'),el.value])));
        if(${JSON.stringify(action)}==='type'){
          field.focus();
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'1440');
          field.dispatchEvent(new InputEvent('input',{bubbles:true,data:'1440',inputType:'insertText'}));
        }
        if(${JSON.stringify(action)}==='cancel')field.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        return {width:field.value,focused:document.activeElement===field};
      })()`);
      return { ...field, draft: editor().hasDraft(entry.editorId) };
    },
    async studioProbe() {
      await (
        await studio().ensure()
      ).browser;
    },
    async stopStudio(concurrent = false) {
      stamp('stoppingStudio');
      const stop = studio().stop();
      if (concurrent) {
        const again = studio().stop();
        assert.equal(again, stop);
        await assert.rejects(studio().ensure(), /Studio is stopping/);
        await again;
        await studio().stop();
        stamp('repeatStopped');
      }
      await stop;
      this.studioOrigin = undefined;
      log('studioExit');
    },
    async startText({ projectId, nodeId }) {
      assert.equal(jobs().localCliTextAdapter, fakeTextAdapter);
      const baseline = store().get(projectId);
      const node = baseline.nodes.find(n => n.id === nodeId);
      assert.ok(
        node.config.model === 'local/codex/text' || (ledger.activity && node.config.model === 'local/claude/text'),
      );
      assert.equal(node.config.provider, 'local_cli');
      assert.equal(node.text, '');
      const [win] = windows.keys();
      assert.equal(windows.get(win).currentId, projectId);
      return store().withSelection(windows.get(win), () => jobs().generate(nodeId, true));
    },
    finishText: ({ taskId, projectId }) => jobs().waitForTask(taskId, projectId),
    quote: projectId => jobs().quoteCanvasGeneration(projectId, 'probe-video', new AbortController().signal),
    cancel: chatId => chats().handlers.cancel(chatId),
    startEarly: chatId => {
      const [win] = windows.keys();
      return store().withSelection(windows.get(win), () =>
        trace.run({ tool: 'admission' }, () =>
          chats()
            .handlers.send(chatId, 'early')
            .then(
              () => log('endedEarly'),
              () => log('deniedEarly'),
            ),
        ),
      );
    },
    nativeWindow: async restore => {
      const [win] = windows.keys();
      assert.equal(win.isVisible(), false);
      assert.equal(win.isFocused(), false);
      win.setOpacity(0);
      win.setFocusable(false);
      assert.equal(win.getOpacity(), 0);
      assert.equal(win.isFocusable(), false);
      const token = () => store().withSelection(windows.get(win), () => store().navigationToken);
      const original = token();
      const record = step => {
        const state = {
          step,
          minimized: win.isMinimized(),
          visible: win.isVisible(),
          focused: win.isFocused(),
          focusable: win.isFocusable(),
          opacity: win.getOpacity(),
          sameGeneration: token() === original,
        };
        log('nativeWindow', state);
        assert.ok(!state.focused && !state.focusable && state.opacity === 0 && state.sameGeneration);
      };
      // AppKit needs an ordered window to restore. Keep this test window
      // transparent, non-focusable and click-through even while ordered.
      if (restore) {
        win.setIgnoreMouseEvents(true);
        nativeInactive.call(win);
        await win.webContents.executeJavaScript('document.visibilityState');
      }
      record('before');
      win.once('minimize', () => log('minimized'));
      win.minimize();
      record('minimizeCalled');
      if (!win.isMinimized()) await until('minimized');
      record('minimized');
      assert.equal(win.isMinimized(), true);
      if (restore) {
        // Wait for Cocoa to finish handling the minimize notification
        // before asking it to deminiaturize the same NSWindow.
        await win.webContents.executeJavaScript('document.visibilityState');
        win.once('restore', () => log('restored'));
        nativeRestore.call(win);
        record('restoreCalled');
        await win.webContents.executeJavaScript('document.visibilityState');
        record('afterRequest');
        if (win.isMinimized()) await until('restored');
        record('restored');
        assert.equal(win.isMinimized(), false);
      }
    },
    seedTask: async projectId => {
      const node = store().get(projectId).nodes[0];
      const now = new Date().toISOString();
      const task = {
        id: 'probe-task',
        nodeId: node.id,
        kind: 'text',
        config: node.config,
        prompt: 'private-Y',
        createdAt: now,
        updatedAt: now,
        status: 'running',
        progress: 20,
        referenceAssetIds: [],
        resultAssetIds: [],
      };
      await store().dispatch({ type: 'set_task', task }, projectId);
      await store().dispatch(
        { type: 'set_task', task: { ...task, status: 'succeeded', progress: 100, resultText: 'secret-Y' } },
        projectId,
      );
      return task.id;
    },
    stageQueue: id => {
      hold('queueBlocked');
      void store().enqueue(() => barrier('queueBlocked'));
      if (id) recreate(id);
    },
    recreate,
    restored: () => recycling,
    instance: id => store().jobInstance(id),
    restrict: ({ identity, access }) => chats().setTurnAccess(identity, access),
    expire: chatId => {
      const grant = activeTurns.get(chatId);
      const now = Date.now;
      try {
        assert.ok(grant);
        Date.now = () => grant.expiresAt;
        assert.throws(() => grant.assert(), /ended or lost access/);
      } finally {
        Date.now = now;
      }
    },
    configure: options => {
      Object.assign(ledger, options);
    },
    changePrompt: projectId =>
      store().dispatch(
        {
          type: 'set_node_prompt',
          nodeId: 'probe-video',
          prompt: 'changed',
          promptDocument: null,
          expected: { prompt: 'probe video', promptDocument: null },
        },
        projectId,
      ),
    hold,
    resume,
    present: async ({ projectId, chatId }) => {
      const [win] = windows.keys();
      const chat = (await store().withSelection(windows.get(win), () => chats().handlers.listChats())).find(
        c => c.sessionId === chatId,
      );
      assert.ok(chat);
      win.webContents.send('agent:show-chat', projectId, chat);
    },
    turnStatus: ({ projectId, chatId }) => chats().external.wait(projectId, chatId, 0),
    changeActivityAccount: async other => {
      const platform = currentPlatform?.();
      assert.ok(ledger.activity && platform);
      assert.equal(typeof other, 'boolean');
      ledger.otherAccount = other;
      const sessionFile = path.join(root, 'session.json');
      assert.equal(JSON.parse(fs.readFileSync(sessionFile, 'utf8')).access_token, 'offline-test-token');
      await platform.load(sessionFile);
      assert.equal(platform.userId, other ? 'local-other' : 'local-test');
      log('accountLoaded', { other });
    },
    deliver: ids => {
      for (const id of ids) {
        assert.ok(buffered.has(id));
        buffered.get(id)();
      }
    },
    requestProbe: ({ chatId, label }) => {
      const ask = permission.get(chatId);
      assert.ok(ask && !decisions.has(label));
      decisions.set(
        label,
        ask({ title: label, toolName: 'probe' }).then(
          value => ({ value }),
          error => ({ error: error.name }),
        ),
      );
    },
    probeAnswer: label => decisions.get(label),
    async settleActivity({ jobs: running, turns }) {
      ledger.draining = true;
      for (const name of ['reading', 'quoting', 'sent']) if (holds.has(name)) resume(name);
      if (ledger.otherAccount) await this.changeActivityAccount(false);
      for (const task of running) {
        const key = 'task-' + task.taskId;
        if (holds.has(key)) resume(key);
      }
      for (const task of running) await jobs().waitForTask(task.taskId, task.projectId);
      for (const chatId of turns) {
        if (!gates.has(chatId)) continue;
        await chats().handlers.cancel(chatId);
        gates.get(chatId)?.();
        await until('released', chatId);
      }
      await store().flush();
    },
    failPresentation: () => {
      failPresentation = true;
    },
    observeEndpoint(chatId) {
      const port = Number(new URL(modelConnections.get(chatId).url).port);
      const server = endpoints.get(port);
      assert.ok(server?.listening);
      server.once('close', () => log('endpointClosed', { chatId, port, listening: server.listening }));
      return port;
    },
    connection: id => modelConnections.get(id),
    // Scale only the runtime idle clock. The normal release schedules the
    // production timer and the observer fires after the real teardown.
    watchIdle: id => {
      const registry = store().runtimes;
      assert.ok(registry.inspect(id).holders.includes('turn'));
      const clock = { configured: registry.idleMs, scaled: 50 };
      const dispose = registry.disposeIdle;
      registry.idleMs = clock.scaled;
      registry.disposeIdle = async function (project) {
        await dispose.call(this, project);
        if (project === id) {
          registry.idleMs = clock.configured;
          registry.disposeIdle = dispose;
          log('idleReclaimed', { projectId: id, ...registry.inspect(project) });
        }
      };
      return clock;
    },
    scopes: ids => ({
      active: [...activeTurns.values()].map(t => ({ ...t.identity, window: t.windowAvailable(), access: t.access() })),
      writes: store().backgroundWrites,
      instances: ids.map(id => ({ projectId: id, ...store().runtimes.inspect(id), queued: store().writers.has(id) })),
    }),
    holders: ids => ids.map(id => store().runtimes.inspect(id).holders),
    until,
    running: id => chats().isRunning(id),
    release: id => {
      assert.ok(gates.has(id));
      gates.get(id)();
    },
    refuse: async ({ chatId, id }) => chats().handlers.resolveApproval(chatId, id, false),
    flush: () => store().flush(),
    async ready() {
      await app.whenReady();
      return app.getPath('userData');
    },
  };
};
const bundle =
  process.env.OPENKINO_TEST_LEGACY === '1' ? path.join(root, 'v1/main.cjs') : path.resolve('dist-electron/main.cjs');
fs.writeFileSync(entry, fs.readFileSync(bundle, 'utf8') + '\n' + observer, {
  flag: 'wx',
});
const Module = require('node:module');
const original = Module._load;
Module._load = function (id, parent, ...args) {
  return id === 'electron' && parent?.filename === entry ? sandboxed : original.call(this, id, parent, ...args);
};
try {
  require(entry);
} finally {
  Module._load = original;
  fs.unlinkSync(entry);
}
