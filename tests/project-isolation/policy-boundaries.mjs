import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { body, ok, profile, read, run, timeout } from './offline-desktop.mjs';
import { desktop } from './probe-desktop.mjs';
import { open, set } from './pause-desktop.mjs';
import { readProbe, updateProbe } from './probe-trace.mjs';

const current = page => page.evaluate(() => window.studio.getBackgroundWrites());

async function untrusted(root, { pid, page, app, events }) {
  await open(page);
  const before = await current(page);
  // The same preload and a real isolated IPC sender outside the set of
  // registered desktop windows. Never display or navigate a user window.
  const foreign = await app.evaluate(async ({ BrowserWindow }, preload) => {
    const child = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload },
    });
    try {
      await child.loadURL('about:blank');
      return await child.webContents.executeJavaScript(`(async()=>{
       const responses=[];
       for(const fn of [()=>window.studio.getBackgroundWrites(),()=>window.studio.setBackgroundWrites({paused:true,revision:'initial'})]){
         try{responses.push(await fn())}catch(e){responses.push(e.message)}
       }
       return responses;
     })()`);
    } finally {
      child.destroy();
    }
  }, path.resolve('dist-electron/preload.cjs'));
  const channels = ['activity:policy', 'activity:setPolicy'];
  const error = 'Error: 不受信任的 IPC 来源';
  const dispatchConflicts = channels.map(name => "Error occurred in handler for 'studio:" + name + "': " + error);
  assert.deepEqual(
    foreign,
    channels.map(name => "Error invoking remote method 'studio:" + name + "': " + error),
  );
  const state = await current(page);
  assert.deepEqual(state, before);
  const all = await events();
  assert.equal(all.filter(e => e.type === 'nativeFocus').length, 0);
  return { pid, foreign, before, state, dispatchConflicts };
}

async function boundary(root, ctx, io) {
  const { page, call, raw, pid } = ctx;
  const env = await desktop(root, ctx, ['A', 'B']);
  const { main, ids, start, select, disk, hold, until, events, resume } = env;
  await main('configure', { activity: true, failPolicy: io });
  const tx = await start('A');
  const record = { pid, ids, dispatchConflicts: [] };
  const gate = io ? 'probeQueued' : 'probeDurable';
  let blocked,
    released = false;
  try {
    const initial = await tx.call('canvas_read_nodes', readProbe);
    const args = updateProbe(initial.nodes[0].version, 'A1');
    await hold(gate, ids.A);
    blocked = tx.raw('canvas_update_node', args);
    await Promise.race([until(gate), blocked.then(() => assert.fail('missed ' + gate))]);
    await select('B');
    record.atGate = await disk();
    assert.equal(record.atGate.A.probe, io ? 'A0' : 'A1');
    await open(page);
    if (io) {
      await page.getByRole('switch', { name: /background writes/i }).click({ timeout });
      await until('policyIO');
      await page.getByTestId('task-center').locator('[role=switch][aria-checked=true]:enabled').waitFor({ timeout });
      await page.getByTestId('task-center').getByRole('alert').waitFor({ timeout });
      record.dispatchConflicts.push(
        "Error occurred in handler for 'studio:activity:setPolicy': Error: Synthetic policy I/O failure",
      );
      record.paused = await current(page);
      assert.equal(record.paused.paused, true);
      assert.deepEqual(await read(path.join(root, 'background-writes.paused')), record.paused);
      await main('configure', { failPolicy: false });
    } else record.paused = await set(page, root, true);
    record.sleep = await call('target_project', { bindingId: tx.bindingId, projectId: ids.A, access: 'read' });
    assert.equal(record.sleep.background, true);
    const other = await call('target_project', { projectId: ids.B, clientId: randomUUID(), access: 'edit' });
    record.resumed = await set(page, root, false);
    await resume(gate);
    released = true;
    const result = await blocked;
    record.reply = body(result);
    if (io) {
      assert.ok(result.isError);
      assert.equal(record.reply.committed, false);
      assert.equal(record.reply.code, 'PERMISSION_CHANGED');
    } else {
      assert.ok(!result.isError, JSON.stringify(record.reply));
      record.receipt = await tx.call('track_progress', { operationId: args.operationId });
      assert.equal(record.receipt.state, 'completed');
      assert.equal(record.receipt.result.operationId, args.operationId);
    }
    // An edit binding obtained during the pause cannot turn writable by
    // itself. The old dormant binding must retain its original revision too.
    const check = async (bindingId, expected) => {
      const value = (await call('canvas_read_nodes', { bindingId, ...readProbe })).nodes[0];
      assert.equal(value.text, expected);
      const reply = await raw('canvas_update_node', { bindingId, ...updateProbe(value.version, 'unexpected') });
      const denied = body(reply);
      assert.ok(reply.isError, JSON.stringify(denied));
      assert.equal(denied.code, 'PERMISSION_CHANGED');
      return { value, denied };
    };
    record.bornPaused = await check(other.bindingId, 'B0');
    await select('A');
    record.awakened = await check(tx.bindingId, io ? 'A0' : 'A1');
    const newScope = await call('target_project', { projectId: ids.A, clientId: randomUUID(), access: 'edit' });
    record.fresh = ok(
      await raw('canvas_update_node', {
        bindingId: newScope.bindingId,
        ...updateProbe(record.awakened.value.version, 'A2'),
      }),
    );
    record.final = await disk();
    assert.equal(record.final.A.probe, 'A2');
    assert.equal(record.final.B.probe, 'B0');
    record.turn = await tx.end();
    assert.equal(record.turn.turnId, tx.turnId);
    record.all = await events();
    const by = name => record.all.filter(e => e.type === name);
    assert.deepEqual(
      by('selection').map(e => e.projectId),
      [ids.B, ids.A],
    );
    assert.equal(by('commit').filter(e => e.operationId === args.operationId).length, io ? 0 : 1);
    assert.equal(by('commit').filter(e => e.probes.some(([, text]) => text === 'unexpected')).length, 0);
    assert.equal(by('nativeFocus').length + by('focus').length, 0);
    return record;
  } catch (e) {
    console.error(JSON.stringify(record));
    throw e;
  } finally {
    if (blocked && !released) await resume(gate);
    await blocked?.catch(() => {});
    await tx.close();
  }
}

await mkdir('.local-data', { recursive: true });
const cases = ['untrusted', 'committed', 'io'];
const filter = process.argv.slice(2);
for (const id of filter) assert.ok(cases.includes(id));
for (const extra of cases.filter(id => !filter.length || filter.includes(id))) {
  const root = await profile();
  try {
    const result = await run(root, false, ctx =>
      extra === 'untrusted' ? untrusted(root, ctx) : boundary(root, ctx, extra === 'io'),
    );
    console.log(JSON.stringify({ extra, ...result }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
