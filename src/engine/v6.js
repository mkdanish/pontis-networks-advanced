// IPv6: addresses and link-locals, static routes, OSPFv3 (adjacencies, intra- and inter-area SPF),
// the IPv6 routing table, ping, and the show commands that go with them.
import { shortIf, sortIfs, ip2n } from './util.js';
import { areaId, eigrpInst } from './parse.js';
import { runEigrp6, showEigrp6 } from './eigrp6.js';
import { hostV6, showDhcp6 } from './dhcp6.js';

// ---------------------------------------------------------------- addresses
const M128 = (1n << 128n) - 1n;
export function v6parse(s) {
  s = String(s || '').trim();
  if (!/^[0-9a-fA-F:]+$/.test(s) || !s.includes(':')) return null;
  const dbl = s.split('::');
  if (dbl.length > 2) return null;
  const part = (t) => (t ? t.split(':') : []);
  const a = part(dbl[0]), b = dbl.length === 2 ? part(dbl[1]) : [];
  if (dbl.length === 1 && a.length !== 8) return null;
  if (a.length + b.length > (dbl.length === 2 ? 7 : 8)) return null;
  const groups = [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  let n = 0n;
  for (const g of groups) { if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null; n = (n << 16n) | BigInt(parseInt(g, 16)); }
  return n;
}
export function v6fmt(n) {
  const g = [];
  for (let i = 7; i >= 0; i--) g.push(Number((n >> BigInt(i * 16)) & 0xffffn).toString(16).toUpperCase());
  // longest run of two or more zero groups becomes ::
  let best = -1, bl = 0;
  for (let i = 0; i < 8;) { if (g[i] !== '0') { i++; continue; } let j = i; while (j < 8 && g[j] === '0') j++; if (j - i > bl && j - i >= 2) { best = i; bl = j - i; } i = j; }
  if (best < 0) return g.join(':');
  return g.slice(0, best).join(':') + '::' + g.slice(best + bl).join(':');
}
export const v6mask = (len) => (len <= 0 ? 0n : (M128 << BigInt(128 - len)) & M128);
export const v6net = (n, len) => n & v6mask(len);
export const isV6 = (t) => v6parse(t) != null;
export const isV6Pfx = (t) => { const m = /^([0-9a-fA-F:]+)\/(\d{1,3})$/.exec(t || ''); return !!m && isV6(m[1]) && +m[2] <= 128; };
export const canonPfx = (t) => { const [a, l] = t.split('/'); return v6fmt(v6parse(a)) + '/' + l; };
const LL = (n) => (n >> 118n) === 0x3fan; // FE80::/10
// the interface's EUI-64 link-local, from a MAC that is stable per device and port
export function eui64(net, dev, ifn) {
  const di = net.order.indexOf(dev), ports = net.devs[dev].ports;
  let pi = ports.indexOf(ifn.replace(/\.\d+$/, ''));
  if (pi < 0) pi = 32 + (parseInt((/(\d+)$/.exec(ifn) || [0, 0])[1], 10) % 200);
  const b = [0x52 ^ 0x02, 0x54, 0x00, 0xff, 0xfe, 0x12 + di, 0x3a, 1 + pi];
  let id = 0n; for (const x of b) id = (id << 8n) | BigInt(x);
  return (0xfe80n << 112n) | id;
}
const hostId = (net, dev, ifn) => eui64(net, dev, ifn) & ((1n << 64n) - 1n);

// ---------------------------------------------------------------- configuration
export function parseV6(dev, P, c) {
  P.v6 = { routing: c.has('ipv6 unicast-routing'), statics: [], ospf: {}, eigrp: [], pools: {} };
  const proc = (pid) => (P.v6.ospf[pid] ||= { pid: +pid, rid: null, passive: new Set(), nopass: new Set(), pdef: false, ref: 100000, legacy: false, v3: false, areas: {} });
  for (const I of Object.values(P.ifs)) {
    I.v6 = { addrs: [], ll: null, enabled: false, ospf: null, ospf4: null, eigrp: [], nd: { m: false, o: false, suppress: false, pfx: {} }, dhcp: null, relay: [] };
    const s = c.find('interface ' + I.name);
    if (!s) continue;
    for (const k of s.kids) {
      const l = k.line, w = l.split(' ');
      if (w[0] === 'ipv6' && w[1] === 'address') {
        if (w[3] === 'link-local') { I.v6.ll = v6parse(w[2]); I.v6.enabled = true; continue; }
        const [a, len] = w[2].split('/');
        I.v6.addrs.push({ ip: v6parse(a), len: +len, eui: w[3] === 'eui-64' });
        I.v6.enabled = true;
      } else if (l === 'ipv6 enable') I.v6.enabled = true;
      else if (w[0] === 'ospfv3' && /^\d+$/.test(w[1]) && w[2] === 'ipv4' && w[3] === 'area') I.v6.ospf4 = { pid: +w[1], area: areaId(w[4]) };
      else if (w[0] === 'ipv6' && w[1] === 'eigrp') { I.v6.eigrp.push(+w[2]); I.v6.enabled = true; }
      else if (l === 'ipv6 nd managed-config-flag') I.v6.nd.m = true;
      else if (l === 'ipv6 nd other-config-flag') I.v6.nd.o = true;
      else if (l.startsWith('ipv6 nd ra suppress')) I.v6.nd.suppress = true;
      else if (l.startsWith('ipv6 nd prefix ')) I.v6.nd.pfx[w[3]] = { noauto: w.includes('no-autoconfig'), noadv: w.includes('no-advertise') };
      else if (l.startsWith('ipv6 dhcp server ')) I.v6.dhcp = w[3];
      else if (l.startsWith('ipv6 dhcp relay destination ')) I.v6.relay.push(v6parse(w[4]));
      else if (w[0] === 'ipv6' && w[1] === 'ospf' && /^\d+$/.test(w[2]) && w[3] === 'area') { I.v6.ospf = { ...(I.v6.ospf || {}), pid: +w[2], area: areaId(w[4]) }; proc(w[2]).legacy = true; }
      else if (w[0] === 'ospfv3' && /^\d+$/.test(w[1]) && w[2] === 'ipv6' && w[3] === 'area') { I.v6.ospf = { ...(I.v6.ospf || {}), pid: +w[1], area: areaId(w[4]) }; proc(w[1]).v3 = true; }
      else if ((w[0] === 'ipv6' && w[1] === 'ospf') || w[0] === 'ospfv3') {
        const q = w[0] === 'ospfv3' ? w.slice(1) : w.slice(2);
        const o = (I.v6.opt ||= {});
        if (q[0] === 'cost') o.cost = +q[1];
        else if (q[0] === 'hello-interval') o.hello = +q[1];
        else if (q[0] === 'dead-interval') o.dead = +q[1];
        else if (q[0] === 'priority') o.prio = +q[1];
        else if (q[0] === 'network') o.net = q[1];
      }
    }
  }
  for (const k of c.kids) {
    const l = k.line, w = l.split(' ');
    if (w[0] === 'ipv6' && w[1] === 'route') {
      const [a, len] = w[2].split('/');
      const r = { net: v6net(v6parse(a), +len), len: +len, nh: null, ifn: null, ad: 1 };
      for (const x of w.slice(3)) { if (isV6(x)) r.nh = v6parse(x); else if (/^\d+$/.test(x)) r.ad = +x; else if (P.ifs[x]) r.ifn = x; }
      P.v6.statics.push(r);
    } else if ((w[0] === 'ipv6' && w[1] === 'router' && w[2] === 'ospf') || (w[0] === 'router' && w[1] === 'ospfv3')) {
      const o = proc(w[0] === 'router' ? w[2] : w[3]);
      if (w[0] === 'router') o.v3 = true; else o.legacy = true;
      const rd = (kids) => { for (const kk of kids) { const q = kk.line.split(' '); if (q[0] === 'router-id') o.rid = q[1]; else if (kk.line === 'passive-interface default') o.pdef = true; else if (q[0] === 'passive-interface') o.passive.add(q[1]); else if (q[0] === 'no' && q[1] === 'passive-interface') o.nopass.add(q[2]); else if (q[0] === 'auto-cost') o.ref = +q[2] * 1000; else if (q[0] === 'area' && q[2] === 'stub') o.areas[areaId(q[1])] = { stub: true, nosum: q[3] === 'no-summary' }; else if (kk.line === 'address-family ipv6 unicast') rd(kk.kids); } };
      rd(k.kids);
    } else if (l.startsWith('ipv6 router eigrp ')) {
      const E = eigrpInst(k, k, null, +w[3], false, '');
      E.shut = k.has('shutdown'); P.v6.eigrp.push(E);
    } else if (l.startsWith('router eigrp ') && !/^\d+$/.test(w[2])) {
      for (const af of k.kids) if (af.line.startsWith('address-family ipv6 ')) { const q = af.line.split(' '); P.v6.eigrp.push(eigrpInst(k, af, af.find('topology base'), +q[q.length - 1], true, '', w[2])); }
    } else if (l.startsWith('ipv6 dhcp pool ')) {
      const p = P.v6.pools[w[3]] = { name: w[3], pfx: null, dns: [], domain: null };
      for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'address') { const [a, len] = q[2].split('/'); p.pfx = { net: v6net(v6parse(a), +len), len: +len }; } else if (q[0] === 'dns-server') p.dns.push(q[1]); else if (q[0] === 'domain-name') p.domain = q[1]; }
    }
  }
}

// ---------------------------------------------------------------- per-interface addresses
// global addresses with their prefixes, and the link-local, for an interface that is up
export function ifAddrs(net, dev, I) {
  if (!I.v6 || !I.v6.enabled) return null;
  const glob = I.v6.addrs.map((a) => ({ ip: a.eui ? (v6net(a.ip, a.len) | hostId(net, dev, I.name)) : a.ip, len: a.len }));
  const ll = I.v6.ll != null ? I.v6.ll : eui64(net, dev, I.name);
  return { glob, ll };
}
const ospfCost = (P, I, o) => (I.v6.opt && I.v6.opt.cost) || Math.max(1, Math.floor((o ? o.ref : 100000) / I.bw));

// ---------------------------------------------------------------- OSPFv3 and the IPv6 table
export function computeV6(net) {
  const res = { ospf: {}, eigrp: {}, rib: {}, warn: {}, hosts: {} };
  net.v6 = res;
  const routers = net.routers();
  const A = {};
  for (const n of routers) {
    const P = net.P[n]; A[n] = {};
    for (const I of Object.values(P.ifs)) { const a = ifAddrs(net, n, I); if (a && net.ifUp(n, I.name)) A[n][I.name] = a; }
  }
  res.addrs = A;
  runEigrp6(net, res);
  // OSPFv3 processes: router ID, interfaces
  const proc = {};
  for (const n of routers) {
    const P = net.P[n];
    for (const o of Object.values(P.v6.ospf)) {
      if (!P.v6.routing) continue;
      const rid = o.rid || (net.routerId(n, '') !== '0.0.0.0' ? net.routerId(n, '') : null);
      if (!rid) { res.warn[n + '|' + o.pid] = 'nortrid'; continue; }
      const ifs = [];
      for (const I of Object.values(P.ifs)) {
        if (!I.v6.ospf || I.v6.ospf.pid !== o.pid || !A[n][I.name]) continue;
        const passive = (o.pdef && !o.nopass.has(I.name)) || o.passive.has(I.name);
        const p2p = (I.v6.opt && I.v6.opt.net === 'point-to-point') || /^(Tunnel|Serial)/.test(I.name);
        ifs.push({ ifn: I.name, area: I.v6.ospf.area, cost: ospfCost(P, I, o), passive, p2p, hello: (I.v6.opt && I.v6.opt.hello) || 10, dead: (I.v6.opt && I.v6.opt.dead) || ((I.v6.opt && I.v6.opt.hello) ? 4 * I.v6.opt.hello : 40), prio: (I.v6.opt && I.v6.opt.prio) ?? 1, lo: /^Loopback/.test(I.name) });
      }
      proc[n] = { dev: n, pid: o.pid, rid, ifs, nbrs: [], areas: o.areas, legacy: o.legacy && !o.v3 };
      res.ospf[n] = proc[n];
    }
  }
  // adjacencies on shared segments
  for (const n of Object.keys(proc)) {
    const R = proc[n];
    for (const x of R.ifs) {
      if (x.passive || x.lo) continue;
      for (const m of net.l3Peers(n, x.ifn)) {
        const Q = proc[m.dev]; if (!Q) continue;
        const y = Q.ifs.find((z) => z.ifn === m.ifn); if (!y || y.passive) continue;
        let why = null;
        if (y.area !== x.area) why = 'area';
        else if (y.hello !== x.hello || y.dead !== x.dead) why = 'timers';
        else if (!!(R.areas[x.area] || {}).stub !== !!(Q.areas[x.area] || {}).stub) why = 'stub';
        else if (Q.rid === R.rid) why = 'rid';
        if (why) { (R.bad ||= []).push({ ifn: x.ifn, peer: m.dev, why }); continue; }
        R.nbrs.push({ dev: m.dev, rid: Q.rid, ifn: x.ifn, pifn: m.ifn, ll: A[m.dev][m.ifn].ll, area: x.area, prio: y.prio, p2p: x.p2p, state: 'FULL', cost: x.cost });
      }
    }
  }
  // DR/BDR per broadcast segment: highest priority, then highest router ID
  for (const R of Object.values(proc)) for (const nb of R.nbrs) {
    if (nb.p2p) { nb.role = '-'; continue; }
    const me = R.ifs.find((z) => z.ifn === nb.ifn);
    const seg = [{ dev: R.dev, rid: R.rid, prio: me.prio }, ...R.nbrs.filter((z) => z.ifn === nb.ifn).map((z) => ({ dev: z.dev, rid: z.rid, prio: z.prio }))].filter((z) => z.prio > 0);
    seg.sort((a, b) => b.prio - a.prio || ip2n(b.rid) - ip2n(a.rid));
    nb.role = seg[0] && seg[0].dev === nb.dev ? 'DR' : seg[1] && seg[1].dev === nb.dev ? 'BDR' : 'DROTHER';
    me.role = seg[0] && seg[0].dev === R.dev ? 'DR' : seg[1] && seg[1].dev === R.dev ? 'BDR' : 'DROTHER';
  }
  // the prefixes each router puts in each area (loopbacks as /128 host routes, like OSPFv2's /32)
  const pfx = {}; // pfx[area][dev] = [{net,len,cost}]
  for (const R of Object.values(proc)) for (const x of R.ifs) {
    const a = A[R.dev][x.ifn];
    for (const g of a.glob) {
      const host = x.lo && !x.p2p;
      ((pfx[x.area] ||= {})[R.dev] ||= []).push({ net: host ? g.ip : v6net(g.ip, g.len), len: host ? 128 : g.len, cost: x.cost });
    }
  }
  const areasOf = (n) => [...new Set(proc[n].ifs.map((x) => x.area))];
  // shortest paths inside one area from one router: {dev: {cost, hops:[{ifn, ll}]}}
  const spf = (src, area) => {
    const dist = { [src]: { cost: 0, hops: [] } }, done = new Set();
    for (;;) {
      let u = null;
      for (const [d, v] of Object.entries(dist)) if (!done.has(d) && (!u || v.cost < dist[u].cost)) u = d;
      if (!u) break;
      done.add(u);
      for (const nb of proc[u].nbrs) {
        if (nb.area !== area) continue;
        const back = proc[nb.dev] && proc[nb.dev].nbrs.some((z) => z.dev === u && z.area === area);
        if (!back) continue;
        const c = dist[u].cost + nb.cost;
        const hops = u === src ? [{ ifn: nb.ifn, ll: nb.ll }] : dist[u].hops;
        if (!dist[nb.dev] || c < dist[nb.dev].cost) dist[nb.dev] = { cost: c, hops: hops.slice() };
        else if (c === dist[nb.dev].cost) for (const h of hops) if (!dist[nb.dev].hops.some((q) => q.ifn === h.ifn && q.ll === h.ll)) dist[nb.dev].hops.push(h);
      }
    }
    return dist;
  };
  const key = (p) => p.net + '/' + p.len;
  const intra = {}; // intra[dev][area] = Map(key -> {net,len,cost,hops,adv})
  const sp = {};
  for (const n of Object.keys(proc)) {
    intra[n] = {}; sp[n] = {};
    for (const area of areasOf(n)) {
      const dist = sp[n][area] = spf(n, area);
      const m = intra[n][area] = new Map();
      for (const [d, pl] of Object.entries(pfx[area] || {})) {
        if (!dist[d]) continue;
        for (const p of pl) {
          const c = dist[d].cost + p.cost, k = key(p), cur = m.get(k);
          if (!cur || c < cur.cost) m.set(k, { net: p.net, len: p.len, cost: c, hops: d === n ? [] : dist[d].hops, self: d === n });
        }
      }
    }
  }
  const isAbr = (n) => areasOf(n).includes('0') && areasOf(n).length > 1;
  // backbone view: intra-area 0, plus the non-backbone areas each ABR summarises into area 0
  const bb = {};
  for (const n of Object.keys(proc)) {
    if (!areasOf(n).includes('0')) continue;
    const m = bb[n] = new Map(intra[n]['0']);
    for (const b of Object.keys(proc)) {
      if (!isAbr(b) || !sp[n]['0'][b]) continue;
      for (const area of areasOf(b)) {
        if (area === '0') continue;
        for (const [k, e] of intra[b][area]) {
          if (intra[n][area] && intra[n][area].has(k)) continue;
          const c = sp[n]['0'][b].cost + e.cost, cur = m.get(k);
          if (!cur || (cur.inter && c < cur.cost)) m.set(k, { net: e.net, len: e.len, cost: c, hops: b === n ? e.hops : sp[n]['0'][b].hops, inter: b !== n || cur?.inter, self: false });
        }
      }
    }
  }
  // the routes each router installs
  for (const n of Object.keys(proc)) {
    const out = new Map();
    for (const area of areasOf(n)) for (const [k, e] of intra[n][area]) if (!e.self) { const cur = out.get(k); if (!cur || e.cost < cur.cost) out.set(k, { ...e, code: 'O' }); }
    if (bb[n]) for (const [k, e] of bb[n]) if (!e.self && !out.has(k)) out.set(k, { ...e, code: e.inter ? 'OI' : 'O' });
    // a router in a non-backbone area learns everything else through that area's ABRs
    for (const area of areasOf(n)) {
      if (area === '0') continue;
      for (const b of Object.keys(proc)) {
        if (b === n || !isAbr(b) || !areasOf(b).includes(area) || !sp[n][area][b]) continue;
        const via = sp[n][area][b];
        if ((proc[n].areas[area] || {}).stub) { const k = '0/0', c = via.cost + 1, cur = out.get(k); if (!cur || c < cur.cost) out.set(k, { net: 0n, len: 0, cost: c, hops: via.hops, code: 'OI' }); }
        if ((proc[b].areas[area] || {}).nosum) continue;
        const view = new Map(bb[b]);
        for (const ar2 of areasOf(b)) if (ar2 !== '0' && ar2 !== area) for (const [k, e] of intra[b][ar2]) if (!view.has(k)) view.set(k, e);
        for (const [k, e] of view) {
          if ([...areasOf(n)].some((ar) => intra[n][ar].has(k))) continue;
          const c = via.cost + e.cost, cur = out.get(k);
          if (!cur || (cur.code === 'OI' && c < cur.cost)) out.set(k, { net: e.net, len: e.len, cost: c, hops: via.hops, code: 'OI' });
        }
      }
    }
    proc[n].routes = [...out.values()];
  }
  // the IPv6 routing table: connected, local, static, OSPF; lowest administrative distance wins
  for (const n of routers) {
    const P = net.P[n], rib = new Map();
    const add = (r) => { const k = key(r) + '|' + r.code; const prev = [...rib.values()].find((x) => x.net === r.net && x.len === r.len); if (prev && prev.ad <= r.ad && prev.code !== r.code) return; if (prev && prev.code !== r.code) rib.delete(key(prev) + '|' + prev.code); rib.set(k, r); };
    for (const [ifn, a] of Object.entries(A[n])) for (const g of a.glob) { add({ net: v6net(g.ip, g.len), len: g.len, code: 'C', ad: 0, metric: 0, nhs: [{ ifn }] }); add({ net: g.ip, len: 128, code: 'L', ad: 0, metric: 0, nhs: [{ ifn, recv: true }] }); }
    for (const s of P.v6.statics) {
      let ok = false;
      if (s.ifn) ok = !!A[n][s.ifn];
      else if (s.nh != null) ok = LL(s.nh) ? false : Object.values(A[n]).some((a) => a.glob.some((g) => v6net(g.ip, g.len) === v6net(s.nh, g.len)));
      if (ok) add({ net: s.net, len: s.len, code: 'S', ad: s.ad, metric: 0, nhs: [{ ifn: s.ifn, ip: s.nh }] });
    }
    for (const E of res.eigrp[n] || []) {
      for (const r of E.routes) add({ net: r.net, len: r.len, code: r.ext ? 'EX' : 'D', ad: r.ext ? E.inst.distance[1] : E.inst.distance[0], metric: r.metric, nhs: r.hops });
      for (const r of E.sums) add({ net: r.net, len: r.len, code: 'D', ad: 5, metric: r.metric, nhs: [{ ifn: 'Null0' }] });
    }
    if (proc[n]) for (const r of proc[n].routes) if (r.hops.length) add({ net: r.net, len: r.len, code: r.code, ad: 110, metric: r.cost, nhs: r.hops.map((h) => ({ ifn: h.ifn, ip: h.ll })) });
    res.rib[n] = [...rib.values()];
  }
  for (const n of net.order) if (net.devs[n].pc && net.devs[n].pc.v6) res.hosts[n] = hostV6(net, n);
}
export { lookup6, owns6 };
function lookup6(net, n, ip) {
  let best = null;
  for (const r of (net.v6.rib[n] || [])) if (v6net(ip, r.len) === r.net && (!best || r.len > best.len)) best = r;
  return best;
}
const owns6 = (net, n, ip) => Object.values(net.v6.addrs[n] || {}).some((a) => a.ll === ip || a.glob.some((g) => g.ip === ip));
// who on this segment holds an address
function onLink(net, dev, ifn, ip) {
  return (net.segMembers[net.segOf(dev, ifn)] || []).find((x) => {
    if (x.dev === dev && x.ifn === ifn) return false;
    const H = net.v6.hosts[x.dev]; if (H) return H.ll === ip || H.addrs.some((a) => a.ip === ip);
    const a = net.v6.addrs[x.dev] && net.v6.addrs[x.dev][x.ifn];
    return !!a && (a.ll === ip || a.glob.some((g) => g.ip === ip));
  }) || null;
}
// there and back between two addresses
export function reach6(net, dev, src, dst) { const f = forward6(net, dev, src, dst); return f.ok && (f.dev === dev || forward6(net, f.dev, dst, src).ok) ? f : null; }
// one packet, hop by hop
function forward6(net, dev, src, dst) {
  let cur = dev, hops = [];
  if (net.v6.hosts[dev]) { // a host: on-link, or through the router whose advertisements it heard
    const H = net.v6.hosts[dev], on = H.addrs.some((a) => v6net(a.ip, 64) === v6net(dst, 64));
    const m = on ? onLink(net, dev, 'eth0', dst) : H.gw ? { dev: H.gw.dev, ifn: H.gw.ifn } : null;
    if (!m) return { ok: false, hops, at: dev, code: '.' };
    hops.push(m); cur = m.dev;
    if (net.v6.hosts[cur]) return { ok: true, dev: cur, hops };
  }
  for (let ttl = 0; ttl < 20; ttl++) {
    if (owns6(net, cur, dst)) return { ok: true, dev: cur, hops };
    if (cur !== dev && !net.P[cur].v6.routing) return { ok: false, hops, at: cur };
    const r = lookup6(net, cur, dst);
    if (!r) return { ok: false, hops, at: cur, code: cur === dev ? '.' : 'U' };
    const h = r.nhs[0];
    if (h.ifn === 'Null0') return { ok: false, hops, at: cur, code: 'U' };
    let ifn = h.ifn, nh = r.code === 'C' ? dst : h.ip;
    if (!ifn) { const rr = lookup6(net, cur, nh); if (!rr || rr.code !== 'C') return { ok: false, hops, at: cur }; ifn = rr.nhs[0].ifn; }
    const m = onLink(net, cur, ifn, nh);
    if (!m) return { ok: false, hops, at: cur };
    hops.push({ dev: m.dev, ifn: m.ifn });
    if (net.v6.hosts[m.dev]) return { ok: true, dev: m.dev, hops };
    cur = m.dev;
  }
  return { ok: false, hops };
}
export function ping6(net, dev, v) {
  const P = net.P[dev.name];
  const i = v[1] === 'ipv6' ? 2 : 1;
  const dst = v6parse(v[i]);
  let src = null, count = 5, size = 100;
  for (let j = i + 1; j < v.length; j++) {
    if (v[j] === 'source') { const s = v[++j]; const a = P.ifs[s] && net.v6.addrs[dev.name][s]; src = a ? (a.glob[0] || {}).ip : v6parse(s); if (src == null) return ['% Invalid source address- IPv6 not enabled or not valid'] ; }
    else if (v[j] === 'repeat') count = +v[++j];
    else if (v[j] === 'size') size = +v[++j];
  }
  const out = ['Type escape sequence to abort.', `Sending ${count}, ${size}-byte ICMP Echos to ${v6fmt(dst)}, timeout is 2 seconds:`];
  if (src != null && v.includes('source')) out.push(`Packet sent with a source address of ${v6fmt(src)}`);
  const r = lookup6(net, dev.name, dst);
  if (src == null && r) { const eg = r.nhs[0].ifn || (lookup6(net, dev.name, r.nhs[0].ip) || { nhs: [{}] }).nhs[0].ifn; const a = eg && net.v6.addrs[dev.name][eg]; src = a && a.glob[0] ? a.glob[0].ip : null; }
  if (!r && !owns6(net, dev.name, dst)) { out.push('% No valid route for destination', 'Success rate is 0 percent (0/1)'); return out; }
  const there = src != null ? forward6(net, dev.name, src, dst) : { ok: false };
  const back = there.ok ? (there.dev === dev.name ? { ok: true } : forward6(net, there.dev, dst, src)) : { ok: false };
  const ok = there.ok && back.ok;
  const mark = ok ? '!' : there.code === 'U' ? 'U' : '.';
  out.push({ marks: mark.repeat(Math.min(count, 100)) });
  out.push(`Success rate is ${ok ? 100 : 0} percent (${ok ? count : 0}/${count})${ok ? ', round-trip min/avg/max = 1/1/3 ms' : ''}`);
  (net.v6pings ||= []).push({ dev: dev.name, dst: v6fmt(dst), ok, src: src != null ? v6fmt(src) : null });
  return out;
}

// ---------------------------------------------------------------- show commands
const ROUTE_HDR = ['Codes: C - Connected, L - Local, S - Static, U - Per-user Static route', '       B - BGP, R - RIP, H - NHRP, I1 - ISIS L1', '       I2 - ISIS L2, IA - ISIS interarea, IS - ISIS summary, D - EIGRP', '       EX - EIGRP external, ND - ND Default, NDp - ND Prefix, DCE - Destination', '       NDr - Redirect, RL - RPL, O - OSPF Intra, OI - OSPF Inter', '       OE1 - OSPF ext 1, OE2 - OSPF ext 2, ON1 - OSPF NSSA ext 1', '       ON2 - OSPF NSSA ext 2, la - LISP alt, lr - LISP site-registrations', '       ld - LISP dyn-eid, lA - LISP away, le - LISP extranet-policy', '       a - Application'];
export function show6(net, dev, c, v) {
  const n = dev.name, P = net.P[n];
  if (!P || !P.v6) return null;
  { const r = showEigrp6(net, n, c) || showDhcp6(net, n, c); if (r) return r; }
  if (c === 'ipv6 interface brief') {
    const out = [];
    for (const I of Object.values(P.ifs).sort((a, b) => sortIfs(a.name, b.name))) {
      if (I.l2) continue;
      const st = net.ifst[n][I.name] || {};
      const s = I.shut ? 'administratively down/down' : st.proto ? 'up/up' : 'down/down';
      out.push(I.name.padEnd(23) + `[${s}]`);
      const a = ifAddrs(net, n, I);
      if (!a) { out.push('    unassigned'); continue; }
      out.push('    ' + v6fmt(a.ll));
      for (const g of a.glob) out.push('    ' + v6fmt(g.ip));
    }
    return out;
  }
  let m = /^ipv6 interface (\S+)$/.exec(c);
  if (m) {
    const I = P.ifs[m[1]]; if (!I) return ['% Invalid interface'];
    const st = net.ifst[n][I.name] || {};
    const a = ifAddrs(net, n, I);
    const out = [`${I.name} is ${I.shut ? 'administratively down' : st.proto ? 'up' : 'down'}, line protocol is ${st.proto ? 'up' : 'down'}`];
    if (!a) return [...out, '  IPv6 is disabled'];
    out.push(`  IPv6 is ${st.proto ? 'enabled' : 'tentative'}, link-local address is ${v6fmt(a.ll)} `, '  No Virtual link-local address(es):', '  Global unicast address(es):');
    for (const g of a.glob) out.push(`    ${v6fmt(g.ip)}, subnet is ${v6fmt(v6net(g.ip, g.len))}/${g.len} `);
    out.push('  Joined group address(es):', '    FF02::1');
    if (P.v6.routing) out.push('    FF02::2');
    const R = net.v6.ospf[n];
    if (R && R.ifs.some((x) => x.ifn === I.name)) out.push('    FF02::5', ...(R.ifs.find((x) => x.ifn === I.name).role === 'DR' || R.ifs.find((x) => x.ifn === I.name).role === 'BDR' ? ['    FF02::6'] : []));
    for (const g of a.glob) out.push(`    FF02::1:FF${v6fmt(g.ip & 0xffffffn).replace(/^::/, '').padStart(4, '0').slice(-7)}`);
    out.push('  MTU is 1500 bytes', '  ICMP error messages limited to one every 100 milliseconds', '  ND DAD is enabled, number of DAD attempts: 1', '  ND reachable time is 30000 milliseconds (using 30000)');
    if (P.v6.routing) out.push('  ND advertised reachable time is 0 (unspecified)', '  ND advertised retransmit interval is 0 (unspecified)', ...(I.v6.nd.suppress ? ['  ND RAs are suppressed (periodic)'] : ['  ND router advertisements are sent every 200 seconds', '  ND router advertisements live for 1800 seconds']), I.v6.nd.m ? '  Hosts use DHCP to obtain routable addresses.' : '  Hosts use stateless autoconfig for addresses.', ...(I.v6.nd.o ? ['  Hosts use DHCP to obtain other configuration.'] : []));
    return out;
  }
  m = /^ipv6 route(?: (connected|static|ospf|eigrp|local))?$/.exec(c);
  if (m) {
    const want = m[1] ? { connected: ['C'], static: ['S'], ospf: ['O', 'OI'], eigrp: ['D', 'EX'], local: ['L'] }[m[1]] : null;
    const rib = (net.v6.rib[n] || []).filter((r) => !want || want.includes(r.code)).sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.len - b.len));
    const all = (net.v6.rib[n] || []).length + 1;
    const out = [`IPv6 Routing Table - default - ${all} entries`, ...ROUTE_HDR];
    for (const r of rib) {
      out.push(`${r.code.padEnd(4)}${v6fmt(r.net)}/${r.len} [${r.ad}/${r.metric}]`);
      for (const h of r.nhs) {
        if (r.code === 'C') out.push(`     via ${h.ifn}, directly connected`);
        else if (r.code === 'L') out.push(`     via ${h.ifn}, receive`);
        else if (h.ifn === 'Null0') out.push('     via Null0, directly connected');
        else out.push(`     via ${[h.ip != null ? v6fmt(h.ip) : null, h.ifn].filter(Boolean).join(', ')}`);
      }
    }
    if (!want || want.includes('L')) out.push('L   FF00::/8 [0/0]', '     via Null0, receive');
    return out;
  }
  if (/^ospfv3( ipv4)? neighbor/.test(c) || c === 'ospfv3 ipv4') {
    const v4 = [];
    for (const R of (net.osp[n] || []).filter((x) => x.o.v3)) {
      v4.push('', `          OSPFv3 ${R.o.pid} address-family ipv4 (router-id ${R.rid})`, '', 'Neighbor ID     Pri   State           Dead Time   Interface ID    Interface');
      for (const nb of R.nbrs) v4.push(nb.rid.padEnd(16) + String(nb.role === '-' ? 0 : nb.prio).padStart(3) + '   ' + `${nb.state}/${nb.role === '-' ? ' -' : nb.role}`.padEnd(16) + '00:00:3' + (nb.rid.length % 9) + '    ' + String(net.devs[nb.peer.dev].ports.indexOf(nb.pifn) + 3).padEnd(16) + nb.ifn);
    }
    if (/ ipv4/.test(c)) return v4;
    return [...v4, ...(net.v6.ospf[n] ? show6(net, dev, 'ospfv3 ipv6 neighbor', v) : [])];
  }
  if (/^(ipv6 ospf|ospfv3)( ipv6)? neighbor/.test(c)) {
    const R = net.v6.ospf[n]; if (!R) return [];
    const out = ['', `          OSPFv3 ${R.pid} address-family ipv6 (router-id ${R.rid})`, '', 'Neighbor ID     Pri   State           Dead Time   Interface ID    Interface'];
    if (R.legacy && /^ipv6/.test(c)) out.splice(1, 1, `            OSPFv3 Router with ID (${R.rid}) (Process ID ${R.pid})`);
    for (const nb of R.nbrs) out.push(nb.rid.padEnd(16) + String(nb.p2p ? 0 : nb.prio).padStart(3) + '   ' + `FULL/${nb.p2p ? ' -' : nb.role === 'DROTHER' ? 'DROTHER' : nb.role}`.padEnd(16) + '00:00:3' + (nb.rid.length % 9) + '    ' + String(net.devs[nb.dev].ports.indexOf(nb.pifn) + 3).padEnd(16) + nb.ifn);
    return out;
  }
  if (/^(ipv6 ospf|ospfv3)( ipv6)? interface brief/.test(c)) {
    const R = net.v6.ospf[n]; if (!R) return [];
    const out = ['Interface    PID   Area            AF         Cost  State Nbrs F/C'];
    for (const x of R.ifs) { const nb = R.nbrs.filter((z) => z.ifn === x.ifn).length; const state = x.lo ? 'LOOP' : x.p2p ? 'P2P' : x.passive ? 'DR' : x.role || 'DR'; out.push(shortIf(x.ifn).padEnd(13) + String(R.pid).padEnd(6) + String(x.area).padEnd(16) + 'ipv6'.padEnd(11) + String(x.cost).padEnd(6) + state.padEnd(6) + `${nb}/${nb}`); }
    return out;
  }
  if (/^(ipv6 ospf|ospfv3)$/.test(c)) {
    const R = net.v6.ospf[n];
    const o = Object.values(P.v6.ospf)[0];
    if (!o) return [];
    if (!R) return [` OSPFv3 ${o.pid} address-family ipv6`, ' Router ID 0.0.0.0'];
    const areas = [...new Set(R.ifs.map((x) => x.area))];
    const out = [` OSPFv3 ${R.pid} address-family ipv6`, ` Router ID ${R.rid}`];
    if (areas.includes('0') && areas.length > 1) out.push(' It is an area border router');
    out.push(' Supports IPv6 Address Family', ' Event-log enabled, Maximum number of events: 1000, Mode: cyclic', ` Reference bandwidth unit is ${o.ref / 1000} mbps`, ` Number of areas in this router is ${areas.length}. ${areas.filter((a) => !(R.areas[a] || {}).stub).length} normal ${areas.filter((a) => (R.areas[a] || {}).stub).length} stub 0 nssa`);
    for (const a of areas) out.push(`    Area ${a === '0' ? 'BACKBONE(0)' : a}`, `        Number of interfaces in this area is ${R.ifs.filter((x) => x.area === a).length}`, '        SPF algorithm executed 4 times');
    return out;
  }
  return null;
}
// log keys for adjacency changes and a missing router ID
export function v6LogKeys(net, put) {
  for (const [n, R] of Object.entries(net.v6.ospf)) for (const nb of R.nbrs) put(`ospf6|${n}|${R.pid}|${nb.rid}|${nb.ifn}`, 'FULL');
  for (const [n, list] of Object.entries(net.v6.eigrp)) for (const E of list) for (const nb of E.nbrs) put(`eig6|${n}|${E.inst.asn}|${v6fmt(nb.ll)}|${nb.ifn}`, 'up');
  for (const k of Object.keys(net.v6.warn)) put('nortrid|' + k, 'warn');
}
export function v6Emit(net, k, a, b, L) {
  const p = k.split('|');
  if (p[0] === 'ospf6') {
    if (b === 'FULL') L(`%OSPFv3-5-ADJCHG: Process ${p[2]}, IPv6, Nbr ${p[3]} on ${p[4]} from LOADING to FULL, Loading Done`);
    else if (a === 'FULL') L(`%OSPFv3-5-ADJCHG: Process ${p[2]}, IPv6, Nbr ${p[3]} on ${p[4]} from FULL to DOWN, Neighbor Down: ${net.ifUp(p[1], p[4]) ? 'Dead timer expired' : 'Interface down or detached'}`);
    return true;
  }
  if (p[0] === 'eig6') { L(`%DUAL-5-NBRCHANGE: EIGRP-IPv6 ${p[2]}: Neighbor ${p[3]} (${p[4]}) is ${b ? 'up: new adjacency' : 'down: holding time expired'}`); return true; }
  if (p[0] === 'nortrid') { if (b) L(`%OSPFv3-4-NORTRID: Process OSPFv3-${p[2]}-IPv6 could not pick a router-id, please configure manually`); return true; }
  return false;
}
