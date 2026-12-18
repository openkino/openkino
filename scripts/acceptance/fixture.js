/* global mock */
import { createNode, createProject } from './packages/shared/domain/domain';
import { openkinoCatalog } from './packages/shared/models/openkino-catalog';
const p = createProject('离线项目 | Demo');
p.id = 'sample';
p.viewport = { x: 0, y: 0, zoom: 0.1 };
let seq = 0;
const args = new URLSearchParams(location.search);

const { params, fixture: f, locale, id, exportCard } = JSON.parse(args.get('test'));
const batchB = !!window.bench;
const box = JSON.parse(args.get('test')).board;
const composerCase = id.startsWith('R10') || !!box;
const videoCase = id.startsWith('R05');
const n = batchB || videoCase || composerCase ? 0 : 22;
if (!batchB && !videoCase && !composerCase) {
  const [x, y] = f.cameraAt100,
    [u, v] = f.pivotCssPx;
  const z = params.route === '直开' ? params.zoom : 1;
  p.viewport = { x: u + (x - u) * z, y: v + (y - v) * z, zoom: z };
}
const response =
  '这是一段已经完成的中文回复，包含下列内容。\n\n- 第一组测试文本与链接\n- 第二组测试文本与链接\n\n' +
  '仅用于验证绘制和布局的示例 Demo。'.repeat(5);
const time = Date.now() - 300000;
const build = (i, text) => ({
  id: 'msg' + i,
  role: i % 2 ? 'assistant' : 'user',
  createdAt: time + i * 10000,
  parts: [
    ...(i % 2
      ? [
          {
            type: 'tool',
            name: 'read',
            input: {},
            id: 't' + i,
            status: 'done',
            startedAt: time + i * 10000,
            endedAt: time + i * 10000 + 5400,
          },
        ]
      : []),
    { type: 'text', id: 'txt' + i, text: text ?? (i % 2 ? response : '请展示离线测试画布的内容，核对以下样例。') },
  ],
});
const chat = {
  sessionId: 'demo',
  source: 'codex-local',
  model: 'gpt-6.3-astra',
  title: '离线测试 | 右侧面板的显示和输入',
  running: true,
  activeTurn: { turnId: 'sample-turn', clientRequestId: 'sample-request' },
  messages: [
    ...Array.from({ length: batchB || videoCase || composerCase ? 12 : f.messageCount - 2 }, (_, i) => build(i)),
    { ...build(12, '继续处理画布。'), turnId: 'sample-turn', clientRequestId: 'sample-request' },
    {
      id: 'live',
      turnId: 'sample-turn',
      clientRequestId: 'sample-request',
      role: 'assistant',
      createdAt: Date.now(),
      parts: [{ id: 'tool', type: 'tool', name: 'read', input: {}, status: 'running', startedAt: Date.now() }],
    },
  ],
};
const picture = i =>
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="hsl(' +
      i * 11 +
      ' 40% 30%)"/><circle cx="380" cy="228" r="180" fill="orange"/><text x="420" y="300" font-size="120" fill="white">Demo ' +
      i +
      '</text></svg>',
  );
if (n > 0) {
  p.nodes.push({ ...createNode('group', -74000, -44000), width: 78600, height: 90000, title: 'Group' });
  for (let i = 0; i < n; i++) {
    const kind = i === 1 || i === 7 ? 'text' : i === 20 ? 'html' : 'image';
    const node = createNode(kind, 5300 + (i % 5) * 840, 1340 + Math.floor(i / 5) * 740);
    node.width = 740;
    node.height = kind === 'image' ? 416 : 570;
    if (kind === 'text') node.text = response.repeat(5);
    if (kind === 'html') Object.assign(node, { x: 4000, y: 2800, html: { source: '<p>offline</p>' } });
    if (kind === 'image') {
      let id = 'asset' + i;
      node.assetId = id;
      p.assets[id] = { id, name: id, kind: 'image', width: 960, height: 540, url: picture(i), path: id };
    }
    p.nodes.push(node);
    if (i > 0) p.edges.push({ id: 'edge' + i, source: p.nodes[i].id, target: node.id, role: 'reference' });
  }
}
chat.messages[8].parts[0].text = '请继续';
chat.messages[7].parts[1].text = '第一行示例\n' + response.split('\n\n').at(-1);
chat.messages[11].parts[1].text = response + '\n画面内的下一行文字。';
if (!batchB && !videoCase && !composerCase) {
  for (let i = 0; i < 4; i++) {
    let extra = createNode('text', -15400 + i * 3500, -3200 + i * 3500);
    p.nodes.push(extra);
    p.edges.push({ id: 'long' + i, source: extra.id, target: p.nodes[1 + i * 5].id, role: 'reference' });
  }
}
if (params.size === '单大组') {
  p.nodes = p.nodes.slice(0, 1);
  p.edges = [];
  p.assets = {};
}
if (!batchB && !videoCase && !composerCase) {
  const [x, y, width, height] = f.groupWorldRect;
  Object.assign(p.nodes[0], { x, y, width, height });
}
if (videoCase) {
  const { zoom = 1, width = 500 } = params;
  p.viewport = { x: 0, y: 0, zoom };
  const source = {
    ...createNode('video', 200 / zoom, 160 / zoom),
    title: 'source',
    id: 'source',
    assetId: 'a',
    width,
    height: (width * 9) / 16,
  };
  const makeEdit = i => ({
    ...createNode('video', 2500 + 950 * i, 100),
    width: 640,
    height: 360,
    id: 'edit' + i,
    title:
      (i ? '第二个引用' : '剪辑引用标签测试') + (params.count || params.refs > 1 ? '很长的中文标题'.repeat(8) : ''),
    edit: { sources: ['source'], owner: 'edit' + i, projectId: crypto.randomUUID() },
  });
  const video = 'data:video/mp4;base64,DEMO_MP4';
  p.nodes = [source, ...Array.from({ length: params.count ?? params.refs }, (_, i) => makeEdit(i))];
  if (exportCard) {
    const card = makeEdit(0);
    Object.assign(card, { x: 200, y: 160, width: 500, height: 360, assetId: 'a' });
    p.nodes = [card];
  }
  p.assets = {
    a: {
      id: 'a',
      name: 'demo.mp4',
      kind: 'video',
      width: 640,
      height: 360,
      duration: f.durationSec,
      url: URL.createObjectURL(
        new Blob([Uint8Array.from(atob(video.split(',')[1]), c => c.charCodeAt(0))], { type: 'video/mp4' }),
      ),
      path: 'demo.mp4',
      posterUrl: picture(2),
    },
  };
}
if (videoCase) {
  const f = window.fetch;
  const jpg = Uint8Array.from(atob('DEMO_JPEG'), c => c.charCodeAt(0));
  window.fetch = async (url, ...args) =>
    String(url).startsWith('studio-media://poster')
      ? new Response(jpg, { headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(jpg.byteLength) } })
      : f(url, ...args);
}

let onAgent,
  listeners = new Set(),
  chunk = '',
  orig = structuredClone(p);
window.mock = {
  p,
  chat,
  history: [],
  past: [],
  future: [],
  removeSource() {
    mock.history.push('remove');
    mock.past.push(p.nodes[1].edit.sources);
    p.revision++;
    p.nodes[1].edit.sources = [];
    for (const notify of listeners) notify(structuredClone(p));
  },
  stream: () => {
    chunk += 'i';
    onAgent({ type: 'part', seq: ++seq, messageId: 'live', part: { id: 'live-txt', type: 'text', text: chunk } });
  },
  setRun: running => onAgent({ type: 'running', seq: ++seq, running }),
  tick: i => {
    p.revision++;
    p.nodes[0].x = f.groupWorldRect[0] + (i % 2) * 10;
    if (p.nodes.length > 2) {
      p.nodes[1].x = 5300 + Math.sin(i / 5) * 240;
      p.nodes[2].text = response.repeat(4) + i;
      p.edges = orig.edges.filter((e, j) => j !== i % 15);
    }
    for (const notify of listeners) notify(structuredClone(p));
  },
};
localStorage.clear();
sessionStorage.setItem(
  'openkino.window-navigation.v2',
  JSON.stringify({ homeOpen: false, agentOpen: true, homeSection: 'home', tabs: [p.id] }),
);
localStorage.setItem('studio-agent-panel-width', '385');
const nop = () => {};
window.studio = new Proxy(
  {
    platformFeatures: { macChrome: true },
    appUpdate: { onChange: () => nop, state: async () => ({ kind: 'idle' }), status: async () => ({ kind: 'idle' }) },
    desktopLanguage: async () => ({ locale }),
    loadProject: async () => structuredClone(p),
    listProjects: async () => [{ id: p.id, name: p.name }],
    getSettings: async () => undefined,
    onProject: cb => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    agentInvoke: async ({ method }) => (method === 'listChats' ? [structuredClone(chat)] : undefined),
    showAgentChat: () => nop,
    onAgentEvent: (_, cb) => {
      onAgent = cb;
      return nop;
    },
    platformCommand: async () => ({ gatewayCatalog: openkinoCatalog() }),
    appBrowser: async () => ({ projectId: p.id, tabs: [], active: null, downloads: [] }),
    textDraft: async () => undefined,
    externalAgentStatus: async () => ({ state: 'disabled' }),
    takeSkillDraft: async () => null,
    prepareCanvasHtmlCard: async () => ({
      id: 'c',
      partition: 'offline',
      url: 'data:text/html,%3Cbody%20style%3D%22background%3A%23cdeade%22%3Eoffline%3C/body%3E',
      snapshotUrl: picture(33),
    }),
    snapshotCanvasHtmlCard: async () => ({ url: picture(33) }),
    dispatch: async ({ type }) => {
      if (id === 'R05-DEL' && (type === 'undo' || type === 'redo')) {
        const [source, target] = type === 'undo' ? [mock.past, mock.future] : [mock.future, mock.past];
        const previous = source.pop();
        if (!previous) throw Error('No prior edit');
        target.push(p.nodes[1].edit.sources);
        p.nodes[1].edit.sources = previous;
        mock.history.push(type);
        p.revision++;
      }
      return structuredClone(p);
    },
  },
  {
    get(t, k) {
      if (k in t) return t[k];
      if (k.startsWith('on')) return () => nop;
      return async () => {
        if (!(k in t)) console.log('mock', k);
        t[k] = async () => [];
        return [];
      };
    },
  },
);

if (videoCase) window.studio.quoteGeneration = async () => Promise.reject(Error('offline'));
window.mock.captures = [];
window.studio.captureVisibleFrame = async ({ assetId, time, png }) => {
  mock.captures.push({ assetId, time, size: png.length ?? png.byteLength });
  return { id: 'shot', url: picture(9), kind: 'image', name: 'shot', width: 640, height: 360 };
};
if (box) {
  chat.running = false;
  p.viewport = { x: 0, y: 0, zoom: box.zoom };
  p.nodes = box.nodes.map(node => ({
    ...createNode('text', node.x, node.y),
    ...node,
    title: node.id,
    text: 'sample-' + node.id,
  }));
  mock.observeCanvas = (projectId, ids, viewport) => {
    mock.committed = { projectId, ids, viewport };
  };
  mock.switchBoard = () => {
    p.id = 'second';
    p.nodes = [];
    p.viewport = { x: 0, y: 0, zoom: 1 };
    for (const cb of listeners) cb(structuredClone(p));
  };
  mock.commands = [];
  window.studio.dispatch = async command => {
    mock.commands.push({ projectId: p.id, command });
    return structuredClone(p);
  };
  if (!box.agent) {
    const key = 'openkino.window-navigation.v2';
    sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(key)), agentOpen: false }));
  }
} else if (composerCase) {
  const { refs } = JSON.parse(args.get('test'));
  const ids = ['MEDIA', 'STEER', 'PLAIN'].includes(params.scenario) ? refs.nodeIds.slice(1) : refs.nodeIds;
  p.nodes = refs.nodeIds.map((id, i) => ({
    ...createNode('text', i * 640, 100),
    id,
    title: refs.sameLabel,
    text: 'content-' + id,
  }));
  chat.running = false;
  localStorage.setItem(
    'openkino-agent-draft:sample:demo',
    JSON.stringify({
      document: {
        version: 1,
        parts: [
          { type: 'text', text: 'Check ' },
          ...ids.map(sourceNodeId => ({
            type: 'reference',
            id: sourceNodeId,
            sourceNodeId,
            edgeId: sourceNodeId,
            label: refs.sameLabel,
          })),
        ],
      },
    }),
  );
  mock.calls = [];
  mock.dropFirst = () => {
    p.nodes.shift();
    p.revision++;
    for (const notify of listeners) notify(structuredClone(p));
  };
  const invoke = window.studio.agentInvoke;
  window.studio.agentInvoke = async req => {
    if (!['send', 'steer', 'cancel', 'submission'].includes(req.method)) return invoke(req);
    mock.calls.push({
      at: performance.now(),
      method: req.method,
      intent: req.intent,
      id: req.handle?.id ?? req.draft?.id,
      refs: req.draft?.references?.map(r => r.nodeId),
      files: req.draft?.attachments?.length,
    });
    if (req.intent === 'stage') {
      if (id === 'R10-DRAFTDEL') throw Error('Unavailable reference A');
      return { id: req.draft.id, digest: 'isolated' };
    }
    if (req.intent === 'steer' && params.scenario === 'PLAIN') return 'queued';
    if (req.intent === 'send' && ['R10-QUEUEDEL', 'R10-CHANGE'].includes(id)) throw Error('Unavailable or changed: A');
    if (req.intent === 'status') return 'absent';
    return 'accepted';
  };
}

if (batchB) {
  const bridge = window.bench;
  if (/^R0[67]-/.test(id)) {
    if (id === 'R07-RACE') {
      const Actual = window.ResizeObserver;
      mock.observers = new Map();
      window.ResizeObserver = class extends Actual {
        constructor(fn) {
          super((rows, self) => {
            mock.observers.set(self, { rows, fn });
            fn(rows, self);
          });
        }

        disconnect() {
          mock.observers.delete(this);
          super.disconnect();
        }
      };
    }
    window.studio.agentFiles = async (_pid, paths) => {
      if (params.action === 'IMG' && !mock.ready)
        await new Promise(res => {
          mock.releaseImage = res;
        });
      return paths.map((path, i) => ({ name: 'report.png', path, url: picture(i), kind: 'image', size: 128 }));
    };
  }
  p.id = JSON.parse(args.get('test')).projectId;
  let current;
  mock.sync = data => {
    current = data;
    Object.assign(p, data);
    for (const cb of listeners) cb(structuredClone(data));
    return data;
  };
  mock.refresh = async () => mock.sync(await bridge.command('load'));
  Object.assign(window.studio, {
    agentInvoke: bridge.agent,
    onAgentEvent: bridge.onEvent,
    loadProject: async () => {
      current = await bridge.command('load');
      Object.assign(p, current);
      return current;
    },
    dispatch: async (...args) => mock.sync(await bridge.command('dispatch', ...args)),
    localCliMediaStatus: cli => bridge.command('status', cli),
    generate: (...args) => bridge.command('generate', ...args),
    getSettings: async () => ({}),
    confirm: async () => true,
  });
  const active = new Map();
  const create = URL.createObjectURL.bind(URL),
    revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = b => {
    const u = create(b);
    if (b.type?.startsWith('image/')) active.set(u, b.size);
    return u;
  };
  URL.revokeObjectURL = u => {
    active.delete(u);
    revoke(u);
  };
  mock.active = active;
}
