// For a protected service consuming immutable, read-only *isolated executor*
// outputs. Its observations come from the scheduler and protection plane,
// never from the candidate or from a hosted diagnostic artifact.
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyEvidence, bytes } from './audit.mjs';
import { verifyClaim } from './attest.mjs';
import { policy } from './policy.mjs';
import { platforms, spec } from './registry.mjs';
import { fields, sha } from './gate.mjs';
const root = fileURLToPath(new URL('../..', import.meta.url));

export function verifyHost(folder, platform, context) {
  const dir = realpathSync(folder);
  assert.match(context.batchId, /^[\w.-]{6,80}$/);
  const stages = JSON.parse(bytes(dir, 'stages.json'));
  const { b, rows, receipts } = verifyEvidence(join(dir, 'cert', 'head-' + context.batchId));
  for (const k of ['batchId', 'candidateSha', 'treeSha', 'headSha', 'baseSha', 'platform']) {
    assert.equal(b[k], k === 'platform' ? platform : context[k], k);
    assert.equal(stages[k], b[k], k);
  }
  assert.equal(b.performanceBaseSha, spec.diagnosticBaseline);
  const manifest = bytes(dir, 'cert/build.json');
  assert.equal(sha(manifest), b.manifestDigest);
  const build = JSON.parse(manifest);
  assert.equal(build.id, b.buildId);
  assert.equal(build.suite, b.suiteDigest);
  const required = [...platforms[platform], 'acceptance-build', 'acceptance'];
  assert.deepEqual(stages.records.map(r => r.name).sort(), required.sort(), 'Unexpected stage inventory');
  const binding = Object.fromEntries(fields.map(k => [k, b[k]]));
  const suites = [];
  for (const record of stages.records) {
    assert.equal(record.code, 0, record.name);
    assert.equal(record.status, 'pass', record.name);
    assert.equal(record.log, record.name.replace(':', '-') + '.log');
    const log = bytes(dir, 'ci/' + record.log);
    assert.equal(sha(log), record.digest, 'Damaged log ' + record.log);
    if (platforms[platform].includes(record.name)) {
      const key = platform + '/ci/' + record.name,
        evidenceUri = platform + '/ci/' + record.log;
      // Keep the signed response small. Bind the verified log through its receipt.
      const receipt = JSON.stringify(record);
      receipts[evidenceUri] = receipt;
      suites.push({ ...binding, key, status: record.status, evidenceUri, evidenceSha256: sha(receipt) });
    }
  }
  const { buildId, manifestDigest, artifactDigest, candidateSha, batchId } = b;
  const product = { buildId, manifestDigest, artifactDigest, candidateSha, batchId };
  if (platform === 'darwin-arm64') {
    assert.equal(b.artifacts.package?.candidate, candidateSha);
    product.productionPackage = sha(JSON.stringify(b.artifacts.package));
  }
  return { binding, product, rows, receipts, suites };
}

// The caller may sign only a successful, fresh result. This module holds no key.
export function collect(folders, { context, rules, hardware, reviewedPolicy, executions }) {
  const products = {},
    receipts = {},
    rows = [],
    suites = [],
    shards = [];
  const expected = policy(root, context, hardware);
  assert.equal(reviewedPolicy, expected.review);
  assert.deepEqual(Object.keys(executions).sort(), expected.shards.slice().sort());
  for (const platform of Object.keys(platforms)) {
    const data = verifyHost(folders[platform], platform, context);
    products[platform] = data.product;
    Object.assign(receipts, data.receipts);
    suites.push(...data.suites);
    for (const key of expected.shards.filter(s => s.startsWith(platform + '/'))) {
      const execution = executions[key];
      assert.deepEqual(execution.product, data.product, 'Unexpected product ' + key);
      assert.equal(execution.retry, 'none');
      assert.equal(execution.mode, 'full');
      shards.push({ ...data.binding, key, status: execution.status });
    }
    for (const row of data.rows) {
      const entry = expected.cases.find(c => c.key === row.key);
      assert(entry && entry.platform === platform);
      if (entry.hardware) {
        assert.deepEqual(executions[entry.shard].hardware, hardware);
        assert.equal(row.environment.os, hardware.os);
      }
      rows.push({
        ...row,
        hardware: entry.hardware ? hardware : undefined,
        evidenceUri: platform + '/' + row.evidenceUri,
      });
    }
  }
  const hash = sha(JSON.stringify(products));
  const binding = { ...expected.binding, artifactDigest: hash, manifestDigest: hash, buildId: context.batchId };
  const run = {
    binding,
    mode: 'full',
    retry: 'none',
    currentBase: rules.base,
    review: reviewedPolicy,
    reviewed: rules.independentReview,
    protectionVerified: rules.requiredWorkflow,
    rows,
    suites,
    shards,
  };
  const claim = { context, issued: Date.now(), rules, hardware, reviewedPolicy, products, receipts, run };
  const decision = verifyClaim(claim, context, rules.hostedStatus);
  assert(decision.allow, decision.reasons.join(', '));
  return claim;
}
