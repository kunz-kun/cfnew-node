// 优选地址逻辑，照 CFnew 面板 engine.mjs / preferred.mjs 的默认行为移植：
//   原生地址 + 8 个直连优选域名 + 微测 IPv4/IPv6 默认优选（按移动/联通/电信分），
//   可用 yxURL 里的 cfnew:ip=20&domain=10 切到 VPS789 榜单 Top10/20/100，
//   yx 手填后只用手填的，yxURL 填在线列表会追加进来。
const net = require('net');
const bundledCatalog = require('./preferred-catalog.json');

const catalogUrl = 'https://raw.githubusercontent.com/byJoey/cfnew-panel/preferred-data/preferred-catalog.json';
const limits = ['10', '20', '100'];
const plainPorts = [80, 8080, 8880, 2052, 2082, 2086, 2095];

// CFnew 面板 2026-12-05 清理后保留的 8 个
const directDomains = [
  'cloudflare.182682.xyz', 'cf.0sm.com', 'cf.090227.xyz', 'cfip.1323123.xyz',
  'cnamefuckxxs.yuchen.icu', 'cloudflare-ip.mofashi.ltd', 'cdn.tzpro.xyz', 'cf.877771.xyz',
];

function envValue(...names) {
  for (const n of names) {
    const v = process.env[n];
    if (v !== undefined && v !== '') return v.trim();
  }
  return undefined;
}
const flag = (names, def) => {
  const v = envValue(...names);
  if (v === undefined) return def;
  return !['no', 'false', '0', 'off'].includes(v.toLowerCase());
};

function loadConfig() {
  return {
    yx: envValue('yx', 'YX') || '',
    yxURL: envValue('yxURL', 'YXURL', 'YX_URL') || '',
    epd: flag(['epd', 'EPD'], true),       // 优选域名
    epi: flag(['epi', 'EPI'], true),       // 优选 IP
    egi: flag(['egi', 'EGI'], true),       // 在线优选列表
    ipv4: flag(['ipv4', 'IPV4'], true),
    ipv6: flag(['ipv6', 'IPV6'], true),
    ispMobile: flag(['ispMobile', 'ISPMOBILE', 'ISP_MOBILE'], true),
    ispUnicom: flag(['ispUnicom', 'ISPUNICOM', 'ISP_UNICOM'], true),
    ispTelecom: flag(['ispTelecom', 'ISPTELECOM', 'ISP_TELECOM'], true),
    yxby: flag(['yxby', 'YXBY'], false),   // 关掉优选，只留原生地址
  };
}

// ---------- 榜单快照，5 分钟读一次，读不到用上一份或内置的 ----------
let catalog = bundledCatalog;
let nextRead = 0;
let refreshing;
function isCatalog(v) {
  return v && v.version === 1 && Array.isArray(v.domains) && Array.isArray(v.ips)
    && Array.isArray(v.defaultIpv4) && Array.isArray(v.defaultIpv6)
    && v.defaultIpv4.every((r) => net.isIP(r.ip) === 4) && v.defaultIpv6.every((r) => net.isIP(r.ip) === 6);
}
function loadCatalog() {
  if (refreshing) return refreshing;
  if (Date.now() < nextRead) return Promise.resolve(catalog);
  refreshing = (async () => {
    try {
      const r = await fetch(catalogUrl, { signal: AbortSignal.timeout(2500) });
      if (r.ok) { const d = await r.json(); if (isCatalog(d)) catalog = d; }
    } catch {}
    nextRead = Date.now() + 5 * 60 * 1000;
    refreshing = undefined;
    return catalog;
  })();
  return refreshing;
}

// ---------- 解析 ----------
function parseHostPort(s) {
  s = s.trim();
  const v6 = s.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (v6) return { address: v6[1], port: v6[2] ? Number(v6[2]) : 0 };
  if (net.isIP(s) === 6) return { address: s, port: 0 };
  const m = s.match(/^(.+):(\d+)$/);
  if (m) return { address: m[1], port: Number(m[2]) };
  return { address: s, port: 0 };
}

function parseSelection(value) {
  const entries = String(value || '').split(',').map((x) => x.trim()).filter(Boolean);
  const marker = entries.find((x) => x.startsWith('cfnew:')) || '';
  const p = new URLSearchParams(marker.slice(6));
  return {
    ip: limits.includes(p.get('ip')) ? p.get('ip') : '',
    domain: limits.includes(p.get('domain')) ? p.get('domain') : '',
    urls: entries.filter((x) => !x.startsWith('cfnew:')),
  };
}

// 在线列表：每行 地址[:端口][#名字]，也认 CloudflareST 的 CSV 结果
function normalizeList(text, defaultPort = '443') {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return [];
  const headers = lines[0].split(',').map((x) => x.trim());
  const ipIndex = headers.findIndex((x) => /IP/i.test(x));
  if (lines.length > 1 && ipIndex >= 0 && headers.some((x) => ['端口', '数据中心', '平均延迟', '下载速度'].some((k) => x.includes(k)))) {
    const portIndex = headers.indexOf('端口'), tlsIndex = headers.indexOf('TLS');
    const nameIndex = ['国家', '城市', '数据中心'].map((k) => headers.indexOf(k)).find((i) => i >= 0);
    return lines.slice(1).flatMap((line) => {
      const f = line.split(',').map((x) => x.trim());
      if (tlsIndex >= 0 && f[tlsIndex]?.toLowerCase() !== 'true') return [];
      if (!f[ipIndex]) return [];
      const host = net.isIP(f[ipIndex]) === 6 ? `[${f[ipIndex]}]` : f[ipIndex];
      return [`${host}:${portIndex >= 0 ? f[portIndex] : defaultPort}${nameIndex !== undefined ? '#' + f[nameIndex] : ''}`];
    });
  }
  return lines.flatMap((l) => l.split(',').map((x) => x.trim()).filter(Boolean));
}

function entryToItem(line) {
  let name = '';
  let addr = line;
  const i = line.indexOf('#');
  if (i >= 0) { addr = line.slice(0, i).trim(); name = line.slice(i + 1).trim(); }
  const { address, port } = parseHostPort(addr);
  if (!address || /\s/.test(address)) return null;
  return { ip: address, port, isp: name };
}

async function fetchOnline(urls) {
  const lists = await Promise.all(urls.map(async (u) => {
    try {
      const url = new URL(u);
      const r = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { 'user-agent': 'Mozilla/5.0' } });
      if (!r.ok) return [];
      return normalizeList(await r.text(), url.searchParams.get('port') || '443').map(entryToItem).filter(Boolean);
    } catch { return []; }
  }));
  return lists.flat();
}

function selectIps(snapshot, limit, cfg) {
  if (limit) {
    return snapshot.ips.filter((ip) => (net.isIP(ip) === 4 ? cfg.ipv4 : cfg.ipv6))
      .slice(0, Number(limit)).map((ip) => ({ ip, port: 443, isp: '优选IP' }));
  }
  const v4 = cfg.ipv4 ? snapshot.defaultIpv4 : [];
  const v6 = cfg.ipv6 ? snapshot.defaultIpv6 : [];
  return [...v4, ...v6].filter(({ isp }) =>
    (!isp.includes('移动') || cfg.ispMobile)
    && (!isp.includes('联通') || cfg.ispUnicom)
    && (!isp.includes('电信') || cfg.ispTelecom));
}

// ---------- 命名：运营商-机房-01、优选域名-01、IPv6优选-01 ----------
function cleanPart(v, fallback) {
  let t = String(v || '').trim();
  if (!t || /^自定义优选-/i.test(t)) t = fallback;
  t = t.replace(/^\[([^\]]+)\]$/, '$1').replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').replace(/\s+/g, '_');
  return t || fallback;
}
function baseName(item) {
  if (item.native) return '原生地址';
  const host = String(item.ip || '').replace(/^\[([^\]]+)\]$/, '$1');
  if (net.isIP(host) === 6) return cleanPart(item.isp, 'IPv6优选');
  if (host && !net.isIP(host)) return '优选域名';
  const isp = cleanPart(item.isp, 'IPv4优选');
  const colo = cleanPart(item.colo, '');
  return colo ? `${isp}-${colo}` : isp;
}
function namer() {
  const count = {};
  return (item) => {
    const b = baseName(item);
    count[b] = (count[b] || 0) + 1;
    return `${b}-${String(count[b]).padStart(2, '0')}`;
  };
}

// XHTTP 入口只通过 HTTPS 连接，因此不生成明文端口节点。
function expand(items, name, out, seen) {
  for (const item of items) {
    const variants = [];
    if (item.port) {
      if (!plainPorts.includes(item.port)) variants.push({ port: item.port, tls: true });
    } else {
      variants.push({ port: 443, tls: true });
    }
    for (const v of variants) {
      const host = String(item.ip).replace(/^\[([^\]]+)\]$/, '$1');
      const key = `${host.toLowerCase()}|${v.port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name: name(item), server: host, port: v.port, tls: v.tls });
    }
  }
}

async function buildNodes(workerHost) {
  const cfg = loadConfig();
  const name = namer();
  const out = [];
  const seen = new Set();
  expand([{ ip: workerHost, native: true }], name, out, seen);
  if (cfg.yxby) return out;

  if (cfg.yx) {
    const items = cfg.yx.split(/[,\r\n]+/).map((x) => x.trim()).filter(Boolean).map(entryToItem).filter(Boolean)
      .map((it) => ({ ...it, isp: it.isp || `自定义优选-${it.ip}${it.port ? ':' + it.port : ''}` }));
    const ips = items.filter((it) => net.isIP(it.ip));
    const domains = items.filter((it) => !net.isIP(it.ip)).map((it) => ({ ...it, isp: it.isp || it.ip }));
    if (cfg.epi) expand(ips, name, out, seen);
    if (cfg.epd) expand(domains, name, out, seen);
    return out;
  }

  const sel = parseSelection(cfg.yxURL);
  const needIp = cfg.epi && (sel.ip || !sel.urls.length);
  const [snapshot, online] = await Promise.all([
    needIp || (cfg.epd && sel.domain) ? loadCatalog() : null,
    cfg.egi && sel.urls.length ? fetchOnline(sel.urls) : [],
  ]);
  if (cfg.epd) {
    const domains = sel.domain
      ? snapshot.domains.slice(0, Number(sel.domain)).map((ip) => ({ ip, port: 443 }))
      : directDomains.map((ip) => ({ ip }));
    expand(domains, name, out, seen);
  }
  if (needIp) expand(selectIps(snapshot, sel.ip, cfg), name, out, seen);
  if (online.length) expand(online, name, out, seen);
  return out;
}

module.exports = { buildNodes, loadConfig };
