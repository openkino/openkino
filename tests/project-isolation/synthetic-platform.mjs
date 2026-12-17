// The provider and the original media live outside the desktop. Delay three
// independent status replies. Never send a real API URL, cookie or token.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { digest } from './export-fixture.mjs';
import guard from './fixture-network.cjs';

export async function syntheticPlatform(folder) {
  const ledger = [],
    errors = [],
    orders = new Map(),
    waiting = new Map();
  const record = (event, key, data = {}) => ledger.push({ event, key, at: Date.now(), ...data });
  const gate = key => {
    assert.match(key, /^[AB][123]$/);
    if (!waiting.has(key)) waiting.set(key, { poll: Promise.withResolvers(), continue: Promise.withResolvers() });
    return waiting.get(key);
  };
  const handle = async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    const buffers = [];
    for await (const chunk of req) buffers.push(chunk);
    const { key, operation } = JSON.parse(Buffer.concat(buffers));
    const { poll, continue: release } = gate(key);
    const send = data => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
    };
    if (req.url === '/create') {
      record('create', key, { operation });
      assert.ok(operation && !orders.has(key) && ![...orders.values()].includes(operation));
      orders.set(key, operation);
      record('accepted', key, { operation });
      return send({ id: 'synth-' + key, status: 'queued' });
    }
    assert.ok(orders.has(key));
    if (req.url === '/poll') {
      record('poll', key);
      poll.resolve(orders.get(key));
      await release.promise;
      record('settled', key);
      return send({ status: 'completed', data: [{ url: 'https://cdn.example.com/synth-' + key + '.mp4' }] });
    }
    assert.equal(req.url, '/video');
    const data = await readFile(path.join(folder, key + '.mp4'));
    record('result', key, { bytes: data.length, sha: digest(data) });
    res.setHeader('Content-Type', 'video/mp4');
    res.end(data);
  };
  const server = createServer(
    (req, res) =>
      void handle(req, res).catch(e => {
        errors.push(e);
        res.destroy();
      }),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { address, port } = server.address();
  guard.endpoint({ hostname: address, port });
  const releaseAll = () => {
    for (const g of waiting.values()) g.continue.resolve();
  };
  return {
    ledger,
    port,
    polling: key => gate(key).poll.promise,
    release: key => {
      record('release', key);
      gate(key).continue.resolve();
    },
    releaseAll,
    close: async () => {
      releaseAll();
      server.closeAllConnections();
      await new Promise(done => server.close(done));
      if (errors.length) throw errors[0];
    },
  };
}
