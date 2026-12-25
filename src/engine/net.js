// The network: devices, cabling, interface states, NHRP, the routing table built from every source, IP SLA and
// tracking, packet forwarding (PBR, uRPF, ACLs, tunnels, DMVPN shortcuts) and the console log messages that changes raise.
import { Node } from './config.js';
import { Session } from './session.js';
import { parseDevice, aclPermits } from './parse.js';
import { runEigrp, eigrpSummaries, ribMetric } from './eigrp.js';
import { runOspf } from './ospf.js';
import { runBgp } from './bgp.js';
import { ip2n, n2ip, netOf, len2n, stamp, shortIf } from './util.js';
import { showCmd } from './show.js';
import { PcShell } from './pcshell.js';
import { computeL2, attach, computeStp } from './l2.js';
import { computeFhrp, natOut, natIn, computeNtp } from './svc.js';
import { computeV6, v6LogKeys, v6Emit } from './v6.js';
import { computeMst, computeSpan, deliverLog, mirror, qos, localOk } from './ext.js';

export const isHost = (d) => d.kind === 'pc' || d.kind === 'server';
// an applet's pattern is typed by the learner: a bad regular expression matches nothing instead of throwing
const safeTest = (re, s) => { try { return new RegExp(re).test(s); } catch { return false; } };
export class Device {
  constructor(def) {
    Object.assign(this, { name: def.name, kind: def.kind || 'router', model: def.model || 'IOSv', ports: def.ports || ['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'GigabitEthernet0/3'] });
    this.cfg = new Node('', null, true);
    this.hidden = { snmpUsers: new Map() };
    this.histCanon = []; this.logbuf = []; this.flows = {}; this.bindings = [];
    this.pc = def.pc ? { ...def.pc } : null;
    this.srv = def.srv ? JSON.parse(JSON.stringify(def.srv)) : null;
    if (def.files) this.files = def.files.map((f) => ({ ...f }));
    this.l2 = !!def.l2; this.portsUp = !!def.l2;
    if (this.kind === 'router' && !this.l2) for (const p of this.ports) this.cfg.sub('interface ' + p).set('shutdown');
  }
  get hostname() { const h = this.cfg.get('hostname'); return h ? h.split(' ')[1] : (this.kind === 'router' ? 'Router' : this.name); }
}

export class Net {
  constructor(lab) {
    this.lab = lab;
    this.devs = {}; this.order = [];
    for (const d of lab.devices) { this.devs[d.name] = new Device(d); this.order.push(d.name); }
    this.links = lab.links.map((l) => ({ ...l }));
    this.since = {}; this.snaps = {}; this.short = []; this.track = {}; this.slaStats = {}; this.pbrHits = {}; this.copp = {}; this.urpfDrops = {};
    this.listeners = []; this.quiet = true; this.prev = null;
    this.sessions = {};
    this.natTab = {}; this.natAlloc = {}; this.natStats = {}; this.errdis = new Set(); this.pfxct = new Set(); this.qosHits = {};
  }
  session(name) { const d = this.devs[name]; return (this.sessions[name] ||= isHost(d) ? new PcShell(d, this) : new Session(d, this)); }
  routers() { return this.order.filter((n) => this.devs[n].kind === 'router'); }
  // initial configuration, typed into a fresh session as IOS commands
  boot(cfgs) {
    for (const [name, text] of Object.entries(cfgs)) {
      const d = this.devs[name];
      if (d.kind !== 'router') continue;
      const s = new Session(d, this); s.stack = [{ m: 'priv', sec: d.cfg }, { m: 'config', sec: d.cfg }];
      for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line || line === '!') continue;
        const out = s.run(line);
        if (out.some((l) => /% (Invalid|Incomplete|Ambiguous)|Bad mask|overlaps/.test(l))) console.warn(`[boot ${name}] ${line} -> ${out.join(' | ')}`);
      }
    }
    this.compute(); this.quiet = false;
  }
  load(saved) {
    for (const [name, s] of Object.entries(saved.devs || {})) {
      if (!Object.hasOwn(this.devs, name) || !s || typeof s !== 'object') continue; // saved data is untrusted input
      const d = this.devs[name];
      if (s.cfg) d.cfg = Node.from(s.cfg);
      if (s.snmp) d.hidden.snmpUsers = new Map(s.snmp);
      if (s.pc) d.pc = s.pc;
      d.histCanon = s.hist || [];
      if (s.bind) d.bindings = s.bind;
      if (s.bind6) d.bind6 = s.bind6;
      if (s.rsa) d.rsa = s.rsa;
      if (s.files) d.files = s.files;
      if (s.srv && d.srv) for (const k of ['syslogRx', 'trapRx', 'authlog', 'cap', 'files']) if (s.srv[k]) d.srv[k] = s.srv[k];
    }
    this.short = saved.short || [];
    this.natTab = saved.nat || {}; this.natAlloc = saved.alloc || {}; this.errdis = new Set(saved.errdis || []); this.pfxct = new Set(saved.pfxct || []);
    this.compute(); this.quiet = false;
  }
  save() {
    const devs = {};
    for (const [n, d] of Object.entries(this.devs)) devs[n] = { cfg: d.kind === 'router' ? d.cfg.toJSON() : null, snmp: [...d.hidden.snmpUsers], pc: d.pc, hist: d.histCanon.slice(-200), bind: d.bindings, bind6: d.bind6, rsa: d.rsa, files: d.files, srv: d.srv ? { files: d.srv.files, syslogRx: d.srv.syslogRx, trapRx: d.srv.trapRx, authlog: d.srv.authlog, cap: d.srv.cap } : undefined };
    return { devs, short: this.short, nat: this.natTab, alloc: this.natAlloc, errdis: [...this.errdis], pfxct: [...this.pfxct] };
  }
  on(fn) { this.listeners.push(fn); }
  log(dev, msg) {
    const line = `${stamp()}: ${msg}`;
    dev.logbuf.push(line); if (dev.logbuf.length > 200) dev.logbuf.shift();
    if (!this.quiet) for (const f of this.listeners) f('log', dev.name, line);
    if (!this.quiet && dev.kind === 'router') deliverLog(this, dev, msg);
    if (!this.quiet && !this.inEem && dev.kind === 'router' && this.P && this.P[dev.name]) (this.eemQ ||= []).push([dev, msg]);
  }
  // EEM applets with a syslog pattern run their actions when a matching message is logged
  eem(dev, msg, name, seen) {
    if (this.inEem) return;
    for (const a of Object.values(this.P[dev.name].eem)) {
      if (seen && seen.has(dev.name + a.name)) continue;
      const m = a.event && (/^event syslog pattern "(.*)"/.exec(a.event) || /^event none/.exec(a.event));
      if (!m) continue;
      if (name ? a.name !== name : !(m[1] != null && safeTest(m[1], msg))) continue;
      if (seen) seen.add(dev.name + a.name);
      this.inEem = true;
      try {
        const S = new Session(dev, this); S.stack = [{ m: 'priv', sec: dev.cfg }];
        for (const x of a.actions.slice().sort((p, q) => (p.label < q.label ? -1 : p.label > q.label ? 1 : 0))) {
          if (x.kind === 'syslog msg') this.log(dev, `%HA_EM-6-LOG: ${a.name}: ${x.arg}`);
          else if (x.arg !== 'enable') S.run(x.arg);
        }
        (this.eemRuns ||= {})[dev.name + '|' + a.name] = ((this.eemRuns || {})[dev.name + '|' + a.name] || 0) + 1;
      } finally { this.inEem = false; }
    }
  }
  changed(dev) {
    this.compute(); for (const f of this.listeners) f('change', dev && dev.name);
    if (this.inEem || !this.eemQ || !this.eemQ.length) return;
    const q = this.eemQ; this.eemQ = [];
    const seen = new Set();
    for (const [d, m] of q) this.eem(d, m, null, seen);
  }

  // ---------- interfaces and cabling ----------
  peerOf(dev, ifn) {
    const base = ifn.replace(/\.\d+$/, '');
    for (const l of this.links) { if (l.a === dev && l.ai === base) return { dev: l.b, ifn: l.bi }; if (l.b === dev && l.bi === base) return { dev: l.a, ifn: l.ai }; }
    return null;
  }
  // admin state, line protocol
  ifState(dev, ifn) {
    const d = this.devs[dev];
    if (isHost(d)) { const pe = this.peerOf(dev, ifn); return { admin: true, proto: !!pe && this.portLive(pe.dev, pe.ifn) }; }
    if (d.kind === 'switch') return { admin: true, proto: true };
    const P = this.P[dev], I = P.ifs[ifn];
    if (!I) return { admin: false, proto: false };
    if (I.shut) return { admin: false, proto: false };
    if (I.sub) { const par = this.ifState(dev, ifn.replace(/\.\d+$/, '')); return { admin: true, proto: par.proto }; }
    if (P.l2 && I.l2 && I.phys) { const st = this.l2.port[dev][ifn]; return { admin: true, proto: !!(st && st.up), err: !!(st && st.err) }; }
    if (/^Port-channel/.test(ifn)) { const C = this.l2 && this.l2.chans[dev + '|' + ifn.slice(12)]; return { admin: true, proto: !!(C && C.bundled.length) }; }
    if (/^Vlan/.test(ifn)) {
      const v = +ifn.slice(4);
      if (!P.vlans.has(v)) return { admin: true, proto: false };
      const on = Object.entries(this.l2.port[dev] || {}).some(([, st]) => { if (!st.up) return false; const c = st.op === 'access' ? st.cfg.sw.vlan === v : (st.cfg.sw.allowed == null || st.cfg.sw.allowed.has(v)); return c; });
      return { admin: true, proto: on };
    }
    if (/^Loopback/.test(ifn)) return { admin: true, proto: true };
    if (/^Tunnel/.test(ifn)) {
      const src = I.tun.src;
      let ok = false;
      if (src) { const sI = /^\d/.test(src) ? Object.values(P.ifs).find((x) => x.ip === src) : P.ifs[src]; ok = !!(sI && sI.ip && this.ifState(dev, sI.name).proto); }
      if (ok && !I.tun.mgre) ok = !!I.tun.dst && !!this.lookup(dev, '', I.tun.dst);
      return { admin: true, proto: ok };
    }
    const pe = this.peerOf(dev, ifn);
    return { admin: true, proto: !!pe && this.portLive(pe.dev, pe.ifn) };
  }
  portLive(dev, ifn) {
    const d = this.devs[dev];
    if (d.kind !== 'router') return true;
    const I = this.P[dev].ifs[ifn];
    return !!I && !I.shut && !this.errdis.has(dev + '|' + ifn);
  }
  ifUp(dev, ifn) { return this.ifst[dev] && this.ifst[dev][ifn] && this.ifst[dev][ifn].proto; }
  // L2 segments: cables joined through unmanaged switches
  buildSegments() {
    const parent = {};
    const f = (x) => { parent[x] ??= x; while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    const u = (a, b) => { parent[f(a)] = f(b); };
    computeL2(this);
    for (const l of this.links) {
      const A = attach(this, l.a, l.ai), B = attach(this, l.b, l.bi);
      if (!A || !B) continue;
      if (A.u && B.u) u(A.u, B.u);
      for (const [v, k] of Object.entries(A.t)) { if (B.t[v]) u(k, B.t[v]); else if (B.wild) u(k, B.wild + v); }
      if (A.wild) for (const [v, k] of Object.entries(B.t)) if (!A.t[v]) u(k, A.wild + v);
    }
    for (const n of this.routers()) if (this.P[n].l2) for (const I of Object.values(this.P[n].ifs)) { const m = /^Vlan(\d+)$/.exec(I.name); if (m) u(n + '|' + I.name, `${n}|vl:${m[1]}`); }
    this.segOf = (dev, ifn) => f(dev + '|' + ifn);
    const members = {};
    for (const n of this.order) {
      const d = this.devs[n];
      if (d.kind === 'switch') continue;
      const ifs = isHost(d) ? ['eth0'] : Object.values(this.P[n].ifs).filter((I) => !I.l2).map((I) => I.name);
      for (const ifn of ifs) (members[this.segOf(n, ifn)] ||= []).push({ dev: n, ifn });
    }
    this.segMembers = members;
  }
  ipOf(dev, ifn) { const d = this.devs[dev]; if (isHost(d)) return d.pc && d.pc.ip ? { ip: d.pc.ip, len: d.pc.len } : null; const I = this.P[dev].ifs[ifn]; return I && I.ip ? { ip: I.ip, len: I.len } : null; }
  vrfOf(dev, ifn) { const d = this.devs[dev]; return isHost(d) ? '' : (this.P[dev].ifs[ifn] || {}).vrf || ''; }
  // Layer 3 neighbours out of an interface: same segment (or DMVPN overlay for tunnels)
  l3Peers(dev, ifn, proto) {
    if (/^Tunnel/.test(ifn)) return this.overlayPeers(dev, ifn, proto ? 'mcast' : 'ucast');
    const s = this.segOf(dev, ifn); if (!s) return [];
    return (this.segMembers[s] || []).filter((m) => !(m.dev === dev && m.ifn === ifn) && this.ifUp(m.dev, m.ifn) && this.devs[m.dev].kind === 'router');
  }
  // owner of an IP address (an up interface)
  owner(ip, vrf) {
    for (const n of this.order) {
      const d = this.devs[n];
      if (isHost(d)) { if (d.pc && d.pc.ip === ip && this.ifUp(n, 'eth0')) return { dev: n, ifn: 'eth0' }; continue; }
      if (d.kind !== 'router') continue;
      for (const I of Object.values(this.P[n].ifs)) if (I.ip === ip && (vrf == null || I.vrf === vrf) && this.ifUp(n, I.name)) return { dev: n, ifn: I.name };
    }
    return null;
  }
  ownsIp(dev, ip, vrf) {
    const d = this.devs[dev];
    if (isHost(d)) return d.pc && d.pc.ip === ip;
    if (this.vips) for (const [k, o] of Object.entries(this.vips)) if (o.dev === dev && k.endsWith('|' + ip) && (this.P[dev].ifs[o.ifn] || {}).vrf === vrf) return true;
    return Object.values(this.P[dev].ifs).some((I) => (I.ip === ip || I.sec.some((s) => s.ip === ip)) && I.vrf === vrf && this.ifUp(dev, I.name));
  }
  routerId(dev, vrf) {
    const ifs = Object.values(this.P[dev].ifs).filter((I) => I.ip && I.vrf === vrf && this.ifUp(dev, I.name));
    const lo = ifs.filter((I) => /^Loopback/.test(I.name));
    const pick = (lo.length ? lo : ifs).map((I) => I.ip).sort((a, b) => ip2n(b) - ip2n(a));
    return pick[0] || '0.0.0.0';
  }

  // ---------- NHRP / DMVPN ----------
  computeNhrp() {
    const st = {};
    const tunnels = [];
    for (const d of this.routers()) for (const I of Object.values(this.P[d].ifs)) if (/^Tunnel/.test(I.name) && I.nhrp.id && I.ip) { tunnels.push({ dev: d, I }); (st[d] ||= {})[I.name] = { I, peers: [], nhs: [] }; }
    const nbmaOf = (d, I) => { const s = I.tun.src; if (!s) return null; const sI = /^\d/.test(s) ? Object.values(this.P[d].ifs).find((x) => x.ip === s) : this.P[d].ifs[s]; return sI && sI.ip ? sI.ip : null; };
    for (const t of tunnels) {
      for (const e of t.I.nhrp.nhs) {
        const rec = { ip: e.ip, nbma: e.nbma || (t.I.nhrp.maps.find((m) => m.tun === e.ip) || {}).nbma || null, state: 'E', why: null };
        st[t.dev][t.I.name].nhs.push(rec);
        if (!this.ifUp(t.dev, t.I.name)) { rec.why = 'tunnel down'; continue; }
        if (!rec.nbma) { rec.why = 'no NBMA address for the NHS'; continue; }
        const hub = tunnels.find((h) => h.I.ip === e.ip);
        if (!hub) { rec.why = 'no hub at that tunnel address'; continue; }
        const hubNbma = nbmaOf(hub.dev, hub.I), myNbma = nbmaOf(t.dev, t.I);
        if (hubNbma !== rec.nbma) { rec.why = `NBMA ${rec.nbma} is not the hub's tunnel source`; continue; }
        if (!this.ifUp(hub.dev, hub.I.name) || !hub.I.tun.mgre) { rec.why = 'hub tunnel is down or not multipoint'; continue; }
        if (netOf(hub.I.ip, hub.I.len) !== netOf(t.I.ip, t.I.len)) { rec.why = 'different tunnel subnet'; continue; }
        if ((hub.I.tun.key ?? null) !== (t.I.tun.key ?? null)) { rec.why = 'tunnel key mismatch'; continue; }
        if ((hub.I.nhrp.auth ?? null) !== (t.I.nhrp.auth ?? null)) { rec.why = 'NHRP authentication mismatch'; continue; }
        if (!t.I.tun.mgre && t.I.tun.dst !== hubNbma) { rec.why = 'point-to-point tunnel destination is not the hub'; continue; }
        if (!this.reach(t.dev, hubNbma, myNbma, '') || !this.reach(hub.dev, myNbma, hubNbma, '')) { rec.why = 'NBMA address not reachable'; continue; }
        const cw = this.cryptoMatch(t.dev, t.I, myNbma, hub.dev, hub.I, hubNbma);
        if (cw) { rec.why = cw; rec.crypto = 'down'; continue; }
        rec.state = 'R'; rec.up = true; rec.hubDev = hub.dev; rec.hubIf = hub.I.name; rec.myNbma = myNbma;
        rec.mcast = e.mcast || t.I.nhrp.mcast.includes(hubNbma);
        rec.secure = !!t.I.tun.prot;
        st[hub.dev][hub.I.name].peers.push({ tun: t.I.ip, nbma: myNbma, type: 'D', dev: t.dev, ifn: t.I.name, mcast: hub.I.nhrp.mcast.includes('dynamic'), secure: rec.secure });
        st[t.dev][t.I.name].peers.push({ tun: hub.I.ip, nbma: hubNbma, type: 'S', dev: hub.dev, ifn: hub.I.name, mcast: rec.mcast, secure: rec.secure, nhs: true });
      }
    }
    // point-to-point GRE tunnels (no NHRP): the far router's tunnel must point back at this one
    const p2p = [];
    for (const d of this.routers()) for (const I of Object.values(this.P[d].ifs)) if (/^Tunnel/.test(I.name) && !I.nhrp.id && !I.tun.mgre && I.ip && I.tun.dst) p2p.push({ dev: d, I });
    for (const a of p2p) {
      const rec = (st[a.dev] ||= {})[a.I.name] ||= { I: a.I, peers: [], nhs: [], p2p: true };
      if (!this.ifUp(a.dev, a.I.name)) continue;
      const src = nbmaOf(a.dev, a.I);
      const b = p2p.find((x) => x !== a && nbmaOf(x.dev, x.I) === a.I.tun.dst && x.I.tun.dst === src);
      if (!b || !this.ifUp(b.dev, b.I.name)) continue;
      if (netOf(a.I.ip, a.I.len) !== netOf(b.I.ip, b.I.len) || (a.I.tun.key ?? null) !== (b.I.tun.key ?? null)) continue;
      if (!this.reach(a.dev, a.I.tun.dst, src, '')) continue;
      if (this.cryptoMatch(a.dev, a.I, src, b.dev, b.I, a.I.tun.dst)) { rec.crypto = 'down'; continue; }
      rec.peers.push({ tun: b.I.ip, nbma: a.I.tun.dst, type: 'S', dev: b.dev, ifn: b.I.name, mcast: true, secure: !!a.I.tun.prot, p2p: true });
    }
    // spoke-to-spoke shortcuts built by Phase 3 redirects (kept while both ends stay registered)
    const valid = (s) => {
      const a = st[s.a] && st[s.a][s.ai], b = st[s.b] && st[s.b][s.bi];
      return !!(a && b && a.nhs.some((x) => x.up) && b.nhs.some((x) => x.up) && a.I.nhrp.shortcut);
    };
    this.shortValid = valid;
    for (const s of this.short) {
      if (!valid(s)) continue;
      const a = st[s.a][s.ai], b = st[s.b][s.bi];
      if (!a.peers.some((p) => p.dev === s.b && p.type === 'D')) a.peers.push({ tun: b.I.ip, nbma: nbmaOf(s.b, b.I), type: 'D', dev: s.b, ifn: s.bi, shortcut: true, secure: !!a.I.tun.prot, since: s.t });
      if (!b.peers.some((p) => p.dev === s.a && p.type === 'D')) b.peers.push({ tun: a.I.ip, nbma: nbmaOf(s.a, a.I), type: 'D', dev: s.a, ifn: s.ai, shortcut: true, secure: !!b.I.tun.prot, since: s.t });
    }
    this.nhrp = st;
  }
  cryptoMatch(d1, I1, nb1, d2, I2, nb2) {
    const p1 = I1.tun.prot, p2 = I2.tun.prot;
    if (!p1 && !p2) return null;
    if (!p1 || !p2) return 'IPsec on one end only';
    const C1 = this.P[d1].crypto, C2 = this.P[d2].crypto;
    const pr1 = C1.profs[p1], pr2 = C2.profs[p2];
    if (!pr1 || !pr2) return 'IPsec profile not defined';
    const t1 = C1.tsets[pr1.tset], t2 = C2.tsets[pr2.tset];
    if (!t1 || !t2) return 'transform-set missing';
    if (t1.xf !== t2.xf || t1.mode !== t2.mode) return 'transform-set mismatch';
    const pol = C1.pol.some((a) => C2.pol.some((b) => a.encr === b.encr && a.hash === b.hash && a.auth === b.auth && a.group === b.group));
    if (!pol) return 'no matching ISAKMP policy';
    const k1 = C1.keys.find((k) => k.addr === nb2 || k.addr === '0.0.0.0'), k2 = C2.keys.find((k) => k.addr === nb1 || k.addr === '0.0.0.0');
    if (!k1 || !k2) return 'no pre-shared key for the peer';
    if (k1.key !== k2.key) return 'pre-shared key mismatch';
    return null;
  }
  overlayPeers(dev, ifn, kind) {
    const t = this.nhrp && this.nhrp[dev] && this.nhrp[dev][ifn];
    if (!t || !this.ifUp(dev, ifn)) return [];
    return t.peers.filter((p) => (kind === 'mcast' ? p.mcast && !p.shortcut : true)).map((p) => ({ dev: p.dev, ifn: p.ifn, ip: p.tun }));
  }

  // ---------- routing table ----------
  compute() {
    this.P = {};
    for (const n of this.routers()) this.P[n] = parseDevice(this.devs[n]);
    this.ifst = {};
    this.buildSegments();
    for (let pass = 0; pass < 3; pass++) {
      for (const n of this.order) {
        const d = this.devs[n]; this.ifst[n] = {};
        if (isHost(d)) this.ifst[n].eth0 = this.ifState(n, 'eth0');
        else if (d.kind === 'router') for (const ifn of Object.keys(this.P[n].ifs)) this.ifst[n][ifn] = { proto: false };
      }
      for (const n of this.routers()) for (const ifn of Object.keys(this.P[n].ifs)) if (!/^Tunnel/.test(ifn)) this.ifst[n][ifn] = this.ifState(n, ifn);
      for (const n of this.order) if (isHost(this.devs[n])) this.ifst[n].eth0 = this.ifState(n, 'eth0');
      this.rib = {};
      for (const n of this.routers()) this.rib[n] = this.connected(n);
      for (const n of this.routers()) for (const ifn of Object.keys(this.P[n].ifs)) if (/^Tunnel/.test(ifn)) { const st = this.ifState(n, ifn); if (!st.proto && this.tunHint && this.tunHint[n + '|' + ifn] && pass > 0) st.proto = true; this.ifst[n][ifn] = st; }
      for (const n of this.routers()) this.rib[n] = this.connected(n);
      let last = '';
      for (let round = 0; round < 8; round++) {
        this.computeNhrp();
        const statics = {}; for (const n of this.routers()) statics[n] = this.staticRoutes(n);
        this.eig = runEigrp(this, this.rib);
        this.osp = runOspf(this, this.rib);
        this.bgp = runBgp(this, this.rib);
        const nrib = {};
        for (const n of this.routers()) nrib[n] = this.merge(n, statics[n]);
        const sig = JSON.stringify(nrib, (k, v) => (k === 'nb' || k === 'peer' ? undefined : v));
        this.rib = nrib;
        if (sig === last) break;
        last = sig;
      }
      const tracksChanged = this.evalTracks();
      // a point-to-point tunnel may need a static or dynamic route to its destination: recheck with the full table
      let tunChanged = false;
      for (const n of this.routers()) for (const ifn of Object.keys(this.P[n].ifs)) if (/^Tunnel/.test(ifn)) { const st = this.ifState(n, ifn); if (st.proto !== this.ifst[n][ifn].proto) tunChanged = true; this.tunHint = this.tunHint || {}; this.tunHint[n + '|' + ifn] = st.proto; }
      if (!tracksChanged && !tunChanged) break;
    }
    if (this.shortValid) this.short = this.short.filter(this.shortValid);
    computeStp(this);
    computeMst(this);
    computeSpan(this);
    computeV6(this);
    computeFhrp(this);
    computeNtp(this);
    const now = Date.now(), seen = {};
    this.rtSince ||= {};
    for (const n of this.routers()) for (const [vrf, list] of Object.entries(this.rib[n])) for (const r of list) { const k = `rt|${n}|${vrf}|${r.net}/${r.len}|${r.code}`; seen[k] = this.rtSince[k] || now; }
    this.rtSince = seen;
    this.diffLogs();
  }
  connected(n) {
    const out = {};
    for (const I of Object.values(this.P[n].ifs)) {
      if (!I.ip || !this.ifUp(n, I.name)) continue;
      const v = (out[I.vrf] ||= []);
      for (const a of [{ ip: I.ip, len: I.len }, ...I.sec]) {
        v.push({ net: netOf(a.ip, a.len), len: a.len, code: 'C', ad: 0, metric: 0, nhs: [{ ifn: I.name }], src: 'connected' });
        if (a.len < 32) v.push({ net: a.ip, len: 32, code: 'L', ad: 0, metric: 0, nhs: [{ ifn: I.name }], src: 'connected' });
      }
    }
    return out;
  }
  staticRoutes(n) {
    const P = this.P[n], out = [];
    for (const r of P.statics) {
      if (r.track != null && !this.trackUp(n, r.track)) continue;
      if (r.ifn === 'Null0') { out.push({ vrf: r.vrf, net: r.net, len: r.len, code: 'S', ad: r.ad, metric: 0, nhs: [{ ifn: 'Null0' }], src: 'static', tag: r.tag, line: r.line }); continue; }
      if (r.ifn) { if (!this.ifUp(n, r.ifn)) continue; out.push({ vrf: r.vrf, net: r.net, len: r.len, code: 'S', ad: r.ad, metric: 0, nhs: [{ ifn: r.ifn, ip: r.nh }], src: 'static', tag: r.tag, line: r.line }); continue; }
      const res = this.resolve(n, r.nh, r.vrf, 0, `${r.net}/${r.len}`);
      if (!res) continue;
      out.push({ vrf: r.vrf, net: r.net, len: r.len, code: 'S', ad: r.ad, metric: 0, nhs: [{ ip: r.nh }], src: 'static', tag: r.tag, line: r.line });
    }
    return out;
  }
  merge(n, statics) {
    const cand = {};
    const add = (vrf, r) => { const v = (cand[vrf] ||= {}); const k = r.net + '/' + r.len; (v[k] ||= []).push(r); };
    for (const [vrf, list] of Object.entries(this.connected(n))) for (const r of list) add(vrf, r);
    for (const r of statics) add(r.vrf, r);
    for (const E of this.eig[n] || []) {
      for (const ent of E.topo.values()) {
        if (ent.local || !ent.best) continue;
        const b = ent.best;
        add(E.inst.vrf, { net: ent.net, len: ent.len, code: b.ext ? 'D EX' : 'D', ad: b.ext ? E.inst.distance[1] : this.srcAd(n, E.inst.distSrc, b.via, ent, E.inst.distance[0]), metric: ribMetric(E.named, ent.fd), nhs: ent.succ.map((p) => ({ ip: p.via, ifn: p.ifn })), src: 'eigrp', asn: E.inst.asn, tag: b.tag || 0, bw: b.bw, delay: b.delay, hops: b.hops });
      }
      for (const s of eigrpSummaries(this, E)) add(E.inst.vrf, { net: s.net, len: s.len, code: 'D', ad: 5, metric: ribMetric(E.named, s.fd), nhs: [{ ifn: 'Null0' }], src: 'eigrp', asn: E.inst.asn, summary: true });
    }
    for (const R of this.osp[n] || []) {
      const kindAd = (c) => R.o.dist[c === 'O' ? 'intra-area' : c === 'O IA' ? 'inter-area' : 'external'] || R.o.distance;
      for (const r of R.routes) add(R.o.vrf, { net: r.net, len: r.len, code: r.code, ad: this.srcAd(n, R.o.distSrc, r.adv, r, kindAd(r.code)), metric: r.metric, nhs: r.hops.map((h) => ({ ip: h.ip, ifn: h.ifn, adv: h.adv })), src: 'ospf', pid: R.o.pid, v3: R.o.v3, tag: r.tag || 0, def: r.def, adv: r.adv, fwd: r.fwd });
      for (const r of R.discard) add(R.o.vrf, { net: r.net, len: r.len, code: 'O', ad: R.o.distance, metric: 0, nhs: [{ ifn: 'Null0' }], src: 'ospf', pid: R.o.pid, summary: true });
    }
    const B = this.bgp[n];
    if (B) for (const ent of B.table.values()) {
      const b = ent.best;
      if (b && b.agg) { add('', { net: ent.net, len: ent.len, code: 'B', ad: this.P[n].bgp.distance[2], metric: 0, nhs: [{ ifn: 'Null0' }], src: 'bgp', agg: true, bgp: b }); continue; }
      if (!b || b.local) continue;
      add('', { net: ent.net, len: ent.len, code: 'B', ad: b.ebgp ? this.P[n].bgp.distance[0] : this.P[n].bgp.distance[1], metric: b.med || 0, nhs: [{ ip: b.nh }], src: 'bgp', tag: 0, bgp: b });
    }
    for (const [ifn, t] of Object.entries((this.nhrp && this.nhrp[n]) || {})) for (const p of t.peers) {
      if (!p.shortcut) continue;
      const far = this.P[p.dev];
      for (const s of this.short.filter((x) => (x.a === n && x.b === p.dev) || (x.b === n && x.a === p.dev))) {
        const pre = s.a === n ? s.pb : s.pa;
        if (pre) add(t.I.vrf, { net: pre.net, len: pre.len, code: 'H', ad: 250, metric: 1, nhs: [{ ip: p.tun, ifn }], src: 'nhrp' });
      }
      void far;
    }
    const out = {};
    for (const [vrf, m] of Object.entries(cand)) {
      const list = [];
      for (const rs of Object.values(m)) {
        const min = Math.min(...rs.map((r) => r.ad));
        const best = rs.filter((r) => r.ad === min);
        list.push(best[0]);
      }
      out[vrf] = list;
    }
    return out;
  }
  // a distance set for one source of routes: matched on who advertised the route, and on an ACL of prefixes
  srcAd(n, rules, src, r, normal) {
    for (const d of rules) if (((ip2n(src) & ~ip2n(d.wild)) >>> 0) === ((ip2n(d.ip) & ~ip2n(d.wild)) >>> 0) && (!d.acl || aclPermits(this.P[n], d.acl, { src: r.net, dst: r.net, proto: 'ip' }))) return d.ad;
    return normal;
  }
  // do an interface ACL and the control-plane policy let a neighbour's packets reach this router?
  ctlOk(dev, ifn, from, proto, x = {}) {
    const P = this.P[dev], I = P.ifs[ifn], pkt = { src: from, dst: proto === 'ospf' ? '224.0.0.5' : proto === 'eigrp' ? '224.0.0.10' : I.ip, proto, ...x };
    return !(I.accIn && !aclPermits(P, I.accIn, pkt)) && !this.coppDrops(dev, pkt);
  }
  aclOk(dev, acl, pkt) { return aclPermits(this.P[dev], acl, pkt); }
  localLogin(dev, user, pw) { return localOk((this.P[dev].aaa.users || {})[user], pw); }
  // may a host open a management session: what the VTY access-class says
  vtyOk(dev, from, to, port) {
    const P = this.P[dev], acl = P.aaa.vty.acl;
    return !(acl && P.acls[acl] && !aclPermits(P, acl, { src: from, dst: to, proto: 'tcp', sport: 40000, dport: port }));
  }
  // a TCP connection there and back, past interface ACLs and the control-plane policy
  tcpPath(dev, to, from, port) {
    const f = this.forward(dev, { src: from, dst: to, proto: 'tcp', sport: 40000, dport: port }, { record: false });
    return f.ok && this.forward(f.dev, { src: to, dst: from, proto: 'tcp', sport: port, dport: 40000 }, { record: false }).ok;
  }
  coppClass(P, pkt) {
    return (P.pmaps[P.cp] || []).find((c) => {
      const cm = P.cmaps[c.cls];
      if (!cm) return c.cls === 'class-default';
      const hit = (m) => { const w = m.split(' '); const acl = w[2] === 'name' ? w[3] : w[2]; return m === 'match any' || (w[0] === 'match' && w[1] === 'access-group' && P.acls[acl] && aclPermits(P, acl, pkt)); };
      return cm.type === 'match-any' ? cm.matches.some(hit) : cm.matches.length > 0 && cm.matches.every(hit);
    }) || null;
  }
  coppDrops(dev, pkt) {
    const P = this.P[dev], c = P.cp ? this.coppClass(P, pkt) : null;
    return !!c && !!(c.drop || / conform-action drop/.test(c.police || ''));
  }
  // longest-prefix match
  lookup(n, vrf, ip, skip) {
    const v = (this.rib && this.rib[n] && this.rib[n][vrf]) || [];
    let best = null;
    for (const r of v) {
      if (skip && r.net + '/' + r.len === skip) continue;
      if (((ip2n(ip) & len2n(r.len)) >>> 0) !== ip2n(r.net)) continue;
      if (!best || r.len > best.len) best = r;
    }
    return best;
  }
  // recursive next-hop resolution to an egress interface
  resolve(n, ip, vrf, depth = 0, skip) {
    if (depth > 4) return null;
    const r = this.lookup(n, vrf, ip, skip);
    if (!r) return null;
    const h = r.nhs[0];
    if (h.ifn === 'Null0') return { ifn: 'Null0', route: r };
    if (r.code === 'C' || r.code === 'L') return { ifn: h.ifn, nh: ip, route: r };
    if (h.ifn && h.ip) return { ifn: h.ifn, nh: h.ip, route: r };
    if (h.ifn) return { ifn: h.ifn, nh: ip, route: r };
    const rr = this.resolve(n, h.ip, vrf, depth + 1, skip);
    return rr ? { ifn: rr.ifn, nh: rr.nh, route: r } : null;
  }
  resolves(n, ip, vrf) { const r = this.resolve(n, ip, vrf); return !!r && r.ifn !== 'Null0'; }
  igpMetric(n, ip) { const r = this.lookup(n, '', ip); return r ? r.metric : 0; }
  isConnected(n, ip) { const r = this.lookup(n, '', ip); return !!r && (r.code === 'C' || r.code === 'L'); }
  egress(n, ip, vrf) {
    const r = this.resolve(n, ip, vrf);
    if (!r || r.ifn === 'Null0') return null;
    const I = this.P[n].ifs[r.ifn];
    return I && I.ip ? { ifn: r.ifn, nh: r.nh, srcIp: I.ip } : null;
  }

  // ---------- forwarding ----------
  // walks one packet hop by hop; returns {ok, hops:[{dev, ip}], fail, code}
  forward(dev, pkt, opts = {}) {
    const hops = [], nat = [];
    pkt = { ...pkt };
    let cur = dev, inIf = opts.inIf || null, ttl = opts.ttl || 30, prev = null, prevEg = null;
    const record = opts.record !== false;
    while (ttl-- > 0) {
      const d = this.devs[cur];
      if (isHost(d)) {
        if (d.pc.ip === pkt.dst && cur !== dev) return { ok: true, hops, dev: cur, pkt, nat };
        if (cur !== dev) return { ok: false, hops, fail: 'host', code: '.' };
        const pc = d.pc;
        if (!pc.ip || !this.ifUp(cur, 'eth0')) return { ok: false, hops, fail: 'down', code: '.' };
        const target = netOf(pkt.dst, pc.len) === netOf(pc.ip, pc.len) ? pkt.dst : pc.gw;
        if (!target) return { ok: false, hops, fail: 'nogw', code: '.' };
        const nx = this.arp(cur, 'eth0', target);
        if (!nx) return { ok: false, hops, fail: 'arp', code: '.' };
        prev = cur; prevEg = 'eth0'; cur = nx.dev; inIf = nx.ifn; hops.push({ dev: cur, ip: this.ipOf(cur, inIf).ip, ifn: inIf });
        continue;
      }
      const P = this.P[cur];
      const vrf = inIf ? (P.ifs[inIf] || {}).vrf || '' : (opts.vrf || '');
      if (inIf) {
        const I = P.ifs[inIf];
        if (I.urpf) {
          const r = this.lookup(cur, vrf, pkt.src);
          const okDef = r && (r.len > 0 || I.urpf.allowDefault);
          const okIf = I.urpf.mode === 'any' ? okDef && r.nhs[0].ifn !== 'Null0' : okDef && r.nhs.some((h) => (h.ifn || (this.resolve(cur, h.ip, vrf) || {}).ifn) === inIf);
          if (!okIf) { if (record) this.urpfDrops[cur + '|' + inIf] = (this.urpfDrops[cur + '|' + inIf] || 0) + 1; return { ok: false, hops, fail: 'urpf', code: '.', at: cur }; }
        }
        if (I.accIn && !aclPermits(P, I.accIn, pkt)) return { ok: false, hops, fail: 'acl', code: 'U', at: cur };
        if (I.nat === 'outside') { const loc = natIn(this, cur, inIf, pkt, opts.natRev); if (loc) pkt.dst = loc; }
        if (I.flowIn && record) this.flowRecord(cur, I.flowIn, inIf, pkt);
        if (I.svcIn) qos(this, cur, inIf, 'input', I.svcIn, pkt, record);
      }
      if (this.ownsIp(cur, pkt.dst, vrf)) {
        if (record && P.cp) this.coppCount(cur, pkt);
        if (P.cp && this.coppDrops(cur, pkt)) return { ok: false, hops, fail: 'copp', code: '.', at: cur };
        return { ok: true, hops, dev: cur, pkt, nat };
      }
      if (P.l2 && !P.routing && cur !== dev) return { ok: false, hops, fail: 'noroute', code: '.', at: cur };
      let eg = null;
      if (inIf && P.ifs[inIf].policy) eg = this.pbr(cur, P.ifs[inIf].policy, pkt, vrf, record);
      if (!eg) {
        const r = this.resolve(cur, pkt.dst, vrf);
        if (!r) return { ok: false, hops, fail: 'noroute', code: cur === dev ? '.' : 'U', at: cur };
        if (r.ifn === 'Null0') return { ok: false, hops, fail: 'null0', code: cur === dev ? '.' : 'U', at: cur };
        eg = { ifn: r.ifn, nh: r.route.code === 'C' ? pkt.dst : r.nh };
      }
      const EI = P.ifs[eg.ifn];
      if (inIf && EI && EI.nat === 'outside') { const t = natOut(this, cur, inIf, eg.ifn, pkt, record); if (t) { nat.push(t); pkt.src = t.global; } }
      if (EI && EI.accOut && !aclPermits(P, EI.accOut, pkt)) return { ok: false, hops, fail: 'acl', code: 'U', at: cur };
      if (EI && EI.svcOut) qos(this, cur, eg.ifn, 'output', EI.svcOut, pkt, record);
      let nx;
      if (/^Tunnel/.test(eg.ifn)) {
        const peers = this.overlayPeers(cur, eg.ifn, 'ucast');
        const p = peers.find((x) => x.ip === eg.nh) || peers.find((x) => this.ownsIp(x.dev, eg.nh, this.vrfOf(x.dev, x.ifn)));
        if (!p) return { ok: false, hops, fail: 'nhrp', code: '.', at: cur };
        // Phase 3: the hub sends traffic back out the tunnel it came in on, so it redirects the sender
        if (record && inIf === eg.ifn && EI.nhrp.redirect && prev && opts.origin) this.redirects.push({ hub: cur, from: prev, fromIf: prevEg, to: p.dev, toIf: p.ifn, dst: pkt.dst, src: pkt.src });
        nx = { dev: p.dev, ifn: p.ifn };
      } else nx = this.arp(cur, eg.ifn, eg.nh);
      if (!nx) return { ok: false, hops, fail: 'arp', code: '.', at: cur };
      prevEg = eg.ifn;
      prev = cur; cur = nx.dev; inIf = nx.ifn;
      const ipx = this.ipOf(cur, inIf);
      hops.push({ dev: cur, ip: ipx ? ipx.ip : '?', ifn: inIf, via: eg.ifn });
    }
    return { ok: false, hops, fail: 'ttl', code: '.' };
  }
  arp(dev, ifn, ip) {
    const s = this.segOf(dev, ifn); if (!s) return null;
    const m = (this.segMembers[s] || []).find((x) => !(x.dev === dev && x.ifn === ifn) && this.ifUp(x.dev, x.ifn) && (this.ipOf(x.dev, x.ifn) || {}).ip === ip);
    if (m) return m;
    const v = this.vips && this.vips[s + '|' + ip];
    return v && !(v.dev === dev && v.ifn === ifn) && this.ifUp(v.dev, v.ifn) ? { dev: v.dev, ifn: v.ifn } : null;
  }
  pbr(dev, name, pkt, vrf, record) {
    const P = this.P[dev], list = P.rmaps[name];
    if (!list) return null;
    for (const e of list.slice().sort((a, b) => a.seq - b.seq)) {
      let ok = true;
      if (e.match.acl) ok = e.match.acl.some((a) => aclPermits(P, a, pkt));
      if (!ok) continue;
      if (e.act === 'deny') return null;
      if (record) { const k = dev + '|' + name + '|' + e.seq; this.pbrHits[k] = (this.pbrHits[k] || 0) + 1; }
      if (e.set.nh) { const r = this.lookup(dev, vrf, e.set.nh); if (r && r.code === 'C' && this.ifUp(dev, r.nhs[0].ifn)) return { ifn: r.nhs[0].ifn, nh: e.set.nh }; }
      if (e.set.defnh) { const r = this.lookup(dev, vrf, pkt.dst); if (!r || r.len === 0) { const c = this.lookup(dev, vrf, e.set.defnh); if (c && c.code === 'C') return { ifn: c.nhs[0].ifn, nh: e.set.defnh }; } }
      return null;
    }
    return null;
  }
  flowRecord(dev, mon, ifn, pkt) {
    const M = this.P[dev].flow.mon[mon];
    if (!M || !M.record) return;
    const f = (this.devs[dev].flows[mon] ||= []);
    const k = [pkt.src, pkt.dst, pkt.proto, pkt.sport || 0, pkt.dport || 0, ifn].join('|');
    let e = f.find((x) => x.k === k);
    if (!e) { e = { k, src: pkt.src, dst: pkt.dst, proto: pkt.proto, sport: pkt.sport || 0, dport: pkt.dport || 0, ifn, pkts: 0, bytes: 0, first: Date.now() }; f.push(e); }
    e.pkts++; e.bytes += pkt.size || 100; e.last = Date.now();
  }
  coppCount(dev, pkt) {
    const c = this.coppClass(this.P[dev], pkt);
    if (c) { const k = dev + '|' + c.cls; this.copp[k] = (this.copp[k] || 0) + 1; }
  }
  // can a packet get there and back?
  reach(dev, dst, src, vrf) {
    const f = this.forward(dev, { src, dst, proto: 'icmp' }, { vrf, record: false });
    if (!f.ok) return false;
    const back = this.forward(f.dev, { src: f.pkt.dst, dst: f.pkt.src, proto: 'icmp' }, { vrf: this.vrfOfIp(f.dev, f.pkt.dst), record: false, natRev: f.nat });
    return back.ok;
  }
  vrfOfIp(dev, ip) { const d = this.devs[dev]; if (d.kind !== 'router') return ''; const I = Object.values(this.P[dev].ifs).find((x) => x.ip === ip); return I ? I.vrf : ''; }
  // one ping exchange from a device (used by ping, IP SLA and PCs); records Phase 3 redirects
  pingOnce(dev, dst, src, vrf, record = true, extra = {}) {
    this.redirects = [];
    const pkt = { src, dst, proto: 'icmp', size: extra.size || 100 };
    const f = this.forward(dev, pkt, { vrf, record, origin: true });
    let ok = f.ok, code = f.ok ? '!' : f.code, back = null;
    if (f.ok) {
      back = this.forward(f.dev, { src: f.pkt.dst, dst: f.pkt.src, proto: 'icmp', size: pkt.size }, { vrf: this.vrfOfIp(f.dev, f.pkt.dst), record, origin: true, natRev: f.nat });
      if (!back.ok) { ok = false; code = '.'; }
    }
    const red = this.redirects; this.redirects = [];
    if (record && red.length) this.applyRedirects(red);
    if (record) mirror(this, dev, f.ok ? f.dev : null, pkt, ok);
    return { ok, code, f, back };
  }
  applyRedirects(red) {
    let added = false;
    for (const r of red) {
      const A = this.P[r.from], Bd = this.P[r.to];
      if (!A || !Bd) continue;
      const ai = r.fromIf, bi = r.toIf;
      const AI = A.ifs[ai], BI = Bd.ifs[bi];
      if (!AI || !BI || !AI.nhrp.shortcut) continue;
      if (this.short.some((s) => (s.a === r.from && s.b === r.to) || (s.a === r.to && s.b === r.from))) continue;
      if (this.cryptoMatch(r.from, AI, this.nbmaIp(r.from, AI), r.to, BI, this.nbmaIp(r.to, BI))) continue;
      // each end learns the other end's network that contains the addresses involved
      const pb = this.connNet(r.to, r.dst), pa = this.connNet(r.from, r.src);
      this.short.push({ a: r.from, ai, b: r.to, bi, pa, pb, t: Date.now() });
      added = true;
      this.log(this.devs[r.from], `%DMVPN-5-NHRP_NHP_UP: ${ai}: Next Hop Peer : (Tunnel: ${BI.ip} NBMA: ${this.nbmaIp(r.to, BI)} ) for (Tunnel: ${AI.ip} NBMA: ${this.nbmaIp(r.from, AI)}) is UP`);
    }
    if (added) this.compute();
  }
  nbmaIp(d, I) { const s = I.tun.src; if (!s) return null; const sI = /^\d/.test(s) ? Object.values(this.P[d].ifs).find((x) => x.ip === s) : this.P[d].ifs[s]; return sI ? sI.ip : null; }
  connNet(dev, ip) { const d = this.devs[dev]; if (d.kind !== 'router') return null; for (const I of Object.values(this.P[dev].ifs)) if (I.ip && netOf(I.ip, I.len) === netOf(ip, I.len) && !/^Tunnel/.test(I.name)) return { net: netOf(I.ip, I.len), len: I.len }; return null; }

  // ---------- IP SLA and tracking ----------
  routeSince(k) { return (this.rtSince && this.rtSince[k]) || Date.now() - 1000; }
  trackUp(n, id) { return !!(this.track[n] && this.track[n][id]); }
  evalTracks() {
    let changed = false;
    for (const n of this.routers()) {
      const P = this.P[n];
      const st = (this.slaStats[n] ||= {});
      for (const [id, s] of Object.entries(P.sla)) {
        const x = (st[id] ||= { ok: 0, fail: 0 });
        x.running = !!(s.sched && s.sched.start === 'now' && s.type);
        if (!x.running) { x.rc = null; continue; }
        const src = s.srcIf ? (P.ifs[s.srcIf] || {}).ip : s.srcIp || (this.egress(n, s.target, '') || {}).srcIp;
        const r = src ? this.pingOnce(n, s.target, src, '', false) : { ok: false };
        if (r.ok) { x.ok++; x.rc = 'OK'; x.rtt = 1 + (ip2n(s.target) % 3); } else { x.fail++; x.rc = s.type === 'icmp-echo' ? 'Timeout' : 'No connection'; x.rtt = null; }
        x.started ||= Date.now();
      }
      const tr = (this.track[n] ||= {});
      for (const [id, t] of Object.entries(P.tracks)) {
        let up = false;
        if (t.kind === 'sla') { const x = st[t.sla]; up = !!(x && x.running && x.rc === 'OK'); }
        else up = this.ifUp(n, t.ifn);
        if (tr[id] !== up) { if (id in tr) changed = true; else if (up) changed = true; tr[id] = up; }
      }
      for (const id of Object.keys(tr)) if (!P.tracks[id]) { delete tr[id]; changed = true; }
    }
    return changed;
  }

  // ---------- log messages for what changed ----------
  diffLogs() {
    const now = Date.now(), cur = {};
    const put = (k, v) => { cur[k] = v; if (!(k in this.since) || (this.prev && this.prev[k] !== v)) this.since[k] = now; };
    for (const n of this.routers()) for (const [ifn, s] of Object.entries(this.ifst[n])) put(`if|${n}|${ifn}`, (s.admin === false ? 'admin' : '') + (s.proto ? 'up' : 'down'));
    for (const n of this.routers()) for (const E of this.eig[n] || []) for (const nb of E.nbrs) put(`eigrp|${n}|${E.inst.asn}|${nb.ip}|${nb.ifn}`, 'up');
    for (const n of this.routers()) for (const R of this.osp[n] || []) for (const nb of R.nbrs) put(`ospf|${n}|${R.o.v3 ? 'v3:' : ''}${R.o.pid}|${nb.rid}|${nb.ifn}`, nb.state);
    for (const n of this.routers()) if (this.bgp[n]) for (const p of Object.values(this.bgp[n].peers)) put(`bgp|${n}|${p.ip}`, p.state === 'Established' ? 'up' : 'down');
    for (const k of this.pfxct) put('maxpfx|' + k, 'over');
    for (const n of this.routers()) for (const [ifn, t] of Object.entries((this.nhrp && this.nhrp[n]) || {})) {
      for (const h of t.nhs) put(`nhs|${n}|${ifn}|${h.ip}`, h.up ? 'up' : 'down');
      for (const p of t.peers) if (p.type === 'D' && !p.shortcut) put(`nhc|${n}|${ifn}|${p.tun}`, 'up');
    }
    for (const n of this.routers()) for (const [id, up] of Object.entries(this.track[n] || {})) put(`track|${n}|${id}`, up ? 'up' : 'down');
    for (const k of this.errdis) put('errdis|' + k, 'err');
    for (const [n, ifs] of Object.entries(this.fhrp || {})) for (const [ifn, gs] of Object.entries(ifs)) for (const [g, r] of Object.entries(gs)) put(`fhrp|${n}|${ifn}|${g}`, r.state);
    for (const [n, vl] of Object.entries(this.stp || {})) for (const [v, S] of Object.entries(vl)) for (const [pn, p] of Object.entries(S.ports)) if (p.inc) put(`rg|${n}|${pn}|${v}`, 'inc');
    v6LogKeys(this, put);
    if (this.prev && !this.quiet) {
      const keys = new Set([...Object.keys(this.prev), ...Object.keys(cur)]);
      for (const k of keys) { const a = this.prev[k], b = cur[k]; if (a === b) continue; this.emit(k, a, b); }
    }
    for (const k of Object.keys(this.since)) if (!(k in cur)) delete this.since[k];
    this.prev = cur;
  }
  emit(k, a, b) {
    const p = k.split('|'), dev = this.devs[p[1]];
    if (!dev) return;
    const L = (m) => this.log(dev, m);
    if (v6Emit(this, k, a, b, L)) return;
    if (p[0] === 'if') {
      const ifn = p[2];
      if (b === undefined) return;
      const vir = /^(Loopback|Tunnel)/.test(ifn);
      if (b === 'admindown') { L(`%LINK-5-CHANGED: Interface ${ifn}, changed state to administratively down`); if (a === 'up') L(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${ifn}, changed state to down`); }
      else if (b === 'up') { if (!vir || /^Tunnel/.test(ifn)) L(`%LINK-3-UPDOWN: Interface ${ifn}, changed state to up`); L(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${ifn}, changed state to up`); }
      else if (b === 'down' && a === 'up') { if (!vir) L(`%LINK-3-UPDOWN: Interface ${ifn}, changed state to down`); L(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${ifn}, changed state to down`); }
      else if (b === 'down' && a === 'admindown' && !vir) L(`%LINK-3-UPDOWN: Interface ${ifn}, changed state to down`);
    } else if (p[0] === 'eigrp') {
      const ifDown = !this.ifUp(p[1], p[4]);
      L(`%DUAL-5-NBRCHANGE: EIGRP-IPv4 ${p[2]}: Neighbor ${p[3]} (${p[4]}) is ${b ? 'up: new adjacency' : ifDown ? 'down: interface down' : 'down: Interface PEER-TERMINATION received'}`);
    } else if (p[0] === 'maxpfx') {
      const n = this.P[p[1]].bgp && this.P[p[1]].bgp.nbrs[p[2]];
      if (b) L(`%BGP-3-MAXPFXEXCEED: Number of prefixes received from ${p[2]} (afi 0): ${n && n.maxpfx ? n.maxpfx + 1 : '?'} exceeds limit ${n ? n.maxpfx : '?'}`);
    } else if (p[0] === 'ospf') {
      const v3 = p[2].startsWith('v3:');
      if (v3) { if (b === 'FULL') L(`%OSPFv3-5-ADJCHG: Process ${p[2].slice(3)}, IPv4, Nbr ${p[3]} on ${p[4]} from LOADING to FULL, Loading Done`); else if (a === 'FULL') L(`%OSPFv3-5-ADJCHG: Process ${p[2].slice(3)}, IPv4, Nbr ${p[3]} on ${p[4]} from FULL to DOWN, Neighbor Down: Dead timer expired`); return; }
      if (b === 'FULL') L(`%OSPF-5-ADJCHG: Process ${p[2]}, Nbr ${p[3]} on ${p[4]} from LOADING to FULL, Loading Done`);
      else if (a === 'FULL' && !b) L(`%OSPF-5-ADJCHG: Process ${p[2]}, Nbr ${p[3]} on ${p[4]} from FULL to DOWN, Neighbor Down: ${this.ifUp(p[1], p[4]) ? 'Dead timer expired' : 'Interface down or detached'}`);
    } else if (p[0] === 'bgp') {
      if (b === 'up') L(`%BGP-5-ADJCHANGE: neighbor ${p[2]} Up `);
      else if (a === 'up') L(`%BGP-5-ADJCHANGE: neighbor ${p[2]} Down ${b ? 'Peer closed the session' : 'Neighbor deleted'}`);
    } else if (p[0] === 'nhs') {
      const t = this.nhrp[p[1]] && this.nhrp[p[1]][p[2]];
      const h = t && t.nhs.find((x) => x.ip === p[3]);
      if (b === 'up') { if (t && t.I.tun.prot) L(`%CRYPTO-5-SESSION_STATUS: Crypto tunnel is UP  .  Peer ${h.nbma}:500       Id: ${h.nbma}`); L(`%DMVPN-5-NHRP_NHS_UP: ${p[2]}: Next Hop Server : (Tunnel: ${p[3]} NBMA: ${h ? h.nbma : '?'} ) for (Tunnel: ${t ? t.I.ip : '?'} NBMA: ${h ? h.myNbma : '?'}) is UP`); }
      else if (a === 'up') L(`%DMVPN-5-NHRP_NHS_DOWN: ${p[2]}: Next Hop Server : (Tunnel: ${p[3]} NBMA: ${h ? h.nbma : '?'} ) is DOWN, Reason: External(NHRP: no error)`);
    } else if (p[0] === 'nhc') {
      if (b === 'up') L(`%DMVPN-5-NHRP_NHC_UP: ${p[2]}: Next Hop Client : (Tunnel: ${p[3]} ) is UP`);
      else L(`%DMVPN-5-NHRP_NHC_DOWN: ${p[2]}: Next Hop Client : (Tunnel: ${p[3]} ) is DOWN, Reason: Registration timer expired`);
    } else if (p[0] === 'errdis') {
      if (b === 'err') { L(`%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port ${p[2]} with BPDU Guard enabled. Disabling port.`); L(`%PM-4-ERR_DISABLE: bpduguard error detected on ${shortIf(p[2])}, putting ${shortIf(p[2])} in err-disable state`); }
    } else if (p[0] === 'rg') {
      const vl = 'VLAN' + String(p[4]).padStart(4, '0');
      if (b) L(`%SPANTREE-2-ROOTGUARD_BLOCK: Root guard blocking port ${p[2]} on ${vl}.`); else L(`%SPANTREE-2-ROOTGUARD_UNBLOCK: Root guard unblocking port ${p[2]} on ${vl}.`);
    } else if (p[0] === 'fhrp') {
      const isH = p[3].startsWith('hsrp'), grp = p[3].replace(/^\D+/, ''), ifs = isH ? p[2] : shortIf(p[2]);
      const from = a || (isH ? 'Init' : 'Init'), to = b || 'Init';
      if (isH) {
        if ((from === 'Init' || from === 'Listen') && to === 'Active') { L(`%HSRP-5-STATECHANGE: ${ifs} Grp ${grp} state Speak -> Standby`); L(`%HSRP-5-STATECHANGE: ${ifs} Grp ${grp} state Standby -> Active`); }
        else if (from === 'Init' && to === 'Standby') L(`%HSRP-5-STATECHANGE: ${ifs} Grp ${grp} state Speak -> Standby`);
        else if (to !== 'Listen' || from !== 'Init') L(`%HSRP-5-STATECHANGE: ${ifs} Grp ${grp} state ${from} -> ${to}`);
      } else L(`%VRRP-6-STATECHANGE: ${ifs} Grp ${grp} state ${from} -> ${to}`);
    } else if (p[0] === 'track') {
      const t = this.P[p[1]].tracks[p[2]];
      const what = t ? (t.kind === 'sla' ? `ip sla ${t.sla} ${t.what}` : `interface ${shortIf(t.ifn)} ${t.what}`) : '';
      if (a !== undefined && b !== undefined) L(`%TRACK-6-STATE: ${p[2]} ${what} ${a === 'up' ? 'Up' : 'Down'} -> ${b === 'up' ? 'Up' : 'Down'}`);
    }
  }

  // ---------- BGP sessions and policy snapshots ----------
  bgpSessions(res) {
    for (const [d, R] of Object.entries(res)) for (const p of Object.values(R.peers)) {
      const k = d + '|' + p.ip;
      if (p.state === 'Established') { if (!this.snaps[k]) this.snaps[k] = { in: this.snapNow(d, p.ip), out: this.snapNow(d, p.ip), t: Date.now() }; p.up = this.snaps[k].t; }
      else delete this.snaps[k];
    }
  }
  snapNow(d, ip) { const P = this.P[d]; const n = (P.bgp && P.bgp.nbrs[ip]) || {}; return { rmaps: P.rmaps, plists: P.plists, acls: P.acls, clists: P.clists, nbr: { rmIn: n.rmIn, rmOut: n.rmOut, plIn: n.plIn, plOut: n.plOut, weight: n.weight || 0 } }; }
  bgpSnap(d, ip, dir) { const s = this.snaps[d + '|' + ip]; return s ? s[dir] : this.snapNow(d, ip); }
  clearBgp(dev, v) {
    const d = dev.name, all = v[3] === '*';
    const soft = v.includes('soft'), dirIn = v.includes('in'), dirOut = v.includes('out');
    const R = this.bgp[d];
    if (!R) return ['% BGP not active'];
    const peers = Object.values(R.peers).filter((p) => all || p.ip === v[3]);
    if (!all && !peers.length) return ['% No such neighbor'];
    for (const p of peers) {
      const k = d + '|' + p.ip;
      if (!soft) this.pfxct.delete(k);
      if (!this.snaps[k]) continue;
      if (soft) {
        if (dirIn || !dirOut) this.snaps[k].in = this.snapNow(d, p.ip);
        if (dirOut || !dirIn) this.snaps[k].out = this.snapNow(d, p.ip);
        // the peer applies its own snapshot to what we now send; our refresh asks it to resend
      } else {
        delete this.snaps[k];
        const pk = p.peerDev ? p.peerDev + '|' + p.src : null;
        if (pk) delete this.snaps[pk];
        this.log(dev, `%BGP-5-ADJCHANGE: neighbor ${p.ip} Down User reset`);
        this.log(dev, `%BGP_SESSION-5-ADJCHANGE: neighbor ${p.ip} IPv4 Unicast topology base removed from session  User reset`);
      }
    }
    const wasQuiet = this.quiet; this.quiet = true; this.prev = null;
    this.compute(); this.quiet = wasQuiet;
    if (!soft) for (const p of peers) if (this.bgp[d].peers[p.ip] && this.bgp[d].peers[p.ip].state === 'Established') this.log(dev, `%BGP-5-ADJCHANGE: neighbor ${p.ip} Up `);
    for (const f of this.listeners) f('change', d);
    return [];
  }
  clearOspf(dev) {
    this.log(dev, '%OSPF-5-ADJCHG: Process 1, all neighbors reset');
    this.compute();
    return ['Reset ALL OSPF processes? [no]: yes'];
  }
  clearNhrp(dev) { this.short = this.short.filter((s) => s.a !== dev.name && s.b !== dev.name); this.compute(); for (const f of this.listeners) f('change', dev.name); return []; }

  // ---------- DHCP (a PC asking through a relay) ----------
  dhcp(pcName) {
    const pc = this.devs[pcName];
    const s = this.segOf(pcName, 'eth0'); if (!s) return null;
    for (const m of this.segMembers[s] || []) {
      if (this.devs[m.dev].kind !== 'router' || !this.ifUp(m.dev, m.ifn)) continue;
      const I = this.P[m.dev].ifs[m.ifn];
      if (!I.ip) continue;
      // a pool on the router itself
      let lease = this.allocate(m.dev, I.ip, pc);
      if (lease) return lease;
      for (const h of I.helpers) {
        const own = this.owner(h, '');
        if (!own || this.devs[own.dev].kind !== 'router') continue;
        if (!this.reach(m.dev, h, I.ip, I.vrf)) continue;
        lease = this.allocate(own.dev, I.ip, pc);
        if (lease) { lease.relay = I.ip; return lease; }
      }
    }
    return null;
  }
  allocate(srv, giaddr, pc) {
    const P = this.P[srv], d = this.devs[srv];
    const pool = P.pools.find((p) => p.net && netOf(giaddr, p.len) === p.net);
    if (!pool) return null;
    const used = new Set(d.bindings.map((b) => b.ip));
    const existing = d.bindings.find((b) => b.mac === pc.pc.mac);
    const ex = (ip) => P.excl.some(([a, b]) => ip2n(ip) >= ip2n(a) && ip2n(ip) <= ip2n(b));
    let ip = existing ? existing.ip : null;
    if (!ip) {
      const base = ip2n(pool.net), size = 2 ** (32 - pool.len);
      for (let i = 1; i < size - 1; i++) { const c = n2ip(base + i); if (!used.has(c) && !ex(c) && !this.owner(c, '')) { ip = c; break; } }
    }
    if (!ip) return null;
    if (!existing) d.bindings.push({ ip, mac: pc.pc.mac, t: Date.now(), pool: pool.name });
    return { ip, len: pool.len, gw: pool.gw, dns: pool.dns ? pool.dns[0] : null, server: srv, pool: pool.name };
  }

  // ---------- console commands that need the whole network ----------
  show(dev, v, S) { return showCmd(this, dev, v, S); }
  pingCmd(dev, v) {
    let i = 1, vrf = '';
    if (v[1] === 'vrf') { vrf = v[2]; i = 3; if (!this.P[dev.name].vrfs.has(vrf)) return [`% VRF ${vrf} does not have a usable source address`]; }
    const dst = v[i]; let src = null, count = 5, size = 100;
    for (let j = i + 1; j < v.length; j++) {
      if (v[j] === 'source') { const s = v[++j]; const I = this.P[dev.name].ifs[s]; src = I ? I.ip : s; if (!src) return [`% Invalid source interface - IP not enabled or interface is down`]; }
      else if (v[j] === 'repeat') count = +v[++j];
      else if (v[j] === 'size') size = +v[++j];
    }
    if (!src) { const e = this.egress(dev.name, dst, vrf); src = e ? e.srcIp : null; }
    const out = ['Type escape sequence to abort.', `Sending ${count}, ${size}-byte ICMP Echos to ${dst}, timeout is 2 seconds:`];
    if (src && v.includes('source')) out.push(`Packet sent with a source address of ${src} `);
    let marks = '', ok = 0;
    for (let k = 0; k < Math.min(count, 100); k++) {
      if (!src) { marks += '.'; continue; }
      const r = this.pingOnce(dev.name, dst, src, vrf, true, { size });
      if (r.ok) ok++;
      marks += r.code;
    }
    out.push({ marks });
    const pct = Math.round((100 * ok) / count);
    const av = 1 + (ip2n(dst) % 3);
    out.push(`Success rate is ${pct} percent (${ok}/${count})${ok ? `, round-trip min/avg/max = 1/${av}/${av + 1 + (ip2n(dst) % 2)} ms` : ''}`);
    this.compute(); for (const f of this.listeners) f('change', dev.name);
    return out;
  }
  traceCmd(dev, v) {
    let i = 1, vrf = '';
    if (v[1] === 'vrf') { vrf = v[2]; i = 3; }
    const dst = v[i]; let src = null;
    const si = v.indexOf('source'); if (si > 0) { const s = v[si + 1]; const I = this.P[dev.name].ifs[s]; src = I ? I.ip : s; }
    if (!src) { const e = this.egress(dev.name, dst, vrf); src = e ? e.srcIp : '0.0.0.0'; }
    const out = ['Type escape sequence to abort.', `Tracing the route to ${dst}`, 'VRF info: (vrf in name/id, vrf out name/id)'];
    const r = this.pingOnce(dev.name, dst, src, vrf, true);
    const f = r.f;
    const ms = (k) => `${1 + ((k * 7 + ip2n(dst)) % 4)} msec`;
    let n = 0;
    f.hops.forEach((h, i) => { n++; const ip = f.ok && i === f.hops.length - 1 ? dst : h.ip; out.push(`  ${n} ${ip} ${ms(n)} ${ms(n + 1)} ${ms(n + 2)}`); });
    if (!f.ok) for (let k = 0; k < 3; k++) { n++; out.push(`  ${n}  *  *  * `); }
    this.compute(); for (const fn of this.listeners) fn('change', dev.name);
    return out;
  }
}
