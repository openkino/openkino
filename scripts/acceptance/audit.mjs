// Run in a separate, read-only verifier. Validate real file bytes before
// constructing an evidence receipt. Never import files from the run.
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { digest } from './manifest.mjs';
import { decide, fields } from './gate.mjs';
import { policy } from './policy.mjs';
import { spec, registration } from './registry.mjs';
import { fileURLToPath } from 'node:url';
export const bytes = (dir, path) => {
  if (!/^[a-zA-Z0-9_.-]+(\/[a-zA-Z0-9_.-]+)*$/.test(path) || path.split('/').some(k => k === '..' || k === '.'))
    throw Error('Invalid evidence path');
  const location = join(dir, path);
  if (!lstatSync(location).isFile() || realpathSync(location) !== location) throw Error('Untrusted file ' + path);
  return readFileSync(location);
};
export function verifyEvidence(folder) {
  const dir = realpathSync(folder);
  const load = name => JSON.parse(bytes(dir, name));
  const b = load('batch.json'),
    rows = load('index.json');
  const valid = (ok, k) => {
    if (!ok) throw Error(k);
  };
  valid(
    !b.filter.length &&
      same(
        b.resolved,
        rows.map(r => r.caseId),
      ),
    'partial run or missing result',
  );
  valid(
    digest(JSON.stringify(b.artifacts)) === b.artifactDigest && digest(JSON.stringify(b.suite)) === b.suiteDigest,
    'build identity',
  );
  const receipts = {};
  for (const row of rows) {
    const id = row.caseId,
      item = spec.cases.find(c => c.id === id);
    valid(
      item && fields.every(k => b[k] === row[k]) && same(row.environment, b.environment) && row.platform === b.platform,
      'foreign result ' + id,
    );
    const contract = registration(item, b.platform);
    valid(
      contract.key === row.key && row.evidenceUri === id + '/files.json' && same(row, load(id + '/result.json')),
      'index mismatch ' + id,
    );
    const manifest = bytes(dir, row.evidenceUri);
    valid(digest(manifest) === row.evidenceSha256, 'invalid proof index ' + id);
    const entries = JSON.parse(manifest);
    valid(Object.keys(entries).length > 0, 'missing evidence ' + id);
    for (const [file, sha] of Object.entries(entries))
      valid(digest(bytes(dir, id + '/' + file)) === sha, 'damaged evidence ' + id + '/' + file);
    const data = load(id + '/observed.json');
    valid(
      entries['observed.json'] &&
        same(data.item, item) &&
        same(data.errors, row.errors) &&
        same(
          data.control,
          spec.detectorControls.find(x => x.parentId === id),
        ),
      'observation mismatch ' + id,
    );
    if (row.status === 'pass') {
      valid(
        data.observed.length &&
          data.errors.length === 0 &&
          same([...row.variants].sort(), contract.variants.sort()) &&
          same(contract.assertions, row.assertions),
        'incomplete result ' + id,
      );
      for (const v of contract.variants) {
        const file =
          item.requirement === 'X02'
            ? 'decision.json'
            : item.requirement === 'X01'
              ? v + '/host.json'
              : id === 'R01-MASK' || v === 'adapter'
                ? 'observed.json'
                : v + '/env.json';
        valid(entries[file], 'missing variant proof ' + id + ' ' + file);
        if (contract.hardware) {
          const { gpu } = load(id + '/' + file);
          valid(
            gpu?.gpu_compositing === 'enabled' && gpu.rasterization === 'enabled',
            'software renderer ' + id + '/' + v,
          );
        }
      }
      if (data.control) {
        const detected =
          id === 'R01-MASK'
            ? data.observed[0]['half-line'].failures.includes('body')
            : id === 'R10-STEER' || id === 'R05-500R1H'
              ? data.observed.at(-1).caught.length
              : Object.keys(entries).some(k => k.endsWith('/fault.json') && load(id + '/' + k).caught?.length);
        valid(detected, 'missing negative control ' + id);
      }
    }
    receipts[b.platform + '/' + row.evidenceUri] = manifest.toString();
  }
  return { b, rows, receipts };
}
export function localDecision(folder, root = resolve('.')) {
  const { b, rows, receipts } = verifyEvidence(folder);
  const expected = policy(root, b);
  const own = expected.cases.filter(c => c.platform === b.platform);
  const binding = Object.fromEntries(fields.map(k => [k, b[k]]));
  const run = {
    binding,
    currentBase: b.baseSha,
    reviewed: false,
    review: null,
    protectionVerified: false,
    mode: 'full',
    retry: 'none',
    rows: rows.map(r => ({ ...r, evidenceUri: b.platform + '/' + r.evidenceUri })),
    shards: [],
    suites: [],
  };
  const decision = decide(expected, run, uri => Buffer.from(receipts[uri]));
  const missing = own.filter(c => !rows.some(r => r.key === c.key)).map(x => x.key);
  return {
    binding,
    platform: b.platform,
    expectedOnHost: own.length,
    records: rows.length,
    missing,
    failures: rows.filter(r => r.status !== 'pass').map(r => r.key),
    verifiedFiles: Object.values(receipts).reduce((n, r) => n + Object.keys(JSON.parse(r)).length, 0),
    decision,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = localDecision(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
  if (!result.decision.allow) process.exitCode = 1;
}
