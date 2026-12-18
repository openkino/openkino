export function checkTurns({ item, variant, frames, log, check, host, f }) {
  const { params: p } = item,
    s = p.scenario;
  const init = host.snapshots.find(t => t.tag === 'initial'),
    last = host.snapshots.at(-1);
  const own = frames.filter(r => r.session === init.chatId),
    base = own.find(r => r.tag === 'before'),
    end = frames.at(-1);
  const incoming = host.transport,
    old = init.transcript;
  const users = s === 'QUEUE' ? 2 : s === 'STOP' ? 0 : 1;
  const visible = own.filter(r => r.fail.length > base.fail.length);
  check(
    !!base.header && base.files === 1 && base.copy === 1 && base.expanded === String(!!p.open || s === 'APP'),
    'baseline history',
  );
  check(
    old[1].parts.filter(x => x.status === 'error').length === f.oldFailureCount &&
      old[1].parts.at(-1).endedAt - old[1].createdAt === f.oldDurationSec * 1000,
    'legacy sample',
  );
  check(
    own.every(
      r =>
        r.header === base.header &&
        r.expanded === base.expanded &&
        JSON.stringify(r.answer) === JSON.stringify(base.answer),
    ),
    'old toggle',
  );
  check(!visible.length, 'old exposed');
  // A different chat unmounts the original file card. On reopening it
  // waits for a fresh file lookup. It may never disappear once loaded.
  let mounted = false,
    loaded = false,
    lookups = 0;
  for (const frame of frames) {
    if (frame.session !== init.chatId) {
      mounted = false;
      continue;
    }
    if (!mounted) {
      loaded = s !== 'SWITCH' || !lookups;
      mounted = true;
      lookups++;
    }
    if (frame.files === 1) loaded = true;
    check(
      frame.copy === 1 &&
        (loaded ? frame.files === 1 && frame.old === base.old : frame.files === 0 && frame.tag === 'frame'),
      'history controls',
    );
  }
  if (s === 'SWITCH') check(lookups === 2 && loaded && end.files === 1, 'file remount');
  check(JSON.stringify(last.transcript.slice(0, 2)) === JSON.stringify(old), 'old persisted');
  check(
    host.adapter.every(r => r.kind !== 'tool' || r.name === 'new-read') &&
      !incoming.some(e => e.messageId === 'old-reply'),
    'old reruns',
  );
  check(!host.blocked.length && end.running === 'false' && !end.starting && !end.queue.length, 'settled');
  const added = last.transcript.slice(old.length);
  check(
    added.length === users * 2 && host.wire.length === users && end.rows.length === old.length + added.length,
    'delivered once',
  );
  const reqs = host.ipc.filter(q => q.intent === 'send').map(q => q.request);
  check(
    own.some(r => r.tag === 'frame'),
    'missing animation frames',
  );
  const seen = own.filter(r => r.starting);
  check(
    seen.every(r => reqs.includes(r.starting) && !r.rows.some(q => q.request === r.starting)),
    'pending identity',
  );
  if ((p.delayMs ?? 0) > 0 || ['STOP', 'QUEUE', 'ORDER', 'SWITCH'].includes(s)) check(seen.length > 0, 'pending row');
  for (let i = 0; i < users; i++) {
    const u = added[2 * i],
      a = added[2 * i + 1];
    const request = reqs[reqs.length - users + i];
    const tx = incoming.filter(e => e.clientRequestId === request);
    check(
      u?.role === 'user' &&
        u.clientRequestId === request &&
        u.turnId &&
        a?.turnId === u.turnId &&
        a.clientRequestId === request,
      'turn identity',
    );
    check(
      tx.length > 3 &&
        tx.every(e => e.turnId === u?.turnId && e.eventId && e.cid === init.chatId) &&
        tx.some(e => e.type === 'running' && !e.running) &&
        tx.every(e => e.chatId === init.chatId) &&
        tx.some(e => e.message?.id === u?.id) &&
        tx.some(e => e.message?.id === a?.id) &&
        tx.some(e => e.type === 'part' && e.messageId === a?.id) &&
        host.adapter.filter(
          e =>
            e.kind === 'invocation' &&
            e.request === request &&
            e.turnId === u?.turnId &&
            e.cid === init.chatId &&
            e.text === u?.parts[0]?.text &&
            e.at <= host.wire[i]?.at,
        ).length === 1,
      'event identity',
    );
    check(
      u?.parts[0]?.text === ['fresh one', 'fresh two'][i] && host.wire[i]?.text.includes(u?.parts[0]?.text),
      'wire order',
    );
    const row = end.rows[2 + i * 2];
    check(
      row?.id === u?.id &&
        row?.request === request &&
        row?.turn === u?.turnId &&
        end.rows[3 + i * 2]?.id === a?.id &&
        end.rows[3 + i * 2]?.turn === u?.turnId &&
        end.rows[3 + i * 2]?.request === request &&
        end.rows[3 + i * 2]?.text.includes('Reply ' + (i + 1)),
      'render order',
    );
  }
  check(
    own.every(
      r =>
        r.userCount <= users + 1 &&
        r.rows.every((q, i) => q.role !== 'assistant' || (i > 0 && r.rows[i - 1].role === 'user')),
    ),
    'unowned assistant',
  );
  if (p.delayMs !== undefined) {
    const opened = host.adapter.find(x => x.kind === 'start'),
      resumed = host.adapter.find(x => x.kind === 'resume');
    check(
      resumed?.at - opened?.at >= p.delayMs - 2 && host.adapter.filter(x => x.kind === 'prompt').length === 1,
      'latency',
    );
    if (p.delayMs >= 120)
      check(
        own.filter(r => r.t > opened.at + 55 && r.t < resumed.at).every(r => r.starting === reqs[0]) &&
          seen.length >= 2,
        'pending coverage',
      );
  }
  if (s === 'STOP')
    check(
      incoming.some(
        e =>
          e.action === 'late-start' &&
          e.eventId &&
          e.eventId === incoming.find(x => x.type === 'running' && x.running)?.eventId &&
          e.clientRequestId === reqs[0],
      ) &&
        own
          .filter(r => r.t > incoming.find(x => x.action === 'late-start')?.at)
          .every(r => r.running === 'false' && !r.starting) &&
        host.ipc.some(q => q.method === 'cancel') &&
        !seen.at(-1)?.rows.some(q => q.text.includes('fresh one')),
      'late cancellation',
    );
  if (s === 'AUTH')
    check(
      frames.find(r => r.tag === 'failed')?.text.includes('fresh one') &&
        host.adapter.filter(x => x.kind === 'login').length === 1 &&
        reqs.length === 2,
      'auth retry',
    );
  if (s === 'ORDER')
    check(
      incoming.some(e => e.action === 'duplicate') &&
        incoming.some(e => e.action === 'late-user') &&
        own.every(r => r.userCount > 1 || !r.rows.some(x => x.text.includes('Reply 1'))),
      'buffer',
    );
  if (s === 'QUEUE')
    check(
      own.some(
        r => r.queue.some(q => q.includes('fresh two')) && r.queuedRequests[0] === reqs[1] && r.starting === reqs[0],
      ) &&
        new Set(reqs).size === 2 &&
        host.ipc.find(x => x.request === reqs[1] && x.intent === 'stage')?.at <
          incoming.find(e => e.message?.role === 'user')?.at,
      'queue ownership',
    );
  if (s === 'APP')
    check(
      host.adapter.filter(x => x.kind === 'approval').length === 1 &&
        host.ipc.filter(q => q.method === 'resolveApproval').length === 1 &&
        host.adapter.filter(x => x.kind === 'tool').length === 1 &&
        frames.some(r => r.approval) &&
        added[1]?.parts.some(p => p.type === 'approval' && p.state === 'approved') &&
        !end.approval,
      'approval',
    );
  if (s === 'SWITCH')
    check(
      frames.some(
        r =>
          r.tag === 'awayEnd' &&
          r.session !== init.chatId &&
          r.rows.length === 1 &&
          r.rows[0].text.includes('Independent') &&
          !r.starting &&
          !r.error,
      ) &&
        frames.some(r => r.tag === 'back' && r.userCount === 2) &&
        host.snapshots.filter(q => q.tag === 'reopened').length === 2,
      'isolated restart',
    );
  if (variant === 'fault') check(visible.length === 1 && !end.fail.length, 'one frame only');
  return {
    exposure: visible.length,
    starting: seen.length,
    accepted: host.wire.length,
    injected: visible.length === 1 && !!log.injected && !end.fail.length,
  };
}
