// BGP: session establishment (remote-as, reachability, eBGP TTL, update-source, passwords), path propagation with
// iBGP rules, next-hop-self, inbound/outbound prefix-lists and route-maps (applied as of the last session reset or
// soft clear, the way a real router keeps old policy until a refresh), and the best-path algorithm.
import { netOf, ip2n } from './util.js';
import { plPermits, rmapEval } from './parse.js';

const pk = (n, l) => n + '/' + l;
export function runBgp(net, rib) {
  const res = {};
  const devs = net.routers().filter((d) => net.P[d].bgp);
  for (const d of devs) {
    const B = net.P[d].bgp;
    res[d] = { asn: B.asn, rid: B.rid || net.routerId(d, ''), peers: {}, table: new Map(), adjIn: {}, sent: {} };
  }
  // sessions
  for (const d of devs) {
    const B = net.P[d].bgp, R = res[d];
    for (const n of Object.values(B.nbrs)) {
      const p = { ip: n.ip, ras: n.ras, state: 'Idle', cfg: n, why: null };
      R.peers[n.ip] = p;
      if (!n.ras) { p.why = 'no remote-as'; continue; }
      if (n.shut) { p.state = 'Idle (Admin)'; continue; }
      if (net.pfxct.has(d + '|' + n.ip)) { p.state = 'Idle (PfxCt)'; p.why = 'maximum-prefix exceeded'; continue; }
      const src = srcIp(net, d, n);
      if (!src) { p.state = 'Active'; p.why = 'no route to the neighbour'; continue; }
      p.src = src;
      const own = net.owner(n.ip, '');
      if (!own || !res[own.dev]) { p.state = 'Active'; p.why = 'no BGP speaker at that address'; continue; }
      const Q = net.P[own.dev].bgp, m = Q.nbrs[src];
      const ebgp = n.ras !== B.asn;
      if (!m) { p.state = 'Active'; p.why = `the peer has no neighbor ${src} statement (it sees our ${n.us ? 'update-source' : 'interface'} address)`; continue; }
      if (m.shut) { p.state = 'Idle'; p.why = 'peer shut down the session'; continue; }
      if (net.pfxct.has(own.dev + '|' + src)) { p.state = 'Idle'; p.why = 'the peer closed the session: maximum-prefix exceeded'; continue; }
      if (m.ras !== B.asn || n.ras !== Q.asn) { p.state = 'Idle'; p.why = 'remote-as mismatch'; p.badAs = true; continue; }
      if ((n.pw || '') !== (m.pw || '')) { p.state = 'Active'; p.why = 'password mismatch'; continue; }
      if (ebgp && !(n.mh || m.mh)) {
        if (!net.isConnected(d, n.ip) || (n.us && !/^(Gigabit|Fast|Ethernet|Serial|Tunnel)/.test(n.us))) { p.state = 'Idle'; p.why = 'eBGP peer is not directly connected (add ebgp-multihop or peer with the interface address)'; continue; }
      }
      const back = srcIp(net, own.dev, m);
      if (back !== n.ip) { p.state = 'Active'; p.why = 'the peer sources the session from a different address'; continue; }
      const tcp = (from, to, s, x) => net.forward(from, { src: s, dst: to, proto: 'tcp', ...x }, { record: false }).ok;
      if (!tcp(d, n.ip, src, { sport: 40000, dport: 179 }) || !tcp(own.dev, src, n.ip, { sport: 179, dport: 40000 })) { p.state = 'Active'; p.why = 'neighbour address not reachable'; continue; }
      p.state = 'Established'; p.peerDev = own.dev; p.ebgp = ebgp; p.peerRid = res[own.dev].rid;
    }
  }
  net.bgpSessions(res); // records when sessions came up and the policy in force for each
  // locally originated paths
  const local = {};
  for (const d of devs) {
    const B = net.P[d].bgp, out = [];
    const vr = (rib[d] && rib[d]['']) || [];
    for (const n of B.nets) {
      const r = vr.find((x) => x.net === n.net && x.len === n.len && x.src !== 'bgp');
      if (r) out.push({ net: n.net, len: n.len, nh: '0.0.0.0', path: [], origin: 'i', weight: 32768, lp: 100, med: r.src === 'connected' || r.src === 'static' ? 0 : r.metric || 0, local: true });
    }
    for (const rd of B.redist) for (const r of vr) {
      const ok = (rd.src === 'connected' && r.code === 'C') || (rd.src === 'static' && r.src === 'static') || (rd.src === 'ospf' && r.src === 'ospf' && !/E|N/.test(r.code)) || (rd.src === 'eigrp' && r.src === 'eigrp');
      if (!ok || out.some((x) => x.net === r.net && x.len === r.len)) continue;
      if (rd.rm && !rmapEval(net.P[d], rd.rm, r)) continue;
      out.push({ net: r.net, len: r.len, nh: '0.0.0.0', path: [], origin: '?', weight: 32768, lp: 100, med: r.metric || 0, local: true });
    }
    local[d] = out;
    for (const p of out) addPath(res[d], p);
  }
  for (const d of devs) { for (const k of res[d].table.keys()) choose(net, d, res[d], k, rib); aggregate(net, d, res[d], rib); }
  // propagation
  for (let it = 0; it < 12; it++) {
    let changed = false;
    for (const d of devs) {
      const R = res[d];
      for (const p of Object.values(R.peers)) {
        if (p.state !== 'Established') continue;
        const Q = res[p.peerDev], qp = Q.peers[p.src];
        const snapOut = net.bgpSnap(d, p.ip, 'out'), snapIn = net.bgpSnap(p.peerDev, p.src, 'in');
        const adv = [];
        for (const [k, ent] of R.table) {
          const b = ent.best;
          if (!b) continue;
          if (b.from === p.ip) continue;
          if (ent.supp) continue;
          if ((b.comm || []).includes('no-advertise') || (p.ebgp && (b.comm || []).includes('no-export'))) continue;
          if (!b.local && !b.ebgp && !p.ebgp && !(net.P[d].bgp.nbrs[b.from] || {}).rrc && !p.cfg.rrc) continue; // iBGP split horizon
          const r = { net: b.net, len: b.len, comm: b.comm };
          if (snapOut.nbr.plOut && !plPermits(snapOut, snapOut.nbr.plOut, r.net, r.len)) continue;
          let set = {};
          if (snapOut.nbr.rmOut) { set = rmapEval(snapOut, snapOut.nbr.rmOut, r); if (!set) continue; }
          const a = { net: b.net, len: b.len, origin: b.origin };
          if (p.ebgp) {
            a.path = [R.asn, ...(set.prepend || []), ...b.path];
            a.nh = p.src; a.med = set.metric ? set.metric[0] : (b.local ? b.med : undefined);
          } else {
            // next-hop-self changes routes learned from eBGP; a route reflector passes reflected routes on unchanged
            a.path = b.path.slice(); a.nh = b.local || (p.cfg.nhs && b.ebgp) ? p.src : b.nh;
            if (!b.local && !b.ebgp) { a.orig = b.orig || b.fromRid; a.cl = [R.rid, ...(b.cl || [])]; }
            a.lp = set.lp ?? b.lp ?? 100; a.med = set.metric ? set.metric[0] : b.med;
          }
          const comm = set.comm ? [...(set.comm.add ? b.comm || [] : []), ...set.comm.list] : b.comm || [];
          if (p.cfg.sc && comm.length) a.comm = comm;
          adv.push(a);
        }
        if (p.cfg.defOrig && !adv.some((a) => a.len === 0)) adv.push({ net: '0.0.0.0', len: 0, origin: 'i', path: p.ebgp ? [R.asn] : [], nh: p.src, lp: p.ebgp ? undefined : 100, med: 0 });
        R.sent[p.ip] = adv;
        // the receiver applies its inbound policy
        const got = [];
        for (const a of adv) {
          if (p.ebgp && a.path.join(' ').split(/[^\d.]+/).filter((x) => x === Q.asn).length > ((qp.cfg || {}).allow || 0)) continue;
          if (a.orig && (a.orig === Q.rid || a.cl.includes(Q.rid))) continue;
          if (snapIn.nbr.plIn && !plPermits(snapIn, snapIn.nbr.plIn, a.net, a.len)) continue;
          let set = {};
          if (snapIn.nbr.rmIn) { set = rmapEval(snapIn, snapIn.nbr.rmIn, a); if (!set) continue; }
          got.push({ ...a, lp: set.lp ?? (p.ebgp ? 100 : a.lp ?? 100), weight: set.weight ?? snapIn.nbr.weight ?? 0, from: p.src, fromRid: R.rid, ebgp: p.ebgp, rmSeq: set._seq, comm: set.comm ? [...(set.comm.add ? a.comm || [] : []), ...set.comm.list] : a.comm });
        }
        const lim = qp.cfg.maxpfx;
        if (lim && got.length > lim && !qp.cfg.maxwarn) { net.pfxct.add(p.peerDev + '|' + p.src); qp.state = 'Idle (PfxCt)'; p.state = 'Idle'; Q.adjIn[p.src] = []; R.adjIn[p.ip] = []; changed = true; continue; }
        const old = Q.adjIn[p.src] || [];
        if (JSON.stringify(old.map(sig)) !== JSON.stringify(got.map(sig))) { changed = true; Q.adjIn[p.src] = got; }
      }
    }
    for (const d of devs) {
      const R = res[d];
      R.table = new Map();
      for (const p of local[d]) addPath(R, p);
      for (const [from, list] of Object.entries(R.adjIn)) if (R.peers[from] && R.peers[from].state === 'Established') for (const p of list) addPath(R, p);
      for (const k of R.table.keys()) choose(net, d, R, k, rib);
      aggregate(net, d, R, rib);
    }
    if (!changed && it) break;
  }
  for (const d of devs) for (const p of Object.values(res[d].peers)) p.pfx = p.state === 'Established' ? (res[d].adjIn[p.ip] || []).length : 0;
  return res;
}
// aggregate-address: created while at least one more specific route is in the BGP table
function aggregate(net, d, R, rib) {
  for (const g of net.P[d].bgp.aggs) {
    const inside = [...R.table.values()].filter((e) => e.best && e.len > g.len && netOf(e.net, g.len) === g.net);
    if (!inside.length) continue;
    const set = g.asSet ? [...new Set(inside.flatMap((e) => e.best.path))] : [];
    addPath(R, { net: g.net, len: g.len, nh: '0.0.0.0', path: set.length ? (set.length === 1 ? set : [`{${set.join(',')}}`]) : [], origin: 'i', weight: 32768, lp: 100, local: true, agg: true, atomic: !g.asSet });
    choose(net, d, R, pk(g.net, g.len), rib);
    if (g.only) for (const e of inside) e.supp = true;
  }
}
const sig = (a) => [a.net, a.len, a.nh, a.path.join(' '), a.lp, a.med, a.weight, (a.comm || []).join(' ')].join('|');
function addPath(R, p) { const k = pk(p.net, p.len); if (!R.table.has(k)) R.table.set(k, { net: p.net, len: p.len, paths: [] }); R.table.get(k).paths.push(p); }
// the address a router sources a session from
function srcIp(net, d, n) {
  if (n.us) { const I = net.P[d].ifs[n.us]; return I && I.ip && net.ifUp(d, n.us) ? I.ip : null; }
  const e = net.egress(d, n.ip, '');
  return e ? e.srcIp : null;
}
function choose(net, d, R, k, rib) {
  const ent = R.table.get(k);
  for (const p of ent.paths) {
    p.valid = p.local || p.ebgp || net.resolves(d, p.nh, '');
    p.igp = p.local ? 0 : net.igpMetric(d, p.nh);
  }
  const v = ent.paths.filter((p) => p.valid);
  const order = [
    (a, b) => b.weight - a.weight, (a, b) => (b.lp ?? 100) - (a.lp ?? 100), (a, b) => (b.local ? 1 : 0) - (a.local ? 1 : 0),
    (a, b) => a.path.length - b.path.length, (a, b) => 'ie?'.indexOf(a.origin) - 'ie?'.indexOf(b.origin),
    (a, b) => (a.path[0] === b.path[0] ? (a.med || 0) - (b.med || 0) : 0), (a, b) => (b.ebgp ? 1 : 0) - (a.ebgp ? 1 : 0),
    (a, b) => a.igp - b.igp, (a, b) => ip2n(a.fromRid || '0.0.0.0') - ip2n(b.fromRid || '0.0.0.0'), (a, b) => ip2n(a.from || '0.0.0.0') - ip2n(b.from || '0.0.0.0'),
  ];
  const REASON = ['weight', 'local preference', 'locally originated', 'AS path length', 'origin', 'MED', 'eBGP over iBGP', 'IGP metric to next hop', 'router ID', 'neighbour address'];
  v.sort((a, b) => { for (const f of order) { const x = f(a, b); if (x) return x; } return 0; });
  ent.best = v[0] || null;
  if (v[1]) { for (let i = 0; i < order.length; i++) if (order[i](v[0], v[1])) { ent.why = REASON[i]; break; } }
  void rib;
}
