import { v6fmt } from './v6.js';
// The helper object lab checks receive: questions about configuration, adjacencies, routes and what was typed.
export function makeL(net) {
  const L = {
    net,
    P: (d) => net.P[d],
    has: (d, ...path) => {
      let nodes = [net.devs[d].cfg];
      for (const re of path) {
        const next = [];
        for (const n of nodes) for (const k of n.kids) if (re.test(k.line)) next.push(k);
        if (!next.length) return false;
        nodes = next;
      }
      return true;
    },
    eigrpNbr: (a, b) => (net.eig[a] || []).some((E) => E.nbrs.some((n) => n.dev === b)),
    eigrpIf: (d, ifn) => (net.eig[d] || []).some((E) => E.ifs.includes(ifn)),
    ospfFull: (a, b) => (net.osp[a] || []).some((R) => R.nbrs.some((n) => n.peer.dev === b && n.state === 'FULL')),
    ospfArea: (d, ifn) => { for (const R of net.osp[d] || []) { const x = R.ifs.find((y) => y.ifn === ifn); if (x) return x.area; } return null; },
    bgpUp: (d, ip) => !!(net.bgp[d] && net.bgp[d].peers[ip] && net.bgp[d].peers[ip].state === 'Established'),
    bgpEntry: (d, pfx) => (net.bgp[d] ? net.bgp[d].table.get(pfx) || null : null),
    rib: (d, vrf = '') => ((net.rib[d] || {})[vrf]) || [],
    route: (d, pfx, code, vrf = '', nh) => {
      const [n, l] = pfx.split('/');
      const r = (((net.rib[d] || {})[vrf]) || []).find((x) => x.net === n && x.len === +l);
      if (!r) return false;
      if (code && r.code !== code) return false;
      if (nh && !r.nhs.some((h) => h.ip === nh)) return false;
      return true;
    },
    ran: (d, re) => net.devs[d].histCanon.some((h) => re.test(h)),
    shut: (d, ifn) => !!(net.P[d].ifs[ifn] && net.P[d].ifs[ifn].shut),
    ifUp: (d, ifn) => !!net.ifUp(d, ifn),
    trackUp: (d, id) => net.trackUp(d, id),
    pbrHits: (d, name) => Object.entries(net.pbrHits).filter(([k]) => k.startsWith(d + '|' + name + '|')).reduce((s, [, v]) => s + v, 0),
    nhrpPeers: (d) => { const out = []; for (const t of Object.values((net.nhrp && net.nhrp[d]) || {})) for (const p of t.peers) if (!p.shortcut) out.push(p.dev); return out; },
    shortcut: (a, b) => net.short.some((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a)),
    reach: (d, ip, vrf = '') => { const D = net.devs[d]; if (D.kind === 'pc' || D.kind === 'server') return !!(D.pc && D.pc.ip) && net.reach(d, ip, D.pc.ip, ''); const e = net.egress(d, ip, vrf); return !!e && net.reach(d, ip, e.srcIp, vrf); },
    urpfDrops: (d, ifn) => net.urpfDrops[d + '|' + ifn] || 0,
    coppHits: (d, cls) => net.copp[d + '|' + cls] || 0,
    vlan: (d, id, name) => { const P = net.P[d]; return P.vlans.has(id) && (!name || P.vlans.get(id) === name); },
    port: (d, ifn) => (net.l2 && net.l2.port[d] && net.l2.port[d][ifn]) || null,
    trunk: (d, ifn) => { const p = net.l2 && net.l2.port[d] && net.l2.port[d][ifn]; return !!(p && p.up && p.op === 'trunk'); },
    chan: (d, id) => { const C = net.l2 && net.l2.chans[d + '|' + id]; return C ? C.bundled.length : 0; },
    stpRoot: (d, v) => { const S = net.stp && net.stp[d] && net.stp[d][v]; return S ? S.root.dev : null; },
    role: (d, v, p) => { const S = net.stp && net.stp[d] && net.stp[d][v]; return S && S.ports[p] ? S.ports[p].role + (S.ports[p].inc ? '*' : '') : null; },
    errdis: (d, ifn) => net.errdis.has(d + '|' + ifn),
    fhrp: (d, ifn, key) => { const r = net.fhrp && net.fhrp[d] && net.fhrp[d][ifn] && net.fhrp[d][ifn][key]; return r ? r.state : null; },
    natFor: (d, local) => (net.natTab[d] || []).some((t) => t.local === local),
    ntp: (d) => (net.ntp && net.ntp[d] ? net.ntp[d].stratum : 16),
    eemRan: (d, name) => ((net.eemRuns || {})[d + '|' + name] || 0),
    mst: (d, i) => (net.mst && net.mst[d] && net.mst[d].insts[i]) || null,
    mstRoot: (d, i) => { const S = net.mst && net.mst[d] && net.mst[d].insts[i]; return S ? S.root.dev : null; },
    mstRole: (d, i, p) => { const S = net.mst && net.mst[d] && net.mst[d].insts[i]; return S && S.ports[p] ? S.ports[p].role + (S.ports[p].bound ? '*' : '') : null; },
    eigrp6Nbr: (a, b) => (net.v6.eigrp[a] || []).some((E) => E.nbrs.some((n) => n.dev === b)),
    vlinkUp: (a, b) => (net.osp[a] || []).some((R) => R.nbrs.some((n) => n.vl && n.peer.dev === b)),
    host6: (n, from) => { const H = net.v6.hosts[n]; return H ? H.addrs.filter((a) => !from || a.from === from).map((a) => v6fmt(a.ip)) : []; },
    lease6: (n) => net.devs[n].pc.v6.lease || null,
    bgpWhy: (d, ip) => (net.bgp[d] && net.bgp[d].peers[ip] ? net.bgp[d].peers[ip].state : null),
    telnet: (to) => (net.telnetLog || []).some((e) => e.to === to),
    web: (to, https) => (net.webLog || []).some((e) => e.to === to && e.https === https),
    onServer: (srv, re) => ((net.devs[srv].srv || {}).files || []).some((f) => f.from && re.test(f.n)),
    flash: (d, re) => (net.devs[d].files || []).some((f) => re.test(f.n)),
    polled: (from, to) => (net.snmpLog || []).some((e) => e.from === from && e.to === to && e.ok),
    ospf6Full: (a, b) => !!(net.v6.ospf[a] && net.v6.ospf[a].nbrs.some((n) => n.dev === b)),
    route6: (d, pfx, code) => (net.v6.rib[d] || []).some((r) => `${v6fmt(r.net)}/${r.len}` === pfx && (!code || r.code === code)),
    ping6: (d, dst) => (net.v6pings || []).some((p) => p.dev === d && p.dst === dst && p.ok),
    aaaTest: (d, g) => (net.aaaTests || []).some((t) => t.dev === d && t.group === g && t.ok),
    ssh: (from, to, by, user) => (net.sshLog || []).some((e) => e.from === from && e.to === to && e.ok && (!by || e.by === by) && (!user || e.user === user)),
    sshFail: (from, to, user) => (net.sshLog || []).some((e) => e.from === from && e.to === to && !e.ok && (!user || e.user === user)),
    rx: (srv, kind, re) => ((net.devs[srv].srv || {})[kind + 'Rx'] || []).some((e) => re.test(e.text)),
    span: (d) => (net.spans || []).find((x) => x.dev === d && x.kind === 'rspan') || null,
    captured: (srv) => ((net.devs[srv].srv || {}).cap || []).length,
    qos: (d, ifn, dir, ...path) => { const pre = [d, ifn, dir, ...path].join('|'); return Object.entries(net.qosHits).filter(([k]) => k === pre).reduce((t, [, e]) => t + e.pkts, 0); },
  };
  return L;
}
