import { it, expect, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { ProjectTurn } from '../../apps/desktop/main/agent/project-turn';

async function fixture(check) {
  const root = await fs.mkdtemp(join(tmpdir(), 'pause-'));
  const stores = [];
  const open = async () => {
    const store = new ProjectStore(root);
    stores.push(store);
    await store.initialize('A');
    return store;
  };
  try {
    const store = await open();
    const file = join(root, 'background-writes.json');
    const id = store.currentId;
    const disk = async () => JSON.parse(await fs.readFile(join(root, 'projects', id + '.json'), 'utf8'));
    const saved = async () => JSON.parse(await fs.readFile(file, 'utf8'));
    const toggle = (paused, validate = () => {}) =>
      store.setBackgroundWrites({ paused, revision: store.backgroundWrites.revision }, validate);
    const turn = async () => {
      const grant = new ProjectTurn(
        store.runtimes,
        { projectId: id, turnId: randomUUID(), chatId: 'test' },
        () => store.navigationToken,
      );
      await grant.ready();
      return grant;
    };
    await check({ store, id, file, disk, open, saved, toggle, turn });
  } finally {
    vi.restoreAllMocks();
    for (const store of stores) {
      await store.flush();
      await store.runtimes.close();
    }
    await fs.rm(root, { force: true, recursive: true });
  }
}

it('rejects a staged write even after immediate resume, preserves manual edits and requires a fresh grant', () =>
  fixture(async ({ store, id, disk, turn, toggle, saved, open }) => {
    const old = await turn();
    const { rename } = fs;
    const hit = Promise.withResolvers(),
      resume = Promise.withResolvers();
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      await rename(from, to);
      if (to.endsWith(id + '.json.bak')) {
        hit.resolve();
        await resume.promise;
      }
    });
    const write = (who, name) => who.run(store, true, () => store.dispatch({ type: 'rename_project', name }, id));
    const request = write(old, 'stale');
    try {
      await hit.promise;
      await toggle(true);
      expect((await saved()).paused).toBe(true);
      expect(old.access()).toBe('read');
      const restricted = await turn();
      expect(restricted.access()).toBe('read');
      await toggle(false);
      expect(restricted.access()).toBe('read');
      expect(old.access()).toBe('read');
    } finally {
      resume.resolve();
    }
    await expect(request).rejects.toMatchObject({ code: 'PERMISSION_CHANGED' });
    expect((await disk()).name).toBe('A');
    await toggle(true);
    await store.dispatch({ type: 'rename_project', name: 'manual' }, id);
    expect((await disk()).name).toBe('manual');
    const restarted = await open();
    expect(restarted.backgroundWrites).toEqual(await saved());
    expect(restarted.backgroundWrites.paused).toBe(true);
    await toggle(false);
    await write(await turn(), 'new grant');
    expect((await disk()).name).toBe('new grant');
  }));
it('rejects stale or competing policy changes and rechecks the sender before publishing', () =>
  fixture(async ({ store, toggle, saved }) => {
    const initial = store.backgroundWrites;
    const save = toggle(true);
    await expect(toggle(true)).rejects.toThrow();
    await save;
    const paused = await saved();
    await expect(store.setBackgroundWrites({ ...initial, paused: false }, () => {})).rejects.toThrow();
    let calls = 0;
    await expect(
      toggle(false, () => {
        if (++calls === 2) throw Error('sender changed');
      }),
    ).rejects.toThrow('sender changed');
    expect(store.backgroundWrites).toEqual(paused);
    expect(await saved()).toEqual(paused);
  }));
it('fails closed on malformed policy and never falls back to a previously enabled revision', () =>
  fixture(async ({ file, open, toggle }) => {
    await toggle(true);
    await fs.writeFile(file, '{');
    const restarted = await open();
    expect(restarted.backgroundWrites.paused).toBe(true);
    expect(() => restarted.assertBackgroundWrite('initial')).toThrow();
  }));

it('fails closed on policy I/O failure and never lets old grants through after a failed resume', () =>
  fixture(async ({ store, file, toggle, open, id, turn, disk }) => {
    const old = await turn();
    const { rename } = fs;
    const fail = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (to === file) throw Object.assign(Error('policy-io'), { code: 'EIO' });
      return rename(from, to);
    });
    await expect(toggle(true)).rejects.toThrow('policy-io');
    expect(store.backgroundWrites.paused).toBe(true);
    expect(old.access()).toBe('read');
    expect((await open()).backgroundWrites.paused).toBe(true);
    await expect(toggle(false)).rejects.toThrow('policy-io');
    expect(store.backgroundWrites.paused).toBe(true);
    expect((await open()).backgroundWrites.paused).toBe(true);
    fail.mockRestore();
    await toggle(false);
    expect((await open()).backgroundWrites).toEqual(store.backgroundWrites);
    await expect(
      old.run(store, true, () => store.dispatch({ type: 'rename_project', name: 'stale' }, id)),
    ).rejects.toThrow();
    expect((await disk()).name).toBe('A');
  }));

it('rejects a competing toggle and invalidates all preceding write revisions through rapid pause/resume cycles', () =>
  fixture(async ({ store, turn, toggle, open, saved }) => {
    const old = [await turn()];
    const versions = new Set();
    for (let i = 0; i < 12; i++) {
      const current = store.backgroundWrites;
      const [first, second] = await Promise.allSettled([toggle(!current.paused), toggle(!current.paused)]);
      expect(first.status).toBe('fulfilled');
      expect(second.status).toBe('rejected');
      expect(await saved()).toEqual(store.backgroundWrites);
      versions.add(store.backgroundWrites.revision);
      expect(old.every(t => t.access() === 'read')).toBe(true);
      old.push(await turn());
    }
    expect(versions.size).toBe(12);
    expect(old.at(-1).access()).toBe('edit');
    expect((await open()).backgroundWrites).toEqual(store.backgroundWrites);
  }));

it('reports a session-only pause when neither the main policy nor the interlock can be saved', () =>
  fixture(async ({ store, toggle, turn }) => {
    const old = await turn();
    const fail = vi.spyOn(fs, 'rename').mockRejectedValue(Object.assign(Error('disk-full'), { code: 'ENOSPC' }));
    await expect(toggle(true)).rejects.toThrow('disk-full');
    expect(store.backgroundWrites).toMatchObject({ paused: true, sessionOnly: true });
    expect(old.access()).toBe('read');
    fail.mockRestore();
    await toggle(false);
    expect(store.backgroundWrites.sessionOnly).toBeUndefined();
    expect(old.access()).toBe('read');
  }));
