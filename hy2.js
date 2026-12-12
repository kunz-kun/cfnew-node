const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

function envValue(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && value !== '') return value.trim();
  }
  return undefined;
}

function flag(names, defaultValue) {
  const value = envValue(...names);
  if (value === undefined) return defaultValue;
  return !['no', 'false', '0', 'off'].includes(value.toLowerCase());
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

function loadConfig(defaultPassword) {
  const enabled = flag(['HY2_ENABLED', 'HY2'], false);
  const port = Number(envValue('HY2_PORT') || 8443);
  const password = envValue('HY2_PASSWORD', 'HY2_AUTH') || defaultPassword;
  const host = envValue('HY2_HOST', 'HY2_DOMAIN') || '';
  const insecure = flag(['HY2_INSECURE'], true);
  const binary = envValue('HY2_BINARY') || '';
  const downloadUrl = envValue('HY2_DOWNLOAD_URL') || '';
  const cert = envValue('HY2_CERT') || '';
  const key = envValue('HY2_KEY') || '';
  return {
    enabled,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 8443,
    password,
    host,
    insecure,
    binary,
    downloadUrl,
    cert,
    key,
  };
}

function findBinary(config) {
  if (config.binary) return config.binary;
  const local = path.join(process.cwd(), 'hysteria');
  if (fs.existsSync(local)) return local;
  for (const name of ['hysteria', 'hysteria-server']) {
    const result = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
    if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  }
  return '';
}

async function ensureBinary(config) {
  const found = findBinary(config);
  if (found) return found;
  if (!flag(['HY2_AUTO_DOWNLOAD'], true)) {
    throw new Error('HY2 已启用，但找不到 hysteria 可执行文件；设置 HY2_BINARY 或 HY2_AUTO_DOWNLOAD=yes');
  }
  const url = config.downloadUrl || 'https://github.com/apernet/hysteria/releases/latest/download/hysteria-linux-amd64';
  const target = path.join(os.tmpdir(), `hysteria-${process.pid}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HY2 下载失败：HTTP ${response.status}`);
  fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()), { mode: 0o755 });
  fs.chmodSync(target, 0o755);
  return target;
}

function ensureCertificate(config, host) {
  if (config.cert && config.key) {
    if (!fs.existsSync(config.cert) || !fs.existsSync(config.key)) {
      throw new Error('HY2_CERT 或 HY2_KEY 指向的文件不存在');
    }
    return { cert: config.cert, key: config.key };
  }

  const dir = path.join(os.tmpdir(), `hy2-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const cert = path.join(dir, 'cert.pem');
  const key = path.join(dir, 'key.pem');
  if (fs.existsSync(cert) && fs.existsSync(key)) return { cert, key };
  const result = spawnSync('openssl', [
    'req', '-x509', '-nodes', '-newkey', 'rsa:2048',
    '-keyout', key, '-out', cert, '-days', '365',
    '-subj', '/CN=' + (host || 'localhost'),
  ], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error('无法生成 HY2 临时证书，请设置 HY2_CERT 和 HY2_KEY');
  }
  return { cert, key };
}

async function start(config, host) {
  if (!config.enabled) return null;
  if (!config.password) throw new Error('HY2_PASSWORD 未设置且 UUID 无效');
  const binary = await ensureBinary(config);
  const { cert, key } = ensureCertificate(config, host);
  const dir = path.join(os.tmpdir(), `hy2-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const configPath = path.join(dir, 'server.yaml');
  fs.writeFileSync(configPath, [
    `listen: :${config.port}`,
    'tls:',
    `  cert: ${yamlString(cert)}`,
    `  key: ${yamlString(key)}`,
    'auth:',
    '  type: password',
    `  password: ${yamlString(config.password)}`,
  ].join('\n') + '\n');

  const base = path.basename(binary).toLowerCase();
  const args = base.includes('hysteria-server')
    ? ['-c', configPath]
    : ['server', '-c', configPath];
  const child = spawn(binary, args, { stdio: 'inherit' });
  child.on('error', (error) => console.error(`HY2 启动失败：${error.message}`));
  child.on('exit', (code, signal) => {
    if (signal !== 'SIGTERM') console.error(`HY2 已退出：code=${code} signal=${signal}`);
  });
  console.log(`HY2 启动监听 UDP ${config.port}`);
  return child;
}

function buildNode(config, host) {
  if (!config.enabled) return null;
  const server = config.host || host;
  if (!server) return null;
  return {
    kind: 'hy2',
    name: 'HY2',
    server,
    port: config.port,
    password: config.password,
    sni: host,
    insecure: config.insecure,
  };
}

function hy2Link(node) {
  const server = net.isIPv6(node.server) ? `[${node.server}]` : node.server;
  const params = new URLSearchParams({ sni: node.sni });
  if (node.insecure) params.set('insecure', '1');
  return `hysteria2://${encodeURIComponent(node.password)}@${server}:${node.port}/?${params}#${encodeURIComponent(node.name)}`;
}

module.exports = { loadConfig, start, buildNode, hy2Link };
