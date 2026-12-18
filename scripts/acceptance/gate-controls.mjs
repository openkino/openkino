import { decide, sha } from './gate.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
// The miniature inventory is independent of the submitted three records.
// Never change its expectations when mutating a submitted run.
export function miniature(f) {
  const binding = {
    baseSha: 'base',
    headSha: 'head',
    candidateSha: f.candidate,
    treeSha: 'tree',
    batchId: f.batch,
    buildId: 'build',
    manifestDigest: 'manifest',
    suiteDigest: 'approved',
    planDigest: 'plan',
    policyDigest: 'policy',
    artifactDigest: 'package',
  };
  const hardware = {
    compositing: 'enabled',
    rasterization: 'enabled',
    exclusive: true,
    defaultBudget: true,
    lockedRefresh: true,
    device: 'synthetic',
  };
  const expected = {
    binding,
    hardware,
    review: 'two reviewers',
    shards: ['desktop'],
    suites: ['legacy'],
    cases: f.expectedIds.map(id => ({
      id,
      key: id,
      shard: 'desktop',
      arch: 'arm64',
      platform: 'darwin-arm64',
      hardware: true,
      params: { mode: 'full' },
      variants: ['cold', 'warm'],
      assertions: ['frames', 'clock'],
    })),
  };
  const logs = {};
  const entry = key => {
    const evidenceUri = key + '.json';
    logs[evidenceUri] = JSON.stringify({ key, candidate: f.candidate, batch: f.batch, observations: [1, 2] });
    return { ...binding, key, status: f.status, evidenceUri, evidenceSha256: sha(logs[evidenceUri]) };
  };
  const run = {
    binding,
    currentBase: 'base',
    mode: 'full',
    retry: 'none',
    review: 'two reviewers',
    reviewed: true,
    protectionVerified: true,
    suites: [entry('legacy')],
    shards: [{ ...binding, key: 'desktop', status: 'pass' }],
    rows: ['fixture-1', 'fixture-2', 'fixture-3'].map(caseId => ({
      ...entry(caseId),
      caseId,
      shard: 'desktop',
      platform: 'darwin-arm64',
      variant: { mode: 'full' },
      variants: ['cold', 'warm'],
      assertions: ['frames', 'clock'],
      errors: [],
      observed: [1, 2],
      durationMs: 20,
      hardware,
      environment: { os: 'test', arch: 'arm64', network: 'offline', isolatedProfile: true, billing: false },
    })),
  };
  return { expected, run: structuredClone(run), logs };
}
export function perturb({ run, expected, logs }, fault) {
  const r = run.rows[0];
  const experiments = {
    MISS: ['missing case', () => run.rows.pop()],
    DUP: ['duplicate case', () => run.rows.splice(1, 1, structuredClone(r))],
    SKIP: ['case skipped', () => (r.status = 'skipped')],
    TIME: ['case timeout', () => (r.status = 'timeout')],
    CANCEL: ['shard cancelled', () => (run.shards[0].status = 'cancelled')],
    ERR: ['case fail', () => (r.status = 'fail')],
    INFRA: ['hardware unavailable', () => (r.hardware = { ...r.hardware, compositing: 'software' })],
    BASE: ['base advanced', () => (run.currentBase = 'advanced')],
    HEAD: ['wrong candidate', () => (r.candidateSha = 'foreign')],
    HASH: ['plan changed', () => (r.planDigest = 'stale')],
    LOG: ['invalid evidence', () => (logs[r.evidenceUri] += 'x')],
    EMPTY: [
      'empty or invalid inventory',
      () => {
        expected.cases = [];
        run.rows = [];
      },
    ],
    GREEN: ['partial retry', () => (run.retry = 'failed-only')],
    WEAK: ['unapproved assertions', () => (r.suiteDigest = 'weakened')],
    OTHER: ['existing suite failed', () => (run.suites[0].status = 'fail')],
    CHG: [
      'not a full run',
      () => {
        run.mode = 'docs-only';
        run.rows = [];
      },
    ],
    REPLAY: ['mixed batches', () => (r.batchId = 'older')],
    OK: [null, () => {}],
  };
  const [reason, inject] = experiments[fault];
  inject();
  return reason;
}
export function exerciseGate(item, spec, folder) {
  const f = spec.fixtures[item.fixture];
  if (!f.syntheticOnly || !f.requiredEvidence) throw Error('Invalid micro fixture');
  const data = miniature(f);
  const reason = perturb(data, item.params.fault);
  const actual = decide(data.expected, data.run, uri => Buffer.from(data.logs[uri]));
  const ok =
    actual.allow === item.assertions.allow &&
    (reason
      ? actual.reasons.some(x => x.startsWith(reason)) && !actual.evidence.length
      : actual.evidence.length === f.expectedIds.length + 1);
  writeFileSync(join(folder, 'decision.json'), JSON.stringify({ ...data, reason, actual }, null, 2));
  return { ok, reason, actual };
}
