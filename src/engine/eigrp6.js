// EIGRP for IPv6, classic (ipv6 router eigrp) and named (address-family ipv6): neighbours over link-local addresses,
// then the same distance-vector sums as IPv4 with stubs, summaries, split horizon and variance.
import { eigrpComposite, ribMetric, authEq } from './eigrp.js';
import { v6net, v6fmt, v6parse } from './v6.js';
import { shortIf, upt, sortIfs } from './util.js';

// settings of one interface: named mode turns on every IPv6 interface, classic only those with "ipv6 eigrp"
function setOf(inst, I) {
  if (!inst.named) return { on: I.v6.eigrp.includes(inst.asn) && !inst.shut, passive: inst.pdef ? !inst.nopass.has(I.name) : inst.passive.has(I.name), auth: null, sums: [], sh: true };
  const d = inst.afi.default || {}, s = inst.afi[I.name] || {};
  return { on: !(s.shut || (d.shut && !s.noshut)), passive: !!(s.passive || (d.passive && !s.nopass)), auth: s.auth || d.auth || null, sh: !(s.nosh || d.nosh),
    sums: (s.summ || []).filter((x) => x.v6).map((x) => { const [a, l] = x.v6.split('/'); return { net: v6net(v6parse(a), +l), len: +l }; }) };
}
const key = (p) => p.net + '/' + p.len;

export function runEigrp6(net, res) {
  const all = [];
  for (const n of net.routers()) {
    const P = net.P[n];
    res.eigrp[n] = [];
    if (!P.v6.routing) continue;
    for (const inst of P.v6.eigrp) {
      const rid = inst.rid || (net.routerId(n, '') !== '0.0.0.0' ? net.routerId(n, '') : null);
      const E = { dev: n, inst, rid, named: inst.named, ifs: [], nbrs: [], topo: new Map(), routes: [], sums: [] };
      res.eigrp[n].push(E);
      if (!rid) { E.warn = 'no router ID'; continue; }
      for (const I of Object.values(P.ifs)) if (res.addrs[n][I.name] && setOf(inst, I).on) E.ifs.push(I.name);
      all.push(E);
    }
  }
  for (const E of all) for (const ifn of E.ifs) {
    const s = setOf(E.inst, net.P[E.dev].ifs[ifn]);
    if (s.passive || /^Loopback/.test(ifn)) continue;
    for (const m of net.l3Peers(E.dev, ifn)) {
      const F = all.find((x) => x.dev === m.dev && x.inst.asn === E.inst.asn);
      if (!F || !F.ifs.includes(m.ifn)) continue;
      const t = setOf(F.inst, net.P[m.dev].ifs[m.ifn]);
      if (t.passive || !authEq(s.auth, t.auth)) continue;
      E.nbrs.push({ dev: m.dev, peer: F, ifn, pifn: m.ifn, ll: res.addrs[m.dev][m.ifn].ll });
    }
  }
  const comp = (E, p) => eigrpComposite(E.named, p.bw, p.delay);
  for (const E of all) for (const ifn of E.ifs) {
    const I = net.P[E.dev].ifs[ifn];
    for (const g of res.addrs[E.dev][ifn].glob) { const p = { net: v6net(g.ip, g.len), len: g.len, bw: I.bw, delay: I.delay }; E.topo.set(key(p), { ...p, local: p, fd: comp(E, p), paths: [], succ: [] }); }
  }
  const offer = (F, ifn) => {
    const s = setOf(F.inst, net.P[F.dev].ifs[ifn]), stub = F.inst.stub, out = [], sums = new Map();
    if (stub && stub.has('receive-only')) return out;
    for (const e of F.topo.values()) {
      let a;
      if (e.local) { if (stub && !stub.has('connected')) continue; a = { net: e.net, len: e.len, bw: e.local.bw, delay: e.local.delay }; }
      else if (e.succ.length) { if (stub || (s.sh && e.succ.some((x) => x.ifn === ifn))) continue; const b = e.succ[0]; a = { net: e.net, len: e.len, bw: b.bw, delay: b.delay }; }
      else continue;
      const c = s.sums.find((x) => a.len > x.len && v6net(a.net, x.len) === x.net);
      if (!c) { out.push(a); continue; }
      const cur = sums.get(key(c)); if (!cur || comp(F, a) < comp(F, cur)) sums.set(key(c), { ...a, net: c.net, len: c.len });
    }
    if (!stub || stub.has('summary')) out.push(...sums.values());
    return out;
  };
  for (let it = 0; it < 30; it++) {
    let changed = false;
    for (const E of all) {
      const fresh = new Map();
      for (const nb of E.nbrs) {
        const I = net.P[E.dev].ifs[nb.ifn];
        for (const a of offer(nb.peer, nb.pifn)) {
          const p = { bw: Math.min(a.bw, I.bw), delay: a.delay + I.delay, ifn: nb.ifn, ll: nb.ll, rd: comp(E, a) }; p.fd = comp(E, p);
          const k = key(a); if (!fresh.has(k)) fresh.set(k, { net: a.net, len: a.len, paths: [] }); fresh.get(k).paths.push(p);
        }
      }
      for (const [k, e] of E.topo) if (e.local) { e.paths = (fresh.get(k) || { paths: [] }).paths; fresh.set(k, e); }
      for (const e of fresh.values()) {
        if (e.local) continue;
        const min = Math.min(...e.paths.map((p) => p.fd)), v = E.inst.variance;
        e.fd = min; e.succ = e.paths.filter((p) => p.fd === min || (v > 1 && p.rd < min && p.fd <= min * v)).sort((a, b) => a.fd - b.fd).slice(0, E.inst.maxPaths);
      }
      const sig = (m) => [...m].map(([k, e]) => k + e.fd + e.succ.map((x) => x.ll + x.ifn).join()).sort().join('|');
      if (sig(fresh) !== sig(E.topo)) changed = true;
      E.topo = fresh;
    }
    if (!changed) break;
  }
  for (const E of all) {
    for (const e of E.topo.values()) if (!e.local && e.succ.length) E.routes.push({ net: e.net, len: e.len, metric: ribMetric(E.named, e.fd), hops: e.succ.map((x) => ({ ifn: x.ifn, ip: x.ll })) });
    for (const ifn of E.ifs) for (const s of setOf(E.inst, net.P[E.dev].ifs[ifn]).sums) {
      const inside = [...E.topo.values()].filter((e) => e.len > s.len && v6net(e.net, s.len) === s.net);
      if (inside.length && !E.sums.some((x) => key(x) === key(s))) E.sums.push({ net: s.net, len: s.len, metric: ribMetric(E.named, Math.min(...inside.map((e) => e.fd))) });
    }
  }
}

const title = (E, what) => (E.named ? `EIGRP-IPv6 VR(${E.inst.name}) Address-Family ${what} for AS(${E.inst.asn})` : `EIGRP-IPv6 ${what} for AS(${E.inst.asn})`);
export function showEigrp6(net, n, c) {
  const m = /^(?:ipv6 eigrp|eigrp address-family ipv6) (neighbors|topology|interfaces)/.exec(c);
  if (!m && c !== 'ipv6 protocols') return null;
  const list = net.v6.eigrp[n] || [], out = [];
  if (!m) {
    out.push('IPv6 Routing Protocol is "connected"', 'IPv6 Routing Protocol is "ND"');
    for (const E of list) {
      out.push(`IPv6 Routing Protocol is "eigrp ${E.inst.asn}"`, ...(E.named ? [`EIGRP-IPv6 VR(${E.inst.name}) Address-Family Protocol for AS(${E.inst.asn})`] : [`EIGRP-IPv6 Protocol for AS(${E.inst.asn})`]), `  Router-ID: ${E.rid || '0.0.0.0'}`, ...(E.inst.stub ? [`  Stub, ${[...E.inst.stub].join(', ')}`] : []), `  Distance: internal ${E.inst.distance[0]} external ${E.inst.distance[1]}`, `  Maximum metric variance ${E.inst.variance}`, '', '  Interfaces:');
      for (const x of E.ifs.slice().sort(sortIfs)) out.push(`    ${x}${setOf(E.inst, net.P[n].ifs[x]).passive ? ' (passive)' : ''}`);
      out.push('  Redistribution:', '    None');
    }
    const R = net.v6.ospf[n];
    if (R) { out.push(`IPv6 Routing Protocol is "ospf ${R.pid}"`, `  Router ID ${R.rid}`, '  Interfaces:'); for (const a of new Set(R.ifs.map((x) => x.area))) out.push(`    Area ${a}:`, ...R.ifs.filter((x) => x.area === a).map((x) => `      ${x.ifn}`)); }
    return out;
  }
  for (const E of list) {
    if (m[1] === 'neighbors') {
      out.push(title(E, 'Neighbors'));
      if (E.warn) { out.push('% No usable Router-ID found'); continue; }
      out.push('H   Address                 Interface              Hold Uptime   SRTT   RTO  Q  Seq', '                                                   (sec)         (ms)       Cnt Num');
      E.nbrs.forEach((nb, i) => out.push(`${String(i).padEnd(4)}${'Link-local address:'.padEnd(24)}${shortIf(nb.ifn).padEnd(25)}${11 + (i % 3)} ${upt(net.since[`eig6|${n}|${E.inst.asn}|${v6fmt(nb.ll)}|${nb.ifn}`] || Date.now() - 1000)}    5   100  0  ${4 + i}`, `    ${v6fmt(nb.ll)}`));
    } else if (m[1] === 'interfaces') {
      out.push(title(E, 'Interfaces'), '                              Xmit Queue   Mean   Pacing Time   Multicast    Pending', 'Interface              Peers  Un/Reliable  SRTT   Un/Reliable   Flow Timer   Routes');
      for (const x of E.ifs.slice().sort(sortIfs)) if (!setOf(E.inst, net.P[n].ifs[x]).passive) out.push(`${shortIf(x).padEnd(24)}${E.nbrs.filter((y) => y.ifn === x).length}        0/0         5       0/0           50           0`);
    } else {
      out.push(`${title(E, 'Topology Table')}/ID(${E.rid})`, 'Codes: P - Passive, A - Active, U - Update, Q - Query, R - Reply,', '       r - reply Status, s - sia Status ', '');
      for (const e of [...E.topo.values()].sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.len - b.len))) {
        out.push(`P ${v6fmt(e.net)}/${e.len}, ${e.local ? 1 : e.succ.length} successors, FD is ${e.fd}`);
        if (e.local) out.push(`        via Connected, ${E.ifs.find((x) => net.v6.addrs[n][x].glob.some((g) => v6net(g.ip, g.len) === e.net && g.len === e.len))}`);
        else for (const p of e.paths.filter((x) => x.rd < e.fd).sort((a, b) => a.fd - b.fd)) out.push(`        via ${v6fmt(p.ll)} (${p.fd}/${p.rd}), ${p.ifn}`);
      }
    }
    out.push('');
  }
  return out;
}
