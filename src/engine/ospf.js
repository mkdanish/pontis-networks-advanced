// OSPFv2: adjacencies (area, area type, timers, authentication, router ID, network type), DR/BDR election and
// route calculation per area (intra-area SPF, ABR summaries with ranges and stub defaults, Type 5/7 externals with NSSA translation).
import { netOf, ip2n, len2mask } from './util.js';
import { ospfArea, rmapEval, eigrpEnabled } from './parse.js';

// interface settings: OSPFv3's own when the process is OSPFv3
const setOf = (o, I) => (o.v3 ? (I.v6 && I.v6.opt) || {} : I.ospf);
const ntypeOf = (I, set) => set.net || (/^Loopback/.test(I.name) ? 'loopback' : /^Tunnel/.test(I.name) ? 'point-to-point' : 'broadcast');
const TIMERS = { broadcast: [10, 40], 'point-to-point': [10, 40], 'non-broadcast': [30, 120], 'point-to-multipoint': [30, 120], loopback: [10, 40] };
export const areaName = (a) => (/^\d+$/.test(a) && +a > 255 ? [a >>> 24 & 255, a >>> 16 & 255, a >>> 8 & 255, a & 255].join('.') : a);

import { plPermits } from './parse.js';
export function runOspf(net, rib) {
  const res = {}, procs = [];
  for (const d of net.routers()) {
    res[d] = [];
    const P = net.P[d];
    for (const o of P.ospf) {
      const R = { dev: d, o, rid: o.rid || net.routerId(d, o.vrf), ifs: [], nbrs: [], areas: new Set(), routes: [], fail: [] };
      for (const I of Object.values(P.ifs)) {
        if (!net.ifUp(d, I.name)) continue;
        const a = ospfArea(o, I);
        if (a == null) continue;
        const set = setOf(o, I), nt = ntypeOf(I, set);
        const [h0, d0] = TIMERS[nt] || [10, 40];
        const hello = set.hello || h0;
        const dead = set.dead || (set.hello ? hello * 4 : d0);
        const at = o.areas[a] || { type: 'normal', nosum: false, ranges: [], cost: 1 };
        R.ifs.push({ ifn: I.name, I, area: a, nt, hello, dead, prio: set.prio ?? 1, cost: set.cost || (nt === 'loopback' ? 1 : Math.max(1, Math.floor(o.ref / I.bw))),
          passive: o.pdef ? !o.nopass.has(I.name) : o.passive.has(I.name), atype: at.type, auth: o.v3 ? null : I.ospf.auth || at.auth || null, key: I.ospf.md5 || null });
        R.areas.add(a);
      }
      res[d].push(R); procs.push(R);
    }
  }
  // adjacencies
  const procOn = (dev, ifn, v3) => (res[dev] || []).filter((R) => R.o.v3 === v3).map((R) => ({ R, x: R.ifs.find((y) => y.ifn === ifn) })).find((z) => z.x);
  for (const R of procs) {
    for (const x of R.ifs) {
      if (x.passive || x.nt === 'loopback') continue;
      for (const pe of net.l3Peers(R.dev, x.ifn, 'ospf')) {
        const z = procOn(pe.dev, pe.ifn, R.o.v3);
        if (!z) continue;
        const S = z.R, y = z.x;
        if (y.passive) continue;
        if (!net.ctlOk(R.dev, x.ifn, y.I.ip, 'ospf') || !net.ctlOk(pe.dev, pe.ifn, x.I.ip, 'ospf')) { R.fail.push({ ifn: x.ifn, peer: y.I.ip, why: 'filtered' }); continue; }
        const why = mismatch(R, x, S, y);
        if (why) { R.fail.push({ ifn: x.ifn, peer: y.I.ip, why }); continue; }
        R.nbrs.push({ rid: S.rid, ip: y.I.ip, ifn: x.ifn, peer: S, pifn: y.ifn, area: x.area, prio: y.prio, ntMismatch: x.nt !== y.nt && (x.nt === 'point-to-point' || y.nt === 'point-to-point') });
      }
    }
  }
  // DR/BDR election on multi-access segments
  for (const R of procs) for (const x of R.ifs) {
    if (x.nt !== 'broadcast' && x.nt !== 'non-broadcast') { x.role = x.nt === 'loopback' ? 'LOOP' : 'P2P'; continue; }
    const members = [{ R, x }, ...R.nbrs.filter((n) => n.ifn === x.ifn).map((n) => ({ R: n.peer, x: n.peer.ifs.find((y) => y.ifn === n.pifn) }))].filter((m) => m.x && m.x.prio > 0);
    members.sort((a, b) => b.x.prio - a.x.prio || ip2n(b.R.rid) - ip2n(a.R.rid));
    x.dr = members[0] ? { rid: members[0].R.rid, ip: members[0].x.I.ip } : null;
    x.bdr = members[1] ? { rid: members[1].R.rid, ip: members[1].x.I.ip } : null;
    x.role = x.prio === 0 ? 'DROTH' : x.dr && x.dr.rid === R.rid ? 'DR' : x.bdr && x.bdr.rid === R.rid ? 'BDR' : 'DROTH';
    if (!R.nbrs.some((n) => n.ifn === x.ifn) && x.prio > 0) { x.role = 'DR'; x.dr = { rid: R.rid, ip: x.I.ip }; x.bdr = null; }
  }
  for (const R of procs) for (const n of R.nbrs) {
    const x = R.ifs.find((y) => y.ifn === n.ifn), y = n.peer.ifs.find((z) => z.ifn === n.pifn);
    if (x.nt === 'broadcast' || x.nt === 'non-broadcast') {
      n.role = y.role === 'DR' ? 'DR' : y.role === 'BDR' ? 'BDR' : 'DROTHER';
      n.state = (x.role === 'DROTH' && n.role === 'DROTHER') ? '2WAY' : 'FULL';
    } else { n.role = '-'; n.state = 'FULL'; }
  }
  // SPF per router per area
  const spf = new Map();
  const spfOf = (R, a) => {
    const k = R.dev + '|' + R.o.pid + '|' + a;
    if (spf.has(k)) return spf.get(k);
    const dist = new Map([[R, { d: 0, hops: [] }]]), done = new Set();
    for (;;) {
      let u = null, ud = Infinity;
      for (const [n, v] of dist) if (!done.has(n) && v.d < ud) { u = n; ud = v.d; }
      if (!u) break;
      done.add(u);
      for (const n of u.nbrs) {
        if (n.area !== a || n.ntMismatch) continue;
        const nd = ud + (n.vl ? n.vl.cost : u.ifs.find((y) => y.ifn === n.ifn).cost);
        const hops = u === R ? (n.vl ? n.vl.hops : [{ ip: n.ip, ifn: n.ifn }]) : dist.get(u).hops;
        const cur = dist.get(n.peer);
        if (!cur || nd < cur.d) dist.set(n.peer, { d: nd, hops: hops.slice() });
        else if (nd === cur.d && !done.has(n.peer)) for (const h of hops) if (!cur.hops.some((q) => q.ip === h.ip)) cur.hops.push(h);
      }
    }
    spf.set(k, dist);
    return dist;
  };
  // virtual links: a tunnel through a transit area that attaches both routers to area 0
  const vlinks = [];
  for (const R of procs) for (const [a, at] of Object.entries(R.o.areas)) for (const v of Object.values(at.vl || {})) {
    const auth = (P, w) => w.auth || (P.o.areas['0'] || {}).auth || null;
    const rec = { rid: v.rid, area: a, up: false, why: null };
    (R.vlinks ||= []).push(rec);
    if (!R.areas.has(a)) { rec.why = 'no interface in the transit area'; continue; }
    if (at.type !== 'normal') { rec.why = 'the transit area is a stub or NSSA'; continue; }
    const hit = [...spfOf(R, a)].find(([X]) => X !== R && X.rid === v.rid);
    if (!hit) { rec.why = 'no path to that router ID through the transit area'; continue; }
    const [S, path] = hit, w = ((S.o.areas[a] || {}).vl || {})[R.rid];
    if (!w) { rec.why = 'the far end has no virtual link back to this router ID'; continue; }
    if (auth(R, v) !== auth(S, w) || (auth(R, v) === 'md5' && v.key !== w.key)) { rec.why = 'authentication mismatch'; continue; }
    rec.up = true; rec.cost = path.d; rec.hops = path.hops;
    vlinks.push({ R, S, a, path });
  }
  for (const { R, S, a, path } of vlinks) {
    R.areas.add('0');
    const i = R.vlinks.findIndex((v) => v.rid === S.rid && v.area === a), far = [...spfOf(S, a)].find(([X]) => X === R);
    R.nbrs.push({ rid: S.rid, ip: far && far[1].hops[0] ? (S.ifs.find((y) => y.ifn === far[1].hops[0].ifn) || { I: {} }).I.ip : S.rid, ifn: 'OSPF_VL' + i, peer: S, area: '0', prio: 0, role: '-', state: 'FULL', vl: { cost: path.d, hops: path.hops, area: a } });
  }
  const isAbr = (R) => R.areas.has('0') && R.areas.size > 1;
  for (const R of procs) R.abr = isAbr(R);
  const prefixesOf = (R, a) => R.ifs.filter((x) => x.area === a && !(R.o.psupp && x.nt !== 'loopback' && !x.passive)).map((x) => (x.nt === 'loopback' ? { net: x.I.ip, len: 32, cost: 1 } : { net: netOf(x.I.ip, x.I.len), len: x.I.len, cost: x.cost }));
  // intra-area routes (and each router's full view of an area, ABRs use it to summarise)
  const intra = new Map();
  const intraOf = (R, a) => {
    const k = R.dev + '|' + R.o.pid + '|' + a;
    if (intra.has(k)) return intra.get(k);
    const out = new Map();
    for (const p of prefixesOf(R, a)) out.set(p.net + '/' + p.len, { ...p, cost: p.cost, hops: [], own: true });
    for (const [X, v] of spfOf(R, a)) {
      if (X === R) continue;
      for (const p of prefixesOf(X, a)) {
        const kk = p.net + '/' + p.len, c = v.d + p.cost, cur = out.get(kk);
        if (cur && cur.own) continue;
        if (!cur || c < cur.cost) out.set(kk, { net: p.net, len: p.len, cost: c, hops: v.hops.slice(), adv: X.rid });
        else if (c === cur.cost) for (const h of v.hops) if (!cur.hops.some((q) => q.ip === h.ip)) cur.hops.push(h);
      }
    }
    intra.set(k, out);
    return out;
  };
  // summaries an ABR sends into an area
  const ranged = (R, srcArea, list) => {
    const rs = (R.o.areas[srcArea] || {}).ranges || [];
    const out = [], agg = new Map();
    for (const p of list) {
      const r = rs.find((q) => p.len >= q.len && netOf(p.net, q.len) === q.net);
      if (r) { if (r.noadv) continue; const k = r.net + '/' + r.len; const c = agg.get(k); agg.set(k, { net: r.net, len: r.len, cost: Math.max(c ? c.cost : 0, p.cost), range: true }); }
      else out.push(p);
    }
    return out.concat([...agg.values()]);
  };
  const sums = new Map(); // key R|area -> list
  const interB = new Map(); // ABR inter-area routes learned from area 0
  const sumInto = (R, a, phase) => {
    const at = R.o.areas[a] || { type: 'normal' };
    const out = [];
    if ((at.type === 'stub' || at.type === 'nssa') && at.nosum) return [{ net: '0.0.0.0', len: 0, cost: at.cost || 1, def: true }];
    for (const a2 of R.areas) {
      if (a2 === a) continue;
      if (a !== '0' && a2 !== '0' && phase === 1) continue;
      const list = [...intraOf(R, a2).values()].map((p) => ({ net: p.net, len: p.len, cost: p.cost }));
      out.push(...ranged(R, a2, list));
    }
    if (a !== '0' && phase === 2) for (const p of (interB.get(R) || [])) if (!out.some((q) => q.net === p.net && q.len === p.len)) out.push({ net: p.net, len: p.len, cost: p.cost });
    if (at.type === 'stub') out.push({ net: '0.0.0.0', len: 0, cost: at.cost || 1, def: true });
    return out;
  };
  for (const R of procs) if (R.abr) sums.set(R.dev + '|' + R.o.pid + '|0', sumInto(R, '0', 1));
  const interFrom = (R, a) => {
    const out = new Map();
    for (const [B, v] of spfOf(R, a)) {
      if (B === R || !B.abr) continue;
      for (const p of (sums.get(B.dev + '|' + B.o.pid + '|' + a) || [])) {
        const kk = p.net + '/' + p.len, c = v.d + p.cost, cur = out.get(kk);
        if (!cur || c < cur.cost) out.set(kk, { net: p.net, len: p.len, cost: c, hops: v.hops.slice(), adv: B.rid, def: p.def });
        else if (c === cur.cost) for (const h of v.hops) if (!cur.hops.some((q) => q.ip === h.ip)) cur.hops.push(h);
      }
    }
    return out;
  };
  for (const R of procs) if (R.abr) interB.set(R, [...interFrom(R, '0').values()].filter((p) => !p.def));
  for (const R of procs) if (R.abr) for (const a of R.areas) if (a !== '0') sums.set(R.dev + '|' + R.o.pid + '|' + a, sumInto(R, a, 2));
  // externals: Type 5 from ASBRs in normal areas, Type 7 inside an NSSA, translated to Type 5 by the NSSA ABR
  const ext5 = [], ext7 = [];
  for (const R of procs) {
    const list = externalsOf(net, R, rib);
    if (!list.length) continue;
    R.asbr = true;
    const normal = [...R.areas].some((a) => (R.o.areas[a] || {}).type !== 'nssa' && (R.o.areas[a] || {}).type !== 'stub');
    for (const e of list) {
      if (normal) ext5.push({ ...e, from: R, adv: R.rid });
      for (const a of R.areas) if ((R.o.areas[a] || {}).type === 'nssa') ext7.push({ ...e, from: R, adv: R.rid, area: a });
    }
  }
  for (const R of procs) for (const a of R.areas) if (R.abr && (R.o.areas[a] || {}).type === 'nssa' && (R.o.areas[a] || {}).nssaDef) ext7.push({ net: '0.0.0.0', len: 0, metric: 1, type: 2, tag: 0, from: R, adv: R.rid, area: a, def: true, noTrans: true });
  const translated = [];
  for (const e of ext7) {
    if (e.noTrans) continue;
    const abrs = procs.filter((B) => B.abr && B.areas.has(e.area) && spfOf(B, e.area).has(e.from));
    if (!abrs.length) continue;
    const T = abrs.sort((a, b) => ip2n(b.rid) - ip2n(a.rid))[0];
    if (!translated.some((t) => t.net === e.net && t.len === e.len)) translated.push({ ...e, from: T, adv: T.rid, area: null, trans: true });
  }
  // cost from R to router X (same area, or through an ABR)
  const costTo = (R, X) => {
    let best = null;
    for (const a of R.areas) {
      const d = spfOf(R, a);
      if (d.has(X)) { const v = d.get(X); if (!best || v.d < best.d) best = { d: v.d, hops: v.hops }; }
      for (const [B, v] of d) {
        if (!B.abr || B === R) continue;
        for (const a2 of B.areas) {
          const d2 = spfOf(B, a2);
          if (d2.has(X)) { const t = v.d + d2.get(X).d; if (!best || t < best.d) best = { d: t, hops: v.hops }; }
        }
      }
    }
    if (X === R) return { d: 0, hops: [] };
    return best;
  };
  // final routes per router
  for (const R of procs) {
    const best = new Map();
    const offer = (r) => {
      if (R.o.dlIn && !plPermits(net.P[R.dev], R.o.dlIn, r.net, r.len)) return;
      const k = r.net + '/' + r.len, cur = best.get(k);
      const rank = { O: 0, 'O IA': 1, 'O E1': 2, 'O N1': 2, 'O E2': 3, 'O N2': 3 }[r.code];
      if (!cur) { best.set(k, r); return; }
      const cr = { O: 0, 'O IA': 1, 'O E1': 2, 'O N1': 2, 'O E2': 3, 'O N2': 3 }[cur.code];
      if (rank < cr || (rank === cr && (r.metric < cur.metric || (r.metric === cur.metric && (r.fwd ?? 0) < (cur.fwd ?? 0))))) best.set(k, r);
      else if (rank === cr && r.metric === cur.metric && (r.fwd ?? 0) === (cur.fwd ?? 0)) for (const h of r.hops) if (!cur.hops.some((q) => q.ip === h.ip)) cur.hops.push(h);
    };
    for (const a of R.areas) for (const p of intraOf(R, a).values()) if (!p.own) offer({ net: p.net, len: p.len, code: 'O', metric: p.cost, hops: p.hops.map((h) => ({ ...h, adv: p.adv })), area: a, adv: p.adv });
    const ia = R.abr ? [interFrom(R, '0')] : [...R.areas].map((a) => interFrom(R, a));
    for (const m of ia) for (const p of m.values()) offer({ net: p.net, len: p.len, code: 'O IA', metric: p.cost, hops: p.hops.map((h) => ({ ...h, adv: p.adv })), def: p.def, adv: p.adv });
    const inNormal = [...R.areas].some((a) => !['stub', 'nssa'].includes((R.o.areas[a] || {}).type));
    if (inNormal) for (const e of [...ext5, ...translated]) {
      if (e.from === R) continue;
      const c = costTo(R, e.from);
      if (!c || !c.hops.length) continue;
      offer({ net: e.net, len: e.len, code: e.type === 1 ? 'O E1' : 'O E2', metric: e.type === 1 ? e.metric + c.d : e.metric, fwd: c.d, hops: c.hops.map((h) => ({ ...h, adv: e.adv })), tag: e.tag, def: e.len === 0, adv: e.adv });
    }
    for (const e of ext7) {
      if (e.from === R || !R.areas.has(e.area)) continue;
      const d = spfOf(R, e.area).get(e.from);
      if (!d || !d.hops.length) continue;
      offer({ net: e.net, len: e.len, code: e.type === 1 ? 'O N1' : 'O N2', metric: e.type === 1 ? e.metric + d.d : e.metric, fwd: d.d, hops: d.hops.map((h) => ({ ...h, adv: e.adv })), tag: e.tag, def: e.len === 0, adv: e.adv });
    }
    R.routes = [...best.values()].filter((r) => r.hops.length);
    // an ABR's active area ranges install a discard route
    R.discard = [];
    if (R.abr) for (const a of R.areas) for (const rg of ((R.o.areas[a] || {}).ranges || [])) {
      if (rg.noadv) continue;
      if ([...intraOf(R, a).values()].some((p) => p.len > rg.len && netOf(p.net, rg.len) === rg.net)) R.discard.push({ net: rg.net, len: rg.len, mask: len2mask(rg.len) });
    }
    R.lsdb = { sums, ext5, ext7, translated, intraOf, spfOf };
  }
  return res;
}
function mismatch(R, x, S, y) {
  if (x.area !== y.area) return 'area';
  if (x.nt !== 'point-to-point' && y.nt !== 'point-to-point' && netOf(x.I.ip, x.I.len) !== netOf(y.I.ip, y.I.len)) return 'subnet';
  if (x.hello !== y.hello || x.dead !== y.dead) return 'timers';
  if ((x.atype === 'stub') !== (y.atype === 'stub') || (x.atype === 'nssa') !== (y.atype === 'nssa')) return 'stub';
  if ((x.auth || null) !== (y.auth || null) || (x.auth === 'message-digest' || x.auth === 'md5') && x.key !== y.key) return 'auth';
  if (R.rid === S.rid) return 'rid';
  return null;
}
function externalsOf(net, R, rib) {
  const P = net.P[R.dev], o = R.o, out = [];
  const vr = (rib[R.dev] && rib[R.dev][o.vrf]) || [];
  for (const rd of o.redist) {
    for (const r of vr) {
      let ok = false;
      if (rd.src === 'connected') ok = r.code === 'C';
      else if (rd.src === 'static') ok = r.src === 'static';
      else if (rd.src === 'eigrp') {
        if (r.code === 'C') { const inst = P.eigrp.find((x) => String(x.asn) === String(rd.id)); const I = P.ifs[r.nhs[0].ifn]; ok = !!(inst && I && eigrpEnabled(inst, I) && ospfArea(o, I) == null); }
        else ok = r.src === 'eigrp' && String(r.asn) === String(rd.id) && !r.summary;
      }
      else if (rd.src === 'bgp') ok = r.src === 'bgp';
      else if (rd.src === 'ospf') ok = r.src === 'ospf' && String(r.pid) === String(rd.id) && +rd.id !== o.pid;
      if (!ok) continue;
      let metric = rd.metric && rd.metric.length ? rd.metric[0] : (rd.src === 'bgp' ? 1 : 20), type = rd.mtype || 2, tag = rd.tag || 0;
      if (rd.rm) { const s = rmapEval(P, rd.rm, { net: r.net, len: r.len, tag: r.tag }); if (!s) continue; if (s.tag != null) tag = s.tag; if (s.metric) metric = s.metric[0]; if (s.mtype) type = s.mtype === 'type-1' ? 1 : 2; }
      if (out.some((e) => e.net === r.net && e.len === r.len)) continue;
      out.push({ net: r.net, len: r.len, metric, type, tag });
    }
  }
  if (o.defOrig) {
    const has = vr.some((r) => r.len === 0 && r.src !== 'ospf');
    if (o.defOrig.always || has) out.push({ net: '0.0.0.0', len: 0, metric: o.defOrig.metric, type: o.defOrig.type, tag: 0 });
  }
  return out;
}
