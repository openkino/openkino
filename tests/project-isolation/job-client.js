import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Only the CloudTransport port is replaced. Request admission, permissions,
// polling, import, publication, recovery and receipts are production code.
export function offlineTransport(port, mode, at, transport = fetch) {
  assert.match(port, /^[0-9]+$/);
  const send = (url, body, signal) =>
    transport('http://127.0.0.1:' + port + '/' + url, {
      method: 'POST',
      body: JSON.stringify({ ...body, mode }),
      signal,
      redirect: 'error',
    });
  const ask = async (...args) => (await send(...args)).json();
  return {
    async prepare(model, input, signal) {
      const upload = await send('upload', { model, input }, signal);
      if (await at('upload', signal)) await ask('ack', { key: 'upload' }, signal);
      return upload.json();
    },
    async submit(model, input, signal, { idempotencyKey: key }) {
      const reply = await send('create', { key, input, model }, signal);
      if (await at('sent', signal)) await ask('ack', { key }, signal);
      const { requestId } = await reply.json();
      return { requestId };
    },
    lookup: (key, signal) => ask('lookup', { key }, signal),
    cancel: ({ requestId }, signal) => ask('cancel', { requestId }, signal),
    async status({ requestId }, signal) {
      const result = await ask('status', { requestId }, signal);
      await at('poll', signal);
      return {
        status: result.state === 'completed' ? 'COMPLETED' : result.state === 'cancelled' ? 'CANCELLED' : 'IN_PROGRESS',
      };
    },
    async result({ requestId }, kind, signal) {
      const result = await ask('result', { requestId }, signal);
      return [{ ...result, kind, url: requestId, extension: '.png' }];
    },
    async download({ requestId, size, sha }, file, signal) {
      const chunk = async offset =>
        Buffer.from(await (await send('download', { requestId, offset }, signal)).arrayBuffer());
      const partial = await chunk(0);
      assert.ok(partial.length > 0 && partial.length < size);
      await fs.writeFile(file, partial);
      await at('receive', signal, { written: partial.length, size });
      await fs.appendFile(file, await chunk(partial.length));
      const bytes = await fs.readFile(file);
      assert.equal(bytes.length, size);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), sha);
      await at('ready', signal, { sha, size });
    },
  };
}

// At the production fetch boundary, translate the wire protocol to the
// loopback ledger. Never forward auth headers, cookies, origins or signed URLs.
export function gatewayFetch(port, mode, at, record) {
  assert.match(port, /^[0-9]+$/);
  const send = (name, body, signal) =>
    fetch('http://127.0.0.1:' + port + '/' + name, {
      method: 'POST',
      redirect: 'error',
      body: JSON.stringify({ ...body, mode }),
      signal,
    });
  let uploaded;
  return async (raw, init) => {
    const { hostname, pathname } = new URL(raw);
    const headers = new Headers(init.headers);
    const signal = init.signal;
    record('wire', { method: init.method ?? 'GET', pathname });
    if (hostname === 'cdn.example.com') {
      assert.equal(headers.has('Authorization'), false);
      const requestId = pathname.slice(1, -4);
      const body = await (await send('result', { requestId }, signal)).json();
      const download = async offset =>
        Buffer.from(await (await send('download', { requestId, offset }, signal)).arrayBuffer());
      const head = await download(0);
      await at('receive', signal, { written: head.length, size: body.size });
      const response = Buffer.concat([head, await download(head.length)]);
      assert.equal(response.byteLength, body.size);
      const sha = createHash('sha256').update(response).digest('hex');
      assert.equal(sha, body.sha);
      record('received', { requestId, size: response.length, sha });
      return new Response(response, { headers: { 'Content-Type': 'image/png' } });
    }
    assert.equal(hostname, 'desktop.openkino.app');
    assert.equal(headers.has('Authorization'), true);
    if (pathname.endsWith('/media/upload')) {
      const input = 'data:image/png;base64,' + Buffer.from(init.body).toString('base64');
      ({ uploaded } = await (await send('upload', { input }, signal)).json());
      return Response.json({ url: 'https://cdn.example.com/input.png' });
    }
    if (pathname.endsWith('/images/generations')) {
      assert.ok(JSON.stringify(JSON.parse(init.body)).includes('https://cdn.example.com/input.png'));
      const key = headers.get('Idempotency-Key');
      const order = await (await send('create', { key, input: { uploaded } }, signal)).json();
      await at('sent', signal, { remote: order.requestId });
      return Response.json({ task_id: order.requestId, status: 'submitted' }, { status: 202 });
    }
    assert.match(pathname, /\/tasks\/remote-\d+$/);
    const requestId = pathname.split('/').at(-1);
    const { state } = await (await send('status', { requestId }, signal)).json();
    await at('poll', signal);
    return Response.json(
      state === 'completed'
        ? { status: 'completed', data: [{ url: 'https://cdn.example.com/' + requestId + '.png' }] }
        : { status: 'processing' },
    );
  };
}
