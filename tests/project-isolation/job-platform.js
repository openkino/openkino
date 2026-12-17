// The server lives outside every app process. It counts every create attempt,
// even when the provider recognizes a duplicate or loses its response.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export async function platform(id) {
  const ledger = [];
  const holding = Promise.withResolvers();
  const orders = new Map();
  const blobs = new Map();
  const replies = new Map();
  const errors = [];
  const log = (event, data) => ledger.push({ event, ...data });
  const complete = order => {
    if (order.state === 'accepted') {
      order.state = 'completed';
      log('settled', { requestId: order.requestId });
    }
  };

  async function handle(req, res) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const { key, requestId } = body;
    const send = value => res.end(JSON.stringify(value));
    if (req.url === '/upload') {
      const input = JSON.stringify(body.input);
      assert.match(input, /data:image\/png;base64,/);
      log('upload', { digest: digest(input), bytes: input.length });
      if (id === 'T10-upload') {
        replies.set('upload', () => send({ uploaded: digest(input) }));
        res.writeHead(200);
        return res.flushHeaders();
      }
      return send({ uploaded: digest(input) });
    }
    if (req.url === '/create') {
      assert.ok(key && body.input.uploaded);
      log('create', { key, digest: body.input.uploaded });
      if (!orders.has(key)) {
        const number = orders.size + 1;
        const order = { requestId: 'remote-' + number, key, state: 'accepted' };
        orders.set(key, order);
        log('accepted', { ...order });
        const bytes = await sharp({
          create: { width: 112, height: 96, channels: 3, background: { r: 12, g: number * 23, b: 32 } },
        })
          .png()
          .toBuffer();
        blobs.set(order.requestId, bytes);
      }
      const order = orders.get(key);
      if (id.startsWith('T11-') || (id.startsWith('S01-') && order.requestId === 'remote-3')) {
        log('lostAck', { key });
        return res.destroy();
      }
      if (id === 'T10-sent') {
        replies.set(key, () => send(order));
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.flushHeaders();
      }
      return send(order);
    }
    if (req.url === '/ack') {
      replies.get(key)();
      replies.delete(key);
      return send({});
    }
    if (req.url === '/lookup') {
      log('lookup', { key });
      return send(id === 'T11-unknown' ? null : (orders.get(key) ?? null));
    }
    const order = [...orders.values()].find(item => item.requestId === requestId);
    assert.ok(order, 'No matching original order');
    const bytes = blobs.get(requestId);
    if (req.url === '/cancel') {
      log('cancel', { requestId });
      if (id === 'J07-unknown') return res.destroy();
      if (id === 'J07-completed') complete(order);
      if (order.state === 'accepted') order.state = 'cancelled';
      log('cancelReply', { requestId, state: order.state });
      return send(order);
    }
    if (req.url === '/status') {
      log('poll', { requestId, state: order.state });
      if (id.startsWith('S01-') && body.mode === 'start' && requestId === 'remote-2') {
        // This client dies with the original ID already saved, before a result.
        log('holding', { requestId });
        holding.resolve(requestId);
        return;
      }
      if (id === 'T12-offline' && body.mode === 'start') return res.destroy();
      // No cancel response can be inferred from a silent network. A client
      // which never requested cancellation also cannot get a fabricated ACK.
      if (
        id.startsWith('J07-') &&
        ledger.filter(e => e.event === 'poll').length > 1 &&
        (id === 'J07-unknown' || !ledger.some(e => e.event === 'cancel'))
      )
        return res.destroy();
      if (!id.startsWith('J07-') && !(id === 'T10-poll' && ledger.filter(e => e.event === 'poll').length === 1))
        complete(order);
      return send(order);
    }
    assert.equal(order.state, 'completed');
    if (req.url === '/result') {
      log('result', { requestId, sha: digest(bytes) });
      return send({ requestId, size: bytes.length, sha: digest(bytes) });
    }
    assert.equal(req.url, '/download');
    const half = Math.floor(bytes.length / 2);
    assert.ok(body.offset === 0 || body.offset === half);
    const chunk = bytes.subarray(body.offset, body.offset === 0 ? half : bytes.length);
    log('download', { requestId, offset: body.offset, size: chunk.length, sha: digest(chunk) });
    res.end(chunk);
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch(error => {
      errors.push(error);
      res.destroy();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    holding: holding.promise,
    ledger,
    blobs,
    close: async () => {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      if (errors.length) throw errors[0];
    },
  };
}
