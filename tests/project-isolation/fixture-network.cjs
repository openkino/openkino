// Test processes only. A desktop fixture may use its own loopback services.
// Never fall back to a developer's Vite server or a well-known HTTP port.
const assert = require('node:assert/strict');
const net = require('node:net');
assert.ok(!process.env.VITE_DEV_SERVER_URL, 'The offline desktop requires local bundles');

function endpoint({ hostname, port }) {
  assert.ok(['127.0.0.1', '::1', '[::1]', 'localhost'].includes(hostname), 'Non-loopback fixture endpoint');
  assert.ok(
    Number.isInteger(Number(port)) && Number(port) > 1024 && Number(port) <= 65535 && Number(port) !== 5178,
    'Reserved fixture port',
  );
}

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (options, host) {
  const port = typeof options === 'object' ? options.port : options;
  if (typeof port === 'number' || /^\d+$/.test(port)) {
    const address = typeof options === 'object' ? options.host : host;
    assert.equal(Number(port), 0, 'Desktop test servers require a dynamically allocated port');
    assert.equal(address, '127.0.0.1', 'Desktop test servers require loopback');
  }
  return listen.apply(this, arguments);
};

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options, host] = Array.isArray(args[0]) ? args[0] : args;
  const port = typeof options === 'object' ? options.port : options;
  if (typeof port === 'number' || /^\d+$/.test(port)) {
    endpoint({ hostname: (typeof options === 'object' ? options.host : host) || 'localhost', port });
  }
  return connect.apply(this, args);
};
module.exports = { endpoint };
