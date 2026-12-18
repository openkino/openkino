// Offline ACP endpoint and transport disorder. The actual hub, runtime,
// writer, reducer, approvals and persisted chats still handle the events.
const delay = ms => new Promise(r => setTimeout(r, ms));
module.exports = ({ test, o }) => {
  const { params: p, fixture: f, id } = test,
    s = p.scenario;
  let loggedIn = false;
  const trace = (o.transport = []),
    adapter = (o.adapter = []);
  const now = () => Date.now();
  const record = (kind, data = {}) => adapter.push({ kind, at: now(), ...data });
  let withheld, started, source;
  let queued = false;
  const chan = {
    queued() {
      queued = true;
      record('queue-visible');
    },
    seed: async (chats, pid, cid, other) => {
      const time = now() - 310000;
      const append = (id, role, parts, start = time) =>
        chats.appendMessage(pid, cid, { id, role, createdAt: start, parts });
      const text = (text, id = 'body') => ({ type: 'text', text, id });
      for (const key of [cid, other]) await chats.rename(pid, key, 'Identical chat');
      await chats.appendMessage(pid, other, {
        id: 'elsewhere',
        role: 'user',
        createdAt: time - 100000,
        parts: [text('Independent')],
      });
      if (id.startsWith('R06')) {
        await append('old-user', 'user', [text('Legacy question')]);
        await append('old-reply', 'assistant', [
          text('History process', 'preface'),
          ...Array.from({ length: f.oldFailureCount }, (_, i) => ({
            id: 'failed-' + i,
            type: 'tool',
            status: 'error',
            name: 'read',
            input: { filePath: 'demo.txt' },
            output: 'offline failure ' + i,
            startedAt: time + 1000,
            endedAt: time + 2100,
          })),
          { ...text('Legacy answer [preview](report.png)'), endedAt: time + 1000 * f.oldDurationSec },
        ]);
      } else {
        for (let i = 0; i < 12; i++)
          await append('row-' + i, i % 2 ? 'assistant' : 'user', [
            text(
              'Row' +
                i +
                ' ' +
                (i === (test.variant === 'above' ? 1 : 3) && p.action === 'IMG'
                  ? '[photo](report.png)'
                  : i % 2
                    ? 'Local layout measurement. '.repeat(test.variant === 'wider' ? 8 : 5)
                    : 'Input sample'),
            ),
          ]);
      }
    },
    // A native session can serve several prompts. Observe each actual call
    // at the runtime boundary, independently of the ACP wire payload.
    invocation(cid, text, ctx) {
      record('invocation', { cid, text, turnId: ctx.turnId, request: ctx.clientRequestId });
    },
    session: async (rt, cid, ctx) => {
      source = rt;
      const latency = p.delayMs ?? { SWITCH: 1100, STOP: 750, QUEUE: 610, ORDER: 120, AUTH: 110 }[s] ?? 100;
      record('start', { cid, latency, turnId: ctx.turnId, request: ctx.clientRequestId });
      await delay(latency);
      // Only the two startup races need a barrier. Fixed-latency scenarios
      // keep their exact clocks. A missed action must fail, never fall through.
      if ((s === 'STOP' || s === 'QUEUE') && !o.wire.length) {
        const deadline = now() + 6000;
        const acted = () =>
          s === 'STOP'
            ? o.ipc.some(e => e.method === 'cancel')
            : queued && o.ipc.filter(e => e.intent === 'stage').length >= 2;
        while (!acted()) {
          if (now() >= deadline) throw Error('Missing startup action: ' + s);
          await delay(10);
        }
      }
      record('resume', { cid });
      if (s === 'AUTH' && !loggedIn) throw Error('Authentication required');
      if (rt.startupCancelled) return;
      const pending = [],
        waiting = [];
      const submit = entry => {
        if (waiting.length) waiting.shift()(entry);
        else pending.push(entry);
      };
      const update = update => submit({ kind: 'session_update', update });
      const reply = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
      rt.session = {
        sessionId: 'offline',
        dispose() {},
        nextUpdate: () => (pending.length ? Promise.resolve(pending.shift()) : new Promise(r => waiting.push(r))),
        prompt: async blocks => {
          const text = blocks[0].text;
          const n = o.wire.length + 1;
          record('prompt', { n, cid });
          o.wire.push({ kind: 'full', at: now(), cid, text, ids: [], images: [] });
          await delay(80);
          if (s === 'APP' || p.action === 'S') {
            record('tool', { name: 'new-read' });
            update({
              sessionUpdate: 'tool_call',
              toolCallId: 'new-read',
              title: 'read',
              status: 'completed',
              rawInput: { filePath: 'new.txt' },
              rawOutput: 'ok',
            });
            await delay(100);
            if (s === 'APP' || p.action === 'S') {
              const decision = await ctx.requestPermission({
                tool: 'read',
                target: 'new.txt',
                description: 'Local demo',
              });
              record('approval', { decision });
            }
          }
          reply('Reply ' + n);
          if (p.action === 'S')
            for (let i = 0; i < 6; i++) {
              await delay(60);
              reply(' streamed content '.repeat(4));
            }
          await delay(s === 'ORDER' ? 390 : 125);
          submit({ kind: 'stop' });
          record('end', { cid, n });
        },
      };
      rt.connection = { agent: { notify: async () => submit({ kind: 'stop' }) } };
    },
    async signIn() {
      record('login');
      loggedIn = true;
    },
    transmit(web, cid, event) {
      const send = (e, action = 'send') => {
        trace.push({ at: now(), action, cid, ...structuredClone(e) });
        web.send('agent:event', cid, e);
      };
      const e = structuredClone(event);
      if (e.type === 'running' && e.running) started = e;
      if (s === 'ORDER' && e.message?.role === 'user') {
        withheld = e;
        return;
      }
      if (s === 'ORDER' && e.type === 'part' && e.part?.text && withheld) {
        send(e);
        send(e, 'duplicate');
        const user = withheld;
        withheld = null;
        setTimeout(() => {
          send(user, 'late-user');
          send(user, 'duplicate');
        }, 210);
        return;
      }
      send(e);
      if (s === 'STOP' && e.type === 'running' && !e.running && started)
        setTimeout(() => send(started, 'late-start'), 90);
    },
    source: () => source,
  };
  return chan;
};
