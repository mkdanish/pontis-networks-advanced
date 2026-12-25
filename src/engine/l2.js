// Layer 2 on multilayer switches: DTP trunk negotiation, EtherChannel bundling (LACP, PAgP, on), BPDU guard,
// the attachment of every port to a per-VLAN bridge, and per-VLAN spanning tree (roles, states, root guard).
const isL2 = (net, dev, ifn) => { const P = net.P[dev]; return !!(P && P.l2 && P.ifs[ifn] && P.ifs[ifn].l2); };
const LACP = ['active', 'passive'], PAGP = ['desirable', 'auto'];
function chanOk(a, b) {
  if (a === 'on' || b === 'on') return a === 'on' && b === 'on';
  if (LACP.includes(a) && LACP.includes(b)) return a === 'active' || b === 'active';
  if (PAGP.includes(a) && PAGP.includes(b)) return a === 'desirable' || b === 'desirable';
  return false;
}
// operational trunk/access state of one switchport, given the far end
function dtp(I, peerI, peerIsL2) {
  const m = I.sw.mode;
  if (m === 'access') return 'access';
  if (m === 'trunk') return 'trunk';
  if (!peerIsL2) return 'access';
  const pm = peerI.sw.mode;
  if (pm === 'access') return 'access';
  if (pm === 'trunk') return peerI.sw.nonego ? 'access' : 'trunk';
  if (pm === 'desirable') return 'trunk';
  return m === 'desirable' ? 'trunk' : 'access';
}
export function computeL2(net) {
  const L = { port: {}, chans: {}, errdis: net.errdis || (net.errdis = new Set()) };
  net.l2 = L;
  const devs = net.routers().filter((n) => net.P[n].l2);
  // BPDU guard: an edge port that hears a switch is err-disabled until it is shut and re-enabled
  for (const d of devs) {
    const P = net.P[d];
    for (const I of Object.values(P.ifs)) {
      if (!I.l2 || !I.phys) continue;
      const k = d + '|' + I.name;
      if (I.shut) { L.errdis.delete(k); continue; }
      const pe = net.peerOf(d, I.name);
      const pf = I.portfast || (P.stp.pfDefault && I.sw.mode === 'access');
      const guard = I.bpduguard || (pf && P.stp.bpduDefault);
      if (guard && pe && isL2(net, pe.dev, pe.ifn) && !net.P[pe.dev].ifs[pe.ifn].shut && !L.errdis.has(pe.dev + '|' + pe.ifn)) L.errdis.add(k);
    }
  }
  // EtherChannel: group members by switch and channel number, then pair with the far switch's group
  for (const d of devs) for (const I of Object.values(net.P[d].ifs)) if (I.l2 && I.cg) { const key = d + '|' + I.cg.id; (L.chans[key] ||= { dev: d, id: I.cg.id, mode: I.cg.mode, members: [], bundled: [], state: {} }).members.push(I.name); }
  for (const C of Object.values(L.chans)) {
    for (const m of C.members) {
      const I = net.P[C.dev].ifs[m], pe = net.peerOf(C.dev, m);
      const up = !I.shut && !L.errdis.has(C.dev + '|' + m) && pe && net.portLive(pe.dev, pe.ifn);
      if (!up) { C.state[m] = 'D'; continue; }
      const PI = isL2(net, pe.dev, pe.ifn) ? net.P[pe.dev].ifs[pe.ifn] : null;
      const ok = PI && PI.cg && chanOk(C.mode, PI.cg.mode);
      if (ok || C.mode === 'on') { C.state[m] = 'P'; C.bundled.push(m); C.peer = C.peer || (PI && PI.cg ? pe.dev + '|' + PI.cg.id : null); }
      else C.state[m] = C.mode === 'on' ? 's' : 'I';
    }
  }
  // per-port operational state
  for (const d of devs) {
    const P = net.P[d];
    L.port[d] = {};
    for (const I of Object.values(P.ifs)) {
      if (!I.l2 || !I.phys) continue;
      const k = d + '|' + I.name, pe = net.peerOf(d, I.name);
      const C = I.cg ? L.chans[d + '|' + I.cg.id] : null;
      const live = !I.shut && !L.errdis.has(k) && !!pe && net.portLive(pe.dev, pe.ifn);
      const bundled = !!(C && C.bundled.includes(I.name));
      const cfgI = bundled && P.ifs['Port-channel' + I.cg.id] ? P.ifs['Port-channel' + I.cg.id] : I;
      let op = null;
      if (live) {
        const peL2 = isL2(net, pe.dev, pe.ifn);
        let PI = peL2 ? net.P[pe.dev].ifs[pe.ifn] : null;
        if (PI && PI.cg && net.P[pe.dev].ifs['Port-channel' + PI.cg.id] && L.chans[pe.dev + '|' + PI.cg.id] && L.chans[pe.dev + '|' + PI.cg.id].bundled.includes(pe.ifn)) PI = net.P[pe.dev].ifs['Port-channel' + PI.cg.id];
        op = dtp(cfgI, PI, peL2);
        // a router port with subinterfaces tags frames, but it never negotiates
      }
      L.port[d][I.name] = { up: live, err: L.errdis.has(k), op, bundled, cfg: cfgI, chan: C ? C.id : null, chanState: C ? C.state[I.name] : null };
    }
  }
  return L;
}
// VLANs a port carries: {u: untagged vlan, t: [tagged vlans]}
export function carries(net, dev, st) {
  const P = net.P[dev], I = st.cfg;
  if (!st.up) return null;
  if (st.op === 'access') return P.vlans.has(I.sw.vlan) ? { u: I.sw.vlan, t: [] } : null;
  const all = [...P.vlans.keys()].filter((v) => (I.sw.allowed == null || I.sw.allowed.has(v)));
  return { u: all.includes(I.sw.native) ? I.sw.native : null, t: all.filter((v) => v !== I.sw.native) };
}
// how a port attaches to Layer 2: {u: key for untagged frames, t: {vlan: key}, wild: key-prefix}
export function attach(net, dev, ifn) {
  const d = net.devs[dev];
  if (d.kind === 'pc' || d.kind === 'server') return { u: dev + '|eth0', t: {} };
  if (d.kind === 'switch') return { u: dev + '|hub#0', t: {}, wild: dev + '|hub#' };
  const P = net.P[dev];
  if (P.l2 && P.ifs[ifn] && P.ifs[ifn].l2) {
    const st = net.l2.port[dev][ifn];
    const c = st && carries(net, dev, st);
    if (!c) return null;
    const t = {};
    for (const v of c.t) t[v] = `${dev}|vl:${v}`;
    return { u: c.u != null ? `${dev}|vl:${c.u}` : null, t };
  }
  const t = {};
  let u = dev + '|' + ifn;
  for (const I of Object.values(P.ifs)) if (I.sub && I.name.startsWith(ifn + '.') && I.vlan) { if (I.native) u = dev + '|' + I.name; else t[I.vlan] = dev + '|' + I.name; }
  return { u, t };
}
// ---------------------------------------------------------------- spanning tree, per VLAN
const MAC = (i) => `5254.00${(0x12 + i).toString(16).padStart(2, '0')}.${(0x3a00 + i * 0x101).toString(16).padStart(4, '0')}`;
export function computeStp(net) {
  const devs = net.routers().filter((n) => net.P[n].l2);
  const res = {};
  net.stp = res;
  const idx = Object.fromEntries(net.order.map((n, i) => [n, i]));
  const vlans = new Set();
  for (const d of devs) for (const v of net.P[d].vlans.keys()) vlans.add(v);
  for (const v of vlans) {
    // logical STP ports: bundled members collapse into their port-channel
    const bridges = {};
    for (const d of devs) {
      const P = net.P[d];
      if (!P.vlans.has(v)) continue;
      const base = P.stp.prio[v] ?? 32768;
      const B = bridges[d] = { dev: d, prio: base + v, mac: MAC(idx[d]), ports: {}, rootCost: 0, rootPort: null };
      for (const [ifn, st] of Object.entries(net.l2.port[d])) {
        const c = carries(net, d, st);
        if (!c || !(c.u === v || c.t.includes(v))) continue;
        const name = st.bundled ? 'Port-channel' + st.chan : ifn;
        const I = P.ifs[ifn];
        const pnum = st.bundled ? 64 + st.chan : net.devs[d].ports.indexOf(ifn) + 1;
        const n = st.bundled ? net.l2.chans[d + '|' + st.chan].bundled.length : 1;
        const pe = net.peerOf(d, ifn);
        const peer = pe && net.P[pe.dev] && net.P[pe.dev].l2 && net.P[pe.dev].ifs[pe.ifn] && net.P[pe.dev].ifs[pe.ifn].l2 ? pe : null;
        const p = B.ports[name] ||= { name, num: pnum, prio: 128, cost: n > 1 ? 3 : 4, peers: [], edge: !!(I.portfast || (P.stp.pfDefault && st.op === 'access')), rootguard: !!(st.cfg.rootguard || I.rootguard), op: st.op };
        if (peer) { const pst = net.l2.port[peer.dev][peer.ifn]; p.peers.push({ dev: peer.dev, port: pst && pst.bundled ? 'Port-channel' + pst.chan : peer.ifn }); }
      }
    }
    const bid = (B) => [B.prio, B.mac];
    const lt = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return true; if (a[i] > b[i]) return false; } return false; };
    const run = (blocked, only) => {
      const list = Object.values(bridges).filter((B) => !only || only.has(B.dev));
      if (!list.length) return null;
      const root = list.reduce((m, B) => (lt(bid(B), bid(m)) ? B : m));
      for (const B of list) { B.rootCost = B === root ? 0 : Infinity; B.rootPort = null; B.best = null; }
      for (let it = 0; it < 20; it++) {
        let ch = false;
        for (const B of list) {
          if (B === root) continue;
          let best = null;
          for (const p of Object.values(B.ports)) {
            if (blocked.has(B.dev + '|' + p.name)) continue;
            for (const q of p.peers) {
              const N = bridges[q.dev]; if (!N || N.rootCost === Infinity || (only && !only.has(N.dev))) continue;
              const np = N.ports[q.port]; if (!np) continue;
              const vec = [N.rootCost + p.cost, N.prio, N.mac, np.prio, np.num, p.prio, p.num];
              if (!best || lt(vec, best.vec)) best = { vec, port: p.name };
            }
          }
          const rc = best ? best.vec[0] : Infinity;
          if (rc !== B.rootCost || (best && best.port) !== B.rootPort) { B.rootCost = rc; B.rootPort = best ? best.port : null; ch = true; }
        }
        if (!ch) break;
      }
      return root;
    };
    // each connected group of switches elects its own root
    const rootOf = {}, inconsAll = new Set();
    let left = new Set(Object.keys(bridges));
    while (left.size) {
      let blocked = new Set();
      let root = run(blocked, left);
      const incons = new Set();
      for (const d of left) { const B = bridges[d]; if (B.rootPort && B.ports[B.rootPort].rootguard) incons.add(B.dev + '|' + B.rootPort); }
      if (incons.size) { blocked = incons; root = run(blocked, left); }
      const done = [...left].filter((d) => bridges[d] === root || bridges[d].rootCost !== Infinity);
      for (const d of done) { rootOf[d] = root; left.delete(d); }
      for (const k of incons) inconsAll.add(k);
      if (!done.length) break;
    }
    const incons = inconsAll;
    for (const B of Object.values(bridges)) {
      const root = rootOf[B.dev]; if (!root) continue;
      const out = res[B.dev] ||= {};
      const ports = {};
      for (const p of Object.values(B.ports)) {
        let role, state;
        if (incons.has(B.dev + '|' + p.name)) { role = 'Desg'; state = 'BKN'; }
        else if (p.name === B.rootPort) { role = 'Root'; state = 'FWD'; }
        else if (!p.peers.length || B === root) { role = 'Desg'; state = 'FWD'; }
        else {
          // designated if this side's vector beats every neighbour on the link
          const mine = [B.rootCost, B.prio, B.mac, p.prio, p.num];
          let desg = true;
          for (const q of p.peers) { const N = bridges[q.dev], np = N && N.ports[q.port]; if (!N || !np || rootOf[N.dev] !== root) continue; if (incons.has(N.dev + '|' + np.name)) continue; const theirs = [N.rootCost, N.prio, N.mac, np.prio, np.num]; if (lt(theirs, mine)) desg = false; }
          role = desg ? 'Desg' : 'Altn'; state = desg ? 'FWD' : 'BLK';
        }
        ports[p.name] = { role, state, cost: p.cost, prio: p.prio, num: p.num, type: p.peers.length ? 'P2p' : p.edge ? 'P2p Edge' : 'P2p', inc: state === 'BKN' };
      }
      out[v] = { root: { prio: root.prio, mac: root.mac, dev: root.dev }, me: { prio: B.prio, mac: B.mac }, isRoot: B === root, cost: B.rootCost, rootPort: B.rootPort, ports, mode: net.P[B.dev].stp.mode };
    }
  }
  return res;
}
