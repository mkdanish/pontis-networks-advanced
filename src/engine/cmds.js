// The command set: one list of patterns per CLI mode, with how each one changes the configuration.
import { ip2n, mask2len, len2mask, netOf, canonIf, shortIf, type9 } from './util.js';
import { ping6 } from './v6.js';
import { testAaa, mstConfigShow, DSCP } from './ext.js';
import { copyUrl, dirFlash } from './files.js';
import { vlanList } from './parse.js';

const ADDR = '(any|host <A.B.C.D>|<A.B.C.D> <WILD>)';
const PORT = '[((eq|gt|lt|neq) <WORD>|range <WORD> <WORD>)]';
const PROTO = '(ip|tcp|udp|icmp|eigrp|ospf|gre|esp|ahp|<0-255>)';
const EXTACE = `(permit|deny) ${PROTO} ${ADDR} ${PORT} ${ADDR} ${PORT} [established] [log]`;
const STDACE = '(permit|deny) (any|host <A.B.C.D>|<A.B.C.D> [<WILD>]) [log]';
const SEV = '(<0-7>|emergencies|alerts|critical|errors|warnings|notifications|informational|debugging)';
const SEVN = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];
const sevName = (x) => (/^\d$/.test(x) ? SEVN[+x] : x);
const EIGRP_REDIST = '(connected|static|ospf <1-65535>|bgp <ASN>|eigrp <1-65535>) [metric <1-4294967295> <0-4294967295> <0-255> <1-255> <1-65535>] [route-map <WORD>]';

// keys: how many leading words identify a line that a new value replaces
const K = (n) => (v) => v.slice(0, n).join(' ');

// ---------- handlers that need more than add/remove ----------
function ipAddress(S, v, neg, part) {
  const sec = S.sec;
  if (!neg && isSwitchport(S)) return [' '.repeat(S.prompt.length + 3) + '^', "% Invalid input detected at '^' marker.", ''];
  if (neg) { if (part || v.length <= 2) sec.del('ip address'); else sec.delExact(v.join(' ')); S.changed(); return; }
  const [, , ip, mask, sec2] = v;
  const len = mask2len(mask);
  const n = ip2n(ip), net = ip2n(netOf(ip, len));
  const ifn = sec.line.slice(10);
  if (!/^Loopback/.test(ifn) && len < 31 && (n === net || n === ((net | (~(0xffffffff << (32 - len)) >>> 0)) >>> 0))) return [`Bad mask /${len} for address ${ip}`];
  // overlapping subnets in the same routing table are refused
  const vrf = (sec.get('vrf forwarding') || '').split(' ')[2] || '';
  for (const other of S.dev.cfg.secs('interface')) {
    if (other === sec) continue;
    const ovrf = (other.get('vrf forwarding') || '').split(' ')[2] || '';
    if (ovrf !== vrf) continue;
    for (const l of other.getAll('ip address')) {
      const p = l.split(' '); const ol = mask2len(p[3]);
      const m = Math.min(ol, len);
      if (netOf(p[2], m) === netOf(ip, m)) {
        if (other.line.slice(10) === ifn) continue;
        return [`% ${netOf(ip, len)} overlaps with ${other.line.slice(10)}`];
      }
    }
  }
  if (sec2) sec.set(v.join(' ')); else sec.set(`ip address ${ip} ${mask}`, 'ip address');
  S.changed();
}
function vrfForwarding(S, v, neg) {
  const sec = S.sec, ifn = sec.line.slice(10);
  const cur = sec.get('vrf forwarding');
  if (neg) {
    if (!cur) return;
    sec.del('vrf forwarding');
    const had = sec.del('ip address');
    S.changed();
    return had ? [`% Interface ${ifn} IPv4 disabled and address(es) removed due to disabling VRF ${cur.split(' ')[2]}`] : undefined;
  }
  const name = v[2];
  if (!S.dev.cfg.find('vrf definition ' + name)) return [`% VRF ${name} not configured`];
  if (cur === 'vrf forwarding ' + name) return;
  sec.set('vrf forwarding ' + name, 'vrf forwarding');
  const had = sec.del('ip address');
  S.changed();
  return had ? [`% Interface ${ifn} IPv4 disabled and address(es) removed due to enabling VRF ${name}`] : undefined;
}
function enterInterface(S, v, neg) {
  const ifn = v[1];
  const virt = /^(Loopback|Tunnel|Vlan|Port-channel)/.test(ifn);
  const base = ifn.replace(/\.\d+$/, '');
  if (!virt && !S.dev.ports.includes(base)) return { err: true };
  if (neg) {
    if (!virt && !/\.\d+$/.test(ifn)) return ['% Removal of physical interfaces is not permitted'];
    S.dev.cfg.del('interface ' + ifn); S.changed(); return;
  }
  const isNew = !S.dev.cfg.find('interface ' + ifn);
  const sec = S.dev.cfg.sub('interface ' + ifn);
  S.push(/\.\d+$/.test(ifn) ? 'subif' : 'if', sec);
  if (isNew && virt) { S.changed(); }
  return undefined;
}
// interface range g0/1 - 2, g1/0
function interfaceRange(S, v, neg, part, raw) {
  const text = raw.replace(/^\s*interface\s+range\s+/i, '');
  const names = [];
  for (const chunk of text.split(',')) {
    const m = /^\s*([A-Za-z-]+\s*(?:\d+\/)?)(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(chunk);
    if (!m) return { err: true };
    for (let i = +m[2]; i <= +(m[3] || m[2]); i++) { const ifn = canonIf(m[1].replace(/\s+/g, '') + i); if (!ifn || !(S.dev.ports.includes(ifn) || /^(Loopback|Vlan)/.test(ifn))) return { err: true }; names.push(ifn); }
  }
  if (!names.length || neg) return { err: true };
  const secs = names.map((n) => S.dev.cfg.sub('interface ' + n));
  S.push('if', secs[0]);
  S.top.range = secs;
}
function routerEigrp(S, v, neg) {
  const id = v[2];
  const line = 'router eigrp ' + id;
  if (neg) { S.dev.cfg.del(line); S.changed(); return; }
  const named = !/^\d+$/.test(id);
  S.push(named ? 'eigrpn' : 'eigrpc', S.dev.cfg.sub(line));
  S.changed();
}
function routerBgp(S, v, neg) {
  const cur = S.dev.cfg.secs('router bgp')[0];
  if (neg) { if (cur && cur.line === 'router bgp ' + v[2]) { S.dev.cfg.del(cur.line); S.changed(); } return; }
  if (cur && cur.line !== 'router bgp ' + v[2]) return [`BGP is already running; AS is ${cur.line.split(' ')[2]}`];
  const sec = S.dev.cfg.sub('router bgp ' + v[2]);
  if (!sec.kids.length) sec.set('bgp log-neighbor-changes');
  S.push('bgp', sec); S.changed();
}
function routeMap(S, v, neg) {
  const name = v[1];
  let act = 'permit', seq = null;
  for (const x of v.slice(2)) { if (x === 'permit' || x === 'deny') act = x; else seq = x; }
  if (neg) {
    if (v.length === 2) { S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !(k.line.split(' ')[0] === 'route-map' && k.line.split(' ')[1] === name)); }
    else S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !(k.line.split(' ')[1] === name && k.line.split(' ')[0] === 'route-map' && k.line.split(' ')[3] === (seq || '10')));
    S.changed(); return;
  }
  const existing = S.dev.cfg.kids.filter((k) => k.line.split(' ')[0] === 'route-map' && k.line.split(' ')[1] === name);
  if (!seq) seq = existing.length ? existing[0].line.split(' ')[3] : '10';
  const same = existing.find((k) => k.line.split(' ')[3] === seq);
  let sec;
  if (same) { same.line = `route-map ${name} ${act} ${seq}`; sec = same; }
  else sec = S.dev.cfg.sub(`route-map ${name} ${act} ${seq}`);
  S.push('rmap', sec); S.changed();
}
function prefixList(S, v, neg, part) {
  const name = v[2];
  const all = () => S.dev.cfg.kids.filter((k) => /^ip prefix-list /.test(k.line) && k.line.split(' ')[2] === name);
  if (neg) {
    if (part || v.length === 3) { const keep = new Set(all()); S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !keep.has(k)); }
    else { const body = v.slice(3).join(' '); S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !(all().includes(k) && (k.line.endsWith(' ' + body.replace(/^seq \d+ /, '')) ))); }
    S.changed(); return;
  }
  if (v[3] === 'description') { S.dev.cfg.set(v.join(' '), `ip prefix-list ${name} description`); return; }
  let rest = v.slice(3);
  let seq;
  if (rest[0] === 'seq') { seq = +rest[1]; rest = rest.slice(2); }
  const [, pfx, ...mods] = rest;
  const [pnet, plen] = pfx.split('/');
  rest[1] = `${netOf(pnet, +plen)}/${plen}`;
  return prefixListAdd();
  function prefixListAdd() {
    const entries = all();
    const body = [rest[0], rest[1], ...mods].join(' ');
    if (!seq) {
      const dup = entries.find((k) => k.line.replace(/ seq \d+/, '').endsWith(' ' + body));
      if (dup) return;
      const max = entries.reduce((m, k) => Math.max(m, +(/ seq (\d+)/.exec(k.line) || [0, 0])[1]), 0);
      seq = Math.floor(max / 5) * 5 + 5;
    }
    const line = `ip prefix-list ${name} seq ${seq} ${body}`;
    const same = entries.find((k) => (/ seq (\d+)/.exec(k.line) || [])[1] === String(seq));
    if (same) same.line = line; else S.dev.cfg.set(line);
    S.changed();
  }
}
function staticRoute(S, v, neg) {
  // ip route [vrf X] net mask (nh | if [nh]) [ad] [tag n] [name x] [track n] [permanent]
  let i = 2, vrf = null;
  if (v[2] === 'vrf') { vrf = v[3]; i = 4; }
  const net = v[i], mask = v[i + 1];
  let j = i + 2;
  const hop = [];
  while (j < v.length && (canonIf(v[j]) || /^\d+\.\d+\.\d+\.\d+$/.test(v[j]))) { hop.push(v[j]); j++; }
  const extra = v.slice(j);
  if (netOf(net, mask2len(mask)) !== net) return ['%Inconsistent address and mask'];
  const key = ['ip route', vrf ? 'vrf ' + vrf : null, net, mask, ...hop].filter(Boolean).join(' ');
  if (neg) { S.dev.cfg.del(key); S.changed(); return; }
  S.dev.cfg.set([key, ...extra].join(' '), key);
  S.changed();
}
function eigrpStub(S, v, neg) {
  if (neg) { S.sec.del('eigrp stub'); S.changed(); return; }
  const words = ['connected', 'leak-map', 'receive-only', 'redistributed', 'static', 'summary'];
  const got = [];
  for (const w of v.slice(2).join(' ').split(/\s+/).filter(Boolean)) {
    const m = words.filter((x) => x.startsWith(w.toLowerCase()));
    if (m.length !== 1) return { err: true };
    if (!got.includes(m[0])) got.push(m[0]);
  }
  if (got.includes('receive-only') && got.length > 1) return { err: true };
  const list = got.length ? got.sort() : ['connected', 'summary'];
  S.sec.set('eigrp stub ' + list.join(' '), 'eigrp stub');
  S.changed();
}
function passive(S, v, neg) {
  const sec = S.sec;
  if (v[1] === 'default') { if (neg) { sec.del('passive-interface default'); sec.kids = sec.kids.filter((k) => !/^no passive-interface/.test(k.line)); } else { sec.kids = sec.kids.filter((k) => !/^passive-interface /.test(k.line)); sec.set('passive-interface default'); } S.changed(); return; }
  const line = 'passive-interface ' + v[1];
  if (sec.has('passive-interface default')) { if (neg) sec.set('no ' + line); else sec.delExact('no ' + line); }
  else if (neg) sec.delExact(line); else sec.set(line);
  S.changed();
}
function redistKey(v) { const w = v[1]; return /^(ospf|eigrp|bgp)$/.test(w) ? v.slice(0, 3).join(' ') : v.slice(0, 2).join(' '); }
function ospfRedist(S, v, neg) {
  const key = redistKey(v);
  if (neg) { S.sec.del(key); S.changed(); return; }
  const n = /^(ospf|eigrp|bgp)$/.test(v[1]) ? 3 : 2;
  const opts = {}; const rest = v.slice(n);
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i];
    if (w === 'metric' || w === 'metric-type' || w === 'tag' || w === 'route-map') { opts[w] = rest[++i]; } else if (w === 'subnets') opts.subnets = true;
  }
  const parts = [key];
  if (opts.metric) parts.push('metric ' + opts.metric);
  if (opts['metric-type'] === '1') parts.push('metric-type 1');
  parts.push('subnets');
  if (opts.tag) parts.push('tag ' + opts.tag);
  if (opts['route-map']) parts.push('route-map ' + opts['route-map']);
  S.sec.set(parts.join(' '), key);
  S.changed();
}
function slaSchedule(S, v, neg) {
  const id = v[3];
  const key = 'ip sla schedule ' + id;
  if (neg) { S.dev.cfg.del(key); S.changed(); return; }
  let life = null, start = null;
  for (let i = 4; i < v.length; i++) { if (v[i] === 'life') life = v[++i]; else if (v[i] === 'start-time') start = v[++i]; }
  const parts = [key];
  if (life) parts.push('life ' + life);
  if (start) parts.push('start-time ' + start);
  S.dev.cfg.set(parts.join(' '), key);
  S.changed();
}
function snmpUser(S, v, neg) {
  const name = v[2];
  if (neg) { S.dev.hidden.snmpUsers.delete(name); return; }
  if (!S.dev.cfg.find(`snmp-server group ${v[3]}`) && !S.dev.cfg.kids.some((k) => k.line.startsWith(`snmp-server group ${v[3]} `))) {
    // IOS accepts it, but the user is useless until the group exists
  }
  const u = { name, group: v[3], ver: v[4] };
  const i = v.indexOf('auth'); if (i > 0) { u.auth = v[i + 1].toUpperCase(); u.apw = v[i + 2]; }
  const j = v.indexOf('priv'); if (j > 0) { u.ppw = v[j + 1] === 'aes' ? v[j + 3] : v[j + 2]; u.priv = v[j + 1] === 'aes' ? 'AES' + v[j + 2] : v[j + 1].toUpperCase(); }
  const a = v.indexOf('access'); if (a > 0) u.acl = v[a + 1];
  S.dev.hidden.snmpUsers.set(name, u);
  return [];
}
function username(S, v, neg) {
  const name = v[1];
  if (neg) { S.dev.cfg.del('username ' + name); return; }
  let priv = null; let i = 2;
  if (v[i] === 'privilege') { priv = v[i + 1]; i += 2; }
  const kind = v[i]; let pw = v[v.length - 1];
  const line = kind === 'secret' ? `username ${name}${priv ? ' privilege ' + priv : ''} secret 9 ${type9(pw, 'x')}` : `username ${name}${priv ? ' privilege ' + priv : ''} password 0 ${pw}`;
  S.dev.cfg.set(line, 'username ' + name);
}
function enableSecret(S, v, neg) {
  if (neg) { S.dev.cfg.del('enable secret'); return; }
  const pw = v[v.length - 1];
  S.dev.cfg.set(`enable secret 9 ${type9(pw, 'y')}`, 'enable secret');
}
function eigrpAf(S, v, neg) {
  let vrf = null, asn = null;
  for (let i = 2; i < v.length; i++) { if (v[i] === 'vrf') vrf = v[++i]; else if (v[i] === 'autonomous-system') asn = v[++i]; }
  const line = `address-family ipv4 unicast${vrf ? ' vrf ' + vrf : ''} autonomous-system ${asn}`;
  if (neg) { S.sec.del(line); S.changed(); return; }
  const sec = S.sec.sub(line);
  sec.sub('topology base');
  S.push('eaf', sec); S.changed();
}
function isakmpEncr(S, v, neg) {
  if (neg) { S.sec.del('encr'); return; }
  const alg = v[1] === 'aes' ? 'aes' + (v[2] && v[2] !== '128' ? ' ' + v[2] : '') : v[1];
  S.sec.set('encr ' + alg, 'encr'); S.changed();
}
// af-interface settings that a specific interface can switch back off when af-interface default sets them
const overDefault = (w) => (S, v, neg) => { S.sec.delExact(neg ? w : 'no ' + w); if (!neg) S.sec.set(w); else if (S.sec.line !== 'af-interface default') S.sec.set('no ' + w); S.changed(); };
function namedSummary(S, v, neg) {
  let net, mask;
  if (v[1].includes('/')) { const [a, l] = v[1].split('/'); net = a; mask = len2mask(+l); } else { net = v[1]; mask = v[2]; }
  const line = `summary-address ${net} ${mask}`;
  if (neg) S.sec.del(line); else S.sec.set(line);
  S.changed();
}
function aclNumbered(S, v, neg) {
  const n = v[1];
  if (neg) { S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !(k.line.startsWith(`access-list ${n} `))); S.changed(); return; }
  let line = v.join(' ');
  line = line.replace(/ (\d+\.\d+\.\d+\.\d+) 0\.0\.0\.0/g, ' host $1');
  S.dev.cfg.kids.push(new S.Node(line, S.dev.cfg));
  S.changed();
}
function aclNamedEntry(S, v, neg) {
  let seq = null; let body = v;
  if (/^\d+$/.test(v[0])) { seq = +v[0]; body = v.slice(1); }
  if (neg) { if (seq) S.sec.kids = S.sec.kids.filter((k) => !k.line.startsWith(seq + ' ')); else S.sec.kids = S.sec.kids.filter((k) => k.line.replace(/^\d+ /, '') !== body.join(' ')); S.changed(); return; }
  const max = S.sec.kids.reduce((m, k) => Math.max(m, +k.line.split(' ')[0] || 0), 0);
  if (!seq) seq = Math.floor(max / 10) * 10 + 10;
  const text = body.join(' ').replace(/ (\d+\.\d+\.\d+\.\d+) 0\.0\.0\.0/g, ' host $1');
  S.sec.kids = S.sec.kids.filter((k) => !k.line.startsWith(seq + ' '));
  S.sec.kids.push(new S.Node(`${seq} ${text}`, S.sec));
  S.sec.kids.sort((a, b) => +a.line.split(' ')[0] - +b.line.split(' ')[0]);
  S.changed();
}
function cryptoKey(S, v) {
  const mod = v.includes('modulus') ? v[v.indexOf('modulus') + 1] : '1024';
  if (!S.dev.cfg.get('ip domain name') && !S.dev.cfg.get('ip domain-name')) return ['% Please define a domain-name first.'];
  S.dev.rsa = +mod;
  return [`The name for the keys will be: ${S.dev.hostname}.${(S.dev.cfg.get('ip domain name') || '').split(' ')[3]}`, '', `% The key modulus size is ${mod} bits`, `% Generating ${mod} bit RSA keys, keys will be non-exportable...`, '[OK] (elapsed time was 1 seconds)', '', stampMsg('%SSH-5-ENABLED: SSH 1.99 has been enabled')];
}
const stampMsg = (m) => m;
function lineCmd(S, v, neg) {
  let line;
  if (v[1] === 'vty') line = `line vty ${v[2]}${v[3] ? ' ' + v[3] : ''}`;
  else line = 'line con 0';
  if (neg) { S.dev.cfg.del(line); return; }
  S.push('line', S.dev.cfg.sub(line));
}
function trackCmd(S, v, neg) {
  const id = v[1];
  if (neg) { S.dev.cfg.del('track ' + id); S.changed(); return; }
  let line;
  if (v[2] === 'ip') line = `track ${id} ip sla ${v[4]}${v[5] === 'reachability' ? ' reachability' : ''}`;
  else line = `track ${id} interface ${v[3]} ${v.slice(4).join(' ')}`;
  const ex = S.dev.cfg.kids.find((k) => k.line.split(' ')[0] === 'track' && k.line.split(' ')[1] === id);
  let sec; if (ex) { ex.line = line; sec = ex; } else sec = S.dev.cfg.sub(line);
  S.push('track', sec); S.changed();
}
function classMap(S, v, neg) {
  const type = v[1] === 'match-any' || v[1] === 'match-all' ? v[1] : 'match-all';
  const name = v[v.length - 1];
  if (neg) { S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !(/^class-map /.test(k.line) && k.line.split(' ').pop() === name)); S.changed(); return; }
  const ex = S.dev.cfg.kids.find((k) => /^class-map /.test(k.line) && k.line.split(' ').pop() === name);
  let sec; if (ex) { ex.line = `class-map ${type} ${name}`; sec = ex; } else sec = S.dev.cfg.sub(`class-map ${type} ${name}`);
  S.push('cmap', sec);
}
function police(S, v, neg) {
  if (neg) { S.sec.del('police'); S.changed(); return; }
  const w = v.filter((x) => x !== 'cir');
  S.sec.set(w.join(' '), 'police'); S.changed();
}
function dhcpNetwork(S, v, neg) {
  if (neg) { S.sec.del('network'); S.changed(); return; }
  let mask = v[2]; if (/^\/\d+$/.test(mask)) mask = len2mask(+mask.slice(1));
  S.sec.set(`network ${v[1]} ${mask}`, 'network'); S.changed();
}
function excluded(S, v, neg) { const line = v.join(' '); if (neg) S.dev.cfg.delExact(line); else S.dev.cfg.set(line); S.changed(); }
function serviceTs(S, v, neg) { const key = v.slice(0, 3).join(' '); if (neg) S.dev.cfg.del(key); else S.dev.cfg.set(v.join(' '), key); }
function loggingTrap(S, v, neg) { if (neg) { S.dev.cfg.del('logging trap'); return; } S.dev.cfg.set('logging trap ' + sevName(v[2]), 'logging trap'); S.changed(); }
function loggingBuffered(S, v, neg) {
  if (neg) { S.dev.cfg.del('logging buffered'); return; }
  const size = v.find((x) => /^\d{4,}$/.test(x)); const lev = v.slice(2).find((x) => !/^\d{4,}$/.test(x));
  S.dev.cfg.set(['logging buffered', size, lev ? sevName(lev) : null].filter(Boolean).join(' '), 'logging buffered');
}
function loggingHost(S, v, neg) { const ip = v[v.length - 1]; if (neg) S.dev.cfg.delExact('logging host ' + ip); else S.dev.cfg.set('logging host ' + ip); S.changed(); }
function tsetEnter(S, v, neg) {
  const name = v[3];
  if (neg) { S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !k.line.startsWith(`crypto ipsec transform-set ${name} `)); S.changed(); return; }
  const line = v.join(' ').replace('esp-aes 128', 'esp-aes');
  const ex = S.dev.cfg.kids.find((k) => k.line.startsWith(`crypto ipsec transform-set ${name} `));
  let sec; if (ex) { ex.line = line; sec = ex; } else sec = S.dev.cfg.sub(line);
  S.push('tset', sec); S.changed();
}
function isakmpKey(S, v, neg) {
  const i = v.indexOf('address'); const ip = v[i + 1];
  const key = v[i - 1];
  if (neg) { S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !(k.line.startsWith('crypto isakmp key ') && k.line.split(' ').includes(ip))); S.changed(); return; }
  S.dev.cfg.kids = S.dev.cfg.kids.filter((k) => !(k.line.startsWith('crypto isakmp key ') && k.line.split(' ')[5] === ip));
  S.dev.cfg.set(`crypto isakmp key ${key} address ${ip}`); S.changed();
}
function nbrFilter(S, v, neg) {
  // neighbor X route-map|prefix-list NAME in|out: one per direction and type
  const key = `neighbor ${v[1]} ${v[2]}`;
  const dir = v[4];
  const old = S.sec.kids.find((k) => k.line.startsWith(key + ' ') && k.line.endsWith(' ' + dir));
  if (neg) { if (old) S.sec.kids.splice(S.sec.kids.indexOf(old), 1); S.changed(); return; }
  const line = v.join(' ');
  if (old) old.line = line; else S.sec.set(line);
  S.changed();
}
function nbrNeedsRemoteAs(S, v) {
  if (v[2] === 'remote-as') return false;
  return !S.sec.kids.some((k) => k.line.startsWith(`neighbor ${v[1]} remote-as `) || k.line.startsWith(`neighbor ${v[1]} peer-group`));
}
// peer groups: neighbor NAME peer-group creates one, neighbor A.B.C.D peer-group NAME joins it
function bgpPeerGroup(S, v, neg) {
  const line = v.join(' ');
  if (neg) { if (v[3]) S.sec.delExact(line); else S.sec.kids = S.sec.kids.filter((k) => !k.line.startsWith(`neighbor ${v[1]} `) && !k.line.endsWith(` peer-group ${v[1]}`)); S.changed(); return; }
  if (v[3]) {
    if (!S.sec.has(`neighbor ${v[3]} peer-group`)) return ['% Configure the peer-group first'];
    if (!S.sec.kids.some((k) => k.line.startsWith(`neighbor ${v[1]} remote-as `) || k.line.startsWith(`neighbor ${v[3]} remote-as `))) return ['% Specify remote-as or peer-group remote AS first'];
  }
  S.sec.set(line, v[3] ? `neighbor ${v[1]} peer-group` : null); S.changed();
}
function bgpNeighbor(S, v, neg, part) {
  const ip = v[1];
  if (neg) {
    if (part && v.length <= 2) { S.sec.kids = S.sec.kids.filter((k) => !k.line.startsWith(`neighbor ${ip} `)); S.changed(); return; }
    if (v[2] === 'remote-as') { S.sec.kids = S.sec.kids.filter((k) => !k.line.startsWith(`neighbor ${ip} `)); S.changed(); return; }
    S.sec.del(v.slice(0, 3).join(' ')); S.changed(); return;
  }
  if (nbrNeedsRemoteAs(S, v)) return ['% Specify remote-as or peer-group commands first'];
  let line = v.join(' ');
  if (v[2] === 'ebgp-multihop' && !v[3]) line += ' 255';
  S.sec.set(line, v.slice(0, 3).join(' '));
  S.changed();
}
function bgpNetwork(S, v, neg) {
  let line = v.join(' ');
  if (v[2] === 'mask') { const len = mask2len(v[3]); const cl = ip2n(v[1]) >>> 24 < 128 ? 8 : ip2n(v[1]) >>> 24 < 192 ? 16 : 24; if (len === cl) line = `network ${v[1]}`; }
  if (neg) S.sec.delExact(line); else S.sec.set(line);
  S.changed();
}
function ifDirKey(prefix, dirIdx) {
  return (S, v, neg) => {
    const dir = v[dirIdx];
    const old = S.sec.kids.find((k) => k.line.startsWith(prefix + ' ') && k.line.split(' ').includes(dir));
    if (old) S.sec.kids.splice(S.sec.kids.indexOf(old), 1);
    if (!neg) S.sec.set(v.join(' '));
    S.changed();
  };
}
function shutdown(S, v, neg) { if (neg) S.sec.delExact('shutdown'); else S.sec.set('shutdown'); S.changed(); }
function tunnelMode(S, v, neg) { if (neg || v[3] === 'ip') S.sec.del('tunnel mode'); else S.sec.set('tunnel mode gre multipoint', 'tunnel mode'); S.changed(); }
function nhrpNhs(S, v, neg, part) {
  const key = 'ip nhrp nhs ' + v[3];
  if (neg) { if (part && v.length < 4) S.sec.del('ip nhrp nhs'); else S.sec.del(key); S.changed(); return; }
  S.sec.set(v.join(' '), key); S.changed();
}
function slaOp(S, v, neg) {
  if (neg) { S.sec.kids = S.sec.kids.filter((k) => !/^(icmp-echo|udp-jitter)/.test(k.line)); S.changed(); return; }
  const cur = S.sec.kids.find((k) => /^(icmp-echo|udp-jitter)/.test(k.line));
  if (cur && cur.line.split(' ')[0] !== v[0]) return ['%Entry already exists with a different operation type'];
  S.sec.set(v.join(' '), v[0]);
  S.push(v[0] === 'icmp-echo' ? 'ipslae' : 'ipslaj', S.sec, true);
  S.changed();
}
function vrfDef(S, v, neg) {
  const line = 'vrf definition ' + v[2];
  if (neg) {
    S.dev.cfg.del(line);
    for (const s of S.dev.cfg.secs('interface')) if (s.get('vrf forwarding') === 'vrf forwarding ' + v[2]) { s.del('vrf forwarding'); s.del('ip address'); }
    S.changed(); return [`% IPv4 addresses from all interfaces in VRF ${v[2]} have been removed`];
  }
  S.push('vrf', S.dev.cfg.sub(line));
}
function enterSame(mode) { return (S, v, neg) => { const line = v.join(' '); if (neg) { S.sec.del(line); S.changed(); return; } S.push(mode, S.sec.sub(line)); }; }
function enterTop(mode, canon) { return (S, v, neg) => { const line = canon ? canon(v) : v.join(' '); if (neg) { S.dev.cfg.del(line); S.changed(); return; } S.push(mode, S.dev.cfg.sub(line)); S.changed(); }; }
function exitTo(S) { S.pop(); }


// ---------- switching, FHRP, NAT, SPAN, EEM ----------
const l2only = (fn) => (S, v, neg, part, raw) => { if (!S.dev.l2) return { err: true }; return fn(S, v, neg, part, raw); };
const isSwitchport = (S) => S.dev.l2 && !S.sec.has('no switchport') && /^(GigabitEthernet|FastEthernet|Port-channel)/.test(S.sec.line.slice(10)) && !/\./.test(S.sec.line);
const swCmd = (key) => l2only((S, v, neg) => {
  if (!isSwitchport(S)) return [' ^', "% Invalid input detected at '^' marker.", ''];
  const line = v.join(' ');
  if (neg) { S.sec.del(key(v)); S.changed(); return; }
  S.sec.set(line, key(v)); S.changed();
});
function vlanExists(S, n) { return n === 1 || !!S.dev.cfg.find('vlan ' + n); }
function parseList(t) { const out = new Set(); for (const part of String(t).split(',')) { const [a, b] = part.split('-').map(Number); if (!a) continue; for (let x = a; x <= (b || a); x++) out.add(x); } return out; }
function listText(set) { const a = [...set].sort((x, y) => x - y); const out = []; for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > i + 1 ? `${a[i]}-${a[j]}` : j === i + 1 ? `${a[i]},${a[j]}` : `${a[i]}`); i = j; } return out.join(','); }
function swMode(S, v, neg) {
  if (!isSwitchport(S)) return { err: true };
  if (neg) { S.sec.del('switchport mode'); S.changed(); return; }
  if (v[2] === 'trunk' && !S.sec.has('switchport trunk encapsulation dot1q') && !S.sec.has('switchport trunk encapsulation isl')) return ['Command rejected: An interface whose trunk encapsulation is "Auto" can not be configured to "trunk" mode.'];
  S.sec.set(v.join(' '), 'switchport mode'); S.changed();
}
function swAccessVlan(S, v, neg) {
  if (!isSwitchport(S)) return { err: true };
  if (neg) { S.sec.del('switchport access vlan'); S.changed(); return; }
  const n = +v[3], out = [];
  if (!vlanExists(S, n)) { S.dev.cfg.sub('vlan ' + n); out.push('% Access VLAN does not exist. Creating vlan ' + n); }
  if (n === 1) S.sec.del('switchport access vlan'); else S.sec.set(`switchport access vlan ${n}`, 'switchport access vlan');
  S.changed(); return out.length ? out : undefined;
}
function swAllowed(S, v, neg) {
  if (!isSwitchport(S)) return { err: true };
  const cur = S.sec.get('switchport trunk allowed vlan');
  const now = cur ? (cur.endsWith(' none') ? new Set() : parseList(cur.split(' ')[4])) : null;
  if (neg) { S.sec.del('switchport trunk allowed vlan'); S.changed(); return; }
  const op = v[4], arg = v[5];
  let next;
  if (op === 'all') next = null;
  else if (op === 'none') next = new Set();
  else if (op === 'add') { next = now ? new Set([...now, ...parseList(arg)]) : null; }
  else if (op === 'remove') { const base = now || parseList('1-4094'); next = new Set([...base].filter((x) => !parseList(arg).has(x))); }
  else if (op === 'except') { const ex = parseList(arg); next = new Set([...parseList('1-4094')].filter((x) => !ex.has(x))); }
  else next = parseList(op);
  if (next == null) S.sec.del('switchport trunk allowed vlan');
  else S.sec.set('switchport trunk allowed vlan ' + (next.size ? listText(next) : 'none'), 'switchport trunk allowed vlan');
  S.changed();
}
function channelGroup(S, v, neg) {
  if (!S.dev.l2) return { err: true };
  if (neg) { S.sec.del('channel-group'); S.changed(); return; }
  const id = +v[1], mode = v[3];
  const po = 'interface Port-channel' + id;
  const out = [];
  if (!S.dev.cfg.find(po)) {
    const P = S.dev.cfg.sub(po);
    for (const k of S.sec.kids) if (k.line.startsWith('switchport') || k.line === 'no switchport') P.set(k.line, k.line.split(' ').slice(0, k.line.startsWith('switchport trunk') ? 3 : 2).join(' '));
    out.push(`Creating a port-channel interface Port-channel ${id}`);
  }
  S.sec.set(`channel-group ${id} mode ${mode}`, 'channel-group');
  S.changed(); return out.length ? out : undefined;
}
function vlanCmd(S, v, neg) {
  if (!S.dev.l2) return { err: true };
  const set = parseList(v[1]);
  if (neg) { for (const n of set) S.dev.cfg.del('vlan ' + n); S.changed(); return; }
  if ([...set].some((n) => n < 1 || n > 4094)) return { err: true };
  let last = null;
  for (const n of set) if (n !== 1) last = S.dev.cfg.sub('vlan ' + n);
  S.changed();
  S.push('vlan', last || S.dev.cfg.sub('vlan ' + [...set][0]));
}
function stpVlan(S, v, neg) {
  if (!S.dev.l2) return { err: true };
  const key = 'spanning-tree vlan ' + v[2];
  if (neg) { S.dev.cfg.del(key); S.changed(); return; }
  if (v[3] === 'priority' && +v[4] % 4096) return ['% Bridge Priority must be in increments of 4096.', '% Allowed values are:', '  0     4096  8192  12288 16384 20480 24576 28672', '  32768 36864 40960 45056 49152 53248 57344 61440'];
  S.dev.cfg.set(v.join(' '), key); S.changed();
}
const quoted = (t) => (/^".*"$/.test(t) ? t : `"${t}"`);
// ---------- IPv6, MST, AAA servers, QoS ----------
const needV6 = (fn) => (S, v, neg, part, raw) => (!neg && !S.dev.cfg.has('ipv6 unicast-routing') ? ['% IPv6 routing not enabled'] : fn(S, v, neg, part, raw));
const enterV6Ospf = (mode, canon) => needV6((S, v, neg) => { const line = canon(v); if (neg) { S.dev.cfg.del(line); S.changed(); return; } S.push(mode, S.dev.cfg.sub(line)); S.changed(); });
const ifOspf6 = (kw) => needV6((S, v, neg) => { const key = kw === 'ipv6' ? 'ipv6 ospf ' + v[2] + ' area' : 'ospfv3 ' + v[1] + ' ipv6 area'; if (neg) S.sec.del(key); else S.sec.set(v.join(' '), key); S.changed(); });
function linkLocal(S, v, neg) { if (neg) S.sec.kids = S.sec.kids.filter((k) => !/ link-local$/.test(k.line)); else { S.sec.kids = S.sec.kids.filter((k) => !/ link-local$/.test(k.line)); S.sec.set(v.join(' ')); } S.changed(); }
function mstOf(sec) { const M = { name: '', rev: 0, map: new Map(), prio: {} }; for (const k of sec.kids) { const w = k.line.split(' '); if (w[0] === 'name') M.name = w.slice(1).join(' '); else if (w[0] === 'revision') M.rev = +w[1]; else if (w[0] === 'instance') for (const x of vlanList(w[3]) || []) M.map.set(x, +w[1]); } return M; }
function mstInstance(S, v, neg) {
  const M = mstOf(S.sec), id = +v[1], list = vlanList(v[3]) || new Set();
  if (neg) { for (const x of list) if (M.map.get(x) === id) M.map.delete(x); } else for (const x of list) M.map.set(x, id);
  S.sec.kids = S.sec.kids.filter((k) => !k.line.startsWith('instance '));
  const ids = [...new Set(M.map.values())].sort((a, b) => a - b);
  for (const i of ids) { const vs = [...M.map.entries()].filter((e) => e[1] === i).map((e) => e[0]).sort((a, b) => a - b); const parts = []; for (let k = 0; k < vs.length;) { let j = k; while (j + 1 < vs.length && vs[j + 1] === vs[j] + 1) j++; parts.push(j > k ? `${vs[k]}-${vs[j]}` : `${vs[k]}`); k = j + 1; } S.sec.set(`instance ${i} vlan ${parts.join(',')}`); }
  S.changed();
}
function mstPrio(S, v, neg) {
  if (!S.dev.l2) return { err: true };
  const ids = vlanList(v[2]) || new Set();
  if (v[3] === 'priority' && +v[4] % 4096) return ['% Bridge Priority must be in increments of 4096.', '% Allowed values are:', '  0     4096  8192  12288 16384 20480 24576 28672', '  32768 36864 40960 45056 49152 53248 57344 61440'];
  const val = v[3] === 'priority' ? +v[4] : v[4] === 'primary' ? 24576 : 28672;
  for (const i of ids) { const key = `spanning-tree mst ${i} priority`; if (neg) S.dev.cfg.del(key); else S.dev.cfg.set(`${key} ${val}`, key); }
  S.changed();
}
const dscpOk = (x) => (/^\d+$/.test(x) ? +x <= 63 : x in DSCP);

const COMMON_CFG = [
  { p: 'exit', f: exitTo, nono: true },
  { p: 'end', f: (S) => S.end(), nono: true },
  { p: 'do <LINE>', f: (S, v, n, p, raw) => S.doExec(raw.replace(/^\s*do\s+/i, '')), nono: true },
];

export const MODES = {
  user: { pr: '>' }, archive: { pr: '(config-archive)#', parent: 'config' }, priv: { pr: '#' }, config: { pr: '(config)#', parent: 'priv' },
  if: { pr: '(config-if)#', parent: 'config' }, subif: { pr: '(config-subif)#', parent: 'config' }, line: { pr: '(config-line)#', parent: 'config' },
  ospf: { pr: '(config-router)#', parent: 'config' }, eigrpc: { pr: '(config-router)#', parent: 'config' }, bgp: { pr: '(config-router)#', parent: 'config' },
  eigrpn: { pr: '(config-router)#', parent: 'config' }, eaf: { pr: '(config-router-af)#', parent: 'eigrpn' }, eafi: { pr: '(config-router-af-interface)#', parent: 'eaf' },
  etop: { pr: '(config-router-af-topology)#', parent: 'eaf' }, rmap: { pr: '(config-route-map)#', parent: 'config' }, ipsla: { pr: '(config-ip-sla)#', parent: 'config' },
  ipslae: { pr: '(config-ip-sla-echo)#', parent: 'config' }, ipslaj: { pr: '(config-ip-sla-jitter)#', parent: 'config' }, track: { pr: '(config-track)#', parent: 'config' },
  vrf: { pr: '(config-vrf)#', parent: 'config' }, vlan: { pr: '(config-vlan)#', parent: 'config' }, eem: { pr: '(config-applet)#', parent: 'config' }, vrfaf: { pr: '(config-vrf-af)#', parent: 'vrf' }, isakmp: { pr: '(config-isakmp)#', parent: 'config' },
  tset: { pr: '(cfg-crypto-trans)#', parent: 'config' }, ipsecp: { pr: '(ipsec-profile)#', parent: 'config' }, cmap: { pr: '(config-cmap)#', parent: 'config' },
  pmap: { pr: '(config-pmap)#', parent: 'config' }, pmapc: { pr: '(config-pmap-c)#', parent: 'pmap' }, cp: { pr: '(config-cp)#', parent: 'config' },
  dhcp: { pr: '(dhcp-config)#', parent: 'config' }, frec: { pr: '(config-flow-record)#', parent: 'config' }, fexp: { pr: '(config-flow-exporter)#', parent: 'config' },
  fmon: { pr: '(config-flow-monitor)#', parent: 'config' }, tacsrv: { pr: '(config-server-tacacs)#', parent: 'config' }, sgtac: { pr: '(config-sg-tacacs+)#', parent: 'config' },
  nacls: { pr: '(config-std-nacl)#', parent: 'config' }, nacle: { pr: '(config-ext-nacl)#', parent: 'config' },
  mstcfg: { pr: '(config-mst)#', parent: 'config' }, radsrv: { pr: '(config-radius-server)#', parent: 'config' }, sgrad: { pr: '(config-sg-radius)#', parent: 'config' },
  eaf6: { pr: '(config-router-af)#', parent: 'eigrpn' }, eig6: { pr: '(config-rtr)#', parent: 'config' }, dhcp6: { pr: '(config-dhcpv6)#', parent: 'config' },
  ospf6: { pr: '(config-rtr)#', parent: 'config' }, ospf3: { pr: '(config-router)#', parent: 'config' }, ospf3af: { pr: '(config-router-af)#', parent: 'ospf3' },
};

const IFCMDS = [
  { p: 'description <LINE>', k: K(1) },
  { p: 'ip address <A.B.C.D> <MASK> [secondary]', f: ipAddress },
  { p: 'shutdown', f: shutdown },
  { p: 'vrf forwarding <WORD#VRF_name>', f: vrfForwarding },
  { p: 'bandwidth <1-10000000#Bandwidth_in_kilobits>', k: K(1) },
  { p: 'delay <1-16777215#Throughput_delay_(tens_of_microseconds)>', k: K(1) },
  { p: 'ip ospf <1-65535#Process_ID> area <AREA#OSPF_area_ID>', k: K(3) },
  { p: 'ip ospf network (point-to-point|broadcast|non-broadcast|point-to-multipoint)', k: K(3) },
  { p: 'ip ospf cost <1-65535>', k: K(3) }, { p: 'ip ospf priority <0-255>', k: K(3) },
  { p: 'ip ospf hello-interval <1-65535>', k: K(3) }, { p: 'ip ospf dead-interval <1-65535>', k: K(3) },
  { p: 'ip ospf authentication [(message-digest|null)]', k: K(3) },
  { p: 'ip ospf message-digest-key <1-255> md5 [<0-7>] <WORD>', k: K(4) },
  { p: 'ip summary-address eigrp <1-65535#Autonomous_system_number> <A.B.C.D#IP_address> <MASK#IP_network_mask> [<1-255>]' },
  { p: 'ip authentication mode eigrp <1-65535> md5', k: K(5) },
  { p: 'ip authentication key-chain eigrp <1-65535> <WORD>', k: K(5) },
  { p: 'ip hello-interval eigrp <1-65535> <1-65535>', k: K(4) },
  { p: 'ip split-horizon eigrp <1-65535#Autonomous_system_number>', neg: 'store' },
  { p: 'ip redirects', neg: 'store' },
  { p: 'ip helper-address <A.B.C.D#IP_destination_address>' },
  { p: 'ip policy route-map <WORD#Route_map_name>', k: K(3) },
  { p: 'ip access-group (<1-199>|<WORD>) (in|out)', f: ifDirKey('ip access-group', 3) },
  { p: 'ip verify unicast source reachable-via (rx|any) [allow-default] [allow-self-ping] [<1-199>]', k: K(3) },
  { p: 'ip flow monitor <WORD#Flow_monitor_name> (input|output)', f: ifDirKey('ip flow monitor', 4) },
  { p: 'ip nhrp network-id <1-4294967295#Network_identifier>', k: K(3) },
  { p: 'ip nhrp authentication <WORD#Authentication_string>', k: K(3) },
  { p: 'ip nhrp map multicast (dynamic|<A.B.C.D#NBMA_address>)' },
  { p: 'ip nhrp map <A.B.C.D#Tunnel_IP_address> <A.B.C.D#NBMA_address>', k: K(4) },
  { p: 'ip nhrp nhs <A.B.C.D#Next_hop_server_tunnel_address> [nbma <A.B.C.D#NBMA_address>] [multicast]', f: nhrpNhs },
  { p: 'ip nhrp redirect' }, { p: 'ip nhrp shortcut' },
  { p: 'ip nhrp holdtime <1-65535>', k: K(3) },
  { p: 'ip mtu <68-1500#MTU_(bytes)>', k: K(2) },
  { p: 'ip tcp adjust-mss <500-1460#Maximum_segment_size_in_bytes>', k: K(3) },
  { p: 'ipv6 address <V6P> [eui-64]' },
  { p: 'ipv6 address <V6> link-local', f: linkLocal },
  { p: 'ipv6 enable' },
  { p: 'ipv6 ospf <1-65535#Process_ID> area <AREA#OSPF_area_ID>', f: ifOspf6('ipv6') },
  { p: 'ipv6 ospf (cost <1-65535>|hello-interval <1-65535>|dead-interval <1-65535>|priority <0-255>|network (point-to-point|broadcast))', k: K(3) },
  { p: 'ospfv3 <1-65535#Process_ID> ipv6 area <AREA#OSPF_area_ID>', f: ifOspf6('ospfv3') },
  { p: 'ospfv3 <1-65535#Process_ID> ipv4 area <AREA#OSPF_area_ID>', k: K(3), f: needV6((S, v, neg) => { const key = v.slice(0, 3).join(' '); if (!neg && !S.sec.kids.some((k) => /^ipv6 (enable|address)/.test(k.line))) return ['% OSPFv3: IPV6 is not enabled on this interface']; if (neg) S.sec.del(key); else S.sec.set(v.join(' '), key); S.changed(); }) },
  { p: 'ipv6 eigrp <1-65535#Autonomous_system_number>', f: needV6((S, v, neg) => { if (neg) S.sec.delExact(v.join(' ')); else S.sec.set(v.join(' ')); S.changed(); }) },
  { p: 'ipv6 nd (managed-config-flag|other-config-flag)' }, { p: 'ipv6 nd ra suppress [all]' },
  { p: 'ipv6 nd prefix (default|<V6P>) (no-advertise|no-autoconfig|(<0-4294967295> <0-4294967295>|infinite infinite) [no-autoconfig])', k: K(4) },
  { p: 'ipv6 dhcp server <WORD#Name_of_IPv6_DHCP_pool> [rapid-commit]', k: K(3) },
  { p: 'ipv6 dhcp relay destination <V6#IPv6_address_of_the_server>' },
  { p: 'ospfv3 (cost <1-65535>|hello-interval <1-65535>|dead-interval <1-65535>|priority <0-255>|network (point-to-point|broadcast))', k: K(2) },
  { p: 'spanning-tree bpdufilter (enable|disable)', f: l2only((S, v, neg) => { if (neg || v[2] === 'disable') S.sec.del('spanning-tree bpdufilter'); else S.sec.set('spanning-tree bpdufilter enable', 'spanning-tree bpdufilter'); S.changed(); }) },
  { p: 'tunnel source (<IF>|<A.B.C.D>)', k: K(2) },
  { p: 'tunnel destination <A.B.C.D>', k: K(2) },
  { p: 'tunnel mode gre (multipoint|ip)', f: tunnelMode },
  { p: 'tunnel key <0-4294967295#Key>', k: K(2) },
  { p: 'tunnel protection ipsec profile <WORD#Profile_name> [shared]', k: K(3) },
  { p: 'service-policy (input|output) <WORD>', f: ifDirKey('service-policy', 1) },
  { p: 'duplex (auto|full|half)', k: K(1) }, { p: 'speed (10|100|1000|auto)', k: K(1) },
  { p: 'encapsulation dot1q <1-4094> [native]', k: K(1), c: (v) => 'encapsulation dot1Q ' + v.slice(2).join(' ') },
  { p: 'cdp enable', neg: 'store' },
  { p: 'switchport', f: l2only((S, v, neg) => { if (neg) S.sec.set('no switchport', 'no switchport'); else S.sec.delExact('no switchport'); S.changed(); }) },
  { p: 'switchport mode (access|trunk|dynamic (auto|desirable))', f: l2only(swMode) },
  { p: 'switchport access vlan <1-4094#VLAN_ID_of_the_VLAN_when_this_port_is_in_access_mode>', f: l2only(swAccessVlan) },
  { p: 'switchport trunk encapsulation (dot1q|isl|negotiate)', f: swCmd(K(3)) },
  { p: 'switchport trunk native vlan <1-4094#VLAN_ID_of_the_native_VLAN_when_this_port_is_in_trunking_mode>', f: swCmd(K(4)) },
  { p: 'switchport trunk allowed vlan (all|none|add <WORD#VLAN_IDs>|remove <WORD#VLAN_IDs>|except <WORD#VLAN_IDs>|<WORD#VLAN_IDs_of_the_allowed_VLANs_when_this_port_is_in_trunking_mode>)', f: l2only(swAllowed) },
  { p: 'switchport nonegotiate', f: swCmd(K(2)) },
  { p: 'channel-group <1-255#Channel_group_number> mode (active|passive|on|desirable|auto)', f: channelGroup },
  { p: 'channel-protocol (lacp|pagp)', k: K(1) },
  { p: 'spanning-tree portfast [(edge|trunk|disable)]', f: l2only((S, v, neg) => { if (neg) S.sec.del('spanning-tree portfast'); else S.sec.set(v.join(' '), 'spanning-tree portfast'); S.changed(); return neg || v[2] === 'disable' ? undefined : ['%Warning: portfast should only be enabled on ports connected to a single', ' host. Connecting hubs, concentrators, switches, bridges, etc... to this', ' interface  when portfast is enabled, can cause temporary bridging loops.', ' Use with CAUTION', '', `%Portfast has been configured on ${S.sec.line.slice(10)} but will only`, ' have effect when the interface is in a non-trunking mode.']; }) },
  { p: 'spanning-tree bpduguard (enable|disable)', f: l2only((S, v, neg) => { if (neg || v[2] === 'disable') S.sec.del('spanning-tree bpduguard'); else S.sec.set('spanning-tree bpduguard enable', 'spanning-tree bpduguard'); S.changed(); }) },
  { p: 'spanning-tree guard (root|loop|none)', f: l2only((S, v, neg) => { if (neg || v[2] === 'none') S.sec.del('spanning-tree guard'); else S.sec.set(v.join(' '), 'spanning-tree guard'); S.changed(); }) },
  { p: 'spanning-tree cost <1-200000000>', f: l2only((S, v, neg) => { if (neg) S.sec.del('spanning-tree cost'); else S.sec.set(v.join(' '), 'spanning-tree cost'); S.changed(); }) },
  { p: 'spanning-tree port-priority <0-240>', f: l2only((S, v, neg) => { if (neg) S.sec.del('spanning-tree port-priority'); else S.sec.set(v.join(' '), 'spanning-tree port-priority'); S.changed(); }) },
  { p: 'standby version (1|2)', k: K(2) },
  { p: 'standby <0-4095#group_number> ip <A.B.C.D#Virtual_IP_address>', k: K(3) },
  { p: 'standby <0-4095#group_number> priority <0-255#Priority_level>', k: K(3) },
  { p: 'standby <0-4095#group_number> preempt [delay minimum <0-3600>]', k: K(3) },
  { p: 'standby <0-4095#group_number> track <1-1000#Tracked_object_number> [decrement <1-255>]', k: K(4) },
  { p: 'standby <0-4095#group_number> timers <1-254> <1-255>', k: K(3) },
  { p: 'standby <0-4095#group_number> authentication md5 key-string <WORD>', k: K(3) },
  { p: 'vrrp <1-255#Group_number> ip <A.B.C.D#Virtual_IP_address>', k: K(3) },
  { p: 'vrrp <1-255#Group_number> priority <1-254#Priority_level>', k: K(3) },
  { p: 'vrrp <1-255#Group_number> preempt', neg: 'store' },
  { p: 'vrrp <1-255#Group_number> track <1-1000> [decrement <1-254>]', k: K(4) },
  { p: 'ip nat (inside|outside)', k: K(2) },
];
const EIGRP_COMMON = [
  { p: 'network <A.B.C.D#Network_number> [<WILD#EIGRP_wild_card_bits>]' },
  { p: 'eigrp router-id <A.B.C.D#EIGRP_Router-ID_in_IP_address_format>', k: K(2) },
  { p: 'eigrp stub [<LINE>]', f: eigrpStub },
];
const REDIST_EIGRP = [
  { p: 'redistribute ' + EIGRP_REDIST, k: redistKey },
  { p: 'default-metric <1-4294967295> <0-4294967295> <0-255> <1-255> <1-65535>', k: K(1) },
  { p: 'variance <1-128#Metric_variance_multiplier>', k: K(1) },
  { p: 'maximum-paths <1-32>', k: K(1) },
  { p: 'distance eigrp <1-255#Distance_for_internal_routes> <1-255#Distance_for_external_routes>', k: K(2) },
  { p: 'distance <1-255#Administrative_distance> <A.B.C.D#IP_Source_address> <WILD#Wildcard_bits> [(<1-99>|<WORD>)]', f: distance },
  { p: 'distribute-list (prefix <WORD#Name_of_an_IP_prefix-list>|<1-199>|<WORD>) (in|out) [<IF>]', f: (S, v, neg) => { const i = v[1] === 'prefix' ? 3 : 2, dir = v[i], ifn = v[i + 1] || ''; const same = (l) => { const q = l.split(' '), j = q[1] === 'prefix' ? 3 : 2; return q[0] === 'distribute-list' && q[j] === dir && (q[j + 1] || '') === ifn; }; S.sec.kids = S.sec.kids.filter((k) => !same(k.line)); if (!neg) S.sec.set(v.join(' ')); S.changed(); } },
  { p: 'offset-list (<0-99>|<WORD>) (in|out) <0-2147483647#Offset> [<IF>]', k: K(3) },
];
// distance N, or distance N source wildcard [acl]: one per source
function distance(S, v, neg) {
  const plain = !v[2], same = (l) => { const q = l.split(' '); return q[0] === 'distance' && /^\d+$/.test(q[1]) && (plain ? !q[2] : q[2] === v[2] && q[3] === v[3]); };
  S.sec.kids = S.sec.kids.filter((k) => !same(k.line));
  if (!neg) S.sec.set(v.join(' ')); S.changed();
}
function distanceOspf(S, v, neg) {
  const w = v.slice(2).join(' ').split(/\s+/).filter(Boolean), cur = (S.sec.get('distance ospf') || '').split(' ').slice(2), m = {};
  if (neg) { S.sec.del('distance ospf'); S.changed(); return; }
  for (let i = 0; i < cur.length; i += 2) m[cur[i]] = cur[i + 1];
  for (let i = 0; i < w.length; i += 2) { const k = ['external', 'inter-area', 'intra-area'].filter((x) => x.startsWith(w[i])); if (k.length !== 1 || !(+w[i + 1] >= 1 && +w[i + 1] <= 255)) return { err: true }; m[k[0]] = String(+w[i + 1]); }
  S.sec.set('distance ospf ' + ['external', 'inter-area', 'intra-area'].filter((k) => m[k]).map((k) => `${k} ${m[k]}`).join(' '), 'distance ospf'); S.changed();
}
function vlink(S, v, neg) {
  const base = v.slice(0, 4).join(' ');
  if (v[1] === '0') return ['% OSPF: Virtual link cannot be configured in backbone area'];
  if (neg) { if (v[4]) S.sec.del(v.slice(0, 5).join(' ')); else S.sec.del(base); S.changed(); return; }
  if (!S.sec.has(base)) S.sec.set(base);
  if (v[4]) S.sec.set(v.join(' '), v.slice(0, 5).join(' '));
  S.changed();
}
const EXT_ACE_PATTERN = `[<1-2147483647>] ${EXTACE}`;
const BGP_ATTRS = ['update-source <IF>', 'next-hop-self', 'ebgp-multihop [<1-255>]', 'password <WORD>', 'default-originate', 'route-reflector-client', 'shutdown', 'weight <0-65535>', 'description <LINE>', 'timers <0-65535> <0-65535>', 'soft-reconfiguration inbound', 'maximum-prefix <1-2147483647#maximum_no._of_prefix_limit> [<1-100#Threshold_value_(%)_at_which_to_generate_a_warning_msg>] [warning-only]', 'allowas-in [<1-10>]', 'send-community [(both|extended|standard)]'];
const V6_STUB = { p: 'area <AREA#OSPF_area_ID> stub [no-summary]', k: K(3) };
export const CMDS = {
  config: [
    ...COMMON_CFG,
    { p: 'hostname <WORD#This_system\'s_network_name>', k: K(1), f: (S, v, neg) => { if (neg) S.dev.cfg.del('hostname'); else S.dev.cfg.set('hostname ' + v[1], 'hostname'); } },
    { p: 'interface <IF>', f: enterInterface },
    { p: 'interface range <LINE#Interface_list,_such_as_g0/1_-_2>', f: interfaceRange, nono: true },
    { p: 'router eigrp (<1-65535#Autonomous_System>|<WORD#EIGRP_Virtual-Instance_Name>)', f: routerEigrp },
    { p: 'router ospf <1-65535#Process_ID> [vrf <WORD#VPN_Routing/Forwarding_Instance_(VRF)_name>]', f: enterTop('ospf') },
    { p: 'router bgp <ASN#Autonomous_system_number>', f: routerBgp },
    { p: 'route-map <WORD#Route_map_tag> [(permit|deny)] [<0-65535#Sequence_to_insert_to/delete_from_existing_route-map_entry>]', f: routeMap },
    { p: 'ip route [vrf <WORD>] <A.B.C.D#Destination_prefix> <MASK#Destination_prefix_mask> (<A.B.C.D#Forwarding_router\'s_address>|<IF> [<A.B.C.D>]) [<1-255#Distance_metric_for_this_route>] [tag <1-4294967295>] [name <WORD>] [track <1-1000>] [permanent]', f: staticRoute },
    { p: 'ip prefix-list <WORD#Name_of_a_prefix_list> [seq <1-4294967294>] (permit|deny) <PFX> [ge <1-32>] [le <1-32>]', f: prefixList },
    { p: 'ip prefix-list <WORD> description <LINE>', f: prefixList },
    { p: 'access-list <1-99#IP_standard_access_list> ' + STDACE, f: aclNumbered },
    { p: 'access-list <100-199#IP_extended_access_list> ' + EXTACE, f: aclNumbered },
    { p: 'ip access-list (standard|extended) <WORD#Access-list_name>', f: (S, v, neg) => { const line = `ip access-list ${v[2]} ${v[3]}`; if (neg) { S.dev.cfg.del(line); S.changed(); return; } S.push(v[2] === 'standard' ? 'nacls' : 'nacle', S.dev.cfg.sub(line)); } },
    { p: 'ip sla <1-2147483647#Entry_Number>', f: enterTop('ipsla') },
    { p: 'ip sla schedule <1-2147483647> [life (forever|<0-2147483647>)] [start-time (now|pending)]', f: slaSchedule },
    { p: 'ip sla schedule <1-2147483647> start-time (now|pending) life (forever|<0-2147483647>)', f: slaSchedule },
    { p: 'track <1-1000#Tracked_object> ip sla <1-2147483647> [(reachability|state)]', f: trackCmd },
    { p: 'track <1-1000> interface <IF> (line-protocol|ip routing)', f: trackCmd },
    { p: 'logging host <A.B.C.D#IP_address_of_the_syslog_server>', f: loggingHost },
    { p: 'logging <A.B.C.D>', f: loggingHost },
    { p: 'logging trap ' + SEV, f: loggingTrap },
    { p: 'logging buffered [<4096-2147483647>] [' + SEV + ']', f: loggingBuffered },
    { p: 'logging source-interface <IF>', k: K(2) },
    { p: 'logging console [' + SEV + ']', neg: 'store', k: K(2) },
    { p: 'service timestamps (log|debug) datetime [msec] [localtime] [show-timezone] [year]', f: serviceTs },
    { p: 'service password-encryption' },
    { p: 'snmp-server group <WORD#Name_of_the_group> v3 (auth|noauth|priv) [read <WORD>] [write <WORD>] [access <WORD>]', k: K(3) },
    { p: 'snmp-server user <WORD#Name_of_the_user> <WORD#Group_to_which_the_user_belongs> v3 [auth (md5|sha) <WORD> [priv (des|3des|aes (128|192|256)) <WORD>]] [access <WORD>]', f: snmpUser },
    { p: 'snmp-server host <A.B.C.D> [version (1|2c|3 (auth|noauth|priv))] <WORD>', k: K(3) },
    { p: 'snmp-server community <WORD> [(ro|rw)] [<WORD>]', k: K(3), c: (v) => v.join(' ').replace(/ (ro|rw)\b/, (m) => m.toUpperCase()) },
    { p: 'snmp-server enable traps [<LINE>]' },
    { p: 'snmp-server (location|contact) <LINE>', k: K(2) },
    { p: 'snmp-server view <WORD> <WORD> (included|excluded)' },
    { p: 'ip dhcp excluded-address <A.B.C.D#Low_IP_address> [<A.B.C.D#High_IP_address>]', f: excluded },
    { p: 'ip dhcp pool <WORD#Pool_name>', f: enterTop('dhcp') },
    { p: 'ip domain name <WORD>', k: K(3) },
    { p: 'ip domain-name <WORD>', c: (v) => 'ip domain name ' + v[2], kf: () => 'ip domain name' },
    { p: 'ip domain lookup', neg: 'store' },
    { p: 'crypto key generate rsa [modulus <360-4096>]', f: cryptoKey, nono: true },
    { p: 'ip ssh version (1|2)', k: K(3) },
    { p: 'ip scp server enable' },
    { p: 'ip http server', k: K(3) }, { p: 'ip http secure-server', k: K(3) }, { p: 'ip http authentication local', k: K(3) },
    { p: 'username <WORD#User_name> [privilege <0-15>] (secret|password) [<0-9>] <WORD>', f: username },
    { p: 'username <WORD>', f: username },
    { p: 'enable secret [<0-9>] <WORD>', f: enableSecret },
    { p: 'aaa new-model', f: (S, v, neg) => { if (neg) S.dev.cfg.del('aaa new-model'); else S.dev.cfg.set('aaa new-model'); S.changed(); } },
    { p: 'aaa authentication login (default|<WORD>) <LINE>', k: K(4) },
    { p: 'aaa authorization exec (default|<WORD>) <LINE>', k: K(4) },
    { p: 'aaa authorization commands <0-15> (default|<WORD>) <LINE>', k: K(5) },
    { p: 'aaa accounting exec (default|<WORD>) (start-stop|stop-only|none) <LINE>', k: K(4) },
    { p: 'aaa accounting commands <0-15> (default|<WORD>) (start-stop|stop-only|none) <LINE>', k: K(5) },
    { p: 'aaa group server tacacs+ <WORD#Server_group_name>', f: enterTop('sgtac') },
    { p: 'tacacs server <WORD#Name_for_TACACS+_server>', f: enterTop('tacsrv') },
    { p: 'tacacs-server host <A.B.C.D> [key <WORD>]', k: K(3) },
    { p: 'tacacs-server key <WORD>', k: K(2) },
    { p: 'line (vty <0-1869#First_Line_number> [<1-1869#Last_Line_number>]|console 0|con 0)', f: lineCmd },
    { p: 'vrf definition <WORD#VRF_name>', f: vrfDef },
    { p: 'crypto isakmp policy <1-10000#Priority_of_protection_suite>', f: enterTop('isakmp') },
    { p: 'crypto isakmp key [<0-6>] <WORD#The_pre-shared_key> address <A.B.C.D> [<A.B.C.D>]', f: isakmpKey },
    { p: 'crypto ipsec transform-set <WORD#Transform_set_tag> (esp-aes [(128|192|256)]|esp-3des|esp-gcm [(128|256)]) [(esp-sha-hmac|esp-sha256-hmac|esp-sha384-hmac|esp-md5-hmac)]', f: tsetEnter },
    { p: 'crypto ipsec profile <WORD#Name_for_the_profile>', f: enterTop('ipsecp') },
    { p: 'class-map [(match-all|match-any)] <WORD#class-map_name>', f: classMap },
    { p: 'policy-map <WORD#policy-map_name>', f: enterTop('pmap') },
    { p: 'control-plane', f: enterTop('cp') },
    { p: 'flow record <WORD#Flow_record_name>', f: enterTop('frec') },
    { p: 'flow exporter <WORD#Flow_exporter_name>', f: enterTop('fexp') },
    { p: 'flow monitor <WORD#Flow_monitor_name>', f: enterTop('fmon') },
    { p: 'ip forward-protocol nd' }, { p: 'ip cef', neg: 'store' }, { p: 'ip routing', neg: 'store' },
    { p: 'ipv6 unicast-routing' },
    { p: 'ntp server <A.B.C.D> [prefer]' }, { p: 'ntp master [<1-15>]', k: K(2) },
    { p: 'debug condition interface <IF>', nono: true, f: (S, v) => S.doExec(v.join(' ')) },
    { p: 'vlan <WORD#ISL_VLAN_IDs_1-4094>', f: vlanCmd },
    { p: 'spanning-tree mode (pvst|rapid-pvst|mst)', f: l2only((S, v, neg) => { if (neg) S.dev.cfg.del('spanning-tree mode'); else S.dev.cfg.set(v.join(' '), 'spanning-tree mode'); S.changed(); }) },
    { p: 'spanning-tree vlan <WORD#VLAN_IDs> priority <0-61440#bridge_priority_in_increments_of_4096>', f: stpVlan },
    { p: 'spanning-tree vlan <WORD#VLAN_IDs> root (primary|secondary)', f: stpVlan },
    { p: 'spanning-tree portfast [edge] default', f: l2only((S, v, neg) => { if (neg) S.dev.cfg.delExact(v.join(' ')); else S.dev.cfg.set(v.join(' ')); S.changed(); }) },
    { p: 'spanning-tree portfast [edge] bpduguard default', f: l2only((S, v, neg) => { if (neg) S.dev.cfg.delExact(v.join(' ')); else S.dev.cfg.set(v.join(' ')); S.changed(); }) },
    { p: 'ip nat pool <WORD#Pool_name> <A.B.C.D#Start_IP_address> <A.B.C.D#End_IP_address> (netmask <MASK>|prefix-length <1-32>)', k: K(4) },
    { p: 'ip nat inside source list (<1-199>|<WORD>) (interface <IF>|pool <WORD>) [overload]', k: K(6), c: (v) => v.join(' ').replace(/interface (\S+)/, (m, x) => 'interface ' + (canonIf(x) || x)) },
    { p: 'ip nat inside source static <A.B.C.D#Inside_local_IP_address> <A.B.C.D#Inside_global_IP_address>', k: K(5) },
    { p: 'monitor session <1-66#SPAN_session_number> source interface <IF> [(both|rx|tx)]', k: (v) => v.slice(0, 6).join(' '), c: (v) => v.join(' ').replace(/interface (\S+)/, (m, x) => 'interface ' + (canonIf(x) || x)) },
    { p: 'monitor session <1-66#SPAN_session_number> destination interface <IF>', k: K(4), c: (v) => v.join(' ').replace(/interface (\S+)/, (m, x) => 'interface ' + (canonIf(x) || x)) },
    { p: 'event manager applet <WORD#Name_of_the_Event_Manager_applet>', f: enterTop('eem') },
    { p: 'netconf-yang' }, { p: 'restconf' },
    { p: 'ipv6 router eigrp <1-65535#Autonomous_system_number>', f: enterV6Ospf('eig6', (v) => 'ipv6 router eigrp ' + v[3]) },
    { p: 'ipv6 dhcp pool <WORD#DHCP_pool_name>', f: enterTop('dhcp6') },
    { p: 'ip community-list standard <WORD#Community_list_name> (permit|deny) <LINE#Community_number_in_aa:nn_format,_no-export_or_no-advertise>' },
    { p: 'ip bgp-community new-format' },
    { p: 'ip tftp source-interface <IF>', k: K(3) }, { p: 'archive', f: enterTop('archive') },
    { p: 'ip ssh source-interface <IF>', k: K(3) }, { p: 'ip ssh time-out <1-120>', k: K(3) }, { p: 'ip http access-class (<1-99>|ipv4 <WORD>)', k: K(3) },
    { p: 'ipv6 route <V6P> (<V6>|<IF> [<V6>]) [<1-254>]' },
    { p: 'ipv6 router ospf <1-65535#Process_ID>', f: enterV6Ospf('ospf6', (v) => 'ipv6 router ospf ' + v[3]) },
    { p: 'router ospfv3 <1-65535#Process_ID>', f: enterV6Ospf('ospf3', (v) => 'router ospfv3 ' + v[2]) },
    { p: 'spanning-tree mst configuration', f: l2only(enterTop('mstcfg')) },
    { p: 'spanning-tree mst <WORD#MST_instance_range_0-4094> priority <0-61440#bridge_priority_in_increments_of_4096>', f: mstPrio },
    { p: 'spanning-tree mst <WORD#MST_instance_range_0-4094> root (primary|secondary)', f: mstPrio },
    { p: 'spanning-tree loopguard default', f: l2only((S, v, neg) => { if (neg) S.dev.cfg.delExact(v.join(' ')); else S.dev.cfg.set(v.join(' ')); S.changed(); }) },
    { p: 'spanning-tree portfast [edge] bpdufilter default', f: l2only((S, v, neg) => { if (neg) S.dev.cfg.delExact(v.join(' ')); else S.dev.cfg.set(v.join(' ')); S.changed(); }) },
    { p: 'radius server <WORD#Name_for_the_radius_server_configuration>', f: enterTop('radsrv') },
    { p: 'aaa group server radius <WORD#Server_group_name>', f: enterTop('sgrad') },
    { p: 'ip (tacacs|radius) source-interface <IF>', k: K(3) },
    { p: 'login on-success log' }, { p: 'login on-failure log' },
    { p: 'monitor session <1-66#SPAN_session_number> source remote vlan <1-4094#Remote_SPAN_VLAN>', k: K(5) },
    { p: 'monitor session <1-66#SPAN_session_number> destination remote vlan <1-4094#Remote_SPAN_VLAN>', k: K(4) },
    { p: 'snmp-server trap-source <IF>', k: K(2) },
  ],
  archive: [...COMMON_CFG, { p: 'path <LINE>', k: K(1) }, { p: 'maximum <1-14>', k: K(1) }, { p: 'time-period <1-525600>', k: K(1) }, { p: 'write-memory' }],
  vlan: [...COMMON_CFG, { p: 'name <WORD#The_ascii_name_for_the_VLAN>', k: K(1) }, { p: 'remote-span' }],
  mstcfg: [...COMMON_CFG,
    { p: 'name <WORD#Configuration_name>', k: K(1) }, { p: 'revision <0-65535#Configuration_revision_number>', k: K(1) },
    { p: 'instance <1-4094#MST_instance_number> vlan <WORD#vlan_range_ex:_1-100>', f: mstInstance },
    { p: 'show (pending|current)', nono: true, f: (S, v) => mstConfigShow(mstOf(S.sec), v[1] === 'pending') },
  ],
  radsrv: [...COMMON_CFG,
    { p: 'address ipv4 <A.B.C.D#IPv4_address_of_RADIUS_server> [auth-port <0-65535>] [acct-port <0-65535>]', k: K(2) },
    { p: 'key [<0-7>] <WORD#The_UNENCRYPTED_(cleartext)_server_key>', k: K(1), c: (v) => 'key ' + v[v.length - 1] }, { p: 'timeout <1-1000>', k: K(1) },
  ],
  sgrad: [...COMMON_CFG, { p: 'server name <WORD#Name_of_radius_server>' }],
  ospf6: [...COMMON_CFG,
    { p: 'router-id <A.B.C.D#OSPF_router-id_in_IP_address_format>', k: K(1) }, V6_STUB,
    { p: 'passive-interface (default|<IF>)' }, { p: 'auto-cost reference-bandwidth <1-4294967>', k: K(2) },
  ],
  ospf3: [...COMMON_CFG,
    { p: 'router-id <A.B.C.D#OSPF_router-id_in_IP_address_format>', k: K(1) }, V6_STUB,
    { p: 'auto-cost reference-bandwidth <1-4294967>', k: K(2) }, { p: 'passive-interface (default|<IF>)' },
    { p: 'address-family (ipv6|ipv4) [unicast]', f: (S, v, neg) => { const line = `address-family ${v[1]} unicast`; if (neg) { S.sec.del(line); S.changed(); return; } S.push('ospf3af', S.sec.sub(line)); S.changed(); } },
  ],
  ospf3af: [...COMMON_CFG, { p: 'exit-address-family', f: exitTo, nono: true }, { p: 'passive-interface (default|<IF>)' }, { p: 'router-id <A.B.C.D>', k: K(1) }, V6_STUB],
  eem: [...COMMON_CFG,
    { p: 'event syslog pattern <LINE#Pattern_to_match>', k: K(1), c: (v) => 'event syslog pattern ' + quoted(v.slice(3).join(' ')) },
    { p: 'event none', k: K(1) }, { p: 'event timer watchdog time <1-4294967295>', k: K(1) },
    { p: 'action <WORD#Action_label> cli command <LINE>', k: K(2), c: (v) => `action ${v[1]} cli command ${quoted(v.slice(4).join(' '))}` },
    { p: 'action <WORD#Action_label> syslog msg <LINE>', k: K(2), c: (v) => `action ${v[1]} syslog msg ${quoted(v.slice(4).join(' '))}` },
  ],
  if: [...COMMON_CFG, ...IFCMDS],
  subif: [...COMMON_CFG, ...IFCMDS],
  line: [...COMMON_CFG,
    { p: 'transport input (ssh|telnet|all|none)', k: K(2) },
    { p: 'transport input telnet ssh', k: K(2) }, { p: 'transport input ssh telnet', k: K(2) },
    { p: 'login [(local|authentication <WORD>)]', k: K(1) },
    { p: 'password [<0-7>] <WORD>', k: K(1) },
    { p: 'access-class (<1-199>|<WORD>) (in|out) [vrf-also]', f: ifDirKey('access-class', 2) },
    { p: 'exec-timeout <0-35791> [<0-2147483>]', k: K(1) },
    { p: 'logging synchronous' }, { p: 'privilege level <0-15>', k: K(2) },
  ],
  ospf: [...COMMON_CFG,
    { p: 'router-id <A.B.C.D#OSPF_router-id_in_IP_address_format>', k: K(1) },
    { p: 'network <A.B.C.D#Network_number> <WILD#OSPF_wild_card_bits> area <AREA#OSPF_area_ID_as_a_decimal_value>' },
    { p: 'area <AREA#OSPF_area_ID> stub [no-summary]', k: K(3) },
    { p: 'area <AREA> nssa [no-summary] [default-information-originate]', k: K(3) },
    { p: 'area <AREA> range <A.B.C.D#IP_address_to_match> <MASK#IP_mask_for_address> [not-advertise]', k: K(4) },
    { p: 'area <AREA> default-cost <0-16777215>', k: K(3) },
    { p: 'area <AREA> authentication [message-digest]', k: K(3) },
    { p: 'area <AREA> virtual-link <A.B.C.D#ID_(IP_addr)_associated_with_virtual_link_neighbor>', k: K(4), f: vlink },
    { p: 'area <AREA> virtual-link <A.B.C.D> authentication [(message-digest|null)]', k: K(5), f: vlink },
    { p: 'area <AREA> virtual-link <A.B.C.D> message-digest-key <1-255> md5 <WORD>', k: K(5), f: vlink },
    { p: 'prefix-suppression' },
    { p: 'passive-interface (default|<IF>)', f: passive },
    { p: 'redistribute (connected|static|eigrp <1-65535>|bgp <ASN>|ospf <1-65535>) [metric <0-16777214#OSPF_default_metric>] [metric-type (1|2)] [subnets] [tag <0-4294967295>] [route-map <WORD>]', f: ospfRedist },
    { p: 'default-information originate [always] [metric <0-16777214>] [metric-type (1|2)]', k: K(2) },
    { p: 'auto-cost reference-bandwidth <1-4294967>', k: K(2) },
    { p: 'summary-address <A.B.C.D> <MASK>' },
    { p: 'distance <1-255#Administrative_distance> [<A.B.C.D#IP_Source_address> <WILD#Wildcard_bits> [(<1-99>|<WORD>)]]', f: distance },
    { p: 'distance ospf <LINE#external,_inter-area_or_intra-area_and_a_distance>', f: distanceOspf },
    { p: 'log-adjacency-changes', neg: 'store' },
    { p: 'distribute-list prefix <WORD#Name_of_an_IP_prefix-list> in [<IF>]', k: K(1) },
  ],
  eigrpc: [...COMMON_CFG, ...EIGRP_COMMON, ...REDIST_EIGRP,
    { p: 'passive-interface (default|<IF>)', f: passive },
    { p: 'auto-summary', },
  ],
  eigrpn: [...COMMON_CFG,
    { p: 'address-family ipv4 [unicast] [vrf <WORD>] autonomous-system <1-65535#Autonomous_System>', f: eigrpAf },
    { p: 'address-family ipv6 [unicast] autonomous-system <1-65535#Autonomous_System>', f: needV6((S, v, neg) => { const line = 'address-family ipv6 unicast autonomous-system ' + v[v.length - 1]; if (neg) { S.sec.del(line); S.changed(); return; } const sec = S.sec.sub(line); sec.sub('topology base'); S.push('eaf6', sec); S.changed(); }) },
  ],
  eaf: [...COMMON_CFG, ...EIGRP_COMMON,
    { p: 'af-interface (default|<IF>)', f: enterSame('eafi') },
    { p: 'topology base', f: (S, v, neg) => { if (neg) return; S.push('etop', S.sec.sub('topology base')); } },
    { p: 'exit-address-family', f: exitTo, nono: true },
  ],
  eaf6: [...COMMON_CFG, ...EIGRP_COMMON.slice(1),
    { p: 'af-interface (default|<IF>)', f: enterSame('eafi') },
    { p: 'topology base', f: (S, v, neg) => { if (neg) return; S.push('etop', S.sec.sub('topology base')); } },
    { p: 'shutdown' },
    { p: 'exit-address-family', f: exitTo, nono: true },
  ],
  eig6: [...COMMON_CFG, ...EIGRP_COMMON.slice(1), { p: 'passive-interface (default|<IF>)', f: passive }, { p: 'variance <1-128>', k: K(1) }, { p: 'maximum-paths <1-32>', k: K(1) }, { p: 'shutdown' }],
  dhcp6: [...COMMON_CFG,
    { p: 'address prefix <V6P#IPv6_prefix> [lifetime (infinite infinite|<60-4294967295> <60-4294967295>)]', k: K(2), c: (v) => `address prefix ${v[2]}` },
    { p: 'dns-server <V6#Server\'s_IPv6_address>' }, { p: 'domain-name <WORD>', k: K(1) },
  ],
  eafi: [...COMMON_CFG,
    { p: 'authentication mode (hmac-sha-256 [<0-7>] <WORD#Password>|md5)', k: K(2), c: (v) => (v[2] === 'hmac-sha-256' ? `authentication mode hmac-sha-256 ${v[v.length - 1]}` : 'authentication mode md5') },
    { p: 'authentication key-chain <WORD>', k: K(2) },
    { p: 'passive-interface', f: overDefault('passive-interface') },
    { p: 'shutdown', f: overDefault('shutdown') },
    { p: 'summary-address (<A.B.C.D> <MASK>|<PFX>)', f: namedSummary },
    { p: 'summary-address <V6P#Summary_prefix>', c: (v) => `summary-address ${v[1]}` },
    { p: 'hello-interval <1-65535>', k: K(1) }, { p: 'hold-time <1-65535>', k: K(1) },
    { p: 'split-horizon', neg: 'store' },
    { p: 'exit-af-interface', f: exitTo, nono: true },
  ],
  etop: [...COMMON_CFG, ...REDIST_EIGRP, { p: 'exit-af-topology', f: exitTo, nono: true }],
  bgp: [...COMMON_CFG,
    { p: 'bgp router-id <A.B.C.D#Manually_configured_router_identifier>', k: K(2) },
    { p: 'bgp log-neighbor-changes', neg: 'store' },
    { p: 'neighbor <A.B.C.D#Neighbor_address> remote-as <ASN#AS_of_remote_neighbor>', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> update-source <IF>', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> next-hop-self', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> ebgp-multihop [<1-255>]', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> password <WORD>', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> (route-map|prefix-list) <WORD> (in|out)', f: (S, v, neg) => (nbrNeedsRemoteAs(S, v) && !neg ? ['% Specify remote-as or peer-group commands first'] : nbrFilter(S, v, neg)) },
    { p: 'neighbor <A.B.C.D> default-originate', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> route-reflector-client', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> shutdown', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> weight <0-65535>', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> description <LINE>', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> timers <0-65535> <0-65535>', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> soft-reconfiguration inbound', f: bgpNeighbor },
    { p: 'neighbor <A.B.C.D> activate', f: () => undefined },
    { p: 'neighbor <PG#Neighbor_tag> peer-group', f: bgpPeerGroup },
    { p: 'neighbor <A.B.C.D> peer-group <PG#Peer-group_name>', f: bgpPeerGroup },
    { p: 'neighbor <PG> remote-as <ASN>', f: bgpNeighbor },
    ...BGP_ATTRS.map((a) => ({ p: 'neighbor <PG> ' + a, f: bgpNeighbor })),
    ...BGP_ATTRS.slice(-3).map((a) => ({ p: 'neighbor <A.B.C.D> ' + a, f: bgpNeighbor })),
    { p: 'neighbor <PG> (route-map|prefix-list) <WORD> (in|out)', f: (S, v, neg) => nbrFilter(S, v, neg) },
    { p: 'neighbor <PG>', f: bgpPeerGroup, negOnly: true },
    { p: 'aggregate-address <A.B.C.D#Aggregate_address> <MASK#Aggregate_mask> [as-set] [summary-only]', k: K(3) },
    { p: 'distance bgp <1-255#Distance_for_routes_external_to_the_AS> <1-255#Distance_for_routes_internal_to_the_AS> <1-255#Distance_for_local_routes>', k: K(2) },
    { p: 'neighbor <A.B.C.D>', f: bgpNeighbor, negOnly: true },
    { p: 'network <A.B.C.D#Network_number> [mask <MASK#Network_mask>]', f: bgpNetwork },
    { p: 'redistribute (connected|static|ospf <1-65535>|eigrp <1-65535>) [metric <0-4294967295>] [route-map <WORD>]', k: redistKey },
  ],
  rmap: [...COMMON_CFG,
    { p: 'match ip address prefix-list <WORD#IP_prefix-list_name>', k: K(4) },
    { p: 'match ip address (<1-199>|<WORD#IP_access-list_name>)', k: K(3) },
    { p: 'match tag <0-4294967295#Tag_value>', k: K(2) },
    { p: 'set local-preference <0-4294967295#Preference_value>', k: K(2) },
    { p: 'set weight <0-65535>', k: K(2) },
    { p: 'set metric <0-4294967295> [<0-4294967295> <0-255> <1-255> <1-65535>]', k: K(2) },
    { p: 'set metric-type (type-1|type-2|internal|external)', k: K(2) },
    { p: 'set tag <0-4294967295#Tag_value>', k: K(2) },
    { p: 'set ip next-hop <A.B.C.D#IP_address_of_next_hop>', k: K(3) },
    { p: 'set ip default next-hop <A.B.C.D>', k: K(4) },
    { p: 'set interface <IF>', k: K(2) },
    { p: 'set community <LINE#Community_number_in_aa:nn_format,_no-export_or_no-advertise>', k: K(2) },
    { p: 'match community <WORD#Community_list_name>', k: K(2) },
    { p: 'set as-path prepend <ASN> [<ASN>] [<ASN>]', k: K(3) },
    { p: 'description <LINE>', k: K(1) },
  ],
  ipsla: [...COMMON_CFG,
    { p: 'icmp-echo <A.B.C.D#Destination_IP_address> [(source-interface <IF>|source-ip <A.B.C.D>)]', f: slaOp },
    { p: 'udp-jitter <A.B.C.D> <1-65535> [num-packets <1-60000>] [interval <4-60000>]', f: slaOp },
  ],
  ipslae: [...COMMON_CFG,
    { p: 'frequency <1-604800#Frequency_in_seconds>', k: K(1) }, { p: 'timeout <0-604800000#Timeout_in_milliseconds>', k: K(1) },
    { p: 'threshold <0-2147483647#Milliseconds>', k: K(1) }, { p: 'vrf <WORD>', k: K(1) },
  ],
  ipslaj: [...COMMON_CFG, { p: 'frequency <1-604800>', k: K(1) }, { p: 'timeout <0-604800000>', k: K(1) }, { p: 'threshold <0-2147483647>', k: K(1) }],
  track: [...COMMON_CFG, { p: 'delay (up <0-180> [down <0-180>]|down <0-180> [up <0-180>])', k: K(1) }],
  vrf: [...COMMON_CFG,
    { p: 'description <LINE>', k: K(1) }, { p: 'rd <WORD#VPN_Route_Distinguisher>', k: K(1) },
    { p: 'address-family (ipv4|ipv6) [unicast]', f: (S, v, neg) => { const line = 'address-family ' + v[1]; if (neg) { S.sec.del(line); S.changed(); return; } S.push('vrfaf', S.sec.sub(line)); S.changed(); } },
    { p: 'route-target (export|import|both) <WORD>' },
  ],
  vrfaf: [...COMMON_CFG, { p: 'exit-address-family', f: exitTo, nono: true }, { p: 'route-target (export|import|both) <WORD>' }],
  isakmp: [...COMMON_CFG,
    { p: 'encryption (des|3des|aes [(128|192|256)])', f: isakmpEncr },
    { p: 'hash (sha|sha256|sha384|md5)', k: K(1) }, { p: 'authentication (pre-share|rsa-sig)', k: K(1) },
    { p: 'group (1|2|5|14|15|16|19|20|21|24)', k: K(1) }, { p: 'lifetime <60-86400>', k: K(1) },
  ],
  tset: [...COMMON_CFG, { p: 'mode (transport|tunnel)', f: (S, v, neg) => { if (neg || v[1] === 'tunnel') S.sec.del('mode'); else S.sec.set('mode transport', 'mode'); S.changed(); } }],
  ipsecp: [...COMMON_CFG, { p: 'set transform-set <WORD#Proposal_tag>', k: K(2) }, { p: 'set pfs [(group14|group19|group20|group24)]', k: K(2) }],
  cmap: [...COMMON_CFG, { p: 'match access-group (<1-2799>|name <WORD>)' }, { p: 'match any' }, { p: 'description <LINE>', k: K(1) },
    { p: 'match dscp <WORD#DSCP_value_or_name> [<WORD>] [<WORD>] [<WORD>]', f: (S, v, neg) => { if (!v.slice(2).every(dscpOk)) return { err: true }; const line = v.join(' '); if (neg) S.sec.delExact(line); else S.sec.set(line); S.changed(); } }],
  pmap: [...COMMON_CFG, { p: 'class (class-default|<WORD#class-map_name>)', f: enterSame('pmapc') }, { p: 'description <LINE>', k: K(1) }],
  pmapc: [...COMMON_CFG,
    { p: 'police [cir] <8000-10000000000#Bits_per_second> [<1000-512000000#Burst_bytes>] [conform-action (transmit|drop)] [exceed-action (transmit|drop)] [violate-action (transmit|drop)]', f: police },
    { p: 'drop' },
    { p: 'set dscp <WORD#DSCP_value_or_name>', f: (S, v, neg) => { if (!dscpOk(v[2])) return { err: true }; if (neg) S.sec.del('set dscp'); else S.sec.set(v.join(' '), 'set dscp'); S.changed(); } },
    { p: 'priority (percent <1-100#Percentage>|level (1|2) [<8-10000000>]|<8-10000000#Kilo_Bits_per_second>)', k: K(1) }, { p: 'priority', k: K(1) },
    { p: 'bandwidth (<8-10000000#Kilo_Bits_per_second>|percent <1-100#Percentage>|remaining percent <1-100#Percentage>)', k: K(1) },
    { p: 'fair-queue' }, { p: 'random-detect [dscp-based]', k: K(1) }, { p: 'queue-limit <1-8192> [packets]', k: K(1) },
    { p: 'shape average (<8000-100000000000#Target_Bit_Rate_(bits/sec)>|percent <1-100>)', k: K(2) },
    { p: 'service-policy <WORD#policy-map_name>', k: K(1) },
  ],
  cp: [...COMMON_CFG, { p: 'service-policy (input|output) <WORD#policy-map_name>', f: ifDirKey('service-policy', 1) }],
  dhcp: [...COMMON_CFG,
    { p: 'network <A.B.C.D#Network_number_in_dotted-decimal_notation> (<MASK>|<WORD>)', f: dhcpNetwork },
    { p: 'default-router <A.B.C.D#Router\'s_IP_address> [<A.B.C.D>]', k: K(1) },
    { p: 'dns-server <A.B.C.D#Server\'s_name_or_IP_address> [<A.B.C.D>]', k: K(1) },
    { p: 'domain-name <WORD>', k: K(1) },
    { p: 'lease (<0-365> [<0-23>] [<0-59>]|infinite)', k: K(1) },
    { p: 'option <0-254> (ip <A.B.C.D>|ascii <LINE>|hex <HEX>)', k: K(2) },
  ],
  frec: [...COMMON_CFG,
    { p: 'match ipv4 (source|destination) address' }, { p: 'match ipv4 (protocol|tos)' },
    { p: 'match transport (source-port|destination-port)' }, { p: 'match interface (input|output)' },
    { p: 'collect counter (bytes|packets) [long]' }, { p: 'collect timestamp sys-uptime (first|last)' }, { p: 'description <LINE>', k: K(1) },
  ],
  fexp: [...COMMON_CFG,
    { p: 'destination <A.B.C.D#Destination_IPv4_address>', k: K(1) }, { p: 'transport udp <1-65535#Port_value>', k: K(2) },
    { p: 'source <IF>', k: K(1) }, { p: 'export-protocol (netflow-v5|netflow-v9|ipfix)', k: K(1) }, { p: 'description <LINE>', k: K(1) },
  ],
  fmon: [...COMMON_CFG,
    { p: 'record (netflow ipv4 original-input|netflow-original|<WORD#Flow_record_name>)', k: K(1) },
    { p: 'exporter <WORD#Flow_exporter_name>' },
    { p: 'cache timeout (active|inactive) <1-604800>', k: K(3) }, { p: 'description <LINE>', k: K(1) },
  ],
  tacsrv: [...COMMON_CFG, { p: 'address ipv4 <A.B.C.D#IPv4_address>', k: K(2) }, { p: 'key [<0-7>] <WORD#The_UNENCRYPTED_(cleartext)_server_key>', k: K(1), c: (v) => 'key ' + v[v.length - 1] }, { p: 'timeout <1-1000>', k: K(1) }],
  sgtac: [...COMMON_CFG, { p: 'server name <WORD#Name_of_the_TACACS+_server>' }],
  nacls: [...COMMON_CFG, { p: '[<1-2147483647>] ' + STDACE, f: aclNamedEntry }],
  nacle: [...COMMON_CFG, { p: EXT_ACE_PATTERN, f: aclNamedEntry }],
};
CMDS.ipslae.push(...CMDS.ipsla.slice(COMMON_CFG.length));

// ---------- EXEC commands ----------
const SHOW = [
  'show running-config [(interface <IF>|all)]', 'show startup-config', 'show version', 'show clock', 'show history', 'show users',
  'show ip interface brief', 'show ip interface [<IF>]', 'show interfaces [<IF>]', 'show interfaces description',
  'show ip policy', 'show ip eigrp topology <PFX>', 'show ip eigrp topology <A.B.C.D> <MASK>',
  'show ip route [vrf <WORD>] [(connected|static|ospf|eigrp|bgp|nhrp|summary)]', 'show ip route [vrf <WORD>] <A.B.C.D> [<MASK>]',
  'show ip protocols [vrf <WORD>]', 'show ip eigrp [vrf <WORD>] neighbors [detail]', 'show ip eigrp topology [all-links]', 'show ip eigrp interfaces [detail]',
  'show eigrp address-family ipv4 neighbors [detail]', 'show eigrp address-family ipv4 interfaces [detail]', 'show eigrp address-family ipv4 topology [all-links]', 'show eigrp protocols',
  'show ip ospf', 'show ip ospf neighbor [detail]', 'show ip ospf interface [brief]', 'show ip ospf interface <IF>', 'show ip ospf database [(external|nssa-external|summary|router|network)]', 'show ip ospf border-routers', 'show ip ospf virtual-links',
  'show ip bgp', 'show ip bgp summary', 'show ip bgp neighbors [<A.B.C.D> [(advertised-routes|received-routes|routes)]]', 'show ip bgp <A.B.C.D> [<MASK>]',
  'show ip bgp peer-group [<WORD>]', 'show ip community-list [<WORD>]', 'show ip http server status', 'show control-plane host open-ports', 'show archive',
  'show eigrp address-family ipv6 (neighbors|topology|interfaces)', 'show ipv6 eigrp (neighbors|topology|interfaces)', 'show ipv6 protocols', 'show ospfv3 ipv4 [(neighbor|interface brief)]',
  'show ipv6 dhcp (pool|binding|interface)',
  'show route-map [<WORD>]', 'show ip prefix-list [<WORD>]', 'show access-lists [<WORD>]', 'show ip access-lists [<WORD>]',
  'show ip sla (statistics|summary|configuration) [<1-2147483647>]', 'show track [<1-1000>] [brief]',
  'show dmvpn [detail]', 'show ip nhrp [brief]', 'show crypto isakmp sa', 'show crypto ipsec sa', 'show crypto session', 'show crypto ipsec profile',
  'show vrf [brief]', 'show ip vrf [interfaces]', 'show snmp user', 'show snmp group', 'show snmp host', 'show logging',
  'show flow monitor [<WORD> [cache]]', 'show flow exporter [<WORD>]', 'show flow record [<WORD>]', 'show policy-map control-plane', 'show policy-map [<WORD>]', 'show class-map [<WORD>]',
  'show vlan [brief]', 'show interfaces trunk', 'show etherchannel summary', 'show spanning-tree [vlan <1-4094>]', 'show spanning-tree summary', 'show interfaces status', 'show errdisable recovery',
  'show standby [brief]', 'show vrrp [brief]', 'show ip nat translations [verbose]', 'show ip nat statistics', 'show ntp associations', 'show ntp status',
  'show monitor session (<1-66>|all)', 'show event manager policy registered', 'show platform software yang-management process',
  'show ipv6 interface brief', 'show ipv6 interface <IF>', 'show ipv6 route [(connected|static|ospf|eigrp|local)]', 'show ipv6 ospf [(neighbor|interface brief)]', 'show ospfv3 [ipv6] [(neighbor|interface brief)]',
  'show spanning-tree mst [(configuration|<0-4094>)]', 'show vlan remote-span', 'show policy-map interface [<IF>]',
  'show aaa servers', 'show ip dhcp binding', 'show ip dhcp pool [<WORD>]', 'show ip ssh', 'show ip vrf', 'show debugging', 'show cdp neighbors',
].map((p) => ({ p, show: true }));
const EXEC_COMMON = [
  ...SHOW,
  { p: 'ping [vrf <WORD#VRF_name>] <A.B.C.D#Ping_destination_address> [source (<IF>|<A.B.C.D>)] [repeat <1-2147483647>] [size <36-18024>]', ping: true },
  { p: 'ping [ipv6] <V6#IPv6_address> [source (<IF>|<V6>)] [repeat <1-2147483647>] [size <36-18024>]', x: (S, v) => ping6(S.net, S.dev, v) },
  { p: 'traceroute [vrf <WORD>] <A.B.C.D#Trace_route_to_destination_address> [source (<IF>|<A.B.C.D>)] [numeric]', trace: true },
  { p: 'terminal length <0-512>', x: (S, v) => { S.termLen = +v[2]; return []; } },
  { p: 'terminal monitor', x: () => [] },
  { p: 'exit', x: (S) => S.logout() }, { p: 'logout', x: (S) => S.logout() },
];
export const EXEC = {
  user: [...EXEC_COMMON, { p: 'enable', x: (S) => { S.stack = [{ m: 'priv', sec: S.dev.cfg }]; return []; } }],
  priv: [...EXEC_COMMON,
    { p: 'enable', x: () => [] },
    { p: 'disable', x: (S) => { S.stack = [{ m: 'user', sec: S.dev.cfg }]; return []; } },
    { p: 'configure [terminal]', x: (S) => { S.stack.push({ m: 'config', sec: S.dev.cfg }); return ['Enter configuration commands, one per line.  End with CNTL/Z.']; } },
    { p: 'clear ip bgp (*|<A.B.C.D>) [soft] [(in|out)]', x: (S, v) => S.net.clearBgp(S.dev, v) },
    { p: 'clear ip ospf [<1-65535>] process', x: (S) => S.net.clearOspf(S.dev) },
    { p: 'clear ip route *', x: () => [] },
    { p: 'clear ip nhrp', x: (S) => S.net.clearNhrp(S.dev) },
    { p: 'clear crypto session', x: () => [] },
    { p: 'clear counters [<IF>]', x: () => ['Clear "show interface" counters on all interfaces [confirm]', '', '[OK]'] },
    { p: 'clear logging', x: (S) => { S.dev.logbuf = []; return ['Clear logging buffer [confirm]', '', '[OK]']; } },
    { p: 'copy running-config startup-config', x: (S) => { S.dev.startup = JSON.stringify(S.dev.cfg.toJSON()); return ['Destination filename [startup-config]? ', 'Building configuration...', '[OK]']; } },
    { p: 'copy (running-config|startup-config) <URL#Destination,_such_as_tftp://10.0.0.5/R1.cfg>', x: (S, v) => copyUrl(S, v[1], v[2]) },
    { p: 'copy <URL#Source> <URL#Destination>', x: (S, v) => copyUrl(S, v[1], v[2]) },
    { p: 'dir [flash:]', x: (S) => dirFlash(S.dev) },
    { p: 'write [memory]', x: (S) => { S.dev.startup = JSON.stringify(S.dev.cfg.toJSON()); return ['Building configuration...', '[OK]']; } },
    { p: 'debug condition interface <IF>', x: (S, v) => { S.dev.debugCond = v[3]; return [`Condition 1 set`]; } },
    { p: 'debug <LINE>', x: (S, v) => { S.dev.debugs = (S.dev.debugs || []).concat(v[1]); return [`${v[1].replace(/\b\w/g, (c) => c.toUpperCase())} debugging is on`]; } },
    { p: 'clear ip nat translation *', x: (S) => { const t = S.net.natTab[S.dev.name] || []; S.net.natTab[S.dev.name] = t.filter((x) => x.isStatic); S.net.natAlloc[S.dev.name] = {}; return []; } },
    { p: 'event manager run <WORD#Name_of_policy_to_run>', x: (S, v) => { const a = S.net.P[S.dev.name].eem[v[3]]; if (!a) return [`EEM policy ${v[3]} not registered with event none Event Detector`]; S.net.eem(S.dev, '', v[3]); return []; } },
    { p: 'test aaa group (tacacs+|radius|<WORD#Server_group_name>) <WORD#User_name> <WORD#Password> (legacy|new-code)', x: (S, v) => testAaa(S.net, S.dev, v) },
    { p: 'undebug all', x: (S) => { S.dev.debugs = []; return ['All possible debugging has been turned off']; } },
    { p: 'no debug all', x: (S) => { S.dev.debugs = []; return ['All possible debugging has been turned off']; } },
  ],
};
export { shortIf };
