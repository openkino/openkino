// Mock only the session transport. Real turn assembly, reference resolution,
// attachment reads, IPC receipts, events and the chat writer run in the app.
const { createHash } = require('node:crypto');
module.exports = ({ api, config, o, save, wait, spec }) => {
  const trace = (o.transport = []);
  const env = { delay: 0 };
  const hash = x => createHash('sha256').update(Buffer.from(x.data, 'base64')).digest('hex');
  api.AcpRuntime.prototype.prepare = async () => {};
  api.AcpRuntime.prototype.ensureSession = async function (cid, ctx) {
    const pid = this.projectId;
    if (!ctx?.turnId) throw Error('Unknown prompt');
    const start = { pid, cid, at: Date.now(), delay: env.delay, turn: ctx.turnId, request: ctx.clientRequestId };
    trace.push(start);
    while (Date.now() - start.at < start.delay) await wait(start.delay - (Date.now() - start.at));
    start.resumed = Date.now();
    const pending = [],
      waiting = [];
    const put = msg => {
      if (waiting.length) waiting.shift()(msg);
      else pending.push(msg);
    };
    const reply = text => {
      trace.push({ pid, cid, at: Date.now(), text });
      put({
        kind: 'session_update',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
      });
    };
    const record = (kind, blocks) => {
      const text = blocks[0].text;
      o.wire.push({
        kind,
        pid,
        cid,
        at: Date.now(),
        turn: ctx.turnId,
        request: ctx.clientRequestId,
        text,
        ids: [...text.matchAll(/canonical: (.*)/g)].map(m => JSON.parse(m[1]).metadata.nodeId),
        images: blocks.slice(1).map(x => [x.mimeType, hash(x)]),
      });
      save();
    };
    this.steerable = true;
    this.childFailure = new Promise(() => {});
    this.sessionToken = ctx.mcpToken;
    this.session = {
      sessionId: 'offline',
      dispose() {},
      nextUpdate: () => (pending.length ? Promise.resolve(pending.shift()) : new Promise(r => waiting.push(r))),
      prompt: async blocks => {
        record('full', blocks);
        reply('Reply ' + config.i + '-' + o.wire.length + ' ');
        env.reply = reply;
        env.stop = () => {
          reply(' End of Alpha.');
          put({ kind: 'stop' });
          delete env.stop;
        };
      },
    };
    this.connection = {
      agent: {
        request: async (kind, q) => {
          record(kind, q.prompt);
          reply('Confirmed steer. ');
          return { outcome: 'accepted' };
        },
        notify: async () => env.stop?.(),
      },
    };
  };
  env.latency = spec.fixtures.轮次.latencyMs.find(x => x === 1650);
  return env;
};
