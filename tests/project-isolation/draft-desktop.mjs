import assert from 'node:assert/strict';
import { mkdir, rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import { profile, read, run, timeout } from './offline-desktop.mjs';

await mkdir('.local-data', { recursive: true });
const root = await profile();
const files = () => readdir(path.join(root, 'drafts'));
const formal = async id =>
  (await read(path.join(root, 'projects', id + '.json'))).nodes.find(n => n.id === 'probe').text;
const set = async (field, value) => {
  await field.dispatchEvent('compositionstart');
  await field.evaluate((field, text) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
};
try {
  const first = await run(root, false, async ({ app, page, pid, until, events }) => {
    await app.evaluate(() => globalThis.routing.configure({ watch: true }));
    const X = await page.evaluate(async () => {
      const p = await window.studio.dispatch({
        type: 'create_node',
        node: {
          kind: 'text',
          textStyle: 'sticky',
          id: 'probe',
          title: 'probe',
          text: 'V',
          x: 0,
          y: 0,
          width: 240,
          height: 170,
          createdAt: new Date().toISOString(),
        },
      });
      return p.id;
    });
    const field = page.locator('.sticky-text').first();
    await field.waitFor({ state: 'attached', timeout });
    assert.equal(await field.inputValue(), 'V');
    await set(field, 'D');
    await until('saveTextDraft');
    const names = await files();
    assert.equal(names.length, 1);
    const recovered = await read(path.join(root, 'drafts', names[0]));
    assert.equal(recovered.projectId, X);
    assert.equal(recovered.nodeId, 'probe');
    assert.equal(recovered.value.text, 'D');
    assert.equal(recovered.base.text, 'V');
    const durable = await formal(X);
    assert.equal(durable, 'V');
    return { pid, X, durable, recovered, events: await events() };
  });
  const next = await run(root, false, async ({ app, page, pid, until, events }) => {
    assert.notEqual(pid, first.pid);
    await app.evaluate(() => globalThis.routing.configure({ watch: true }));
    await page.waitForFunction(() => document.querySelector('.sticky-text')?.value === 'D', null, { timeout });
    const field = page.locator('.sticky-text').first();
    const recovered = await field.inputValue();
    const current = await page.evaluate(() => window.studio.loadProject());
    assert.equal(current.id, first.X);
    assert.equal(current.nodes.find(n => n.id === 'probe').text, 'V');
    assert.equal(await formal(current.id), 'V');
    // Real input + focusout uses the renderer's ordinary save path.
    await set(field, 'chosen');
    await until('saveTextDraft');
    await field.dispatchEvent('compositionend');
    await field.dispatchEvent('focusout');
    await until('discardTextDraft');
    const durable = await formal(current.id);
    assert.equal(durable, 'chosen');
    assert.deepEqual(await files(), []);
    return { pid, recovered, durable, events: await events() };
  });
  for (const host of [first, next]) {
    assert.deepEqual(
      host.events.filter(e => e.type === 'selection').map(e => e.projectId),
      [first.X],
    );
    assert.equal(host.events.filter(e => ['nativeFocus', 'createRequest', 'accepted'].includes(e.type)).length, 0);
    assert.deepEqual(
      host.events.filter(e => e.type === 'commit').map(e => e.projectId),
      [first.X],
    );
  }
  console.log(JSON.stringify({ extra: 'renderer-recovery', first, next }));

  const switched = await run(root, false, async ({ page, pid }) => {
    const target = { projectId: first.X, nodeId: 'probe' };
    const request = args => page.evaluate(input => window.studio.textDraft(input), { ...target, ...args });
    const base = { text: 'chosen' };
    const saved = await request({ action: 'save', expectedId: null, draft: { base, value: { text: 'private' } } });
    const other = await page.evaluate(() => window.studio.newProject('Other'));
    assert.notEqual(other.id, first.X);
    assert.equal(await request({ action: 'read' }), undefined);
    const expectedId = saved.id;
    await assert.rejects(
      request({ action: 'save', expectedId, draft: { base, value: { text: 'stale' } } }),
      /Invalid draft target/,
    );
    await assert.rejects(request({ action: 'discard', expectedId }), /Invalid draft target/);
    assert.equal((await page.evaluate(() => window.studio.loadProject())).id, other.id);
    await page.evaluate(id => window.studio.selectProject(id), first.X);
    assert.deepEqual(await request({ action: 'read' }), saved);
    assert.equal(await formal(first.X), 'chosen');
    return {
      pid,
      dispatchConflicts: Array(2).fill("Error occurred in handler for 'studio:textDraft': Error: Invalid draft target"),
    };
  });
  console.log(JSON.stringify({ extra: 'inactive-draft', ...switched }));
} finally {
  await rm(root, { recursive: true, force: true });
}
