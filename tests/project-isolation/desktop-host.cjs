// Loaded only by the offline Electron test entrypoint. Exercise the production
// bundle, with a scripted model and native window effects intercepted at the OS boundary.
const { app, BrowserWindow, net } = require('electron');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const root = process.env.STUDIO_DATA_DIR;
assert.equal(path.dirname(root), path.resolve('.local-data'));
assert.match(path.basename(root), /^(routing|single-window)-/);
assert.equal(process.env.HOME, root);
app.setActivationPolicy?.('prohibited');
const events = [];
const signal = new EventEmitter();
const log = (type, data = {}) => {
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
  if (/\/generations$/.test(pathname)) log('createRequest');
  return fetchOffline(url, init);
};
const gates = new Map();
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
globalThis.installRoutingObserver({AcpRuntime, ProjectStore, ChatStore, CanvasAgentTools,
  store:()=>store, chats:()=>agentChatService, windows, externalGrants,
  observeControl: wrap => { createDesktopControl=wrap(createDesktopControl) }});
`;
globalThis.installRoutingObserver = ({
  AcpRuntime,
  ProjectStore,
  ChatStore,
  CanvasAgentTools,
  store,
  chats,
  windows,
  externalGrants,
  observeControl,
}) => {
  AcpRuntime.prototype.prepare = async function (chatId) {
    log('prepare', { chatId });
  };
  AcpRuntime.prototype.startTurn = async function (chatId, text, context) {
    const projectId = this.projectId;
    assert.ok(context.mcpUrl && context.mcpToken);
    let release;
    const paused = new Promise(resolve => {
      release = resolve;
    });
    gates.set(chatId, release);
    const approval =
      text === 'pending' ? context.requestPermission({ title: projectId, toolName: 'probe' }) : undefined;
    log('paused', { projectId, chatId });
    await paused;
    if (approval) await approval;
    gates.delete(chatId);
    log('released', { projectId, chatId });
  };
  const set = externalGrants.set;
  externalGrants.set = function (key, value) {
    log('grant', { projectId: value.projectId, access: value.access });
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
      const reply = await trace.run({ tool, target: args.projectId ?? targets.get(args.bindingId) }, () =>
        call(tool, args, ...rest),
      );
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
  const initialize = ProjectStore.prototype.initialize;
  ProjectStore.prototype.initialize = async function (...args) {
    const result = await initialize.apply(this, args);
    this.subscribeCommitted(p =>
      log('commit', { projectId: p.id, revision: p.revision, holders: this.runtimes?.inspect(p.id).holders }),
    );
    return result;
  };
  globalThis.routing = {
    events,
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
