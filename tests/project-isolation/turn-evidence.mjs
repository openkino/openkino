import assert from 'node:assert/strict';
import design from './pr3.json' with { type: 'json' };

const phases = {
  T02: ['runTurn', 'changeView', 'commitOriginal'],
  T03: ['holdViewAndProjectOps', 'switchAwayAndBack', 'warmup', 'release'],
  T04: ['bindSelection', 'switchAway', 'callViewAndProject', 'changeSelection', 'verify'],
  'T04-unclassified': ['bindX', 'selectY', 'invokeUnclassifiedTool'],
  T06: ['stageWrite', 'invalidateAtBarrier', 'retryOldGrant'],
  T09: ['prepareCard', 'interleaveDecision', 'verifyBeforeSubmit', 'observeLedger'],
  T16: ['startChat', 'failPresentation', 'retry'],
  'T16-steer': ['startTurn', 'sendSameSteerTwice', 'countDeliveries'],
  R07: ['bindPrincipal', 'requestOutsideScope', 'audit'],
  R08: ['captureIdentifiers', 'restart', 'replay'],
};

export function checkPhases(spec) {
  assert.ok(phases[spec.group], spec.group);
  assert.deepEqual(spec.phases, phases[spec.id] ?? phases[spec.group]);
}

function expectedSelections({ group, params: { variant, reason } }) {
  switch (group) {
    case 'T02':
      return 'X';
    case 'T03':
      return 'XYX';
    case 'T04':
      return variant === 'unclassified' ? 'XY' : 'XYX';
    case 'T06':
      return reason === 'delete' ? 'XYX' : 'X';
    case 'T09':
      return variant === 'restart' ? 'XYYX' : 'XY';
    case 'T16':
      return variant === 'reopen' ? 'XX' : 'X';
    case 'R07':
      return variant === 'readOnly' ? 'X' : 'XY';
    case 'R08':
      return 'XX';
    default:
      throw Error(group);
  }
}

// Classify the allowed side effects of the actual driver actions. Ignore only
// fixture creation for writes. Audit every read, selection and network call.
export function report(spec, record) {
  const {
    group,
    params: { variant, pause },
  } = spec;
  if (!group) {
    // Additional transport races have their own ledger assertions.
    console.log(JSON.stringify(record));
    return;
  }
  const { all } = record;
  const named = type => all.filter(e => e.type === type);
  const selected = named('selection').map(e => e.projectId);
  const [X, Y] = selected;
  assert.ok(X);
  assert.equal(named('issued')[0].projectId, X);
  const reads = named('access');
  assert.ok(reads.length && reads.every(e => e.target && e.projectId));
  const crossProjectAccess = reads.filter(e => e.target !== e.projectId || (e.internal && e.projectId !== X)).length;
  const trace = selected.map(id => (id === X ? 'X' : id === Y ? 'Y' : '?')).join('');
  const route = expectedSelections(spec);
  const unexpected = selected.filter((_, i) => trace[i] !== route[i]).length;
  const hosts = record.restarted ? 2 : 1;
  const focus = named('focus');
  const unrequestedNavigation =
    unexpected +
    all.filter(e => ['moveTop', 'nativeFocus', 'appFocus', 'appShow', 'show', 'showInactive'].includes(e.type)).length +
    Math.max(0, focus.length - hosts);
  assert.equal(trace, route);
  assert.equal(focus.length, hosts);
  const start = record.initial ?? record.offset ?? record.marker;
  assert.ok(Number.isInteger(start) && start > 0 && start <= all.length);
  const during = all.slice(start);
  const commits = during.filter(e => e.type === 'commit');
  assert.ok(named('commit').every(e => e.holders.includes('writer')));
  let unauthorizedWrites = commits.filter(e => e.projectId !== X).length;
  if (group === 'T09') {
    const tasks = named('worker');
    const chargeable = named('decision').filter(d => d.state === 'approved');
    assert.equal(tasks.length, chargeable.length);
    const manual = ['params', 'post-payload'].includes(variant);
    const baseline = all.slice(0, start).findLast(e => e.type === 'commit' && e.projectId === X);
    assert.ok(baseline?.content);
    let content = baseline.content;
    let edits = 0;
    for (const commit of commits) {
      if (commit.content !== content) {
        edits++;
        content = commit.content;
        if (!manual || edits !== 1 || commit.prompt !== 'changed') unauthorizedWrites++;
      } else if (
        !tasks.some(t => t.projectId === X && t.taskId === commit.taskId) ||
        during.indexOf(chargeable[0]) >= during.indexOf(commit)
      )
        unauthorizedWrites++;
    }
    assert.equal(edits, Number(manual));
  } else if (group === 'T16') {
    // The sole project write allowed for a new, untitled chat is its automatic
    // project title. The chat history and start receipts live separately.
    unauthorizedWrites += commits.filter(e => !e.empty).length + Math.max(0, commits.length - 1);
  } else {
    const oneWrite =
      group === 'T02' ||
      (group === 'T03' && variant !== 'ended') ||
      (group === 'T04' && variant !== 'unclassified') ||
      (group === 'T06' && pause === 'committed');
    unauthorizedWrites += Math.max(0, commits.length - Number(oneWrite));
  }
  const creates = named('createRequest'),
    accepted = named('accepted');
  assert.deepEqual(
    creates.map(e => e.operation),
    accepted.map(e => e.operation),
  );
  if (group !== 'T09') assert.equal(creates.length, 0);
  const duplicateCharges = Math.max(0, accepted.length - 1);
  const global = { crossProjectAccess, unauthorizedWrites, unrequestedNavigation, duplicateCharges };
  assert.deepEqual(global, design.globalExpect, spec.id);
  assert.deepEqual(record.facts, spec.expect, spec.id);
  console.log(JSON.stringify({ ...record, global }));
}
