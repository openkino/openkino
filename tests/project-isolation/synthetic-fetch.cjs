// A narrow bridge for the isolated S03 desktop. Only synthetic labels and
// task IDs can reach the loopback provider. The real client still handles
// submission, status parsing, download, import and project task publication.
const assert = require('node:assert/strict');
const { request } = require('node:http');
const { endpoint } = require('./fixture-network.cjs');
module.exports = function synthetic(port, url, init) {
  const { pathname, hostname } = new URL(url);
  const order = pathname.match(/\/synth-([AB][123])$/);
  const download = pathname.match(/^\/synth-([AB][123])\.mp4$/);
  const submit = pathname.endsWith('/generations');
  if (!order && !download && !submit) return;
  const address = { hostname: '127.0.0.1', port };
  endpoint(address);
  assert.equal(hostname, download ? 'cdn.example.com' : 'desktop.openkino.app');
  const params = submit ? JSON.parse(init.body) : undefined;
  if (submit) assert.equal(params.model, 'happywan');
  const key = params?.prompt ?? (order ?? download)[1];
  assert.match(key, /^[AB][123]$/);
  const operation = submit ? new Headers(init.headers).get('Idempotency-Key') : undefined;
  if (submit) assert.match(operation, /^[\w-]+$/);
  const path = submit ? '/create' : download ? '/video' : '/poll';
  return new Promise((resolve, reject) => {
    const req = request({ ...address, path, method: 'POST', signal: init.signal, agent: false }, res => {
      const bytes = [];
      res.on('data', chunk => bytes.push(chunk));
      res.once('error', reject);
      res.once('end', () =>
        resolve(
          new Response(Buffer.concat(bytes), {
            status: res.statusCode,
            headers: { 'Content-Type': res.headers['content-type'] },
          }),
        ),
      );
    });
    req.on('error', reject);
    req.end(JSON.stringify({ key, operation }));
  });
};
