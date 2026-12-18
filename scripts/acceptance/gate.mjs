// No imports from the application or the checkout under test. Only a protected
// caller may supply policy and readEvidence. Never derive either from rows.
import { isDeepStrictEqual as equal } from 'node:util';
import { createHash } from 'node:crypto';
export const sha = data => createHash('sha256').update(data).digest('hex');
const present = value => typeof value === 'string' && !!value.trim();
const sorted = values => [...values].sort();
const sameSet = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.length > 0 && new Set(a).size === a.length && equal(sorted(a), sorted(b));
export const fields = [
  'baseSha',
  'headSha',
  'candidateSha',
  'treeSha',
  'batchId',
  'buildId',
  'manifestDigest',
  'artifactDigest',
  'suiteDigest',
  'planDigest',
  'policyDigest',
];
const reason = {
  baseSha: 'base advanced',
  headSha: 'source changed',
  candidateSha: 'wrong candidate',
  treeSha: 'wrong tree',
  batchId: 'mixed batches',
  suiteDigest: 'unapproved assertions',
  policyDigest: 'unapproved workflow',
  planDigest: 'plan changed',
};
export function decide(expected, run, readEvidence) {
  const errors = new Set();
  const reject = (msg, key = '') => errors.add(key ? msg + ' ' + key : msg);
  const evidence = [];
  const checkBinding = (data, key) => {
    const product = expected.products?.[key?.split('/')[0]];
    for (const k of fields) {
      const want =
        product && ['buildId', 'manifestDigest', 'artifactDigest'].includes(k) ? product[k] : expected.binding[k];
      if (!present(want) || want !== data?.[k]) reject(reason[k] ?? 'mixed build', key);
    }
  };
  const proof = (record, key) => {
    try {
      const bytes = readEvidence(record.evidenceUri, key);
      if (
        !Buffer.isBuffer(bytes) ||
        !bytes.length ||
        !present(record.evidenceUri) ||
        sha(bytes) !== record.evidenceSha256
      )
        throw Error();
      evidence.push({ key, uri: record.evidenceUri, sha256: record.evidenceSha256 });
    } catch {
      reject('invalid evidence', key);
    }
  };
  try {
    const inventory = expected.cases.map(c => c.key);
    if (!inventory.length || new Set(inventory).size !== inventory.length) reject('empty or invalid inventory');
    checkBinding(run.binding, 'run');
    if (run.mode !== 'full') reject('not a full run');
    if (run.retry !== 'none') reject('partial retry');
    if (run.reviewed !== true || !equal(run.review, expected.review) || !present(expected.review))
      reject('unapproved assertions');
    if (run.protectionVerified !== true) reject('unverified protection');
    if (run.currentBase !== expected.binding.baseSha) reject('base advanced');
    if (
      !sameSet(
        expected.shards,
        run.shards.map(s => s.key),
      )
    )
      reject('shard inventory');
    for (const s of run.shards) {
      if (s.status !== 'pass') reject('shard ' + s.status, s.key);
      checkBinding(s, s.key);
    }
    if (
      !sameSet(
        expected.suites,
        run.suites.map(s => s.key),
      )
    )
      reject('suite inventory');
    for (const s of run.suites) {
      if (s.status !== 'pass') reject('existing suite failed', s.key);
      checkBinding(s, s.key);
      proof(s, s.key);
    }
    const byKey = new Map(expected.cases.map(c => [c.key, c]));
    const seen = new Set();
    for (const row of run.rows) {
      const key = row.key,
        entry = byKey.get(key);
      if (!entry) {
        reject('unexpected case', key);
        continue;
      }
      if (seen.has(key)) reject('duplicate case', key);
      seen.add(key);
      checkBinding(row, key);
      if (row.status !== 'pass' || !equal(row.errors, [])) reject('case ' + row.status, key);
      if (!Number.isFinite(row.durationMs) || row.durationMs < 0 || !row.observed?.length)
        reject('no observations', key);
      if (
        row.caseId !== entry.id ||
        row.platform !== entry.platform ||
        row.shard !== entry.shard ||
        !equal(row.variant, entry.params) ||
        !sameSet(entry.variants, row.variants)
      )
        reject('wrong variant', key);
      if (!sameSet(entry.assertions, row.assertions)) reject('missing assertion', key);
      if (
        !present(row.environment?.os) ||
        row.environment?.arch !== entry.arch ||
        row.environment?.network !== 'offline' ||
        row.environment?.isolatedProfile !== true ||
        row.environment?.billing !== false
      )
        reject('environment mismatch', key);
      if (entry.hardware) {
        const h = row.hardware;
        if (
          !h ||
          h.compositing !== 'enabled' ||
          h.rasterization !== 'enabled' ||
          h.exclusive !== true ||
          h.defaultBudget !== true ||
          h.lockedRefresh !== true ||
          !present(h.device) ||
          !equal(h, expected.hardware)
        )
          reject('hardware unavailable', key);
      }
      proof(row, key);
    }
    for (const key of inventory) if (!seen.has(key)) reject('missing case', key);
    if (new Set(evidence.map(e => e.uri)).size !== evidence.length) reject('shared evidence');
  } catch {
    reject('malformed run');
  }
  return { allow: !errors.size, reasons: [...errors], evidence: errors.size ? [] : evidence };
}
