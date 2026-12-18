// This process owns just one synthetic data directory. Stop in the real
// filesystem operation, before returning to the service under test.
import { stopAtCheckpoint } from './fixture-process';
import assert from 'node:assert/strict';
import { promises as fs, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { CanvasAgentTools } from '../../apps/desktop/main/agent/canvas-agent-tools';
import { defaultCanvasGrant } from '../../packages/shared/domain/canvas-agent';
import { hostedGenerationConfig } from '../../packages/shared/ipc/platform-generation';

async function run() {
  const [, , root, id, mode] = process.argv;
  assert.equal(root, process.env.HOME);
  const events = [];
  let mounting = false;
  const offline = () => {
    events.push(['request']);
    throw Error('Unexpected network');
  };
  globalThis.fetch = offline;
  const store = new ProjectStore(root);
  await store.initialize();
  assert.equal(store.currentId, id);
  const receipts = path.join(root, 'receipts');
  const primary = path.join(root, 'projects', id + '.json');
  const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
  const draw = p => [p.id, p.revision, p.nodes[0].text, p.edges.map(e => [e.source, e.target])];
  store.subscribeCommitted(p => events.push(['commit', ...draw(p)]));
  for (const key of ['get', 'snapshot', 'select']) {
    const original = store[key].bind(store);
    store[key] = (...args) => {
      events.push([key, args[0], mounting ? 'index' : 'request']);
      return original(...args);
    };
  }
  const before = store.get(id);
  const probe = before.nodes[0];
  const save = () => store.saveTextDraft(id, probe.id, { base: { text: probe.text }, value: { text: 'D' } });
  const report = (detail, stop = false) => {
    writeFileSync(path.join(root, mode + '.json'), JSON.stringify({ pid: process.pid, id, mode, events, ...detail }));
    if (stop) stopAtCheckpoint();
  };
  const stop = async (point, file) => {
    const staged = await read(file);
    report({ point, primary: draw(await read(primary)), staged: staged.nodes ? draw(staged) : staged }, true);
  };
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (mode === 'publishing' && to === primary) await stop(mode, from);
    if (mode === 'pre' && path.dirname(to) !== receipts && to !== primary && (await read(from)).value?.text === 'D')
      await stop(mode, from);
    const isReceipt = path.dirname(to) === receipts && to.endsWith('.json') && (await read(from)).state === 'completed';
    if (mode === 'receipt' && isReceipt) await stop(mode, from);
    await rename(from, to);
    if (mode === 'response' && isReceipt) await stop(mode, to);
  };
  if (mode === 'staged') {
    const open = fs.open;
    fs.open = async (file, ...args) => {
      const handle = await open(file, ...args);
      if (args[0] === 'wx' && file.startsWith(primary + '.') && !file.includes('.bak.')) {
        const sync = handle.sync.bind(handle);
        handle.sync = async () => {
          await sync();
          await stop('staged', file);
        };
      }
      return handle;
    };
  }
  if (mode === 'pre' || mode === 'post') {
    const ack = await save();
    assert.equal(mode, 'post');
    report({ point: 'post', ack, primary: draw(await read(primary)) }, true);
    return;
  }
  mounting = true;
  const tools = new CanvasAgentTools({
    store,
    generate: offline,
    receiptRoot: receipts,
    imageDefaults: () => hostedGenerationConfig('image'),
  });
  await tools.pruneAcknowledgedEdits();
  mounting = false;
  const bound = tools.bind(
    {
      id: 'writer',
      title: 'Synthetic writer',
      cwd: root,
      permissionMode: 'acceptEdits',
      canvasContext: { projectId: id, selectedNodeIds: [], access: 'edit', grant: defaultCanvasGrant(id, 'edit') },
    },
    { approve: async () => ({ allow: false }) },
    new AbortController().signal,
  );
  const operationId = 'durable-probe';
  const call = async (name, args) => {
    const result = await bound.call(name, args);
    const data = result.structuredContent ?? JSON.parse(result.content[0].text);
    assert.ok(!result.isError, JSON.stringify(data));
    return data;
  };
  try {
    const request = async () => {
      const file = path.join(root, 'request.json');
      if (mode.startsWith('recover')) return read(file);
      const { nodes } = await call('canvas_read_nodes', { nodeIds: [probe.id], fields: ['text'] });
      const args = { operationId, nodeId: probe.id, expectedVersion: nodes[0].version, patch: { text: 'A1' } };
      await fs.writeFile(file, JSON.stringify(args));
      return args;
    };
    if (mode.startsWith('cold') || mode.startsWith('recover')) {
      const status = await call('track_progress', { operationId });
      const duplicate = mode.startsWith('recover') ? await call('canvas_update_node', await request()) : undefined;
      report({ status, duplicate, disk: draw(await read(primary)), current: draw(store.get(id)) });
    } else if (mode === 'draft') {
      report({
        draft: await store.readTextDraft(id, probe.id),
        disk: draw(await read(primary)),
        current: draw(store.get(id)),
      });
    } else {
      const result = await call('canvas_update_node', await request());
      throw Error('Missed checkpoint ' + mode + ': ' + JSON.stringify(result));
    }
  } finally {
    bound.dispose();
    tools.disposeQueries();
  }
}

void run();
