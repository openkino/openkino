import assert from 'node:assert/strict';
import { existsSync, watch } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { profile, run, timeout } from './offline-desktop.mjs';
import { setupBrowser } from './export-fixture.mjs';

function until(root, marker) {
  return new Promise((resolve, reject) => {
    const watcher = watch(root, check);
    const timer = setTimeout(() => {
      watcher.close();
      reject(Error('No marker ' + marker));
    }, timeout);

    function check() {
      if (!existsSync(path.join(root, marker))) return;
      clearTimeout(timer);
      watcher.close();
      resolve();
    }

    check();
  });
}

await mkdir('.local-data', { recursive: true });
for (const held of [false, true]) {
  const root = await profile();
  const hold = path.join(root, 'hold-studio');
  try {
    await setupBrowser(root);
    if (held) await writeFile(hold, '1', { flag: 'wx' });
    const result = await run(root, false, async ({ app, pid }) => {
      await app.evaluate(() => globalThis.routing.startStudio());
      if (held) await until(root, 'paused-studio');
      else await app.evaluate(() => globalThis.routing.studioProbe());
      const stopped = app.evaluate((_, held) => globalThis.routing.stopStudio(held), held);
      try {
        if (held)
          await Promise.race([
            until(root, 'checked-studio'),
            stopped.then(() => assert.fail('Studio exited before release')),
          ]);
      } finally {
        if (held) await rm(hold, { force: true });
        await stopped;
      }
      const clock = await app.evaluate(() => globalThis.routing.exportClock);
      const trace = (await readFile(path.join(root, 'browser-timing.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map(line => JSON.parse(line));
      const events = [...trace, ...clock];
      const unique = stage => {
        const list = events.filter(e => e.stage === stage);
        assert.equal(list.length, 1, stage);
        return list[0];
      };
      const process = unique('studioChild').child;
      const chrome = unique('spawn').child;
      assert.equal(unique('spawn').pid, process);
      for (const [name, child] of [
        ['exit', chrome],
        ['close', chrome],
        ['studioChildExit', process],
        ['studioChildClose', process],
      ]) {
        const e = unique(name);
        assert.equal(e.child, child);
        assert.equal(e.code, 0);
        assert.equal(e.signal, null);
      }
      for (const stage of ['stderrClosed', 'stdoutClosed']) assert.equal(unique(stage).child, chrome);
      const order = [
        'launch',
        'spawn',
        'ready',
        ...(held ? ['stoppingStudio', 'quitReceived', 'launchDenied', 'startupReleased'] : []),
        'closing',
        'disconnected',
        'exit',
        'close',
        'closed',
        ...(held ? [] : ['stoppingStudio']),
        'studioChildExit',
        'studioExit',
      ];
      const times = order.map(s => unique(s).at);
      assert.deepEqual(
        times,
        times.toSorted((a, b) => a - b),
      );
      if (held) unique('repeatStopped');
      return { id: held ? 'held-stop' : 'normal-stop', pid, process, chrome, trace, clock };
    });
    console.log(JSON.stringify({ ...result, passed: true }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
