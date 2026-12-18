import { it, expect } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { spec, inventory } from '../scripts/acceptance/registry.mjs';
import { decide } from '../scripts/acceptance/gate.mjs';
import { miniature, perturb } from '../scripts/acceptance/gate-controls.mjs';
import { authenticate } from '../scripts/acceptance/attest.mjs';
const run = ({ expected, run, logs }) => decide(expected, run, k => Buffer.from(logs[k]));
const sample = () => miniature(spec.fixtures.门禁);
it.each(spec.cases.filter(x => x.requirement === 'X02'))('enforces $id with the real gate', item => {
  const fixture = sample();
  const reason = perturb(fixture, item.params.fault);
  const result = run(fixture);
  expect(result.allow).toBe(item.assertions.allow);
  if (reason) {
    expect(result.reasons.some(e => e.startsWith(reason))).toBe(true);
    expect(result.evidence).toHaveLength(0);
  } else expect(result.evidence).toHaveLength(4);
});
it.each([
  ['platform', r => (r.rows[0].platform = 'linux-x64')],
  ['unexpected variant', r => (r.rows[1].variants = ['warm', 'alien'])],
  ['missing assertion', r => (r.rows[1].assertions = [])],
  ['extra result', r => r.rows.push({ ...r.rows[0], key: 'fixture-x' })],
  ['partial', r => (r.rows = [])],
  ['different head', r => (r.rows[0].headSha = 'another')],
  ['different tree', r => (r.rows[2].treeSha = 'rebuild')],
  ['different package', r => (r.rows[1].artifactDigest = 'repack')],
  ['unlocked', r => (r.rows[1].hardware.lockedRefresh = false)],
  ['shared device', r => (r.rows[0].hardware.exclusive = false)],
  ['nondefault budget', r => (r.rows[0].hardware.defaultBudget = false)],
  ['invalid donor', r => (r.suites[0].batchId = 'prior')],
  ['corrupt manifest', r => (r.rows[2].manifestDigest = 'new')],
  ['approval missing', r => (r.reviewed = false)],
  ['no remote rules', r => (r.protectionVerified = false)],
  ['missing proof', r => delete r.rows[0].evidenceUri],
  ['incomplete workflow', r => (r.shards = [])],
  ['no suites', r => (r.suites = [])],
])('blocks %s', (_, damage) => {
  const data = sample();
  damage(data.run);
  expect(run(data).allow).toBe(false);
});
it('expands reviewed IDs independently for all current targets', () => {
  const { cases, suites, shards } = inventory();
  expect(
    cases
      .filter(x => x.platform === 'darwin-arm64')
      .map(x => x.id)
      .sort(),
  ).toEqual([...spec.mergePolicy.requiredIds].sort());
  expect(new Set(cases.map(x => x.key)).size).toBe(cases.length);
  expect(suites).toContain('darwin-arm64/ci/package:desktop');
  expect(shards).toContain('win32-x64/desktop');
  expect(shards).toContain('darwin-x64/desktop');
  expect(shards).toContain('linux-x64/integration');
});
it('rejects a self-signed verdict and a valid but replayed receipt', () => {
  const keys = generateKeyPairSync('ed25519');
  const ctx = { batchId: '100-1' };
  const body = Buffer.from(JSON.stringify({ context: ctx, issued: Date.now() }));
  const envelope = {
    payload: body.toString('base64'),
    signature: sign(null, body, keys.privateKey).toString('base64'),
  };
  const pub = key => key.export({ type: 'spki', format: 'pem' });
  expect(authenticate(envelope, pub(keys.publicKey), ctx).context).toEqual(ctx);
  expect(() => authenticate(envelope, pub(generateKeyPairSync('ed25519').publicKey), ctx)).toThrow();
  expect(() => authenticate(envelope, pub(keys.publicKey), { batchId: '100-2' })).toThrow();
});
