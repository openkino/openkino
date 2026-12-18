// Runs in a hidden Electron main process in a new profile for each variant.
// Only the CLI session and the OS shell are replaced. Store, IPC hub, model
// guards, document commands, message assembly and receipts are the real ones.
const { app, ipcMain } = require('electron');
const { revoke, denied: readDenied } = require('./unreadable.cjs');
const fs = require('node:fs'),
  path = require('node:path'),
  { createHash, randomUUID } = require('node:crypto');
const hash = b => createHash('sha256').update(b).digest('hex');
const bytes = f => Buffer.from(f.data, 'base64');
module.exports = async ({ root, name, test, dump }) => {
  const api = require(path.join(root, name, 'agent.cjs'));
  const {
    ChatStore,
    AcpRuntime,
    createAgentChatService,
    AgentIpcHub,
    buildTurnContext,
    ProjectStore,
    createNode,
    defaultConfig,
    LOCAL_TEXT_MODELS,
  } = api;
  const dir = app.getPath('userData'),
    files = JSON.parse(fs.readFileSync(path.join(root, 'samples.json')));
  const { id, params: p, variant: v, refs } = test;
  if (v === 'en' && (p.status || id.startsWith('R09-'))) {
    for (const f of files.slice(0, 2)) f.name = 'Storyboard-with-a-long-file-name-0123456789-same-image.png';
  }
  const model = /^R(11|03)-/.test(id);
  const ids = refs.nodeIds,
    [a, b] = ids;
  const o = {
    events: [],
    wire: [],
    ipc: [],
    faults: [],
    writes: [],
    jobs: [],
    admission: [],
    guards: [],
    status: [],
    views: [],
    snapshots: [],
    hashes: files.map(f => f.hash),
    models: LOCAL_TEXT_MODELS,
    dev: api.MOCK_PROVIDER_ENABLED,
  };
  const stream = /^R0[67]-/.test(id) ? require('./phase-c-main.cjs')({ test, o }) : null;
  const save = () => dump('host.json', o);
  let store = new ProjectStore(dir),
    projectId = (await store.initialize('demo')).id;
  const primary = projectId;
  const node = (nid, x) => ({ ...createNode('text', x, 105), id: nid, title: refs.sameLabel, text: 'body-' + nid });
  const chosen = LOCAL_TEXT_MODELS.find(x => x.cli === v) ?? LOCAL_TEXT_MODELS.find(x => x.cli === 'codex');
  const mock = { ...defaultConfig('text'), provider: 'mock', model: 'Mock Text' };
  const fixture = await store.update(projectId, base => {
    const project = structuredClone(base);
    project.viewport = { x: 0, y: 0, zoom: 1 };
    project.nodes = [node(a, model ? -1000 : 125), node(b, model ? -1600 : 650)];
    if (v === 'nodeImage') {
      project.assets.private = {
        id: 'private',
        kind: 'image',
        name: 'private-fixture.png',
        path: 'private-fixture.png',
        source: 'import',
        width: 64,
        height: 64,
        createdAt: new Date().toISOString(),
        url: 'data:image/png;base64,' + files[0].data,
      };
      project.nodes[0] = { ...createNode('image', 125, 105), id: a, title: refs.sameLabel, assetId: 'private' };
    }
    if (model) {
      const target = node('target', 310);
      const initial = p.cli && !p.media.includes('图片') ? LOCAL_TEXT_MODELS.find(m => m.id !== chosen.id) : chosen;
      target.config = { ...defaultConfig('text'), provider: 'local_cli', model: initial.id };
      if (id.startsWith('R03-') && !/VALID|UNK|EMPTY/.test(id)) target.config = mock;
      if (id.includes('UNK')) target.config.model = 'local/retired/text';
      if (id.includes('EMPTY')) delete target.config;
      project.nodes.push(target);
      const text = p.media?.includes('文本') || p.media === '文字和图片' || !p.media;
      const image = p.media?.includes('图片') || (p.scenario && p.scenario !== 'STALE');
      if (text) project.edges.push({ id: 'ea', source: a, target: target.id, role: 'reference' });
      if (image) {
        const asset = {
          id: 'picture',
          url: 'data:image/png;base64,' + files[0].data,
          path: 'picture.png',
          kind: 'image',
          source: 'import',
          width: 64,
          height: 64,
          name: 'image.png',
          createdAt: new Date().toISOString(),
        };
        project.assets.picture = asset;
        project.nodes.push({
          ...createNode('image', -2100, 100),
          id: 'pic',
          assetId: 'picture',
          ...(v === 'custom' ? { title: '图片 1 · 我的标题' } : {}),
        });
        project.edges.push({ id: 'ep', source: 'pic', target: target.id, role: 'reference' });
      }
    }
    project.revision++;
    return project;
  });
  const original = structuredClone(fixture);
  const project = () => store.get(projectId);
  const second = (await store.create('demo')).id;
  let account = 'sample',
    denied = false,
    delayAccess = false,
    ready = id !== 'R03-ERR',
    hub,
    chats,
    service,
    web,
    emit = false,
    release,
    hold = false,
    selected;
  const scoped = () => ({ projectId, chatId: selected });
  let restoreRead;
  const actualHash = file => {
    if (!file || !fs.existsSync(file) || fs.realpathSync(file) !== file) return null;
    try {
      return hash(fs.readFileSync(file));
    } catch (error) {
      if (restoreRead && readDenied(error)) return null;
      throw error;
    }
  };
  const snap = async tag => {
    await store.flush();
    const pr = project(),
      chat = await chats.state(projectId, selected);
    const target = pr.nodes.find(n => n.id === 'target');
    const messages = chat.messages
      .filter(m => m.role === 'user')
      .map(m => ({
        ...m,
        attachments: m.attachments?.map(({ path: local, ...f }) => ({
          ...f,
          actual: actualHash(local),
        })),
      }));
    const root = path.join(dir, 'agent', 'projects', projectId, 'chats', selected, 'attachments');
    const attachmentFiles = fs.existsSync(root)
      ? fs.readdirSync(root).flatMap(n => {
          const sub = path.join(root, n);
          if (!fs.lstatSync(sub).isDirectory()) return [];
          return fs.readdirSync(sub).map(key => [n, key]);
        })
      : [];
    const record = {
      tag,
      attachmentFiles,
      at: Date.now(),
      projectId,
      chatId: selected,
      model: chat.model,
      revision: pr.revision,
      target,
      edges: pr.edges,
      messages,
      ...(stream ? { transcript: structuredClone(chat.messages) } : {}),
      requests: o.wire.length,
      actions: o.ipc.length,
      writes: o.writes.length,
    };
    o.snapshots.push(record);
    save();
    return record;
  };
  const start = () => {
    chats = new ChatStore(dir, (pid, cid, e) => {
      o.events.push({ at: Date.now(), pid, cid, type: e.type, role: e.message?.role, running: e.running });
      if (emit && pid === projectId && web && !web.isDestroyed()) {
        const event = hub.emit(cid, e);
        if (stream) stream.transmit(web, cid, event);
        else web.send('agent:event', cid, event);
      }
    });
    service = createAgentChatService({
      chats,
      project: key => store.get(key),
      account: () => account,
      signIn: stream?.signIn,
      accountId: () => account,
      canRead: (_, key) => !denied || key !== a,
      receiptDirectory: path.join(dir, 'receipts'),
      currentProjectId: () => projectId,
      turnContext: async (pid, references) => ({
        turnContext: buildTurnContext({ project: store.get(pid), selection: { nodeIds: [] }, references }),
      }),
      createRuntime: (pid, source, model) => {
        const rt = new AcpRuntime(chats, pid, model, 'codex');
        rt.childFailure = new Promise(() => {});
        rt.steerable = true;
        if (stream) {
          const start = rt.startTurn.bind(rt);
          rt.startTurn = (cid, text, ctx) => {
            stream.invocation(cid, text, ctx);
            return start(cid, text, ctx);
          };
          rt.ensureSession = (cid, ctx) => stream.session(rt, cid, ctx);
          return rt;
        }
        rt.ensureSession = async cid => {
          if (emit && v === 'beforeAdapter') denied = true;
          let stop;
          const record = (kind, blocks) => {
            const text = blocks[0].text;
            o.wire.push({
              at: Date.now(),
              pid,
              cid,
              kind,
              text,
              ids: [...text.matchAll(/canonical: (.*)/g)].map(m => JSON.parse(m[1]).metadata.nodeId),
              images: blocks.slice(1).map(x => [x.mimeType, hash(bytes(x))]),
            });
            save();
          };
          rt.session = {
            sessionId: 'offline',
            prompt: async blocks => {
              record('full', blocks);
              setImmediate(async () => {
                if (hold) await new Promise(r => (release = r));
                stop({ kind: 'stop' });
              });
            },
            nextUpdate: () => new Promise(r => (stop = r)),
          };
          rt.connection = {
            agent: {
              request: async (kind, q) => {
                record(kind, q.prompt);
                return { outcome: 'accepted' };
              },
            },
          };
        };
        rt.cancel = async () => {
          release?.();
          o.events.push({ type: 'cancel' });
        };
        return rt;
      },
    });
    hub = new AgentIpcHub(service.handlers);
  };
  start();
  const create = async pid => {
    const cid = (await chats.createChat(pid, 'codex-local', 'offline')).sessionId;
    await chats.setNativeSession(pid, cid, 'codex-local', 'offline');
    return cid;
  };
  const foreign = await create(second),
    other = await create(projectId),
    chatId = await create(projectId);
  selected = chatId;
  const doc = names => ({
    version: 1,
    parts: [
      { type: 'text', text: refs.sameLabel + ' original ' },
      ...names.flatMap((sourceNodeId, i) => [
        { type: 'reference', id: 't' + i, sourceNodeId, edgeId: sourceNodeId, label: refs.sameLabel },
        { type: 'text', text: ' end' + i + ' ' },
      ]),
    ],
  });
  const make = (names, images = []) => {
    const draft = doc(names);
    return {
      id: randomUUID(),
      draft,
      text: draft.parts
        .map(x => (x.type === 'text' ? x.text : x.label))
        .join('')
        .trim(),
      attachments: images,
      references: names.map(nodeId => ({ nodeId })),
    };
  };
  const request = (intent, extra = {}) => hub.invoke({ method: 'submission', ...scoped(), intent, ...extra });
  const submit = async draft => {
    const handle = await request('stage', { draft });
    return request('send', { handle });
  };
  const refsFor = () => {
    if (['MANY', 'DOUBLE'].includes(p.scenario)) return [a, b];
    if (p.scenario === 'REPEAT') return [a, a];
    if (p.scenario === 'SAME') return [b];
    if (['plain', 'edited'].includes(v)) return [];
    return [a];
  };
  const cfg = async (command, record = true, expected) => {
    api.safeUserCommand(command);
    if (expected?.projectId && expected.projectId !== projectId) throw Error('project');
    if (expected && api.verifyTextSelection) await api.verifyTextSelection(project(), command, status);
    const out = await store.dispatch(command, projectId, expected?.revision);
    if (record && command.type !== 'set_viewport') o.writes.push({ command, at: Date.now() });
    return out;
  };
  const corrupt = async status => {
    const msg = (await chats.state(primary, chatId)).messages.find(m => m.role === 'user' && m.attachments?.length);
    const file = msg.attachments[0].path;
    o.faults.push({ status, at: Date.now() });
    if (status === '截坏') fs.truncateSync(file, 12);
    if (status === '同路径替换') fs.writeFileSync(file, bytes(files[1]));
    if (status === '删除' || status === 'delete') fs.renameSync(file, file + '.missing');
    if (status === '撤权' || status === 'deny') {
      restoreRead = revoke(dir, file);
    }
    if (status === 'link') {
      fs.renameSync(file, file + '.original');
      fs.symlinkSync(file + '.original', file);
    }
    if (status === 'directory') {
      const source = path.dirname(file);
      fs.renameSync(source, source + '.original');
      fs.symlinkSync(source + '.original', source, 'dir');
    }
  };
  const legacy = async (n, imgs, refsList) => {
    const saved = await chats.saveAttachments(projectId, selected, imgs);
    await chats.appendMessage(projectId, selected, {
      id: 'old-' + n,
      createdAt: Date.now() + n,
      role: 'user',
      parts: [{ id: 'p' + n, type: 'text', text: 'old ' + refs.sameLabel }],
      references: refsList.map(nodeId => ({ nodeId })),
      attachments: saved.map(({ path, mimeType, name }) => ({ path, name, mimeType })),
    });
  };
  if (v === 'nodeLate') {
    selected = other;
    await legacy(0, [], [a]);
    selected = chatId;
  }
  if (stream) await stream.seed(chats, projectId, chatId, other);
  if (id === 'R02-LAZY') {
    for (let i = 0; i < p.count; i++) await legacy(i, [files[i % 2]], []);
  } else if (id === 'R08-LEGACY' || id === 'R08-TEXT' || id === 'R09-OLD') {
    await legacy(0, id === 'R09-OLD' ? files.slice(0, 2) : [], id === 'R08-TEXT' ? [] : [a, a, b]);
  } else if (id.startsWith('R08-') || id.startsWith('R09-') || p.status || p.kind) {
    const names = refsFor();
    if (!['compose', 'only'].includes(v))
      await submit(
        make(
          names,
          id.startsWith('R08-') || !names.length || ['approvedSteer', 'steer'].includes(v) ? [] : files.slice(0, 2),
        ),
      );
  }
  await snap('seed');
  if (p.status || ['link', 'directory'].includes(v) || ['MISS', 'REPAIR', 'REPLACE'].includes(p.scenario))
    await corrupt(p.status ?? (p.kind ? v : '删除'));
  if (v === 'denied') {
    await cfg({ type: 'patch_node', id: a, patch: { title: 'Restricted live title' } }, false);
    denied = true;
  } else if (['REF', 'REPAIR'].includes(p.scenario)) await cfg({ type: 'delete_nodes', ids: [a] }, false);
  if (p.scenario === 'RENAME') await cfg({ type: 'patch_node', id: a, patch: { title: 'renamed' } }, false);
  if (p.scenario === 'DEL') {
    await cfg({ type: 'delete_nodes', ids: [a] }, false);
    if (p.scenario === 'DEL') await cfg({ type: 'create_node', node: node(refs.replacementId, 125) }, false);
  }
  if (p.scenario === 'SCOPE') {
    if (v === 'project') {
      projectId = second;
      selected = foreign;
    } else if (v === 'chat') selected = other;
    else account = 'another';
  }
  test.projectId = projectId;
  const reload = async () => {
    await store.flush();
    store = new ProjectStore(dir);
    await store.initialize('demo');
    await store.select(projectId);
    start();
    return snap('reopened');
  };
  await reload();
  if (p.scenario === 'UNDO') await cfg({ type: 'delete_nodes', ids: [a] }, false);
  if (id === 'R09-QUEUE') {
    hold = true;
    const handle = await request('stage', {
      draft: make([a], v.toLowerCase().includes('steer') ? [] : files.slice(0, 2)),
    });
    void request('send', { handle }).catch(e => o.events.push({ error: e.message }));
    for (let i = 0; i < 120 && !release; i++) await new Promise(r => setTimeout(r, 20));
    if (!release) throw Error('No running session');
  }
  await snap('initial');
  const status = async cli => {
    o.status.push({ at: Date.now(), cli, ready });
    return { available: ready, detail: 'offline' };
  };
  const command = async (kind, ...args) => {
    if (kind === 'load') return project();
    if (kind === 'dispatch') return cfg(args[0], true, args[1]);
    if (kind === 'status') return status(args[0]);
    if (kind === 'generate') {
      const node = project().nodes.find(n => n.id === args[0]);
      const call = { at: Date.now(), model: node?.config?.model, ready };
      o.admission.push(call);
      try {
        api.assertMockProviderAvailable(node?.config?.provider);
        if (api.verifyTextGeneration) await api.verifyTextGeneration(project(), node, status);
        else if (name === 'head') throw Error('Missing admission');
        return await require('./record-text.cjs')({
          bundle: path.join(root, name, 'text-service.cjs'),
          store,
          dir,
          api,
          o,
          status,
          node,
          args,
        });
      } catch (e) {
        call.error = e.message;
        throw e;
      } finally {
        save();
      }
    }
    throw Error('Unknown offline command');
  };
  let lastReview, lastSend;
  const invoke = async req => {
    const rec = {
      at: Date.now(),
      method: req.method,
      intent: req.intent,
      request: req.draft?.id ?? req.handle?.id,
      chat: req.chatId,
      file: req.attachmentId,
      route: req.route,
      revision: req.revision ?? req.draft?.revision,
      digest: req.handle?.digest,
      origin: req.draft?.origin?.messageId,
      files: req.draft?.attachments?.map(f => [f.name, f.mimeType, hash(bytes(f))]),
      references: req.draft?.references?.map(r => r.nodeId),
      text: req.draft?.text,
    };
    o.ipc.push(rec);
    try {
      if (req.method === 'prepareChat') return;
      if (req.intent === 'restore' && v === 'late') await new Promise(r => setTimeout(r, 260));
      if (req.intent === 'review') lastReview = req;
      if (req.intent === 'send' || req.intent === 'confirm') lastSend = req;
      const result = await hub.invoke(req);
      if (req.intent === 'referenceAccess') {
        rec.denied = result?.denied;
        rec.version = result?.revision;
        if (delayAccess) {
          delayAccess = false;
          rec.delayed = true;
          await new Promise(r => setTimeout(r, 1500));
        }
        rec.completed = Date.now();
      }
      if (req.intent === 'confirm' && v === 'afterStage') denied = true;
      if (req.method === 'listChats') {
        const chat = result.find(c => c.sessionId === selected);
        rec.paths = chat.messages.some(m => m.attachments?.some(f => f.path));
        return stream || v === 'nodeLate' ? [chat, result.find(c => c.sessionId === other)] : [chat];
      }
      if (req.intent === 'review') {
        lastReview = { req, result };
        rec.digest = result?.handle.digest;
      }
      rec.receipt = result?.digest ?? (typeof result === 'string' ? result : result?.status);
      if (result?.data) rec.hash = hash(bytes(result));
      return result;
    } catch (e) {
      rec.error = e.message;
      throw e;
    }
  };
  const attempt = async fn => {
    try {
      return { ok: true, result: await fn() };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  };
  const guards = async () => {
    const target = project().nodes.find(n => n.id === 'target');
    o.guards.push(
      await attempt(() => api.safeUserCommand({ type: 'create_node', node: { ...target, config: mock } })),
      await attempt(() => api.safeUserCommand({ type: 'patch_node', id: target.id, patch: { config: mock } })),
      await attempt(() => command('generate', target.id)),
    );
  };
  return {
    o,
    queued: stream?.queued,
    running: flag => chats.publishRunning(projectId, chatId, flag),
    remove: id => chats.retractTurn(projectId, chatId, [id]),
    files,
    scoped,
    project,
    refsFor,
    make,
    doc,
    original,
    snap,
    corrupt,
    reload,
    guards,
    attempt,
    other,
    foreign,
    primary,
    chatId,
    second,
    setAccount: x => (account = x),
    setChat: x => (selected = x),
    switchProject: async away => {
      projectId = away ? second : primary;
      selected = away ? foreign : chatId;
      await store.select(projectId);
      await snap(away ? 'away' : 'back');
    },
    setReady: b => (ready = b),
    deny: () => (denied = true),
    allow: () => (denied = false),
    delayAccess: () => (delayAccess = true),
    release: () => {
      hold = false;
      release?.();
    },
    change: cmd => cfg(cmd, false),
    replay: () => invoke(lastSend),
    stale: async (mode, call = invoke) => {
      if (!lastReview?.result) return;
      const { req, result } = lastReview;
      const payload = {
        method: 'submission',
        intent: 'confirm',
        ...scoped(),
        handle: result.handle,
        token: result.token,
        revision: req.draft.revision,
        route: req.route,
      };
      if (mode === 'scope') payload.projectId = second;
      if (mode === 'revision') payload.revision++;
      if (mode === 'intent') payload.route = 'steer';
      if (mode === 'request') payload.handle = { ...result.handle, id: randomUUID() };
      if (mode === 'digest') payload.handle = { ...payload.handle, digest: 'bad' };
      if (mode === 'token') payload.token = randomUUID();
      if (mode === 'send') payload.intent = 'send';
      o.stale = await attempt(() => call(payload));
    },
    filePath: i => {
      const f = files[i],
        d = fs.mkdtempSync(path.join(dir, 'input-'));
      const file = path.join(d, f.name);
      fs.writeFileSync(file, bytes(f));
      return file;
    },
    attach: w => {
      web = w;
      emit = true;
      const listen =
        fn =>
        (e, ...args) => {
          if (e.sender !== web || e.senderFrame !== web.mainFrame) throw Error('Untrusted test window');
          return fn(...args);
        };
      ipcMain.handle('agent:invoke', listen(invoke));
      ipcMain.handle('sample:command', listen(command));
    },
    async close() {
      restoreRead?.();
      restoreRead = undefined;
      await snap('final');
      save();
    },
  };
};
