// Run the same EditNodes service and Film Studio as the desktop. Stop the
// renderer first so a deliberate writer crash cannot strand a subprocess.
import assert from 'node:assert/strict';
import { promises as fs, writeFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { ProjectTurn } from '../../apps/desktop/main/agent/project-turn';
import { EditNodes } from '../../apps/desktop/main/editor/edit-nodes';
import { FilmHost, nodeFork } from '../../apps/desktop/main/editor/film-host';
import { importAsset } from '../../apps/desktop/main/media/media';
import { createNode } from '../../packages/shared/domain/domain';

async function main() {
  const [, , root, mode] = process.argv;
  assert.equal(root, process.env.HOME);
  assert.equal(path.dirname(root), path.resolve('.local-data'));
  assert.equal(process.env.OPENFILM_LIBRARY_URL, '');
  const { editProjectFilm, readProjectFilm } = await import(
    pathToFileURL(path.resolve('packages/film/studio/server/film.mjs')).href
  );
  const { movie, image, ops, proofFiles, rows, versions } = await import(
    pathToFileURL(path.resolve('tests/project-isolation/export-fixture.mjs')).href
  );
  const host = new FilmHost({
    fork: (entry, env) =>
      nodeFork(entry, {
        ...env,
        NODE_OPTIONS: '--require=' + JSON.stringify(path.resolve('tests/project-isolation/export-screen.cjs')),
      }),
    entry: path.resolve('dist-electron/film-studio-process.mjs'),
    packageDir: path.resolve('packages/film'),
    homeDir: path.join(root, 'film-studio'),
    browsersDir: path.join(root, 'browsers'),
  });
  const store = new ProjectStore(root);
  const service = new EditNodes(store, host, importAsset);
  const { id: projectId } = await store.initialize('X');
  const origin = (await host.ensure()).origin;
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const requests = [];
  const local = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, origin);
    requests.push({ method: init?.method ?? 'GET', path: u.pathname });
    return local(url, { ...init, redirect: 'error' });
  };
  const boundary = path.join(root, 'boundary.json');
  const data = {
    phases: [],
    pid: process.pid,
    mode,
    projectId,
    requests,
    renders: [],
    writes: [],
    accesses: [],
    navigation: [],
    boundaries: [],
  };
  const fromDisk = async () => JSON.parse(await fs.readFile(path.join(root, 'projects', projectId + '.json'), 'utf8'));
  let turn;
  try {
    let nodeId, filmId, base, exportId;
    if (mode === 'restart') {
      const event = JSON.parse(await fs.readFile(boundary, 'utf8'));
      assert.equal(event.projectId, projectId);
      ({ nodeId, filmId, base, exportId } = event);
    } else {
      filmId = randomUUID();
      const dir = path.join(root, 'films', filmId);
      await image(dir);
      const initial = await editProjectFilm(dir, null, ops);
      base = initial.rev;
      exportId = randomUUID();
      const node = { ...createNode('video'), title: 'probe' };
      nodeId = node.id;
      node.edit = { owner: nodeId, projectId: filmId, timelineFingerprint: base, sources: [] };
      await store.dispatch({ type: 'create_node', node }, projectId);
    }
    Object.assign(data, { nodeId, filmId, base, exportId });
    const film = () => readProjectFilm(path.join(root, 'films', filmId));
    const disk = await fromDisk();
    assert.deepEqual(rows(disk), []);
    data.start = disk.revision;
    store.subscribeCommitted(p => data.writes.push({ projectId: p.id, revision: p.revision, outputs: rows(p) }));
    const get = store.get.bind(store);
    store.get = (id, ...rest) => {
      data.accesses.push(id);
      return get(id, ...rest);
    };
    const select = store.select.bind(store);
    store.select = id => {
      data.navigation.push(id);
      return select(id);
    };
    const start = host.startExport.bind(host);
    host.startExport = async (...args) => {
      const job = await start(...args);
      data.renders.push({
        id: job.id,
        rev: (await readProjectFilm(args[0])).rev,
        ...(mode === 'settings' ? { settings: args[1] } : {}),
      });
      return job;
    };
    let stopped = false;
    const publish = service.addExport.bind(service);
    service.addExport = async (id, target, input, ...args) => {
      assert.equal(id, projectId);
      assert.equal(target, nodeId);
      const file = input.file;
      const before = await movie(root, file);
      const markers = await proofFiles(root);
      const checkpoint = {
        before,
        registered: markers.map(m => ({ status: m.status, artifact: m.artifact })),
        rev: (await film()).rev,
        outputs: rows(await fromDisk()),
      };
      data.boundaries.push(checkpoint);
      if (mode !== 'restart') data.phases.push(mode === 'resume' ? 'persistArtifact' : 'buildArtifact');
      if (!stopped && mode !== 'restart' && mode !== 'settings') {
        stopped = true;
        if (mode === 'resume') {
          await host.stop();
          data.studioExited = true;
          writeFileSync(boundary, JSON.stringify(data), { flag: 'wx' });
          process.kill(process.pid, 'SIGKILL');
          throw Error('Writer survived SIGKILL');
        }
        if (mode === 'missing') await fs.rename(file, file + '.moved');
        else if (mode === 'truncated') await fs.truncate(file, Math.floor(before.size / 2));
        else {
          assert.equal(mode, 'hash');
          const bytes = await fs.readFile(file);
          const header = bytes.indexOf('ftyp');
          assert.ok(header >= 4);
          bytes[header + 11] ^= 1;
          await fs.writeFile(file, bytes);
          const changed = await movie(root, file);
          checkpoint.decodedAfter = changed;
          assert.equal(changed.size, before.size);
          assert.notEqual(changed.sha256, before.sha256);
        }
        data.phases.push('corruptBeforePublish');
        const after = await fs.readFile(file).catch(e => {
          if (e.code !== 'ENOENT') throw e;
          return null;
        });
        checkpoint.after = after && { sha256: createHash('sha256').update(after).digest('hex'), size: after.length };
      }
      return publish(id, target, input, ...args);
    };
    const request = { projectId, nodeId, exportId, base };
    const onRestart = mode === 'restart';
    const validateDesktop = () => assert.equal(store.currentId, projectId);
    const republish = () =>
      service.recoverExport(request, validateDesktop, async digest => {
        data.confirmations.push(digest);
        return true;
      });
    data.confirmations = [];
    if (!onRestart) {
      turn = new ProjectTurn(
        store.runtimes,
        { projectId, chatId: randomUUID(), turnId: randomUUID() },
        () => store.navigationToken,
      );
      await turn.ready();
    }
    const access = { reads: new Map(), subject: randomUUID(), scoped: true, validate: () => turn.assert(true) };
    if (mode === 'settings') {
      const submit = options => turn.run(store, true, () => service.exportFilm(projectId, nodeId, options, access));
      // The Studio options object is captured before the first await.
      const settings = { kind: 'video', fps: 30 };
      const initial = submit(settings);
      settings.fps = 24;
      const first = await initial;
      const reordered = await submit({ fps: 30, kind: 'video' });
      assert.equal(reordered.exportId, first.exportId);
      assert.equal(reordered.duplicate, true);
      data.receipt = (await service.readFilm(projectId, nodeId, access)).exportReceipt;
      assert.equal(data.receipt.exportId, first.exportId);
      assert.equal(data.receipt.status, 'published');
      await assert.rejects(submit({ kind: 'video', fps: 24 }), e => {
        data.mismatch = e.code;
        return e.code === 'VERSION_CONFLICT';
      });
      assert.deepEqual(data.renders[0].settings, { kind: 'video', fps: 30 });
      data.results = [first, reordered];
      data.outputs = rows(await fromDisk());
      data.versions = versions(await fromDisk());
      assert.equal(data.outputs.length, 1);
      assert.deepEqual(data.versions, [first.assetId]);
      assert.equal(data.boundaries.length, 1);
      assert.equal(data.renders.length, 1);
      await fs.writeFile(path.join(root, 'result.json'), JSON.stringify(data));
      return;
    }
    const read = async () =>
      onRestart
        ? service.recoverExport(request, validateDesktop)
        : ((await service.readFilm(projectId, nodeId, { ...access, exportId })).exportReceipt ?? null);
    const send = () =>
      onRestart
        ? republish()
        : turn.run(store, true, () =>
            service.exportFilm(projectId, nodeId, { kind: 'video' }, { ...access, operationId: exportId, base }),
          );
    data.prior = await read();
    if (mode === 'restart') data.phases.push('restart');
    data.results = [];
    for (let i = 0; i < 2; i++) {
      try {
        data.results.push(await send());
      } catch (error) {
        data.results.push({ error: error.message, code: error.code });
      }
    }
    data.final = await read();
    data.phases.push(mode === 'restart' ? 'publishTwice' : 'reconcile');
    data.rev = (await film()).rev;
    const after = await fromDisk();
    data.end = after.revision;
    data.outputs = rows(after);
    data.versions = versions(after);
    data.artifacts = await Promise.all(
      data.outputs.map(async o =>
        createHash('sha256')
          .update(await fs.readFile(after.assets[o.assetId].path))
          .digest('hex'),
      ),
    );
    if (mode === 'restart')
      data.movies = await Promise.all(data.outputs.map(o => movie(root, after.assets[o.assetId].path)));
    await fs.writeFile(path.join(root, 'result.json'), JSON.stringify(data));
  } finally {
    turn?.revoke();
    await host.stop();
  }
}

main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
