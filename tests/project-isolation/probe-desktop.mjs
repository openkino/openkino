import { disposeProfile } from './fixture-process.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { model, profile, read, run, ok } from './offline-desktop.mjs';
import { exercise, probes } from './probe-trace.mjs';

export async function desktop(root, { app, page, call, events, until, pid }, labels) {
  const main = (method, value) =>
    app.evaluate((_, { method, value }) => globalThis.routing[method](value), { method, value });
  const front = () => main('foreground');
  const ids = {};
  const select = async label => {
    const result = await page.evaluate(id => window.studio.selectProject(id), ids[label]);
    assert.equal(result.id, ids[label]);
    assert.equal(await front(), ids[label]);
  };
  const disk = async () =>
    Object.fromEntries(
      await Promise.all(
        labels.map(async k => {
          const project = await read(path.join(root, 'projects', ids[k] + '.json'));
          const matches = project.nodes.filter(n => n.id === 'probe');
          assert.equal(matches.length, 1);
          return [k, { id: project.id, revision: project.revision, probe: matches[0].text }];
        }),
      ),
    );
  await main('configure', { watch: true, probes: true });
  for (const label of labels) {
    ids[label] = await page.evaluate(
      async ({ label, first }) => {
        const api = window.studio;
        const p = first ? await api.dispatch({ type: 'rename_project', name: label }) : await api.newProject(label);
        await api.setRemoteEditAllowed(p.id, true);
        await api.dispatch({
          type: 'create_node',
          node: {
            id: 'probe',
            kind: 'text',
            title: 'probe',
            text: label + '0',
            x: 0,
            y: 0,
            width: 240,
            height: 170,
            createdAt: new Date().toISOString(),
          },
        });
        return p.id;
      },
      { label, first: label === labels[0] },
    );
  }
  await select(labels[0]);
  const initial = await front();
  // A renderer effect from the previous project can reach the main process
  // after selection has moved. Both projects deliberately use the same node ID.
  const stale = await page.evaluate(
    projectId => window.studio.textDraft({ action: 'read', projectId, nodeId: 'probe' }),
    ids[labels.at(-1)],
  );
  assert.equal(stale, undefined);
  await main('flush');
  const before = await disk();
  for (const label of labels) assert.equal(before[label].probe, label + '0');
  const offset = (await events()).length;
  const start = async label => {
    const { bindingId } = await call('target_project', {
      projectId: ids[label],
      clientId: randomUUID(),
      access: 'edit',
    });
    const { chatId, turnId } = await call('agent_chat_send', {
      bindingId,
      source: 'cloud',
      clientRequestId: randomUUID(),
      text: 'probe',
    });
    await until('paused', chatId);
    const tx = await model(app, chatId);
    return {
      chatId,
      turnId,
      bindingId,
      raw: tx.raw,
      close: tx.close,
      call: async (name, args) => ok(await tx.raw(name, args)),
      end: async () => {
        await main('release', chatId);
        await until('released', chatId);
        const { status, turnId } = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
        return { status, turnId };
      },
    };
  };
  return {
    ids,
    pid,
    layer: 'desktop',
    front,
    initial,
    start,
    select,
    disk,
    main,
    before,
    until,
    flush: () => main('flush'),
    leases: () => main('holders', Object.values(ids)),
    events: async () => (await events()).slice(offset),
    hold: async (name, projectId) => {
      await main('configure', { probeGate: projectId });
      await main('hold', name);
    },
    resume: name => main('resume', name),
  };
}

async function launch(spec, round) {
  const root = await profile();
  try {
    const record = await run(root, false, async ctx => {
      const { x = 'A', y = 'B', variant } = spec.params;
      const env = await desktop(root, ctx, variant === 'three' ? [x, y, 'C'] : [x, y]);
      return { ...(await exercise(spec, env, round)), before: env.before };
    });
    console.log(JSON.stringify(record));
  } finally {
    await disposeProfile(root);
  }
}

if (import.meta.main) {
  await mkdir('.local-data', { recursive: true });
  const base = probes.find(c => c.id === 'T01-queued');
  const list = [...probes, { ...base, id: 'queued-reverse', params: { ...base.params, x: 'B', y: 'A' } }];
  const filter = process.argv.slice(2);
  for (const id of filter)
    assert.ok(
      list.some(c => c.id === id),
      id,
    );
  for (const spec of list.filter(c => !filter.length || filter.includes(c.id))) {
    for (let round = 1; round <= (spec.desktopRepeats ?? 1); round++) await launch(spec, round);
  }
}
