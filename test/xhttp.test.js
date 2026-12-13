const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const xhttp = require('../xhttp');

const uuid = '12345678-1234-1234-1234-123456789abc';

test('prefers the project bin/xray without creating a cache or downloading', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfnew-test-bundled-xray-'));
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir);
  const bundledBinary = path.join(binDir, 'xray');
  fs.writeFileSync(bundledBinary, 'bundled xray');
  fs.chmodSync(bundledBinary, 0o755);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('should not download when bundled Xray exists'); };
  t.after(() => { global.fetch = originalFetch; });

  const binary = await xhttp.ensureBinary({
    autoDownload: true,
    binary: '/an/alternate/xray',
    projectDir: dir,
  });
  assert.equal(binary, bundledBinary);
  assert.equal(fs.existsSync(path.join(dir, '.bin')), false);
});

test('downloads and extracts Xray in memory without a system unzip executable', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfnew-test-xray-download-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const expected = Buffer.from('fake-xray-binary');
  const archive = new AdmZip();
  archive.addFile('xray', expected);
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    arrayBuffer: async () => archive.toBuffer(),
  });
  t.after(() => { global.fetch = originalFetch; });

  const binary = await xhttp.ensureBinary({
    autoDownload: true,
    binary: '',
    downloadUrl: 'https://example.test/xray.zip',
    projectDir: dir,
  });
  assert.equal(binary, path.join(dir, '.bin', `cfnew-xray-${process.arch}`, 'xray'));
  assert.equal(fs.readFileSync(binary).toString(), expected.toString());
  assert.ok(fs.statSync(binary).mode & 0o111, 'downloaded Xray should be executable');
});

test('makes a cached Xray binary executable before starting it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfnew-test-xray-mode-'));
  const binary = path.join(dir, 'xray');
  fs.writeFileSync(binary, `#!/usr/bin/env node
const fs = require('node:fs');
const http = require('node:http');
const configPath = process.argv[process.argv.indexOf('-c') + 1];
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
http.createServer((req, res) => res.end('ok')).listen(config.inbounds[0].port, '127.0.0.1');
`);
  fs.chmodSync(binary, 0o600);

  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
  fs.rmSync(dir, { recursive: true, force: true });
  });

  const started = await xhttp.start(uuid, {
    binary,
    projectDir: dir,
    path: '/xhttp',
    mode: 'auto',
  });
  child = started.child;
  assert.ok(fs.statSync(binary).mode & 0o111, 'Xray should be executable before spawn');

  const connected = await new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: started.port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
  assert.equal(connected, true, 'Xray process should start and listen');
});

test('builds a VLESS XHTTP inbound for Xray-core', () => {
  const config = xhttp.buildXrayConfig(uuid, 12345, {
    path: '/transport',
    mode: 'stream-one',
  });
  assert.equal(config.inbounds[0].protocol, 'vless');
  assert.equal(config.inbounds[0].settings.clients[0].id, uuid);
  assert.equal(config.inbounds[0].streamSettings.network, 'xhttp');
  assert.deepEqual(config.inbounds[0].streamSettings.xhttpSettings, {
    path: '/transport',
    mode: 'stream-one',
  });
});

test('matches only the configured XHTTP path and its subpaths', () => {
  assert.equal(xhttp.matchesPath('/xhttp', '/xhttp'), true);
  assert.equal(xhttp.matchesPath('/xhttp/session', '/xhttp'), true);
  assert.equal(xhttp.matchesPath('/xhttp-other', '/xhttp'), false);
  assert.equal(xhttp.matchesPath('/healthz', '/xhttp'), false);
});

test('forwards streamed HTTP requests and responses to Xray-core', async (t) => {
  const upstream = http.createServer((req, res) => {
    assert.equal(req.url, '/xhttp?session=1');
    assert.equal(req.headers.host, 'example.com');
    req.pipe(res);
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => upstream.close());

  const front = http.createServer((req, res) => xhttp.proxyRequest(req, res, upstream.address().port));
  await new Promise((resolve) => front.listen(0, '127.0.0.1', resolve));
  t.after(() => front.close());

  const body = await new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port: front.address().port,
      path: '/xhttp?session=1',
      method: 'POST',
      headers: { host: 'example.com' },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks).toString()));
    });
    request.on('error', reject);
    request.end('stream-payload');
  });
  assert.equal(body, 'stream-payload');
});

test('rejects invalid XHTTP mode and path values', () => {
  const oldPath = process.env.XHTTP_PATH;
  const oldMode = process.env.XHTTP_MODE;
  try {
    process.env.XHTTP_PATH = '/valid?no';
    assert.throws(() => xhttp.loadConfig(), /XHTTP_PATH/);
    process.env.XHTTP_PATH = '/valid';
    process.env.XHTTP_MODE = 'invalid';
    assert.throws(() => xhttp.loadConfig(), /XHTTP_MODE/);
  } finally {
    if (oldPath === undefined) delete process.env.XHTTP_PATH;
    else process.env.XHTTP_PATH = oldPath;
    if (oldMode === undefined) delete process.env.XHTTP_MODE;
    else process.env.XHTTP_MODE = oldMode;
  }
});

test('serves VLESS XHTTP links in all subscription formats', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfnew-test-xray-'));
  const binary = path.join(dir, 'fake-xray');
  fs.writeFileSync(binary, `#!/usr/bin/env node
const fs = require('node:fs');
const http = require('node:http');
const config = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
http.createServer((req, res) => req.pipe(res)).listen(config.inbounds[0].port, '127.0.0.1');
`);
  fs.chmodSync(binary, 0o755);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const portServer = net.createServer();
  await new Promise((resolve) => portServer.listen(0, '127.0.0.1', resolve));
  const port = portServer.address().port;
  await new Promise((resolve) => portServer.close(resolve));

  const app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      u: uuid,
      PORT: String(port),
      SUB_HOST: 'example.com',
      yxby: 'yes',
      XHTTP_BINARY: binary,
      XHTTP_PATH: '/xhttp',
      XHTTP_MODE: 'auto',
    },
    cwd: dir,
    stdio: 'ignore',
  });
  t.after(async () => {
    if (app.exitCode === null) {
      app.kill('SIGTERM');
      await new Promise((resolve) => app.once('exit', resolve));
    }
  });

  const base = `http://127.0.0.1:${port}/${uuid}/sub`;
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (app.exitCode !== null) break;
    try {
      ready = (await fetch(`http://127.0.0.1:${port}/healthz`)).ok;
      if (ready) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, 'server should start with the local Xray process');

  const headers = { 'x-forwarded-host': 'example.com' };
  const raw = await (await fetch(`${base}?target=raw`, { headers })).text();
  assert.match(raw, /vless:\/\/12345678-1234-1234-1234-123456789abc@example\.com:443/);
  assert.match(raw, /type=xhttp/);
  assert.match(raw, /mode=auto/);

  const clash = await (await fetch(`${base}?target=clash`, { headers })).text();
  assert.match(clash, /network":"xhttp"/);
  assert.match(clash, /xhttp-opts/);
  assert.match(clash, /"host":"example\.com"/);

  const singbox = JSON.parse(await (await fetch(`${base}?target=singbox`, { headers })).text());
  const node = singbox.outbounds.find((outbound) => outbound.tag === '原生地址-01');
  assert.equal(node.transport.type, 'xhttp');
  assert.equal(node.transport.host, 'example.com');
  assert.equal(node.transport.path, '/xhttp');
});
