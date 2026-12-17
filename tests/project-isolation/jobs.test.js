import { beforeAll, afterAll, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { build } from 'esbuild';
import design from './pr5.json';
import { digest, platform } from './job-platform';

const deadline = design.fixture.deadlineMs.integration;
const temp = () => fs.mkdtemp(join(tmpdir(), 'jobs-'));
let directory;
beforeAll(async () => {
  directory = await temp();
  await build({
    entryPoints: ['tests/project-isolation/job-child.js'],
    outfile: join(directory, 'child.cjs'),
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    packages: 'external',
    bundle: true,
    define: { 'import.meta.env.DEV': 'false', __OPENKINO_DISTRIBUTION__: 'false', __STUDIO_NATIVE_BUILD__: '{}' },
  });
});
afterAll(async () => {
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});
const phases = {
  T10: ['startJob', 'injectAtBoundary', 'settle', 'inspectLedger'],
  T11: ['acceptAndLoseAck', 'restart', 'reconcileOriginal'],
  T12: ['persistHandle', 'interrupt', 'resumeOriginal'],
  T13: ['submit', 'mutateTarget', 'deliver'],
  J01: ['persistIntent', 'terminate', 'competeForClaim'],
  J02: ['requestOperation', 'injectDuplicate', 'inspectLedger'],
  J03: ['receiveResult', 'terminateAtBoundary', 'recoverTwice'],
  J04: ['persistLimitedGrant', 'dispose', 'deliver', 'reacquire', 'dispose'],
  J05: ['acceptJob', 'invalidateBeforeCommit', 'replayDelivery'],
  J06: ['persistFirstResult', 'restart', 'inspectRemaining'],
  J07: ['requestCancel', 'interleaveReply', 'reconcile'],
};
const termination = {
  'T12-restart': 'accepted',
  'J01-valid': 'intent',
  'J01-invalid': 'intent',
  'J02-lease': 'claimed',
  'J03-partial': 'receive',
  'J03-verified': 'verified',
  'J03-registered': 'registered',
  'J06-boundary': 'upstream',
};
const read = async (root, name) => JSON.parse(await fs.readFile(join(root, name + '.json'), 'utf8'));

async function run(root, server, id, mode, extra = '') {
  const exit = await new Promise((done, reject) =>
    execFile(
      process.execPath,
      [join(directory, 'child.cjs'), root, String(server.port), id, mode, extra],
      {
        env: {
          PATH: process.env.PATH,
          HOME: root,
          TMPDIR: root,
          USERPROFILE: root,
          NODE_PATH: resolve('node_modules'),
        },
        timeout: deadline * 2,
      },
      (err, stdout, stderr) =>
        err && !err.signal && !err.code ? reject(Error(stderr)) : done(err?.signal ?? err?.code ?? 0),
    ),
  );
  const detail = await read(root, mode);
  return { ...detail, exit, ledgerLength: server.ledger.length };
}

async function cold(root, server) {
  const { x, y } = await read(root, 'ids');
  const files = await fs.readdir(join(root, 'projects'));
  const projects = [];
  for (const file of files.filter(name => name.endsWith('.json'))) {
    const p = await read(root, 'projects/' + file.slice(0, -5));
    const node = p.nodes.find(n => n.id === 'probe');
    if (p.id !== x && p.id !== y && !node) continue;
    const media = [];
    for (const asset of Object.values(p.assets).filter(a => a.source === 'openkino')) {
      const bytes = await fs.readFile(asset.path);
      const meta = await sharp(bytes).metadata();
      media.push({ id: asset.id, size: bytes.length, sha: digest(bytes), width: meta.width, height: meta.height });
    }
    projects.push({
      id: p.id,
      name: p.name,
      revision: p.revision,
      instance: p.jobInstance,
      output: node?.assetId,
      locked: node?.locked,
      prompt: node?.prompt,
      inputs: p.edges.length,
      ref: p.nodes.find(n => n.id === 'ref')?.title,
      media,
      tasks: p.tasks.map(t => ({
        id: t.id,
        remote: t.providerRequestId,
        status: t.status,
        phase: t.jobPhase,
        instance: t.jobInstance,
        deliveryPending: t.agentDeliveryPending,
        conflict: t.writeConflict,
        assets: t.resultAssetIds,
        stage: t.stage,
      })),
    });
  }
  const saved = [];
  for (const name of await fs.readdir(join(root, 'assets'))) {
    if (!name.endsWith('.png')) continue;
    const sha = digest(await fs.readFile(join(root, 'assets', name)));
    if ([...server.blobs.values()].some(b => digest(b) === sha)) saved.push({ name, sha });
  }
  return { x, y, projects, saved };
}

function inspect(row, trace) {
  const {
    id,
    group,
    params: { variant, pause },
  } = row;
  const { runs, ledger } = trace;
  const { projects, x, y, saved } = trace.cold;
  const X = projects.find(p => p.id === x),
    Y = projects.find(p => p.id === y);
  const events = runs.flatMap(r => r.events);
  const all = type => events.filter(e => e.type === type);
  const one = type => {
    const found = all(type);
    expect(
      found.map(e => e.type),
      type,
    ).toHaveLength(1);
    return found[0];
  };
  const remote = event => ledger.filter(e => e.event === event);
  const job = X?.tasks[0];
  const accepted = remote('accepted').length,
    settlements = remote('settled').length;
  const createRequests = remote('create').length,
    reposts = createRequests - new Set(remote('create').map(e => e.key)).size;
  const uniqueCharges = new Set(remote('settled').map(e => e.requestId));
  const duplicateSettlements = settlements - uniqueCharges.size;
  const Xwrites = all('binding').filter(e => e.project === x).length;
  const Ywrites = all('binding').filter(e => e.project === y).length;
  const unauthorizedWrites = all('binding').filter(
    e =>
      !e.original ||
      !e.allowed ||
      (e.scope && e.scope !== e.project) ||
      (!['J02-scope'].includes(id) && e.project !== x),
  ).length;
  const requested = all('requested').map(e => e.project),
    selected = all('select').map(e => e.project);
  const global = {
    crossProjectAccess: all('access').filter(e => e.scope && e.scope !== e.project).length,
    unauthorizedWrites,
    unrequestedNavigation: selected.filter((project, index) => project !== requested[index]).length,
    duplicateCharges: duplicateSettlements,
  };
  trace.global = global;
  const state = job?.status === 'succeeded' ? 'completed' : (job?.phase ?? job?.status);
  const latest = runs.at(-1);
  const starts = all('start');
  const foreground = latest.selection === y ? 'Y' : latest.selection === x ? 'X' : latest.selection;
  const allMedia = projects.flatMap(p => p.media);
  const valid = allMedia.filter(m => m.width === 112 && m.height === 96 && remote('result').some(r => r.sha === m.sha));
  const active = projects.flatMap(p => p.tasks);
  const resultIds = active.flatMap(t => t.assets);
  let facts;
  switch (group) {
    case 'T10':
      facts =
        variant === 'cancel'
          ? { createRequests, settlements, state }
          : { createRequests, accepted, settlements, Xwrites, foreground };
      break;
    case 'T11':
      facts = { createRequests, accepted, reposts, state };
      break;
    case 'T12': {
      const original = remote('accepted')[0]?.requestId;
      facts = {
        sameRemoteId:
          !!original &&
          original === job.remote &&
          all('observers').every(o => o.task === job.id) &&
          [...remote('result'), ...remote('poll')].every(e => e.requestId === original),
        reposts,
        unauthorizedWrites,
        duplicateResults: Math.max(0, resultIds.length - 1),
      };
      break;
    }
    case 'T13':
      facts = { Xwrites, Ywrites, historyResults: job.assets.length };
      break;
    case 'J01':
      facts = { createRequests, accepted };
      break;
    case 'J02':
      if (variant === 'scope') {
        const queries = all('ownReceipt');
        facts = {
          jobs: active.length,
          accepted,
          foreignReceipts: queries.filter(q => q.task !== projects.find(p => p.id === q.project).tasks[0].id).length,
        };
      } else if (variant === 'twoUsers') {
        const other = one('unauthorized');
        facts = {
          foreignReceipts: Number(
            Boolean(other.receipt.taskId || other.receipt.result || other.receipt.state !== 'not_found'),
          ),
          accepted,
          createRequests,
        };
      } else
        facts = { jobs: active.length, accepted, settlements, changedRequestAccepted: Number(one('changed').accepted) };
      break;
    case 'J03':
      facts = {
        validResults: valid.length,
        badResultsPublished: allMedia.length - valid.length,
        bindings: Xwrites,
        reposts,
      };
      break;
    case 'J04':
      facts = {
        beforeInstancesX: Number(one('beforeReturn').state !== 'absent'),
        Xwrites,
        afterIdleInstancesX: Number(one('afterIdle').state !== 'absent'),
        navigations: events.slice(events.findIndex(e => e.type === 'beforeReturn')).filter(e => e.type === 'select')
          .length,
      };
      break;
    case 'J05': {
      const staleWrites = all('binding').length;
      facts =
        variant === 'race'
          ? {
              staleWrites,
              maxWritableX: Math.max(...all('runtime').map(r => r.live)),
              knownReceipts: all('originalReceipt').filter(e => e.taskId === job.id && e.state !== 'not_found').length,
              reposts,
            }
          : { staleWrites, deletedResurrections: Number(!!X && ['delete', 'sameName'].includes(variant)) };
      break;
    }
    case 'J06':
      facts = {
        storedResults: resultIds.length,
        downstreamCommits: Number(X.ref === 'downstream'),
        revivedTurns: runs
          .slice(1)
          .flatMap(r => r.events)
          .filter(e => e.type === 'turnLease').length,
        reposts,
      };
      break;
    case 'J07':
      facts = { state, duplicateSettlements, unauthorizedWrites };
      break;
    default:
      throw Error('Unmapped group');
  }
  trace.facts = facts;
  expect(global).toEqual(design.globalExpect);
  expect(facts).toEqual(row.expect);
  expect(starts[0].selection).toBe(x);
  expect(all('select').map(e => e.project)).toEqual(requested);
  expect(Y.prompt).toBe('B0');
  expect(all('access').length).toBeGreaterThan(0);
  expect(all('issued')[0].projectId).toBe(x);
  expect(runs.flatMap(r => r.background ?? [])).toEqual([]);
  expect(runs.flatMap(r => r.blocked ?? [])).toEqual([]);
  expect(reposts).toBe(0);
  expect(createRequests).toBe(accepted);
  expect(accepted).toBe(['T10-cancel', 'J01-invalid'].includes(id) ? 0 : id === 'J02-scope' ? 2 : 1);
  expect(settlements).toBeLessThanOrEqual(accepted);
  expect(Ywrites).toBe(id === 'J02-scope' ? 1 : 0);
  if (id !== 'J02-scope') {
    expect(Y.output).toBeUndefined();
    expect(Y.tasks).toHaveLength(0);
  }
  for (const item of active) {
    for (const asset of item.assets) {
      const file = valid.find(m => m.id === asset);
      expect(file).toBeDefined();
      expect(remote('result').some(r => r.requestId === item.remote && r.sha === file.sha)).toBe(true);
    }
  }
  if (group === 'T10') {
    expect(one('paused').hit).toBe(pause ?? 'before');
    expect(foreground).toBe('Y');
    expect(one('selected').project).toBe(y);
    expect(all('issued')).toHaveLength(1);
    if (variant !== 'cancel') {
      expect(events.indexOf(one('binding'))).toBeGreaterThan(events.indexOf(one('selected')));
      expect(job.assets).toEqual([X.output]);
      expect(valid).toHaveLength(1);
    } else expect(Xwrites).toBe(0);
  }
  if (group === 'T11') {
    expect(remote('lostAck')).toHaveLength(1);
    expect(remote('lookup').length).toBeGreaterThanOrEqual(1);
    expect(remote('lookup').every(e => e.key === remote('accepted')[0].key)).toBe(true);
    expect(remote('result')).toHaveLength(variant === 'found' ? 1 : 0);
    expect(all('issued')).toHaveLength(1);
  }
  if (group === 'T12') {
    const observation = one('observers');
    expect(observation.replies).toEqual([job.id, job.id]);
    expect(resultIds).toHaveLength(1);
    expect(valid).toHaveLength(1);
    if (variant === 'stop') one('turnStopped');
    if (variant === 'offline') expect(remote('poll').length).toBeGreaterThan(1);
  }
  if (group === 'T13') {
    one('manual');
    expect(valid).toHaveLength(1);
    expect(X.output).toBeUndefined();
    if (variant === 'locked') expect(X.locked).toBe(true);
    if (variant === 'removed') expect(X.prompt).toBeUndefined();
    if (variant === 'detached') expect(X.inputs).toBe(0);
  }
  if (group === 'J01') {
    expect(runs[0].ledgerLength).toBe(0);
    expect(one('contenders').count).toBe(2);
    expect(all('issued')[1].turnId).not.toBe(all('issued')[0].turnId);
    if (variant === 'valid') {
      expect(settlements).toBe(1);
      expect(job.assets).toHaveLength(1);
    } else expect(job.phase).toBe('awaiting_authorization');
  }
  if (group === 'J02') {
    expect(settlements).toBe(accepted);
    expect(valid).toHaveLength(accepted);
    if (variant === 'scope') expect(new Set(all('ownReceipt').map(q => q.task)).size).toBe(2);
    else if (variant === 'twoUsers') expect(one('unauthorized').accepted).toBe(false);
    else {
      const replies = all('contenders').at(-1);
      expect(replies.count).toBe(20);
      expect(new Set(replies.answers.map(a => a.task))).toEqual(new Set([job.id]));
      if (variant === 'replay') expect(one('replay').reply.replayed).toBe(true);
    }
  }
  if (group === 'J03') {
    expect(saved).toHaveLength(1);
    if (variant !== 'partial') expect(remote('download')).toHaveLength(2);
    expect(X.output).toBe(valid[0].id);
    expect(starts[2].projects.find(p => p.project === x).output).toBe(X.output);
    if (variant !== 'partial') expect(runs[0].sha).toBe(valid[0].sha);
    else expect(runs[0].written).toBeLessThan(runs[0].size);
  }
  if (group === 'J04') {
    expect(foreground).toBe('Y');
    expect(all('writeGrant').some(e => e.limited && e.valid)).toBe(true);
    expect(all('issued')).toHaveLength(1);
    expect(job.assets).toEqual([X.output]);
    expect(events.slice(events.indexOf(one('beforeReturn'))).some(e => e.type === 'runtime')).toBe(true);
  }
  if (group === 'J05') {
    expect(all('redelivery')).toHaveLength(2);
    if (variant === 'race') {
      expect(one('disposing').state).toBe('disposing');
      expect(one('arrival').state).toBe('disposing');
      expect(events.indexOf(one('publishBarrier'))).toBeLessThan(events.indexOf(one('revoked')));
      expect(job.assets).toHaveLength(1);
    } else if (variant === 'revoke') one('revoked');
    else {
      expect(one('deleted').hasX).toBe(false);
      if (variant === 'sameId' || variant === 'sameName') {
        const replacement = projects.find(p => p.id === latest.replacement);
        expect(replacement.id === x).toBe(variant === 'sameId');
        expect(replacement.name).toBe('A');
        expect(replacement.revision).toBe(one('replacement').revision);
        expect(replacement.output).toBeUndefined();
      }
    }
  }
  if (group === 'J06') {
    expect(job.deliveryPending).toBe(true);
    expect(one('pendingStep').target).toBe(x);
    expect(all('turnLease')).toHaveLength(1);
    expect(runs[0].task).toBe(job.id);
    expect(valid).toHaveLength(1);
  }
  if (group === 'J07') {
    one('cancelRequested');
    expect(remote('cancel')).toHaveLength(1);
    expect(all('redelivery')).toHaveLength(2);
    expect(Xwrites).toBe(variant === 'completed' ? 1 : 0);
    expect(settlements).toBe(variant === 'completed' ? 1 : 0);
    expect(remote('poll').length).toBeGreaterThan(1);
    const replies = all('afterDelivery');
    expect(replies).toHaveLength(2);
    expect(replies[0].tasks).toEqual(replies[1].tasks);
  }
}

for (const row of design.cases)
  it(
    `${row.id}`,
    async () => {
      const { id, group } = row;
      expect(row.phases).toEqual(phases[group]);
      const root = await temp(),
        server = await platform(id);
      const trace = { id, runs: [], ledger: server.ledger };
      try {
        const modes = ['start'];
        if (row.layer === '进程' || id === 'J02-lease') modes.push('restart');
        if (group === 'J03') modes.push('again');
        for (const mode of modes) {
          const result = await run(root, server, id, mode);
          trace.runs.push(result);
          expect(result.id).toBe(id);
          const stop = mode === 'start' && termination[id];
          expect(result.exit, result.error).toBe(stop ? 'SIGKILL' : 0);
          if (stop) expect(result.point).toBe(stop);
        }
        expect(new Set(trace.runs.map(r => r.pid)).size).toBe(modes.length);
        trace.cold = await cold(root, server);
        inspect(row, trace);
      } finally {
        if (process.env.OPENKINO_TEST_EVIDENCE === '1') console.log(JSON.stringify(trace));
        await server.close();
        await fs.rm(root, { recursive: true, force: true });
      }
    },
    deadline * 6,
  );

// Additional probes are deliberately outside the v3 row count.
for (const [id, extra, point] of [
  ['T11-unknown', 'unsupported'],
  ['J07-unknown', 'unsupported'],
  ['J05-revoke', 'reopen', 'revoked'],
  ['J05-sameId', 'reopen', 'restored'],
  ['T12-double', 'account', 'accepted'],
]) {
  it(
    id + ' ' + extra,
    async () => {
      const root = await temp(),
        server = await platform(id);
      const trace = { extra, idOverride: id, ledger: server.ledger, runs: [] };
      try {
        for (const mode of ['start', 'restart']) {
          const runResult = await run(root, server, id, mode, extra);
          trace.runs.push(runResult);
          expect(runResult.exit, runResult.error).toBe(mode === 'start' && point ? 'SIGKILL' : 0);
          if (mode === 'start' && point) expect(runResult.point).toBe(point);
        }
        const [first, last] = trace.runs;
        expect(first.pid).not.toBe(last.pid);
        expect(last.events.filter(e => e.type === 'turnLease')).toHaveLength(0);
        expect(last.background).toEqual([]);
        const remote = event => trace.ledger.filter(e => e.event === event);
        expect(remote('create')).toHaveLength(1);
        expect(remote('accepted')).toHaveLength(1);
        expect(remote('settled').length).toBeLessThanOrEqual(1);
        expect(remote('cancel')).toHaveLength(0);
        expect(remote('lookup')).toHaveLength(0);
        trace.cold = await cold(root, server);
        const X = trace.cold.projects.find(p => p.id === trace.cold.x),
          Y = trace.cold.projects.find(p => p.id === trace.cold.y);
        expect(Y.output).toBeUndefined();
        expect(X.output).toBeUndefined();
        expect(last.events.filter(e => ['select', 'binding'].includes(e.type))).toEqual([]);
        const task = X.tasks[0];
        if (extra === 'unsupported') {
          const observed = trace.runs.flatMap(r => r.events.filter(e => e.type === 'capabilities'));
          expect(observed.length).toBeGreaterThan(0);
          expect(observed.every(r => !r.cancel && !r.lookup)).toBe(true);
          expect(task.phase).toBe(id === 'T11-unknown' ? 'submit_unknown' : 'cancel_pending');
          expect(task.status).toBe('interrupted');
        } else if (extra === 'account') {
          expect(trace.ledger).toHaveLength(first.ledgerLength);
          expect(task.remote).toBe(remote('accepted')[0].requestId);
          expect(task.status).toBe('interrupted');
        } else if (id === 'J05-revoke') {
          expect(last.events.some(e => e.type === 'reloaded' && e.writable)).toBe(true);
          expect(task.instance).toBe(X.instance);
          expect(task.assets).toHaveLength(1);
          expect(X.media[0].id).toBe(task.assets[0]);
        } else {
          expect(task.instance).toBeDefined();
          expect(task.instance).not.toBe(X.instance);
          expect(X.revision).toBe(first.replacement.revision);
          expect(trace.ledger).toHaveLength(first.ledgerLength);
        }
      } finally {
        if (process.env.OPENKINO_TEST_EVIDENCE === '1') console.log(JSON.stringify(trace));
        await server.close();
        await fs.rm(root, { recursive: true, force: true });
      }
    },
    deadline * 5,
  );
}

// Use the actual production client (including POST hooks and parsing), with
// fetch and DNS isolated. Its capability set differs from the test adapter.
for (const scenario of [
  'sealed-pause',
  'sent-pause',
  'sent-resume',
  'sent-restart',
  'sealed-revoke',
  'sealed-price',
  'sealed-account',
  'sealed-cancel',
  'sealed-kill',
  'sent-revoke',
  'sent-account',
  'sent-cancel',
  'sent-kill',
  'known',
  'loss',
  'poll-cancel',
  'claim-account',
  'tamper',
  'reuse',
  'broken',
]) {
  it(
    'production ' + scenario,
    async () => {
      const root = await temp();
      const id =
        { loss: 'T11-unknown', 'poll-cancel': 'J07-unknown', tamper: 'J03-registered', reuse: 'J03-registered' }[
          scenario
        ] ?? 'T10-before';
      const server = await platform(id);
      const trace = { production: scenario, runs: [], ledger: server.ledger };
      try {
        const reason = {
          'sealed-kill': 'sealed',
          'sent-kill': 'sent',
          'sent-restart': 'accepted',
          known: 'accepted',
          'claim-account': 'intent',
          tamper: 'registered',
          reuse: 'registered',
        }[scenario];
        for (const mode of ['start', 'restart']) {
          const processResult = await run(root, server, id, mode, 'prod-' + scenario);
          trace.runs.push(processResult);
          expect(processResult.exit, processResult.error).toBe(mode === 'start' && reason ? 'SIGKILL' : 0);
          if (mode === 'start' && reason) {
            expect(processResult.point).toBe(reason);
            if (scenario === 'tamper') {
              const staged = await cold(root, server);
              expect(staged.saved).toHaveLength(1);
              await fs.writeFile(join(root, 'assets', staged.saved[0].name), 'damaged test data');
            }
          }
        }
        const [first, last] = trace.runs;
        expect(first.pid).not.toEqual(last.pid);
        const events = trace.runs.flatMap(r => r.events);
        const by = type => events.filter(e => e.type === type);
        const remote = name => server.ledger.filter(e => e.event === name);
        const capabilities = by('capabilities');
        expect(capabilities.length).toBeGreaterThan(0);
        expect(capabilities.every(e => e.production && !e.lookup && !e.cancel)).toBe(true);
        expect(remote('lookup')).toHaveLength(0);
        expect(remote('cancel')).toHaveLength(0);
        expect(by('select')).toHaveLength(0);
        // Input staging and paid generation are separate HTTP requests.
        expect(remote('upload')).toHaveLength(scenario === 'claim-account' ? 0 : 1);
        const noPost = scenario.startsWith('sealed-') || scenario === 'claim-account';
        expect(remote('create')).toHaveLength(noPost ? 0 : 1);
        expect(remote('accepted')).toHaveLength(noPost ? 0 : 1);
        expect(remote('settled').length).toBeLessThanOrEqual(noPost ? 0 : 1);
        if (scenario !== 'claim-account') {
          const seals = by('sealed');
          expect(seals).toHaveLength(1);
          expect(seals[0].phase).toBe('submit_unknown');
          expect(seals[0].persisted).toBe(true);
          if (!noPost) expect(remote('create')[0].key).toBe(seals[0].task);
        }
        if (scenario.startsWith('sent-') || scenario.startsWith('sealed-') || scenario === 'poll-cancel')
          expect(by('paused').map(e => e.hit)).toEqual([scenario.split('-')[0]]);
        trace.cold = await cold(root, server);
        const X = trace.cold.projects.find(p => p.id === trace.cold.x);
        const Y = trace.cold.projects.find(p => p.id === trace.cold.y);
        expect(Y.output).toBeUndefined();
        expect(Y.tasks).toHaveLength(0);
        expect(X.tasks).toHaveLength(1);
        const task = X.tasks[0];
        if (scenario.endsWith('-account')) {
          expect(by('foreign')).toEqual([
            {
              type: 'foreign',
              history: 0,
              project: 0,
              backgroundRead: false,
              receipt: false,
              get: false,
              list: 0,
              submitted: false,
              claimed: false,
            },
          ]);
          expect(by('retryGuard')).toEqual([
            { type: 'retryGuard', refused: 'Task unavailable in the current account', cards: [] },
          ]);
          expect(last.ledgerLength).toBe(first.ledgerLength);
          expect(last.events.filter(e => e.type === 'wire')).toHaveLength(0);
          expect(remote('poll')).toHaveLength(0);
        }
        if (scenario === 'sealed-price') expect(by('quote').map(e => e.price)).toEqual([2, 9]);
        expect(trace.runs.flatMap(r => r.background ?? [])).toEqual([]);
        if (!scenario.endsWith('-account')) expect(trace.runs.flatMap(r => r.blocked ?? [])).toEqual([]);
        if (['sent-cancel', 'poll-cancel', 'loss', 'sealed-kill', 'sent-kill'].includes(scenario)) {
          expect(task.status).toBe('interrupted');
          expect(by('retryGuard')).toEqual([
            {
              type: 'retryGuard',
              refused: 'Check the original request before starting a new paid job',
              cards: [{ retry: false }],
            },
          ]);
        }
        if (scenario === 'known' || scenario === 'reuse' || scenario === 'broken') {
          if (scenario === 'known') {
            expect(first.handle).toBe(task.remote);
            expect(by('credential').map(e => [e.account, e.renewed])).toEqual([
              ['first', false],
              ['first', true],
            ]);
          }
          if (scenario === 'broken') {
            expect(by('disconnect')).toHaveLength(1);
            expect(first.projects.find(p => p.project === X.id).tasks[0].status).toBe('interrupted');
            expect(remote('download').map(e => e.offset)).toEqual([0, 0, expect.any(Number)]);
          } else expect(remote('download')).toHaveLength(2);
          expect(by('binding')).toHaveLength(1);
          expect(task.phase).toBe('completed');
          expect(task.assets).toEqual([X.output]);
          expect(X.media).toHaveLength(1);
          expect(remote('poll').every(e => e.requestId === task.remote)).toBe(true);
          expect(remote('settled')).toHaveLength(1);
        } else {
          expect(by('binding')).toHaveLength(0);
          expect(X.output).toBeUndefined();
          if (['loss', 'sent-kill', 'sealed-kill'].includes(scenario)) expect(task.phase).toBe('submit_unknown');
          if (['poll-cancel', 'sent-cancel'].includes(scenario)) expect(task.phase).toBe('cancel_pending');
          if (scenario === 'sealed-cancel') expect(task.status).toBe('cancelled');
          if (['sealed-price', 'sealed-account', 'sealed-revoke'].includes(scenario)) {
            expect(task.status).toBe('failed');
            expect(task.remote).toBeUndefined();
          }
          if (scenario === 'claim-account') expect(task.phase).toBe('awaiting_authorization');
          if (['sealed-pause', 'sent-pause', 'sent-resume', 'sent-restart'].includes(scenario)) {
            const changed = by('policy');
            expect(changed.map(e => e.paused)).toEqual(scenario === 'sent-resume' ? [true, false] : [true]);
            expect(by('policyRestart')).toEqual([{ ...changed.at(-1), type: 'policyRestart' }]);
            expect(last.events.filter(e => e.type === 'turnLease')).toHaveLength(0);
            if (noPost) {
              expect(task.status).toBe('failed');
              expect(task.remote).toBeUndefined();
              expect(remote('poll')).toHaveLength(0);
            } else {
              expect(task.status).toBe('succeeded');
              expect(task.conflict).toBe('BACKGROUND_PAUSED');
              expect(task.assets).toHaveLength(1);
              expect(task.assets).toEqual(X.media.map(m => m.id));
              expect(task.remote).toBe(remote('accepted')[0].requestId);
              expect(remote('poll').map(e => e.requestId)).toEqual([task.remote]);
              expect(remote('settled')).toHaveLength(1);
              const source = server.blobs.get(task.remote);
              const middle = Math.floor(source.length / 2);
              const sha = digest(source);
              expect(remote('download')).toEqual(
                [0, middle].map(offset => {
                  const chunk = source.subarray(offset, offset === 0 ? middle : source.length);
                  return { event: 'download', requestId: task.remote, offset, size: chunk.length, sha: digest(chunk) };
                }),
              );
              expect(by('wire').filter(e => e.pathname === '/' + task.remote + '.png')).toEqual([
                { type: 'wire', pathname: '/' + task.remote + '.png', method: 'GET' },
              ]);
              expect(by('received')).toEqual([{ type: 'received', requestId: task.remote, size: source.length, sha }]);
              expect(trace.cold.saved.map(f => f.sha)).toEqual([sha]);
              expect(X.media).toMatchObject([{ size: source.length, sha }]);
              expect(task.stage).toBeUndefined();
              if (scenario === 'sent-restart') expect(first.handle).toBe(task.remote);
            }
          }
          if (scenario === 'sent-revoke') {
            expect(task.assets).toHaveLength(1);
            expect(task.phase).toBe('completed');
          }
          if (scenario === 'tamper') {
            expect(task.status).toBe('interrupted');
            expect(task.assets).toEqual([]);
            expect(remote('download')).toHaveLength(2);
          }
          if (scenario === 'sent-account') {
            expect(task.remote).toBe(remote('accepted')[0].requestId);
            const owner = await run(root, server, id, 'owner', 'prod-' + scenario);
            trace.runs.push(owner);
            expect(owner.exit, owner.error).toBe(0);
            expect(owner.events.filter(e => e.type === 'turnLease')).toHaveLength(0);
            expect(owner.events.filter(e => e.type === 'binding')).toHaveLength(1);
            expect(remote('create')).toHaveLength(1);
            expect(remote('poll').map(e => e.requestId)).toEqual([task.remote]);
            expect(remote('settled')).toHaveLength(1);
            trace.returned = await cold(root, server);
            const result = trace.returned.projects.find(p => p.id === X.id);
            expect(result.tasks[0].phase).toBe('completed');
            expect(result.tasks[0].assets).toEqual([result.output]);
          }
        }
      } finally {
        if (process.env.OPENKINO_TEST_EVIDENCE === '1') console.log(JSON.stringify(trace));
        await server.close();
        await fs.rm(root, { recursive: true, force: true });
      }
    },
    deadline * 5,
  );
}
