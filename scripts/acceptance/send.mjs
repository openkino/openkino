import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { spec } from './desktop.mjs';
const hash = b => createHash('sha256').update(b).digest('hex');
const require = createRequire(import.meta.url);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(check) {
  for (let n = 0; n < 300; n++) {
    if (check()) return;
    await wait(10);
  }
  throw Error('missing event');
}

export async function driveSend(root, name, item) {
  const {
    ChatStore,
    AcpRuntime,
    createAgentChatService,
    createProject,
    createNode,
    buildTurnContext,
    AgentIpcHub,
    AgentOutbox,
  } = require(join(root, name, 'agent.cjs'));
  const dir = mkdtempSync(join(tmpdir(), 'kino-agent-'));
  const {
    params: { scenario, step, fault },
  } = item;
  const { 引用: ref, 附件: files, 轮次: turn } = spec.fixtures;
  const [a, b] = ref.nodeIds,
    legacy = !AgentOutbox;
  const images = await Promise.all(
    files.colors.map(async (background, i) => ({
      name: files.sameNames[i],
      mimeType: 'image/png',
      data: (
        await sharp({ create: { width: files.sizePx[0], height: files.sizePx[1], channels: 3, background } })
          .png()
          .toBuffer()
      ).toString('base64'),
    })),
  );
  const o = {
    legacy,
    timeline: [],
    events: [],
    wire: [],
    errors: [],
    unhandled: [],
    history: [],
    hashes: images.map(f => hash(Buffer.from(f.data, 'base64'))),
  };
  const log = (event, detail) => o.timeline.push({ event, detail, at: Date.now() });
  const unhandled = e => o.unhandled.push(String(e));
  process.on('unhandledRejection', unhandled);
  const projects = ['first', 'second'].map(id => ({
    ...createProject('same'),
    id,
    nodes: [a, b, ref.replacementId].map(nodeId => ({
      ...createNode('text'),
      id: nodeId,
      title: ref.sameLabel,
      text: id + '-' + nodeId,
    })),
  }));
  let current = projects[0],
    account = 'local',
    denied = false,
    block = false,
    late = false;
  const stops = new Map(),
    runtimes = new Map();
  const mutate = () => {
    log('fault', fault);
    if (fault === '删除 A') current.nodes = current.nodes.filter(n => n.id !== a);
    else if (fault === '撤销 A 的读取权限') denied = true;
    else if (fault === '移走一个附件') {
      const file = readdirSync(dir, { recursive: true }).find(f => f.endsWith(files.sameNames[0]));
      if (file) renameSync(join(dir, file), join(dir, file + '.moved'));
      else log('no-staged-file');
    } else throw Error('Unknown fault');
  };

  function record(project, chatId, kind, blocks) {
    const prompt = blocks[0].text;
    const ids = [...prompt.matchAll(/canonical: (.*)/g)].map(m => JSON.parse(m[1]).metadata.nodeId);
    o.wire.push({
      at: Date.now(),
      project,
      chatId,
      kind,
      prompt,
      ids,
      images: blocks.slice(1).map(v => [v.mimeType, hash(Buffer.from(v.data, 'base64'))]),
    });
  }

  const start = () => {
    const chats = new ChatStore(dir, (p, c, e) => o.events.push([p, c, e.type, e.running, e.message?.role]));
    const service = createAgentChatService({
      chats,
      currentProjectId: () => current.id,
      account: () => account,
      project: id => projects.find(p => p.id === id),
      canRead: (_, id) => !(denied && id === a),
      receiptDirectory: join(dir, 'receipts'),
      turnContext: async (id, references) => ({
        turnContext: buildTurnContext({
          project: projects.find(p => p.id === id),
          selection: { nodeIds: [] },
          references,
        }),
      }),
      createRuntime: (id, source, model) => {
        const rt = new AcpRuntime(chats, id, model, 'codex');
        runtimes.set(id, rt);
        rt.childFailure = new Promise(() => {});
        rt.steerable = scenario !== 'PLAIN';
        rt.ensureSession = async chatId => {
          if (step === '组装请求后交给适配器前') mutate();
          let resolveUpdate;
          rt.session = {
            sessionId: 'fake',
            prompt: async blocks => {
              record(id, chatId, 'full', blocks);
              setImmediate(async () => {
                if (block && id === 'first') await new Promise(r => stops.set(id, r));
                resolveUpdate({ kind: 'stop' });
              });
              if (late) await new Promise(r => stops.set('ack', r));
            },
            nextUpdate: () => new Promise(r => (resolveUpdate = r)),
          };
          rt.connection = {
            agent: {
              request: async (method, params) => {
                record(id, chatId, method, params.prompt);
                return { outcome: 'accepted' };
              },
            },
          };
        };
        rt.cancel = async () => {
          log('cancel');
          stops.get(id)?.();
        };
        return rt;
      },
    });
    const hub = new AgentIpcHub(service.handlers);
    return {
      chats,
      invoke: async req => {
        log(req.method, req.intent);
        return hub.invoke(structuredClone(req));
      },
    };
  };
  const { chats, invoke } = start();
  const chatIds = await Promise.all(
    projects.map(async p => {
      const { sessionId } = await chats.createChat(p.id, 'codex-local', 'offline');
      await chats.setNativeSession(p.id, sessionId, 'codex-local', 'fake');
      return sessionId;
    }),
  );
  o.chatIds = chatIds;
  const draft = (ids, imgs = images, tag = 'test') => ({
    id: randomUUID(),
    text: tag + ' ' + ids.map(id => '@' + id).join(' '),
    references: ids.map(nodeId => ({ nodeId })),
    attachments: imgs,
    draft: {
      version: 1,
      parts: ids.flatMap((id, i) => [
        { type: 'text', text: i ? ' ' : tag + ' ' },
        { type: 'reference', id: 'part' + i, edgeId: id, sourceNodeId: id, label: '@' + id },
      ]),
    },
  });
  const make = (index, call = invoke) => {
    const chatId = chatIds[index],
      projectId = projects[index].id;
    if (legacy)
      return {
        async stage(d) {
          return d;
        },
        async deliver(d, intent) {
          return call({ chatId, method: intent, ...d });
        },
      };
    return new AgentOutbox(projectId, chatId, call);
  };
  const box = make(0);
  const attempt = async fn => {
    try {
      return await fn();
    } catch (e) {
      o.errors.push(String(e));
      return 'blocked';
    }
  };
  const recordDraft = d => {
    o.retained = {
      text: d.text,
      refs: d.references.map(r => r.nodeId),
      hashes: d.attachments.map(f => hash(Buffer.from(f.data, 'base64'))),
    };
  };
  try {
    if (step) {
      let d = draft([a, b]);
      if (step === '草稿提交前' && fault !== '移走一个附件') mutate();
      const staged = await attempt(() => box.stage(d));
      if (staged !== 'blocked') {
        if (step === '入队后出队前') {
          log('queued', staged.id);
          mutate();
        }
        if (step === '草稿提交前' && fault === '移走一个附件') mutate();
        o.status = await attempt(() => box.deliver(staged, 'send'));
      } else o.status = 'blocked';
      recordDraft(d);
    } else if (scenario === 'FULL') {
      const s = await box.stage(draft([a, a, b]));
      await box.deliver(s, 'send');
      if (!legacy) await box.deliver(s, 'send');
    } else if (['STEER', 'MEDIA', 'PLAIN'].includes(scenario)) {
      block = true;
      const original = await box.stage(draft([], [], 'original'));
      const active = box.deliver(original, 'send');
      await until(() => stops.has('first'));
      const extra = await box.stage(draft([b], scenario === 'MEDIA' ? images : []));
      o.status = await box.deliver(extra, 'steer');
      log('steerResult', o.status);
      o.during = o.wire.length;
      o.running = runtimes.get('first').turnActive;
      block = false;
      stops.get('first')();
      await active;
      if (o.status === 'queued' || o.status === false) await box.deliver(extra, 'send');
    } else if (scenario === 'CHANGE') {
      const d = draft([a, b]);
      const s = await box.stage(d);
      log('queued', s.id);
      current.nodes[0].text = 'revised';
      o.status = await attempt(() => box.deliver(s, 'send'));
      o.before = o.wire.length;
      if (o.status === 'blocked') {
        log('confirm', 'revised');
        await box.deliver(await box.stage({ ...d, id: randomUUID() }), 'send');
      }
    } else if (scenario === 'REPAIR') {
      current.nodes = current.nodes.filter(n => n.id !== a);
      o.status = await attempt(async () => box.deliver(await box.stage(draft([a])), 'send'));
      o.before = o.wire.length;
      log('confirm', ref.replacementId);
      await box.deliver(await box.stage(draft([ref.replacementId])), 'send');
    } else if (scenario === 'MULTI') {
      const first = await box.stage(draft([a], [images[0]], 'first'));
      current = projects[1];
      const other = make(1);
      const second = await other.stage(draft([b], [images[1]], 'second'));
      o.cross = await attempt(() => other.deliver(first, 'send'));
      const next = other.deliver(second, 'send');
      current = projects[0];
      await Promise.all([next, box.deliver(first, 'send')]);
    } else if (scenario === 'UNKNOWN') {
      const s = await box.stage(draft([b]));
      late = true;
      const running = box.deliver(s, 'send');
      await until(() => stops.has('ack'));
      await Promise.race([running, wait(turn.latencyMs[1])]);
      log('timeout');
      if (!legacy) {
        const reopened = make(0, start().invoke);
        o.pending = await reopened.status(s);
        o.replay = await attempt(() => reopened.deliver(s, 'send'));
      }
      late = false;
      stops.get('ack')();
      await running;
      if (!legacy) o.recovered = await make(0, start().invoke).status(s);
    } else throw Error('missing scenario');
    await wait(20);
    for (const [i, p] of projects.entries()) {
      const messages = (await new ChatStore(dir).state(p.id, chatIds[i])).messages;
      o.history.push(
        messages
          .filter(m => m.role === 'user')
          .map(m => ({
            text: m.parts[0].text,
            ids: m.references?.map(r => r.nodeId) ?? [],
            request: m.clientRequestId,
            documents: m.document,
            images: m.attachments?.map(f => f.digest),
          })),
      );
    }
    return o;
  } finally {
    process.off('unhandledRejection', unhandled);
    rmSync(dir, { recursive: true, force: true });
  }
}
