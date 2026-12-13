const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const { spawn, spawnSync } = require('child_process');

function envValue(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && value !== '') return value.trim();
  }
  return undefined;
}

function loadConfig() {
  const xhttpPath = envValue('XHTTP_PATH') || '/xhttp';
  const mode = (envValue('XHTTP_MODE') || 'auto').toLowerCase();
  if (!xhttpPath.startsWith('/') || /[?#\s]/.test(xhttpPath)) {
    throw new Error('XHTTP_PATH 必须以 / 开头，且不能包含查询、片段或空格');
  }
  if (!['auto', 'packet-up', 'stream-up', 'stream-one'].includes(mode)) {
    throw new Error('XHTTP_MODE 只支持 auto、packet-up、stream-up 或 stream-one');
  }
  return {
    path: xhttpPath,
    mode,
    binary: envValue('XHTTP_BINARY') || '',
    downloadUrl: envValue('XHTTP_DOWNLOAD_URL') || '',
    autoDownload: !['no', 'false', '0', 'off'].includes((envValue('XHTTP_AUTO_DOWNLOAD') || 'yes').toLowerCase()),
  };
}

function buildXrayConfig(uuid, port, config) {
  return {
    log: { loglevel: 'warning' },
    inbounds: [{
      listen: '127.0.0.1',
      port,
      protocol: 'vless',
      settings: {
        clients: [{ id: uuid }],
        decryption: 'none',
      },
      streamSettings: {
        network: 'xhttp',
        xhttpSettings: { path: config.path, mode: config.mode },
      },
    }],
    outbounds: [{ protocol: 'freedom', tag: 'direct' }],
  };
}

function releaseAsset() {
  if (process.platform !== 'linux') throw new Error('Xray 自动下载当前只支持 Linux');
  if (process.arch === 'x64') return 'Xray-linux-64.zip';
  if (process.arch === 'arm64') return 'Xray-linux-arm64-v8a.zip';
  if (process.arch === 'arm') return 'Xray-linux-arm32-v7a.zip';
  throw new Error(`不支持为 ${process.platform}/${process.arch} 自动下载 Xray`);
}

function findBinary(config) {
  if (config.binary) return config.binary;
  const local = path.join(process.cwd(), 'xray');
  if (fs.existsSync(local)) return local;
  const result = spawnSync('which', ['xray'], { encoding: 'utf8' });
  if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  return '';
}

async function ensureBinary(config) {
  const projectDir = config.projectDir || process.cwd();
  const bundledBinary = path.join(projectDir, 'bin', 'xray');
  if (fs.existsSync(bundledBinary)) return bundledBinary;

  const found = findBinary(config);
  if (found) return found;
  if (!config.autoDownload) {
    throw new Error('找不到 Xray-core；请设置 XHTTP_BINARY，或开启 XHTTP_AUTO_DOWNLOAD');
  }

  const dir = path.join(projectDir, '.bin', `cfnew-xray-${process.arch}`);
  const binPath = path.join(dir, 'xray');
  if (fs.existsSync(binPath)) return binPath;
  fs.mkdirSync(dir, { recursive: true });
  const asset = releaseAsset();
  const url = config.downloadUrl || `https://github.com/XTLS/Xray-core/releases/latest/download/${asset}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`Xray 下载失败：HTTP ${response.status}`);
  const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const entry = zip.getEntry('xray');
  if (!entry || entry.isDirectory) throw new Error('Xray 压缩包中没有可执行文件 xray');
  const extracted = entry.getData();
  if (!extracted.length) throw new Error('Xray 压缩包中的 xray 文件为空');
  fs.writeFileSync(binPath, extracted, { mode: 0o755 });
  fs.chmodSync(binPath, 0o755);
  return binPath;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function isListening(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

async function start(uuid, config) {
  const binPath = await ensureBinary(config);
  const bundledBinary = path.join(config.projectDir || process.cwd(), 'bin', 'xray');
  if (binPath !== bundledBinary) fs.chmodSync(binPath, 0o755);
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfnew-xhttp-'));
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify(buildXrayConfig(uuid, port, config)));

  const child = spawn(binPath, ['run', '-c', configPath], { stdio: 'inherit' });
  child.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Xray-core 启动失败，退出码 ${child.exitCode}，信号 ${child.signalCode}`);
    }
    if (await isListening(port)) return { child, port };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill('SIGTERM');
  throw new Error('Xray-core 启动超时，未监听本地端口');
}

function matchesPath(requestPath, xhttpPath) {
  return requestPath === xhttpPath || requestPath.startsWith(`${xhttpPath}/`);
}

function proxyRequest(req, res, port) {
  const headers = { ...req.headers };
  for (const name of ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade']) {
    delete headers[name];
  }
  const upstream = http.request({
    hostname: '127.0.0.1',
    port,
    method: req.method,
    path: req.url,
    headers,
    agent: false,
  }, (response) => {
    res.writeHead(response.statusCode || 502, response.headers);
    response.pipe(res);
  });
  upstream.setTimeout(0);
  upstream.on('error', (error) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    if (!res.destroyed) res.end('XHTTP upstream error\n');
    console.error(`XHTTP 转发失败：${error.message}`);
  });
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy();
  });
  req.pipe(upstream);
}

module.exports = { loadConfig, buildXrayConfig, ensureBinary, start, matchesPath, proxyRequest };
