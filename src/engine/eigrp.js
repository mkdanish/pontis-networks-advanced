// EIGRP: neighbours (AS, networks, passive, authentication), then DUAL's steady state worked out as a
// distance-vector calculation with classic or wide (named-mode) metrics, stubs, split horizon and summaries.
import { netOf, ip2n } from './util.js';
import { eigrpEnabled, rmapEval, ospfArea, plPermits, aclPermits } from './parse.js';

export function eigrpComposite(named, bw, delay) {
  if (named) return Math.floor(1e7 * 65536 / bw) + delay * 65536;
  return 256 * (Math.floor(1e7 / bw) + Math.floor(delay / 10));
}
export const ribMetric = (named, comp) => (named ? Math.floor(comp / 128) : comp);
const key = (n, l) => n + '/' + l;

// per-interface settings of an instance: passive, authentication, summaries, split horizon
export function eigrpIfSet(inst, I) {
  if (inst.named) {
    const d = inst.afi.default || {}, s = inst.afi[I.name] || {};
    return { passive: !!(s.passive || (d.passive && !s.nopass)), auth: s.auth || d.auth || null, summ: [...(d.summ || []), ...(s.summ || [])], sh: !(s.nosh || d.nosh) };
  }
  const passive = inst.pdef ? !inst.nopass.has(I.name) : inst.passive.has(I.name);
  const a = I.eigrp.auth && I.eigrp.auth[inst.asn];
  return { passive, auth: a && a.mode ? { mode: a.mode, key: a.key } : null, summ: (I.eigrp.summ || []).filter((x) => x.asn === inst.asn), sh: !(I.eigrp.nosh && I.eigrp.nosh.has(inst.asn)) };
}
export const authEq = (a, b) => (!a && !b) || (a && b && a.mode === b.mode && (a.key || a.chain || '') === (b.key || b.chain || ''));

// net: the engine (P, ifUp, segPeers, overlay peers); rib: current RIB (for redistribution)
export function runEigrp(net, rib) {
  const res = {};
  const insts = [];
  for (const d of net.routers()) {
    const P = net.P[d];
    res[d] = [];
    for (const inst of P.eigrp) {
      const E = { dev: d, inst, nbrs: [], topo: new Map(), orig: [], named: inst.named, rid: inst.rid || net.routerId(d, inst.vrf), ifs: [] };
      for (const I of Object.values(P.ifs)) if (net.ifUp(d, I.name) && eigrpEnabled(inst, I)) E.ifs.push(I.name);
      res[d].push(E); insts.push(E);
    }
  }
  const find = (d, asn, vrf) => (res[d] || []).find((E) => E.inst.asn === asn && E.inst.vrf === vrf);
  // neighbours
  for (const E of insts) {
    const P = net.P[E.dev];
    for (const ifn of E.ifs) {
      const I = P.ifs[ifn], set = eigrpIfSet(E.inst, I);
      if (set.passive) continue;
      for (const pe of net.l3Peers(E.dev, ifn, 'eigrp')) {
        const F = find(pe.dev, E.inst.asn, E.inst.vrf);
        if (!F || !F.ifs.includes(pe.ifn)) continue;
        const J = net.P[pe.dev].ifs[pe.ifn];
        if (netOf(J.ip, J.len) !== netOf(I.ip, I.len)) continue;
        const pset = eigrpIfSet(F.inst, J);
        if (pset.passive) continue;
        if (!net.ctlOk(E.dev, ifn, J.ip, 'eigrp') || !net.ctlOk(pe.dev, pe.ifn, I.ip, 'eigrp')) continue;
        if (!authEq(set.auth, pset.auth)) { E.authFail = (E.authFail || []).concat({ ifn, peer: J.ip }); continue; }
        E.nbrs.push({ ip: J.ip, ifn, dev: pe.dev, pifn: pe.ifn, peer: F, stub: F.inst.stub });
      }
    }
  }
  // origination: connected networks of enabled interfaces, redistributed routes
  for (const E of insts) {
    const P = net.P[E.dev];
    for (const ifn of E.ifs) { const I = P.ifs[ifn]; E.orig.push({ net: netOf(I.ip, I.len), len: I.len, bw: I.bw, delay: I.delay, hops: 0, ext: false, conn: true, ifn }); }
    const vr = rib[E.dev] && rib[E.dev][E.inst.vrf] ? rib[E.dev][E.inst.vrf] : [];
    for (const rd of E.inst.redist) {
      for (const r of vr) {
        if (!redistMatch(rd, r, E, net)) continue;
        if (E.orig.some((o) => o.net === r.net && o.len === r.len && !o.ext)) continue;
        let tag = 0, metric = rd.metric && rd.metric.length === 5 ? rd.metric : E.inst.defMetric;
        if (rd.rm) { const s = rmapEval(P, rd.rm, { net: r.net, len: r.len, tag: r.tag }); if (!s) continue; if (s.tag != null) tag = s.tag; if (s.metric && s.metric.length === 5) metric = s.metric; }
        let bw, delay;
        if (metric) { bw = metric[0]; delay = metric[1] * 10; }
        else if (r.src === 'connected' || r.src === 'static') { const egress = r.nhs[0] && r.nhs[0].ifn && P.ifs[r.nhs[0].ifn]; if (!egress) continue; bw = egress.bw; delay = egress.delay; }
        else continue; // no seed metric: other protocols' routes are not redistributed
        E.orig.push({ net: r.net, len: r.len, bw, delay, hops: 0, ext: true, tag, proto: r.src, conn: false });
      }
    }
  }
  // distance-vector iteration
  for (const E of insts) for (const o of E.orig) setLocal(E, o);
  for (let it = 0; it < 40; it++) {
    let changed = false;
    for (const E of insts) {
      for (const nb of E.nbrs) {
        const F = nb.peer;
        // what F advertises to E over F's interface nb.pifn
        const adv = filterIn(net, E, nb.ifn, filterOut(net, F, nb.pifn, advertise(net, F, nb.pifn)));
        const J = net.P[E.dev].ifs[nb.ifn];
        for (const a of adv) {
          const k = key(a.net, a.len);
          let ent = E.topo.get(k);
          if (!ent) { ent = { net: a.net, len: a.len, paths: [] }; E.topo.set(k, ent); }
          const comps = { bw: Math.min(a.bw, J.bw), delay: a.delay + J.delay + (a.offIn || 0), hops: a.hops + 1 };
          const fd = eigrpComposite(E.named, comps.bw, comps.delay), rd = eigrpComposite(E.named, a.bw, a.delay);
          const p = { via: nb.ip, ifn: nb.ifn, nb, fd, rd, ...comps, ext: a.ext, tag: a.tag, proto: a.proto, summ: a.summ };
          const old = ent.paths.find((x) => x.via === nb.ip && x.ifn === nb.ifn);
          if (!old) { ent.paths.push(p); changed = true; }
          else if (old.fd !== p.fd || old.rd !== p.rd || old.ext !== p.ext || old.tag !== p.tag) { Object.assign(old, p); changed = true; }
          old && (old.seen = it); p.seen = it;
        }
        // withdraw paths from this neighbour that it no longer advertises
        const advKeys = new Set(adv.map((a) => key(a.net, a.len)));
        for (const [k, ent] of E.topo) {
          const before = ent.paths.length;
          ent.paths = ent.paths.filter((x) => !(x.via === nb.ip && x.ifn === nb.ifn) || advKeys.has(k));
          if (ent.paths.length !== before) changed = true;
        }
      }
      for (const ent of E.topo.values()) choose(E, ent);
    }
    if (!changed) break;
  }
  for (const E of insts) for (const [k, ent] of E.topo) if (!ent.local && !ent.paths.length) E.topo.delete(k);
  return res;
}
// distribute lists and offset lists, on the way out of one router and into the next
const listOk = (P, dl, a) => (dl.kind === 'pl' ? plPermits(P, dl.name, a.net, a.len) : aclPermits(P, dl.name, { src: a.net, dst: a.net, proto: 'ip' }));
const offset = (P, I, dir, ifn, a) => I.offs.filter((o) => o.dir === dir && (!o.ifn || o.ifn === ifn) && (o.acl === '0' || aclPermits(P, o.acl, { src: a.net, dst: a.net, proto: 'ip' }))).reduce((s, o) => s + o.by, 0);
// an offset is added to the composite metric by raising the delay
const asDelay = (named, by) => (named ? by / 65536 : (by / 256) * 10);
function filterOut(net, F, ifn, list) {
  const P = net.P[F.dev], I = F.inst;
  return list.filter((a) => I.dl.every((d) => d.dir !== 'out' || (d.ifn && d.ifn !== ifn) || listOk(P, d, a))).map((a) => { const by = offset(P, I, 'out', ifn, a); return by ? { ...a, delay: a.delay + asDelay(F.named, by) } : a; });
}
function filterIn(net, E, ifn, list) {
  const P = net.P[E.dev], I = E.inst;
  return list.filter((a) => I.dl.every((d) => d.dir !== 'in' || (d.ifn && d.ifn !== ifn) || listOk(P, d, a))).map((a) => { const by = offset(P, I, 'in', ifn, a); return by ? { ...a, offIn: asDelay(E.named, by) } : a; });
}
function redistMatch(rd, r, E, net) {
  if (rd.src === 'connected') return r.src === 'connected' && r.code === 'C';
  if (rd.src === 'static') return r.src === 'static';
  if (rd.src === 'ospf') {
    if (r.code === 'C') { const o = net.P[E.dev].ospf.find((x) => String(x.pid) === String(rd.id)); const I = net.P[E.dev].ifs[r.nhs[0].ifn]; return !!(o && I && ospfArea(o, I) != null); }
    return r.src === 'ospf' && String(r.pid) === String(rd.id) && !r.summary;
  }
  if (rd.src === 'bgp') return r.src === 'bgp';
  if (rd.src === 'eigrp') return r.src === 'eigrp' && String(r.asn) === String(rd.id) && +rd.id !== E.inst.asn && !r.summary;
  return false;
}
function setLocal(E, o) {
  const k = key(o.net, o.len);
  const ent = E.topo.get(k) || { net: o.net, len: o.len, paths: [] };
  if (!ent.local || (!o.ext && ent.local.ext)) ent.local = o;
  E.topo.set(k, ent);
  choose(E, ent);
}
function choose(E, ent) {
  if (ent.local) {
    ent.fd = eigrpComposite(E.named, ent.local.bw, ent.local.delay);
    ent.succ = []; ent.best = null;
    return;
  }
  const ps = ent.paths;
  if (!ps.length) { ent.fd = null; ent.succ = []; ent.best = null; return; }
  const min = Math.min(...ps.map((p) => p.fd));
  const v = E.inst.variance || 1;
  ent.fd = min;
  ent.succ = ps.filter((p) => p.fd === min || (v > 1 && p.rd < min && p.fd <= min * v)).sort((a, b) => a.fd - b.fd).slice(0, E.inst.maxPaths || 4);
  ent.best = ent.succ[0];
  ent.fs = ps.filter((p) => p.rd < min);
}
// the routes an instance sends out of one interface
function advertise(net, F, ifn) {
  const P = net.P[F.dev], I = P.ifs[ifn];
  const set = eigrpIfSet(F.inst, I);
  const stub = F.inst.stub;
  const out = [];
  const summs = set.summ;
  const covered = (n, l) => summs.find((s) => l > s.len && netOf(n, s.len) === s.net) || null;
  const sumBest = new Map();
  for (const ent of F.topo.values()) {
    let a = null;
    if (ent.local) {
      const o = ent.local;
      if (stub) {
        if (stub.has('receive-only')) continue;
        const ok = (o.conn && stub.has('connected')) || (o.ext && o.proto === 'static' && stub.has('static')) || (o.ext && stub.has('redistributed')) || (o.ext && o.proto === 'connected' && stub.has('connected'));
        if (!ok) continue;
      }
      a = { net: ent.net, len: ent.len, bw: o.bw, delay: o.delay, hops: 0, ext: o.ext, tag: o.tag, proto: o.proto };
    } else if (ent.best) {
      if (stub) continue; // a stub does not pass on what it learned
      if (set.sh && ent.succ.some((p) => p.ifn === ifn)) continue; // split horizon
      const b = ent.best;
      a = { net: ent.net, len: ent.len, bw: b.bw, delay: b.delay, hops: b.hops, ext: b.ext, tag: b.tag, proto: b.proto };
    } else continue;
    const s = covered(a.net, a.len);
    if (s) {
      const k = key(s.net, s.len), cur = sumBest.get(k);
      const fd = eigrpComposite(F.named, a.bw, a.delay);
      if (!cur || fd < cur.fd) sumBest.set(k, { net: s.net, len: s.len, bw: a.bw, delay: a.delay, hops: a.hops, ext: false, fd, summ: true });
      continue;
    }
    out.push(a);
  }
  for (const s of sumBest.values()) {
    if (stub && !stub.has('summary')) continue;
    if (!out.some((o) => o.net === s.net && o.len === s.len)) out.push(s);
  }
  return out;
}
// summaries an instance originates (they become Null0 routes on the router itself)
export function eigrpSummaries(net, E) {
  const P = net.P[E.dev], res = [];
  for (const ifn of E.ifs) {
    const set = eigrpIfSet(E.inst, P.ifs[ifn]);
    for (const s of set.summ) {
      let best = null;
      for (const ent of E.topo.values()) {
        if (ent.len <= s.len || netOf(ent.net, s.len) !== s.net) continue;
        const fd = ent.local ? eigrpComposite(E.named, ent.local.bw, ent.local.delay) : ent.fd;
        if (fd != null && (best == null || fd < best)) best = fd;
      }
      if (best != null && !res.some((r) => r.net === s.net && r.len === s.len)) res.push({ net: s.net, len: s.len, fd: best, ifn });
    }
  }
  return res;
}
export { ip2n };
