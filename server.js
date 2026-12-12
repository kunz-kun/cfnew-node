// VLESS over XHTTP：Xray-core 处理传输协议，Node 负责订阅和 HTTP 请求转发。
// 环境变量：
//   u        必填，你的 UUID，也可以写成 UUID
//   XHTTP_PATH 默认 /xhttp
//   SUB_HOST 订阅里用的域名，默认取请求的 Host
//   优选相关沿用 CFnew 的变量名：yx、yxURL、epd、epi、egi、ipv4、ipv6、
//   ispMobile、ispUnicom、ispTelecom、yxby，说明见 preferred.js 和 README
// 订阅：https://<域名>/<UUID>/sub ，加 ?target=clash 或 ?target=singbox 换格式，默认 base64。
const http = require('http');
const net = require('net');

// 和 CFnew 一样认 u，也认 UUID
const UUID = (process.env.u || process.env.U || process.env.UUID || '').trim().toLowerCase();
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(UUID)) {
  console.error('环境变量 u（或 UUID）缺失或格式不对');
  process.exit(1);
}
const PORT = Number(process.env.PORT || 3000);

const { buildNodes } = require('./preferred');
const xhttp = require('./xhttp');
const XHTTP_CONFIG = xhttp.loadConfig();

// ---------- 订阅格式 ----------

function vlessLink(n, host) {
  const q = {
    encryption: 'none',
    security: 'tls',
    sni: host,
    fp: 'chrome',
    type: 'xhttp',
    host,
    path: XHTTP_CONFIG.path,
    mode: XHTTP_CONFIG.mode,
  };
  const server = net.isIPv6(n.server) ? `[${n.server}]` : n.server;
  return `vless://${UUID}@${server}:${n.port}?${new URLSearchParams(q)}#${encodeURIComponent(n.name)}`;
}

function clashConfig(nodes, host) {
  const j = JSON.stringify;
  const proxies = nodes.map((n) => `  - ${j({
    name: n.name, type: 'vless', server: n.server, port: n.port, uuid: UUID, udp: true,
    tls: true, servername: host, 'client-fingerprint': 'chrome',
    network: 'xhttp', 'xhttp-opts': { host, path: XHTTP_CONFIG.path, mode: XHTTP_CONFIG.mode },
  })}`).join('\n');
  const names = nodes.map((n) => j(n.name)).join(', ');
  return `mixed-port: 7890
allow-lan: false
mode: rule
log-level: info
ipv6: false
dns:
  enable: true
  ipv6: false
  enhanced-mode: fake-ip
  fake-ip-range: 198.18.0.1/16
  default-nameserver: [223.5.5.5, 119.29.29.29]
  nameserver: ['https://223.5.5.5/dns-query', 'https://doh.pub/dns-query']
proxies:
${proxies}
proxy-groups:
  - {name: 节点选择, type: select, proxies: [自动选择, ${names}]}
  - {name: 自动选择, type: url-test, url: 'https://www.gstatic.com/generate_204', interval: 300, tolerance: 50, proxies: [${names}]}
rules:
  - GEOIP,LAN,DIRECT,no-resolve
  - GEOSITE,cn,DIRECT
  - GEOIP,CN,DIRECT
  - MATCH,节点选择
`;
}

function singboxConfig(nodes, host) {
  const outbounds = nodes.map((n) => ({
    type: 'vless', tag: n.name, server: n.server, server_port: n.port, uuid: UUID,
    tls: { enabled: true, server_name: host, utls: { enabled: true, fingerprint: 'chrome' } },
    transport: { type: 'xhttp', host, path: XHTTP_CONFIG.path, mode: XHTTP_CONFIG.mode },
  }));
  const tags = nodes.map((n) => n.name);
  const rs = (tag, repo) => ({ tag, type: 'remote', format: 'binary', url: `https://raw.githubusercontent.com/SagerNet/${repo}/rule-set/${tag}.srs`, download_detour: '节点选择' });
  return JSON.stringify({
    log: { level: 'warn' },
    dns: {
      servers: [
        { type: 'https', tag: 'remote', server: '1.1.1.1', detour: '节点选择' },
        { type: 'https', tag: 'local', server: '223.5.5.5' },
      ],
      rules: [{ rule_set: 'geosite-cn', server: 'local' }],
      final: 'remote',
      strategy: 'ipv4_only',
    },
    inbounds: [
      { type: 'tun', tag: 'tun-in', address: ['172.19.0.1/30'], auto_route: true, strict_route: true },
      { type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: 2080 },
    ],
    outbounds: [
      { type: 'selector', tag: '节点选择', outbounds: ['自动选择', ...tags] },
      { type: 'urltest', tag: '自动选择', outbounds: tags, url: 'https://www.gstatic.com/generate_204', interval: '5m', tolerance: 50 },
      ...outbounds,
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      rule_set: [rs('geosite-cn', 'sing-geosite'), rs('geoip-cn', 'sing-geoip')],
      rules: [
        { action: 'sniff' },
        { protocol: 'dns', action: 'hijack-dns' },
        { ip_is_private: true, outbound: 'direct' },
        { rule_set: ['geosite-cn', 'geoip-cn'], outbound: 'direct' },
      ],
      final: '节点选择',
      auto_detect_interface: true,
      default_domain_resolver: 'local',
    },
  }, null, 2);
}

function pickFormat(url) {
  const t = (url.searchParams.get('target') || 'base64').toLowerCase();
  if (['clash', 'clashr', 'stash', 'meta', 'clashmeta', 'mihomo'].includes(t)) return 'clash';
  if (['singbox', 'sing-box'].includes(t)) return 'singbox';
  if (t === 'raw') return 'raw';
  return 'base64';
}

// ---------- HTTP ----------

// 订阅里写的域名：SUB_HOST 优先，否则从请求头里找第一个像域名的值。
// 不读 HOST，Enzonic 这类平台会把 HOST 设成监听地址 0.0.0.0。
function requestHost(req) {
  if (process.env.SUB_HOST) return process.env.SUB_HOST.trim();
  const fwd = (req.headers.forwarded || '').match(/host="?([^;,"]+)/i);
  const candidates = [req.headers['x-forwarded-host'], req.headers['x-original-host'], fwd && fwd[1], req.headers[':authority'], req.headers.host];
  for (const c of candidates) {
    const h = String(c || '').split(',')[0].trim().replace(/:\d+$/, '');
    if (h && !net.isIP(h) && h !== 'localhost') return h;
  }
  return String(req.headers.host || '').replace(/:\d+$/, '');
}

let XHTTP_PORT;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const host = requestHost(req);
  if (url.pathname === `/${UUID}`) {
    const base = `https://${host}/${UUID}/sub`;
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`通用订阅（v2rayN、Shadowrocket 等）\n${base}\n\nClash / mihomo\n${base}?target=clash\n\nsing-box\n${base}?target=singbox\n`);
    return;
  }
  if (url.pathname === `/${UUID}/sub`) {
    const nodes = await buildNodes(host);
    if (!nodes.length) nodes.push({ name: '所有节点获取失败', server: '127.0.0.1', port: 80, tls: false });
    const fmt = pickFormat(url);
    const headers = { 'cache-control': 'no-store, no-cache, must-revalidate, max-age=0', 'profile-update-interval': '6' };
    let body;
    if (fmt === 'clash') { headers['content-type'] = 'text/yaml; charset=utf-8'; body = clashConfig(nodes, host); }
    else if (fmt === 'singbox') { headers['content-type'] = 'application/json; charset=utf-8'; body = singboxConfig(nodes, host); }
    else {
      const links = nodes.map((n) => vlessLink(n, host)).join('\n');
      headers['content-type'] = 'text/plain; charset=utf-8';
      body = fmt === 'raw' ? links + '\n' : Buffer.from(links).toString('base64');
    }
    res.writeHead(200, headers);
    res.end(body);
    return;
  }
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
    return;
  }
  if (xhttp.matchesPath(url.pathname, XHTTP_CONFIG.path)) {
    xhttp.proxyRequest(req, res, XHTTP_PORT);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('running\n');
});
server.requestTimeout = 0;

async function startServer() {
  const xray = await xhttp.start(UUID, XHTTP_CONFIG);
  XHTTP_PORT = xray.port;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`listening on ${PORT}, XHTTP ${XHTTP_CONFIG.path} -> 127.0.0.1:${XHTTP_PORT}`);
  });

  const shutdown = () => {
    xray.child.kill('SIGTERM');
    server.close(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((error) => {
  console.error(`启动失败：${error.message}`);
  process.exit(1);
});
