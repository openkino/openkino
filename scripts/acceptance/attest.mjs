// Protection-plane code. Load only from the protected revision. This module
// has no signer, install step, or dependency on the PR filesystem.
import { verify, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decide, sha } from './gate.mjs';
import { policy } from './policy.mjs';
import { platforms } from './registry.mjs';
import assert from 'node:assert/strict';
const show = 'openkino-full-acceptance';
const root = fileURLToPath(new URL('../..', import.meta.url));
const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
export function authenticate(envelope, publicKey, context) {
  const key = createPublicKey(publicKey);
  assert.equal(key.asymmetricKeyType, 'ed25519');
  const bytes = Buffer.from(envelope.payload, 'base64');
  assert(verify(null, bytes, key, Buffer.from(envelope.signature, 'base64')), 'Invalid protected evidence signature');
  const claim = JSON.parse(bytes);
  assert.deepEqual(claim.context, context, 'Foreign run');
  assert(
    Number.isSafeInteger(claim.issued) && Math.abs(Date.now() - claim.issued) < 300000,
    'Expired control-plane observation',
  );
  return claim;
}
export function verifyClaim(claim, context, hosted) {
  const { run, receipts, rules, hardware, products } = claim;
  assert.equal(hosted, 'success', 'Hosted execution did not complete');
  assert.equal(rules.check, show);
  for (const rule of [
    'requiredWorkflow',
    'noBypass',
    'noDirectPush',
    'currentQueue',
    'independentReview',
    'isolatedExecution',
    'freshFullRun',
    'verifiedRawFiles',
    'candidateMatchesLandingTree',
    'boundCheckSource',
    'existingCI',
  ])
    assert.equal(rules[rule], true, 'Missing rule ' + rule);
  assert.equal(rules.target, context.baseRef);
  assert.equal(rules.head, context.headSha);
  assert.equal(rules.base, context.baseSha);
  assert.equal(rules.candidate, context.candidateSha);
  assert.deepEqual(Object.keys(products).sort(), Object.keys(platforms).sort());
  for (const p of Object.values(products)) {
    assert(
      hex(p.artifactDigest) &&
        hex(p.manifestDigest) &&
        p.buildId &&
        p.candidateSha === context.candidateSha &&
        p.batchId === context.batchId,
      'Invalid sealed build',
    );
  }
  assert(hex(products['darwin-arm64'].productionPackage), 'Missing package');
  assert(
    hardware?.os && hardware?.electron && hardware?.fonts && hardware?.refreshHz > 0 && hardware?.budgetBytes > 0,
    'Missing device attestation',
  );
  const rootDigest = sha(JSON.stringify(products));
  const expected = policy(
    root,
    { ...context, buildId: context.batchId, artifactDigest: rootDigest, manifestDigest: rootDigest },
    hardware,
  );
  expected.products = products;
  assert.equal(claim.reviewedPolicy, expected.review, 'Unreviewed tests or workflow');
  return decide(expected, run, uri => Buffer.from(receipts[uri]));
}

async function main() {
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH));
  const p = event.pull_request,
    m = event.merge_group;
  assert(Boolean(p) !== Boolean(m));
  const baseRef = p?.base.ref ?? m.base_ref.replace(/^refs\/heads\//, '');
  const baseSha = p?.base.sha ?? m.base_sha,
    headSha = p?.head.sha ?? m.head_sha,
    candidateSha = env.GITHUB_SHA;
  for (const rev of [baseSha, headSha, candidateSha]) assert.match(rev, /^[a-f0-9]{40}$/);
  if (m) assert.equal(m.head_sha, candidateSha);
  assert.match(env.GITHUB_REPOSITORY, /^[\w.-]+\/[\w.-]+$/);
  const batchId = env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT;
  assert.match(batchId, /^\d+-\d+$/);
  if (!env.CONTROL_ORIGIN || !env.CONTROL_PUBLIC_KEY)
    throw Error('No protected executor or verification key configured');
  const origin = new URL(env.CONTROL_ORIGIN);
  assert.equal(origin.protocol, 'https:');
  assert.equal(origin.href, origin.origin + '/');
  const json = async url => {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Error('Control-plane HTTP ' + r.status);
    return r.json();
  };
  const repo = env.GITHUB_REPOSITORY;
  const api = 'https://api.github.com/repos/' + repo;
  const treeSha = (await json(api + '/git/commits/' + candidateSha)).tree.sha;
  assert.match(treeSha, /^[a-f0-9]{40}$/);
  const context = { repo, baseRef, baseSha, headSha, candidateSha, treeSha, batchId };
  const envelope = await json(origin.origin + '/v1/runs/' + repo + '/' + batchId + '/' + candidateSha);
  const claim = authenticate(envelope, Buffer.from(env.CONTROL_PUBLIC_KEY, 'base64'), context);
  const result = verifyClaim(claim, context, env.HOSTED_STATUS);
  if (p) assert.equal((await json(api + '/pulls/' + p.number)).head.sha, headSha, 'Source advanced');
  assert.equal((await json(api + '/branches/' + encodeURIComponent(baseRef))).commit.sha, baseSha, 'Base advanced');
  console.log(JSON.stringify(result));
  if (!result.allow) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
