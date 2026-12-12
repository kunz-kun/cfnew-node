const assert = require('node:assert/strict');
const test = require('node:test');
const { buildNodes } = require('../preferred');

test('does not publish plaintext nodes for the HTTPS-only XHTTP endpoint', async () => {
  const names = ['yx', 'yxby', 'dkby'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    process.env.yx = '192.0.2.1:80#plain';
    process.env.yxby = 'no';
    process.env.dkby = 'no';
    const nodes = await buildNodes('example.com');
    assert.deepEqual(nodes.map((node) => [node.server, node.port, node.tls]), [
      ['example.com', 443, true],
    ]);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
