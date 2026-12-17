// Kill only this isolated writer, at a real rename boundary. Studio's checked
// edit path runs in this same process so the crash cannot orphan a subprocess.
import assert from 'node:assert/strict';
import { promises as fs, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { TimelineCommit } from '../../apps/desktop/main/editor/timeline-commit';
import { ProjectTurn } from '../../apps/desktop/main/agent/project-turn';
import { createNode } from '../../packages/shared/domain/domain';

async function stage() {
  const [, , root, point] = process.argv;
  assert.equal(root, process.env.HOME);
  assert.equal(path.dirname(root), path.resolve('.local-data'));
  assert.ok(['pre', 'post', 'receipt'].includes(point));
  globalThis.fetch = () => {
    throw Error('Unexpected network');
  };
  const { editProjectFilm, readProjectFilm } = await import(
    pathToFileURL(path.resolve('packages/film/studio/server/film.mjs')).href
  );
  const store = new ProjectStore(root);
  const { id: projectId } = await store.initialize('X');
  const filmId = randomUUID();
  const dir = path.join(root, 'films', filmId);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'film.html');
  const initial = await editProjectFilm(dir, null, [{ op: 'stage', w: 1920, h: 1080 }]);
  const node = { ...createNode('video'), title: 'probe' };
  node.edit = { owner: node.id, projectId: filmId, timelineFingerprint: initial.rev, sources: [] };
  await store.dispatch({ type: 'create_node', node }, projectId);
  const turn = new ProjectTurn(
    store.runtimes,
    { projectId, chatId: randomUUID(), turnId: randomUUID() },
    () => store.navigationToken,
  );
  await turn.ready();
  const args = {
    editNodeId: node.id,
    operationId: randomUUID(),
    base: initial.rev,
    ops: [{ op: 'stage', w: 1280, h: 720 }],
  };
  const primary = path.join(root, 'projects', projectId + '.json');
  const stop = async () => {
    const film = await readProjectFilm(dir);
    const disk = JSON.parse(await fs.readFile(primary, 'utf8'));
    const marker = {
      pid: process.pid,
      point,
      projectId,
      filmId,
      args,
      rev: film.rev,
      stage: film.doc.stage,
      card: disk.nodes[0].edit.timelineFingerprint,
    };
    writeFileSync(path.join(root, 'boundary.json'), JSON.stringify(marker), { flag: 'wx' });
    process.kill(process.pid, 'SIGKILL');
  };
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (point === 'pre' && to === file) await stop();
    await rename(from, to);
    if (point === 'post' && to === file) await stop();
    if (
      point === 'receipt' &&
      path.dirname(to) === path.join(root, 'timeline-receipts') &&
      to.endsWith('.json') &&
      JSON.parse(await fs.readFile(to, 'utf8')).committed
    )
      await stop();
  };
  await turn.run(store, true, async () => {
    const commit = new TimelineCommit(
      store,
      projectId,
      node.id,
      { reads: new Map(), operationId: args.operationId, scoped: true, validate: () => turn.assert(true) },
      () => false,
    );
    commit.remember(initial.rev);
    await commit.apply(args.base, args.ops, publish => editProjectFilm(dir, args.base, args.ops, { publish }));
  });
  throw Error('Missed stop point ' + point);
}

stage().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
