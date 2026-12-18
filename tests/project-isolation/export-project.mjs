import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { readProjectFilm } from '../../packages/film/studio/server/film.mjs';
import { writeFile, rm } from 'node:fs/promises';
import { read, run } from './offline-desktop.mjs';
import { image, proofFiles, counts } from './export-fixture.mjs';
const disk = (root, p) => read(path.join(root, 'projects', p.projectId + '.json'));
const dir = (root, p) => path.join(root, 'films', p.filmId);
const film = (root, p) => readProjectFilm(dir(root, p));
const active = page => page.evaluate(async () => (await window.studio.loadProject()).id);
const bind = (call, projectId) => call('target_project', { projectId, clientId: randomUUID(), access: 'edit' });

async function create(root, { page, call }, label) {
  const projectId = await active(page);
  await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
  const { bindingId } = await bind(call, projectId);
  const { nodeId } = await page.evaluate(
    id => window.studio.videoEditor({ action: 'create_empty', projectId: id, x: 80, y: 80 }),
    projectId,
  );
  await page.evaluate(id => window.studio.dispatch({ type: 'patch_node', id, patch: { title: 'probe' } }), nodeId);
  const node = (await disk(root, { projectId })).nodes.find(n => n.id === nodeId);
  assert.equal(node.title, 'probe');
  const p = { projectId, bindingId, nodeId, filmId: node.edit.projectId };
  await image(dir(root, p), label === 'X' ? '#de1234' : '#22dd77');
  if (label === 'Y')
    await page.evaluate(
      ({ projectId, nodeId }) => window.studio.videoEditor({ action: 'set_ratio', projectId, nodeId, ratio: '3:4' }),
      p,
    );
  return p;
}

export { disk, dir, film, active, bind, create };

// Launch a fresh authenticated desktop profile against the same isolated disk.
// Neither a completed export nor an unpublished render can be claimed by ID.
export async function alternate(root, { X, Y, request }, status) {
  const flag = path.join(root, 'alternate');
  await writeFile(flag, '1', { flag: 'wx' });
  try {
    const result = await run(root, false, async ({ page, app, events, pid }) => {
      await app.evaluate(() => globalThis.routing.startStudio());
      try {
        const account = await page.evaluate(() => window.studio.platformAuth({ action: 'google-poll' }));
        assert.equal(account.authenticated, true);
        assert.equal(account.email, 'other@example.invalid');
        assert.ok((await events()).some(e => e.type === 'alternateAccount'));
        assert.equal(await active(page), Y.projectId);
        const before = await disk(root, X);
        const markers = await proofFiles(root);
        assert.equal(markers[0].status, status);
        const start = (await events()).length;
        const answers = [];
        for (const action of ['inspect_export', 'resume_export', 'resume_export']) {
          const answer = await page.evaluate(r => window.studio.videoEditor(r), { action, ...request });
          assert.deepEqual(answer, { exportId: request.exportId, status: 'unknown' });
          answers.push(answer);
        }
        assert.equal(await active(page), Y.projectId);
        const after = await disk(root, X);
        assert.deepEqual(after, before);
        assert.deepEqual(await proofFiles(root), markers);
        const during = (await events()).slice(start);
        assert.ok(during.some(e => e.tool === 'resume_export' && e.projectId === X.projectId));
        assert.deepEqual(
          during.filter(e =>
            [
              'commit',
              'exportDecision',
              'render',
              'publicationRequested',
              'selection',
              'focus',
              'nativeFocus',
              'show',
              'createRequest',
              'timelineRename',
            ].includes(e.type),
          ),
          [],
        );
        const ledger = counts(during, after);
        assert.deepEqual(ledger, { requests: 0, writes: 0, versions: status === 'published' ? 1 : 0 });
        return { id: 'alternate-' + status, pid, answers, during, counts: ledger };
      } finally {
        await app.evaluate(() => globalThis.routing.stopStudio());
      }
    });
    console.log(JSON.stringify({ ...result, passed: true }));
  } finally {
    await rm(flag);
  }
}
