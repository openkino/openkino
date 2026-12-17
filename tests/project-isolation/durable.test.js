import { beforeAll, afterAll, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { createNode } from '../../packages/shared/domain/domain';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import design from './pr4.json';

const deadline = design.fixture.deadlineMs.integration;
const temp = () => fs.mkdtemp(path.join(tmpdir(), 'durable-'));
const hash = async file =>
  createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex');
let directory;
beforeAll(async () => {
  directory = await temp();
  await build({
    entryPoints: ['tests/project-isolation/durable-child.js'],
    outfile: path.join(directory, 'child.cjs'),
    platform: 'node',
    target: 'node22',
    packages: 'external',
    bundle: true,
    format: 'cjs',
    define: { 'import.meta.env.DEV': 'false', __OPENKINO_DISTRIBUTION__: 'false', __STUDIO_NATIVE_BUILD__: '{}' },
  });
});
afterAll(async () => {
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});
const phases = {
  D01: ['stageBeforeCommit', 'terminate', 'restartTwice'],
  D02: ['commitBeforeReply', 'terminate', 'recoverByOperation'],
  D03: ['injectWriteError', 'save', 'restoreStorage', 'retry'],
  D04: ['saveBase', 'stageDraft', 'terminate', 'reopen'],
};

async function child(root, id, mode, terminate = false) {
  const exit = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [path.join(directory, 'child.cjs'), root, id, mode],
      {
        env: {
          PATH: process.env.PATH,
          HOME: root,
          TMPDIR: root,
          USERPROFILE: root,
          NODE_PATH: path.resolve('node_modules'),
        },
        timeout: deadline,
      },
      (error, stdout, stderr) => {
        if (error && error.signal !== 'SIGKILL') return reject(Error(stderr || error.message));
        resolve(error?.signal ?? 0);
      },
    );
  });
  expect(exit).toBe(terminate ? 'SIGKILL' : 0);
  const event = JSON.parse(await fs.readFile(path.join(root, mode + '.json'), 'utf8'));
  expect(event.id).toBe(id);
  if (terminate) expect(event.point).toBe(mode);
  return { ...event, exit };
}

async function inject(root, id, probe, store, variant) {
  const [target, cause] = variant.split('-');
  const draft = target === 'draft';
  const primary = path.join(root, 'projects', id + '.json');
  let expectedId = null;
  const save = text =>
    draft
      ? store.saveTextDraft(id, probe.id, { base: { text: probe.text }, value: { text } }, expectedId)
      : store.dispatch({ type: 'patch_node', id: probe.id, patch: { text } }, id);
  if (draft) expectedId = (await save('prior')).id;
  const code = cause === 'full' ? 'ENOSPC' : 'EACCES';
  const commits = [];
  const off = store.subscribeCommitted(p => commits.push([p.id, p.nodes[0].text]));
  const before = await hash(primary);
  let injection,
    failed,
    successfulCalls = 0;
  const fail = file => {
    injection = { code, file: path.relative(root, file), target };
    throw Object.assign(Error(code), { code });
  };
  const { rename, open } = fs;
  try {
    fs.open = async (file, ...args) => {
      const handle = await open(file, ...args);
      if (
        args[0] === 'wx' &&
        ((target === 'record' && file.startsWith(primary + '.')) ||
          (draft && file.startsWith(path.join(root, 'drafts') + path.sep)))
      ) {
        handle.writeFile = async () => fail(file);
      }
      return handle;
    };
    // The version and record share one portable JSON document. Its rename
    // publishes the version rather than a second, independently mutable index.
    fs.rename = async (from, to) => (target === 'version' && to === primary ? fail(to) : rename(from, to));
    try {
      await save('after');
      successfulCalls++;
    } catch (error) {
      failed = error.message;
    }
  } finally {
    fs.rename = rename;
    fs.open = open;
  }
  const fresh = async () => {
    const reader = new ProjectStore(root);
    await reader.initialize();
    const formal = reader.get(id).nodes[0].text;
    return {
      hash: await hash(primary),
      formal,
      draft: draft ? (await reader.readTextDraft(id, probe.id))?.value?.text : undefined,
    };
  };
  const prior = await fresh();
  expect(injection?.code).toBe(code);
  expect(failed).toContain(code);
  expect(commits).toEqual([]);
  expect(store.get(id).nodes[0].text).toBe(probe.text);
  await save('after');
  const after = await fresh();
  off();
  expect(commits).toEqual(draft ? [] : [[id, 'after']]);
  expect(after.formal).toBe(draft ? probe.text : 'after');
  if (draft) expect(after.draft).toBe('after');
  return {
    trace: { injection, before, failed, prior, after, commits },
    facts: {
      falseSuccesses: successfulCalls,
      previousIntact: before === prior.hash && prior.formal === probe.text && (!draft || prior.draft === 'prior'),
      successfulSaves: draft ? Number(after.draft === 'after') : commits.length,
    },
  };
}

it.each(design.cases.filter(c => c.group.startsWith('D')))(
  '$id $title',
  async spec => {
    const root = await temp();
    try {
      const {
        group,
        params: { variant },
      } = spec;
      expect(spec.phases).toEqual(phases[group]);
      const store = new ProjectStore(root);
      const id = (await store.initialize('A')).id;
      const other = await store.create('B');
      await store.dispatch(
        { type: 'create_node', node: { ...createNode('text'), text: 'B0', title: 'probe' } },
        other.id,
      );
      const otherFile = path.join(root, 'projects', other.id + '.json');
      const control = await hash(otherFile);
      await store.select(id);
      const probe = { ...createNode('text'), title: 'probe', text: group === 'D04' ? 'V' : 'A0' };
      const input = { ...createNode('text'), title: 'input', text: 'I0' };
      const base = await store.dispatch(
        {
          type: 'batch',
          commands: [
            { type: 'create_node', node: probe },
            { type: 'create_node', node: input },
            { type: 'connect', edge: { id: 'dependency', source: input.id, target: probe.id, role: 'reference' } },
          ],
        },
        id,
      );
      const original = [id, base.revision, probe.text, [[input.id, probe.id]]];
      const events = [];
      for (const key of ['get', 'snapshot', 'select']) {
        const read = store[key].bind(store);
        store[key] = (...args) => {
          events.push([key, args[0]]);
          return read(...args);
        };
      }
      const off = store.subscribeCommitted(p => events.push(['commit', p.id, p.revision, p.nodes[0].text]));
      let trace, facts;
      if (group === 'D03') ({ trace, facts } = await inject(root, id, probe, store, variant));
      else {
        const stop = await child(root, id, variant, true);
        const cold = [];
        for (const mode of group === 'D04'
          ? ['draft']
          : group === 'D01'
            ? ['cold1', 'cold2']
            : ['recover1', 'recover2']) {
          const state = await child(root, id, mode);
          expect(state.disk).toEqual(state.current);
          cold.push(state);
        }
        trace = { original, stop, cold };
        expect(new Set([stop, ...cold].map(s => s.pid)).size).toBe(cold.length + 1);
        for (const step of [stop, ...cold]) events.push(...step.events);
        const commits = stop.events.filter(e => e[0] === 'commit');
        const actual = cold[0];
        if (group === 'D01') {
          expect(stop.primary).toEqual(original);
          expect(stop.staged[2]).toBe('A1');
          expect(stop.staged[1]).toBeGreaterThan(base.revision);
          for (const state of cold) {
            expect(state.current).toEqual(original);
            expect(state.status.state).not.toBe('completed');
          }
          facts = {
            originalCommits: commits.length,
            coldReads: cold.map(s => (s.current[2] === probe.text ? 'old' : 'other')),
            brokenRefs: cold.flatMap(s => s.current[3]).filter(([a, b]) => a !== input.id || b !== probe.id).length,
          };
        } else if (group === 'D02') {
          expect(stop.primary[2]).toBe('A1');
          expect(commits).toEqual([['commit', ...stop.primary]]);
          for (const state of cold) {
            expect(state.current).toEqual(stop.primary);
            expect(state.duplicate.replayed).toBe(true);
            expect(state.duplicate.state).toBe(state.status.state);
            expect(state.status.operationId).toBe('durable-probe');
          }
          facts = {
            originalCommits: commits.length,
            reapplied: cold.flatMap(s => s.events).filter(e => e[0] === 'commit').length,
            receipt: cold.every(
              s =>
                s.status.state === 'completed' &&
                s.status.result?.committed &&
                s.status.result.revision === stop.primary[1] &&
                s.duplicate.result?.committed,
            )
              ? 'committed'
              : actual.status.state,
          };
        } else {
          expect(actual.current).toEqual(original);
          if (variant === 'pre') expect(actual.draft).toBeFalsy();
          else expect(stop.ack.value.text).toBe('D');
          facts = {
            formal: actual.current[2],
            ...(variant === 'pre'
              ? { falseSuccesses: Number(Boolean(stop.ack)) }
              : { draft: actual.draft?.value?.text }),
          };
        }
      }
      off();
      for (const state of [trace.stop, ...(trace.cold ?? [])].filter(Boolean)) {
        const indexing = state.events.filter(e => e[2] === 'index');
        if (indexing.length)
          expect(indexing.map(([key, target]) => [key, target]).sort()).toEqual(
            [
              ['snapshot', id],
              ['snapshot', other.id],
            ].sort(),
          );
      }
      const global = {
        crossProjectAccess: events.filter(
          ([key, target, scope]) => ['get', 'snapshot'].includes(key) && target !== id && scope !== 'index',
        ).length,
        unauthorizedWrites: events.filter(([key, target]) => key === 'commit' && target !== id).length,
        unrequestedNavigation: events.filter(([key]) => key === 'select').length,
        duplicateCharges: events.filter(([key]) => key === 'request').length,
      };
      expect(await hash(otherFile)).toBe(control);
      if (process.env.OPENKINO_TEST_EVIDENCE === '1')
        console.log(JSON.stringify({ id: spec.id, trace, control, events, global, facts }));
      expect(global).toEqual(design.globalExpect);
      expect(facts).toEqual(spec.expect);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  },
  deadline * 4,
);
