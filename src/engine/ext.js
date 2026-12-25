// More engine features: MST, AAA with TACACS+/RADIUS servers, syslog and SNMP delivery to a server,
// RSPAN, and MQC QoS (marking, LLQ/CBWFQ, shaping) with per-class counters.
import { carries } from './l2.js';
import { vlanList, aclPermits } from './parse.js';
import { shortIf, sortIfs, canonIf, type9 } from './util.js';

const MAC = (i) => `5254.00${(0x12 + i).toString(16).padStart(2, '0')}.${(0x3a00 + i * 0x101).toString(16).padStart(4, '0')}`;
export const DSCP = { default: 0, cs1: 8, af11: 10, af12: 12, af13: 14, cs2: 16, af21: 18, af22: 20, af23: 22, cs3: 24, af31: 26, af32: 28, af33: 30, cs4: 32, af41: 34, af42: 36, af43: 38, cs5: 40, ef: 46, cs6: 48, cs7: 56 };
const dscpNum = (x) => (/^\d+$/.test(x) ? +x : DSCP[x] ?? -1);
const SEVN = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];

// ---------------------------------------------------------------- configuration
export function parseExt(dev, P, c) {
  // MST region, priorities, loop guard, BPDU filter
  const M = P.stp.mst = { name: '', rev: 0, map: new Map(), prio: {} };
  const mc = c.find('spanning-tree mst configuration');
  if (mc) for (const k of mc.kids) { const w = k.line.split(' '); if (w[0] === 'name') M.name = w.slice(1).join(' '); else if (w[0] === 'revision') M.rev = +w[1]; else if (w[0] === 'instance') for (const v of vlanList(w[3]) || []) M.map.set(v, +w[1]); }
  P.stp.loopDefault = c.has('spanning-tree loopguard default');
  P.stp.filterDefault = c.has('spanning-tree portfast bpdufilter default') || c.has('spanning-tree portfast edge bpdufilter default');
  for (const k of c.kids) { const w = k.line.split(' '); if (w[0] === 'spanning-tree' && w[1] === 'mst' && /^\d/.test(w[2]) && w[3] === 'priority') for (const i of vlanList(w[2]) || []) M.prio[i] = +w[4]; }
  // AAA servers, groups, method lists, lines
  const A = P.aaa = { newModel: c.has('aaa new-model'), tac: {}, rad: {}, groups: {}, lists: {}, src: {}, vty: { login: null, list: null, transport: null, acl: null, logOk: false, logFail: false } };
  for (const k of c.kids) {
    const l = k.line, w = l.split(' ');
    if (w[0] === 'tacacs' && w[1] === 'server') { const s = A.tac[w[2]] = { name: w[2], ip: null, key: null, port: 49 }; for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'address') s.ip = q[2]; else if (q[0] === 'key') s.key = q[q.length - 1]; else if (q[0] === 'port') s.port = +q[1]; } }
    else if (w[0] === 'radius' && w[1] === 'server') { const s = A.rad[w[2]] = { name: w[2], ip: null, key: null, auth: 1645, acct: 1646 }; for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'address') { s.ip = q[2]; if (q.includes('auth-port')) s.auth = +q[q.indexOf('auth-port') + 1]; if (q.includes('acct-port')) s.acct = +q[q.indexOf('acct-port') + 1]; } else if (q[0] === 'key') s.key = q[q.length - 1]; } }
    else if (w[0] === 'aaa' && w[1] === 'group' && w[2] === 'server') A.groups[w[4]] = { type: w[3], servers: k.kids.filter((x) => x.line.startsWith('server name ')).map((x) => x.line.split(' ')[2]) };
    else if (w[0] === 'aaa' && w[1] === 'authentication' && w[2] === 'login') A.lists[w[3]] = w.slice(4);
    else if (w[0] === 'ip' && (w[1] === 'tacacs' || w[1] === 'radius') && w[2] === 'source-interface') A.src[w[1]] = canonIf(w[3]) || w[3];
    else if (/^line vty 0/.test(l)) for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'login' && q[1] === 'authentication') A.vty.list = q[2]; else if (q[0] === 'login') A.vty.login = q[1] || 'line'; else if (q[0] === 'transport' && q[1] === 'input') A.vty.transport = q.slice(2); else if (q[0] === 'access-class' && q[2] === 'in') A.vty.acl = q[1]; else if (q[0] === 'password') A.vty.pw = q[q.length - 1]; }
    else if (l === 'login on-success log') A.vty.logOk = true;
    else if (l === 'login on-failure log') A.vty.logFail = true;
    else if (w[0] === 'username') { (A.users ||= {})[w[1]] = { hash: w.includes('secret') ? w[w.length - 1] : null, pw: w.includes('secret') ? null : w[w.length - 1], priv: w.includes('privilege') ? +w[w.indexOf('privilege') + 1] : 1 }; }
  }
  // syslog and SNMP
  const trap = c.get('logging trap');
  P.log = { hosts: c.getAll('logging host').map((x) => x.split(' ')[2]), trap: trap ? SEVN.indexOf(trap.split(' ')[2]) : 6, src: (c.get('logging source-interface') || '').split(' ')[2] || null };
  const S = P.snmp = { hosts: [], traps: null, src: (c.get('snmp-server trap-source') || '').split(' ')[2] || null };
  for (const l of c.getAll('snmp-server host')) { const w = l.split(' '); S.hosts.push({ ip: w[2], ver: w[3] === 'version' ? w[4] : '1', comm: w[w.length - 1] }); }
  for (const l of c.getAll('snmp-server enable traps')) { const w = l.split(' ').slice(3); if (!w.length) S.traps = 'all'; else if (S.traps !== 'all') { S.traps = S.traps || new Set(); if (w[0] === 'snmp' && w.length === 1) ['linkdown', 'linkup', 'authentication', 'coldstart', 'warmstart'].forEach((x) => S.traps.add(x)); w.forEach((x) => S.traps.add(x)); } }
  // RSPAN VLANs and remote sessions
  P.rspan = new Set();
  for (const k of c.kids) if (/^vlan \d+$/.test(k.line) && k.has('remote-span')) P.rspan.add(+k.line.split(' ')[1]);
  for (const l of c.getAll('monitor session')) {
    const w = l.split(' '), m = (P.span[w[2]] ||= { src: [], dst: null, dir: 'both' });
    if (w[4] === 'remote') { if (w[3] === 'source') m.srcRemote = +w[6]; else m.dstRemote = +w[6]; }
  }
  // QoS: class-maps and policy-maps in full, service policies per direction
  for (const [name, cm] of Object.entries(P.cmaps)) cm.name = name;
  for (const k of c.kids) {
    if (!k.line.startsWith('policy-map ')) continue;
    const name = k.line.split(' ')[1];
    P.pmaps[name] = k.kids.filter((x) => x.line.startsWith('class ')).map((x) => {
      const e = { cls: x.line.slice(6), police: x.get('police'), drop: x.has('drop') };
      for (const kk of x.kids) {
        const q = kk.line.split(' ');
        if (q[0] === 'set' && q[1] === 'dscp') e.set = dscpNum(q[2]);
        else if (q[0] === 'priority') e.prio = q[1] === 'percent' ? { pct: +q[2] } : q[1] ? { kbps: +q[q.length - 1] } : {};
        else if (q[0] === 'bandwidth') e.bw = q[1] === 'remaining' ? { rem: +q[3] } : q[1] === 'percent' ? { pct: +q[2] } : { kbps: +q[1] };
        else if (q[0] === 'fair-queue') e.fq = true;
        else if (q[0] === 'shape' && q[1] === 'average') e.shape = q[2] === 'percent' ? { pct: +q[3] } : { bps: +q[2] };
        else if (q[0] === 'service-policy') e.child = q[1];
        else if (q[0] === 'random-detect') e.wred = q[1] || 'precedence-based';
      }
      return e;
    });
  }
  for (const I of Object.values(P.ifs)) {
    const s = c.find('interface ' + I.name);
    I.svcIn = I.svcOut = null; I.loopguard = false; I.bpdufilter = false;
    if (!s) continue;
    for (const l of s.kids.map((x) => x.line)) {
      const w = l.split(' ');
      if (w[0] === 'service-policy') { if (w[1] === 'input') I.svcIn = w[2]; else I.svcOut = w[2]; }
      else if (l === 'spanning-tree guard loop') I.loopguard = true;
      else if (l === 'spanning-tree bpdufilter enable') I.bpdufilter = true;
    }
  }
}

// ---------------------------------------------------------------- spanning tree solver (shared by CIST and MSTIs)
const lt = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return true; if (a[i] > b[i]) return false; } return false; };
// bridges: {dev: {prio, mac, ports: {name: {num, prio, cost, peers: [{dev, port}]}}}}; returns {dev: {root, cost, rootPort, roles}}
export function solve(bridges) {
  const out = {}, left = new Set(Object.keys(bridges));
  while (left.size) {
    const list = [...left].map((d) => bridges[d]);
    const root = list.reduce((m, B) => (lt([B.prio, B.mac], [m.prio, m.mac]) ? B : m));
    for (const B of list) { B.rc = B === root ? 0 : Infinity; B.rp = null; }
    for (let it = 0; it < 30; it++) {
      let ch = false;
      for (const B of list) {
        if (B === root) continue;
        let best = null;
        for (const p of Object.values(B.ports)) for (const q of p.peers) {
          const N = bridges[q.dev]; if (!N || !left.has(q.dev) || N.rc === Infinity) continue;
          const np = N.ports[q.port]; if (!np) continue;
          const vec = [N.rc + p.cost, N.prio, N.mac, np.prio, np.num, p.prio, p.num];
          if (!best || lt(vec, best.vec)) best = { vec, port: p.name };
        }
        const rc = best ? best.vec[0] : Infinity;
        if (rc !== B.rc || (best && best.port) !== B.rp) { B.rc = rc; B.rp = best ? best.port : null; ch = true; }
      }
      if (!ch) break;
    }
    const comp = list.filter((B) => B === root || B.rc !== Infinity);
    for (const B of comp) {
      const roles = {};
      for (const p of Object.values(B.ports)) {
        if (p.name === B.rp) { roles[p.name] = 'Root'; continue; }
        let desg = true;
        for (const q of p.peers) { const N = bridges[q.dev], np = N && N.ports[q.port]; if (!np || !comp.includes(N)) continue; if (lt([N.rc, N.prio, N.mac, np.prio, np.num], [B.rc, B.prio, B.mac, p.prio, p.num])) desg = false; }
        roles[p.name] = desg ? 'Desg' : 'Altn';
      }
      out[B.dev] = { root, cost: B.rc, rootPort: B.rp, roles };
      left.delete(B.dev);
    }
  }
  return out;
}
// the logical STP ports of a switch (bundles collapse into their port-channel), with the switch at the far end
function stpPorts(net, d, longCost) {
  const P = net.P[d], ports = {};
  for (const [ifn, st] of Object.entries(net.l2.port[d] || {})) {
    if (!carries(net, d, st)) continue;
    const name = st.bundled ? 'Port-channel' + st.chan : ifn;
    const n = st.bundled ? net.l2.chans[d + '|' + st.chan].bundled.length : 1;
    const p = ports[name] ||= { name, num: st.bundled ? 64 + st.chan : net.devs[d].ports.indexOf(ifn) + 1, prio: 128, cost: longCost ? Math.round(20000 / n) : (n > 1 ? 3 : 4), peers: [], edge: !!(P.ifs[ifn].portfast || (P.stp.pfDefault && st.op === 'access')), op: st.op };
    const pe = net.peerOf(d, ifn);
    if (pe && net.P[pe.dev] && net.P[pe.dev].l2 && net.P[pe.dev].ifs[pe.ifn] && net.P[pe.dev].ifs[pe.ifn].l2) { const pst = net.l2.port[pe.dev][pe.ifn]; if (pst && pst.up) { const q = { dev: pe.dev, port: pst.bundled ? 'Port-channel' + pst.chan : pe.ifn }; if (!p.peers.some((x) => x.dev === q.dev && x.port === q.port)) p.peers.push(q); } }
  }
  return ports;
}
const regionSig = (M) => `${M.name}|${M.rev}|${[...M.map.entries()].sort((a, b) => a[0] - b[0]).map((e) => e.join(':')).join(',')}`;
const mstInstances = (M) => [0, ...[...new Set(M.map.values())].sort((a, b) => a - b)];
// MST: the CIST spans every switch; each MSTI runs inside one region, and boundary ports follow their CIST role
export function computeMst(net) {
  net.mst = {};
  const l2 = net.routers().filter((d) => net.P[d].l2);
  const mst = l2.filter((d) => net.P[d].stp.mode === 'mst');
  if (!mst.length) return;
  const idx = Object.fromEntries(net.order.map((n, i) => [n, i]));
  const ports = Object.fromEntries(l2.map((d) => [d, stpPorts(net, d, true)]));
  const isM = (d) => mst.includes(d);
  const mk = (devs, prioOf, filter) => Object.fromEntries(devs.map((d) => {
    const ps = {};
    for (const [nm, p] of Object.entries(ports[d])) ps[nm] = { ...p, peers: p.peers.filter((q) => devs.includes(q.dev) && (!filter || filter(d, q))) };
    return [d, { dev: d, prio: prioOf(d), mac: MAC(idx[d]), ports: ps }];
  }));
  const cist = solve(mk(l2, (d) => (isM(d) ? (net.P[d].stp.mst.prio[0] ?? 32768) : (net.P[d].stp.prio[1] ?? 32768) + 1)));
  const sig = Object.fromEntries(mst.map((d) => [d, regionSig(net.P[d].stp.mst)]));
  const same = (a, b) => isM(a) && isM(b) && sig[a] === sig[b];
  const state = (role) => (role === 'Altn' ? 'BLK' : 'FWD');
  for (const d of mst) {
    const M = net.P[d].stp.mst, R = net.mst[d] = { name: M.name, rev: M.rev, insts: {} };
    for (const i of mstInstances(M)) {
      let sol = cist[d];
      if (i !== 0) {
        const region = mst.filter((x) => sig[x] === sig[d]);
        sol = solve(mk(region, (x) => net.P[x].stp.mst.prio[i] ?? 32768, (a, q) => same(a, q.dev)))[d];
      }
      const bp = {};
      for (const [nm, p] of Object.entries(ports[d])) {
        const bound = p.peers.some((q) => !same(d, q.dev));
        let role = bound || i === 0 ? cist[d].roles[nm] : sol.roles[nm];
        if (bound && i !== 0 && role === 'Root') role = 'Mstr';
        const pvst = p.peers.some((q) => !isM(q.dev));
        bp[nm] = { role, state: state(role), cost: p.cost, prio: 128, num: p.num, type: (p.edge && !p.peers.length ? 'Edge ' : '') + 'P2p' + (bound ? (pvst ? ' Bound(PVST)' : ' Bound(RSTP)') : ''), bound };
      }
      const root = sol.root;
      R.insts[i] = { root: { prio: root.prio + i, mac: root.mac, dev: root.dev }, me: { prio: (i === 0 ? (M.prio[0] ?? 32768) : (M.prio[i] ?? 32768)) + i, mac: MAC(idx[d]) }, isRoot: root.dev === d, cost: sol.cost, rootPort: sol.rootPort, ports: bp, vlans: [] };
    }
    const S = net.stp[d] = {};
    for (const v of net.P[d].vlans.keys()) { const i = M.map.get(v) || 0; R.insts[i].vlans.push(v); S[v] = { ...R.insts[i], mode: 'mst' }; }
  }
}
const vlist = (vs) => { const s = vs.slice().sort((a, b) => a - b), out = []; for (let i = 0; i < s.length;) { let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++; out.push(j > i ? `${s[i]}-${s[j]}` : `${s[i]}`); i = j + 1; } return out.join(','); };
const unmapped = (M) => { const used = new Set(M.map.keys()), out = []; let a = null; for (let v = 1; v <= 4095; v++) { const free = v <= 4094 && !used.has(v); if (free && a == null) a = v; if (!free && a != null) { out.push(a === v - 1 ? `${a}` : `${a}-${v - 1}`); a = null; } } return out.join(','); };
function mstShow(net, n, which) {
  const R = net.mst[n], M = net.P[n].stp.mst, out = [];
  for (const i of mstInstances(M)) {
    if (which != null && i !== which) continue;
    const S = R.insts[i], nm = 'MST' + String(i).padStart(i ? 2 : 1, '0');
    out.push(`##### ${nm.padEnd(8)}vlans mapped:   ${i === 0 ? unmapped(M) : vlist([...M.map.entries()].filter((e) => e[1] === i).map((e) => e[0]))}`);
    out.push(`Bridge        address ${S.me.mac}  priority      ${S.me.prio} (${S.me.prio - i} sysid ${i})`);
    if (S.isRoot) out.push(`Root          this switch for ${i === 0 ? 'the CIST' : nm.replace('MST', 'MST')}`);
    else out.push(`Root          address ${S.root.mac}  priority      ${S.root.prio} (${S.root.prio - i} sysid ${i})`, `              port    ${shortIf(S.rootPort).padEnd(17)}${i === 0 ? 'path cost     ' : 'cost          '}${S.cost}     rem hops ${20 - Math.max(1, Math.round(S.cost / 20000))}`);
    if (i === 0) out.push('Operational   hello time 2 , forward delay 15, max age 20, txholdcount 6', 'Configured    hello time 2 , forward delay 15, max age 20, max hops    20');
    out.push('', 'Interface        Role Sts Cost      Prio.Nbr Type', '---------------- ---- --- --------- -------- --------------------------------');
    for (const [pn, p] of Object.entries(S.ports).sort((a, b) => sortIfs(a[0], b[0]))) out.push(shortIf(pn).padEnd(17) + p.role.padEnd(5) + p.state.padEnd(4) + String(p.cost).padEnd(10) + `${p.prio}.${p.num}`.padEnd(9) + p.type);
    out.push('');
  }
  return out;
}
export function mstConfigShow(M, pending) {
  const insts = mstInstances(M);
  const out = [pending ? 'Pending MST configuration' : '', `Name      [${M.name}]`, `Revision  ${M.rev}     Instances configured ${insts.length}`, '', 'Instance  Vlans mapped', '--------  ---------------------------------------------------------------------'];
  for (const i of insts) out.push(String(i).padEnd(10) + (i === 0 ? unmapped(M) : vlist([...M.map.entries()].filter((e) => e[1] === i).map((e) => e[0]))));
  out.push('-------------------------------------------------------------------------------');
  return out.filter((l, k) => k || l);
}

// ---------------------------------------------------------------- AAA
export const localOk = (u, pw) => !!u && pw != null && (u.hash ? u.hash === type9(pw, 'x') : u.pw === pw);
const srvOf = (net, ip) => { const o = net.owner(ip); return o && net.devs[o.dev].srv && net.devs[o.dev].srv.aaa ? net.devs[o.dev] : null; };
function srcIp(net, n, kind, ip) {
  const P = net.P[n], s = P.aaa.src[kind];
  if (s) { const I = P.ifs[s]; return I && I.ip && net.ifUp(n, s) ? I.ip : null; }
  const e = net.egress(n, ip, ''); return e ? e.srcIp : null;
}
// asks one server: 'accept' | 'reject' | 'error' (no answer, or an answer the router cannot use)
function ask(net, n, kind, s, user, pw) {
  const why = (x) => ({ r: 'error', why: x });
  if (!s.ip) return why('no address');
  const src = srcIp(net, n, kind === 'tacacs+' ? 'tacacs' : 'radius', s.ip);
  if (!src || !net.reach(n, s.ip, src, '')) return why('timeout');
  const D = srvOf(net, s.ip); if (!D) return why('timeout');
  const cfg = D.srv.aaa[kind === 'tacacs+' ? 'tacacs' : 'radius'];
  const log = (res, note) => (D.srv.authlog ||= []).push({ t: Date.now(), proto: kind === 'tacacs+' ? 'TACACS+' : 'RADIUS', client: src, user, res, note });
  if (!cfg) return why('timeout');
  if (kind === 'radius' && s.auth !== (cfg.port || 1812)) return why('timeout');
  if (!cfg.clients.includes(src)) { log('dropped', `unknown network device ${src}`); return why('timeout'); }
  if (s.key !== cfg.key) {
    if (kind === 'tacacs+') { log('dropped', 'shared secret mismatch: packet could not be decrypted'); return why('key'); }
    log('reject', 'shared secret mismatch: password could not be decoded'); return { r: 'reject' };
  }
  const u = cfg.users[user];
  const ok = !!u && u.pw === pw;
  log(ok ? 'accept' : 'reject', ok ? `privilege ${u.priv || 1}` : u ? 'wrong password' : 'unknown user');
  return { r: ok ? 'accept' : 'reject' };
}
function groupServers(A, g) {
  if (g === 'tacacs+') return { kind: 'tacacs+', list: Object.values(A.tac) };
  if (g === 'radius') return { kind: 'radius', list: Object.values(A.rad) };
  const G = A.groups[g]; if (!G) return { kind: null, list: [] };
  return { kind: G.type, list: G.servers.map((x) => (G.type === 'tacacs+' ? A.tac[x] : A.rad[x])).filter(Boolean) };
}
// runs a method list: {ok, by, steps}
export function authenticate(net, n, methods, user, pw) {
  const A = net.P[n].aaa, steps = [];
  for (let i = 0; i < methods.length; i++) {
    const m = methods[i];
    if (m === 'group') {
      const g = methods[++i], G = groupServers(A, g);
      for (const s of G.list) {
        const r = ask(net, n, G.kind, s, user, pw);
        steps.push({ m: `${G.kind} ${s.ip}`, r: r.r, why: r.why });
        if (r.r !== 'error') return { ok: r.r === 'accept', by: G.kind, steps };
      }
    } else if (m === 'local' || m === 'local-case') return { ok: localOk((A.users || {})[user], pw), by: 'local', steps };
    else if (m === 'enable') { const s = net.devs[n].cfg.get('enable secret'), p = net.devs[n].cfg.get('enable password'); return { ok: s ? s.split(' ').pop() === type9(pw, 'y') : !!p && p.split(' ').pop() === pw, by: 'enable', steps }; }
    else if (m === 'none') return { ok: true, by: 'none', steps };
  }
  return { ok: false, by: null, steps, err: true };
}
export function testAaa(net, dev, v) {
  const [, , , g, user, pw] = v;
  const A = net.P[dev.name].aaa, G = groupServers(A, g);
  if (!A.newModel) return ['AAA is not enabled'];
  if (!G.kind) return [`% server group ${g} not found`];
  const out = [`Attempting authentication test to server-group ${g} using ${G.kind}`];
  const r = authenticate(net, dev.name, ['group', g], user, pw);
  (net.aaaTests ||= []).push({ dev: dev.name, group: g, user, ok: r.ok, err: !!r.err });
  out.push(r.ok ? 'User was successfully authenticated.' : r.err ? 'No authoritative response from any server.' : 'User authentication request was rejected by server.');
  return out;
}
// an SSH login from a host: transport, access-class, method list, logging
export function sshLogin(net, from, fromIp, target, user, pw, probe) {
  const o = net.owner(target);
  const fail = (m) => ({ ok: false, msg: m });
  if (!o || net.devs[o.dev].kind !== 'router') return fail(`ssh: connect to host ${target} port 22: Connection timed out`);
  if (!net.tcpPath(from, target, fromIp, 22)) return fail(`ssh: connect to host ${target} port 22: Connection timed out`);
  const n = o.dev, D = net.devs[n], P = net.P[n], A = P.aaa;
  const keys = !!D.rsa;
  const tr = A.vty.transport;
  if (!keys || (tr && !tr.includes('ssh') && !tr.includes('all'))) return fail(`ssh: connect to host ${target} port 22: Connection refused`);
  if (!net.vtyOk(n, fromIp, target, 22)) return fail(`ssh: connect to host ${target} port 22: Connection refused`);
  if (probe) return { ok: false };
  let r;
  if (A.newModel) r = authenticate(net, n, A.lists[A.vty.list || 'default'] || ['local'], user, pw);
  else if (A.vty.login === 'local') r = { ok: localOk((A.users || {})[user], pw), by: 'local' };
  else r = { ok: false, by: null };
  (net.sshLog ||= []).push({ from, to: n, user, ok: r.ok, by: r.by, t: Date.now() });
  if (r.ok && A.vty.logOk) net.log(D, `%SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ${user}] [Source: ${fromIp}] [localport: 22] at ${new Date().toTimeString().slice(0, 8)} UTC`);
  if (!r.ok && A.vty.logFail) net.log(D, `%SEC_LOGIN-4-LOGIN_FAILED: Login failed [user: ${user}] [Source: ${fromIp}] [localport: 22] [Reason: Login Authentication Failed] at ${new Date().toTimeString().slice(0, 8)} UTC`);
  // with aaa new-model, a privilege level only applies when EXEC authorization is configured
  const author = A.newModel ? D.cfg.kids.some((k) => /^aaa authorization exec default local/.test(k.line)) : true;
  return { ok: r.ok, dev: n, host: D.hostname, by: r.by, priv: author && r.by === 'local' && (A.users || {})[user] ? (A.users[user].priv || 1) : 1 };
}
function aaaServers(net, n) {
  const A = net.P[n].aaa, out = [];
  let id = 1;
  for (const [kind, list] of [['TACACS+', Object.values(A.tac)], ['RADIUS', Object.values(A.rad)]]) for (const s of list) {
    const src = s.ip && srcIp(net, n, kind === 'TACACS+' ? 'tacacs' : 'radius', s.ip);
    const D = s.ip && srvOf(net, s.ip), cfg = D && D.srv.aaa[kind === 'TACACS+' ? 'tacacs' : 'radius'];
    const up = !!(src && net.reach(n, s.ip, src, '') && cfg && cfg.clients.includes(src) && (kind === 'TACACS+' || s.auth === (cfg.port || 1812)));
    out.push(`${kind}: id ${id++}, priority 1, host ${s.ip || 'unknown'}, auth-port ${kind === 'TACACS+' ? s.port : s.auth}, acct-port ${kind === 'TACACS+' ? s.port : s.acct}, hostname ${s.name}`, `     State: current ${up ? 'UP' : 'DEAD'}, duration ${up ? 3121 : 0}s, previous duration 0s`, `     Dead: total time ${up ? 0 : 60}s, count ${up ? 0 : 1}`, '     Quarantined: No');
    out.push('');
  }
  return out;
}

// ---------------------------------------------------------------- syslog and SNMP to a server
export function deliverLog(net, dev, msg) {
  const P = net.P && net.P[dev.name];
  if (!P || !P.log || net.quiet || net.inDeliver) return;
  const m = /%[A-Z0-9_]+-(\d)-/.exec(msg);
  if (!m) return;
  net.inDeliver = true;
  try {
    const sev = +m[1];
    if (sev <= P.log.trap) for (const ip of P.log.hosts) send(net, dev.name, ip, P.log.src, 'syslog', `<${8 * 23 + sev}> ${dev.hostname}: ${msg}`);
    const lp = /Line protocol on Interface (\S+), changed state to (up|down)/.exec(msg);
    if (lp && P.snmp.traps && (P.snmp.traps === 'all' || P.snmp.traps.has('link' + lp[2]))) for (const h of P.snmp.hosts) send(net, dev.name, h.ip, P.snmp.src, 'trap', `${lp[2] === 'up' ? 'linkUp' : 'linkDown'} from ${dev.hostname}: ifDescr=${lp[1]} ifOperStatus=${lp[2]}(${lp[2] === 'up' ? 1 : 2}) community=${h.comm} version=${h.ver}`);
  } finally { net.inDeliver = false; }
}
function send(net, n, ip, srcIf, kind, text) {
  const P = net.P[n];
  const src = srcIf && P.ifs[srcIf] && P.ifs[srcIf].ip ? P.ifs[srcIf].ip : (net.egress(n, ip, '') || {}).srcIp;
  if (!src || !net.reach(n, ip, src, '')) return;
  const o = net.owner(ip); if (!o) return;
  const D = net.devs[o.dev]; if (!D.srv || !D.srv[kind]) return;
  const box = (D.srv[kind + 'Rx'] ||= []);
  box.push({ t: Date.now(), from: src, text }); if (box.length > 100) box.shift();
}

// ---------------------------------------------------------------- RSPAN and what a sniffer sees
export function computeSpan(net) {
  const sessions = [];
  for (const d of net.routers()) {
    const P = net.P[d];
    for (const [id, m] of Object.entries(P.span)) {
      if (m.src.length && m.dst) sessions.push({ kind: 'local', dev: d, id, src: m.src, dst: d, dstIf: m.dst, ok: net.ifUp(d, m.dst) || !!(net.l2.port[d] && net.l2.port[d][m.dst] && net.l2.port[d][m.dst].up) });
      if (m.src.length && m.dstRemote) {
        const v = m.dstRemote;
        const far = net.routers().map((x) => [x, Object.entries(net.P[x].span).find(([, s]) => s.srcRemote === v && s.dst)]).find(([x, s]) => s && x !== d);
        let why = null;
        if (!P.rspan.has(v)) why = `VLAN ${v} is not an RSPAN VLAN on ${d}`;
        else if (!far) why = `no destination session for RSPAN VLAN ${v}`;
        else {
          const [fd, [, fs]] = far;
          const seg = net.segOf(d, 'vl:' + v);
          if (!net.P[fd].rspan.has(v)) why = `VLAN ${v} is not an RSPAN VLAN on ${fd}`;
          else if (net.segOf(fd, 'vl:' + v) !== seg) why = `RSPAN VLAN ${v} is not carried between ${d} and ${fd}`;
          else { const bad = net.routers().find((x) => net.P[x].l2 && net.segOf(x, 'vl:' + v) === seg && !net.P[x].rspan.has(v)); if (bad) why = `VLAN ${v} is a normal VLAN on ${bad}`; }
          sessions.push({ kind: 'rspan', dev: d, id, src: m.src, vlan: v, dst: fd, dstIf: fs.dst, ok: !why && !!(net.l2.port[fd][fs.dst] || {}).up, why });
          continue;
        }
        sessions.push({ kind: 'rspan', dev: d, id, src: m.src, vlan: v, ok: false, why });
      }
    }
  }
  net.spans = sessions;
}
// a host's packets cross the switch port it is cabled to; if that port is a SPAN source, the sniffer gets a copy
export function mirror(net, a, b, pkt, ok) {
  for (const host of [a, b]) {
    const D = net.devs[host]; if (!D || (D.kind !== 'pc' && D.kind !== 'server')) continue;
    const pe = net.peerOf(host, 'eth0'); if (!pe) continue;
    for (const s of net.spans || []) {
      if (!s.ok || s.dev !== pe.dev || !s.src.includes(pe.ifn)) continue;
      const sn = net.peerOf(s.dst, s.dstIf); if (!sn) continue;
      const S = net.devs[sn.dev]; if (!S.srv || !S.srv.sniffer) continue;
      const cap = (S.srv.cap ||= []);
      cap.push({ t: Date.now(), via: s.kind === 'rspan' ? `RSPAN VLAN ${s.vlan} from ${s.dev} ${shortIf(pe.ifn)}` : `SPAN ${s.dev} ${shortIf(pe.ifn)}`, line: `${pkt.src} -> ${pkt.dst} ICMP echo request` });
      if (ok) cap.push({ t: Date.now(), via: cap[cap.length - 1].via, line: `${pkt.dst} -> ${pkt.src} ICMP echo reply` });
      while (cap.length > 60) cap.shift();
    }
  }
}

// ---------------------------------------------------------------- QoS
function classHit(P, cls, pkt) {
  if (cls === 'class-default') return true;
  const cm = P.cmaps[cls]; if (!cm) return false;
  const tests = cm.matches.filter((m) => m.startsWith('match ')).map((m) => {
    const w = m.split(' ');
    if (w[1] === 'any') return true;
    if (w[1] === 'dscp') return w.slice(2).some((x) => dscpNum(x) === (pkt.dscp || 0));
    if (w[1] === 'access-group') { const acl = w[2] === 'name' ? w[3] : w[2]; return !!P.acls[acl] && aclPermits(P, acl, pkt); }
    return false;
  });
  if (!tests.length) return false;
  return cm.type === 'match-any' ? tests.some(Boolean) : tests.every(Boolean);
}
// classifies (and marks) a packet through a policy and its children, counting per class
export function qos(net, dev, ifn, dir, name, pkt, record, path = []) {
  const P = net.P[dev], pm = P.pmaps[name];
  if (!pm || path.length > 2) return;
  const list = pm.some((c) => c.cls === 'class-default') ? pm : [...pm, { cls: 'class-default' }];
  for (const c of list) {
    if (!classHit(P, c.cls, pkt)) continue;
    if (c.set != null) pkt.dscp = c.set;
    if (record) { const k = [dev, ifn, dir, ...path, name, c.cls].join('|'); const e = (net.qosHits[k] ||= { pkts: 0, bytes: 0 }); e.pkts++; e.bytes += pkt.size || 100; }
    if (c.child) qos(net, dev, ifn, dir, c.child, pkt, record, [...path, name, c.cls]);
    return;
  }
}
const dscpName = (n) => Object.keys(DSCP).find((k) => DSCP[k] === n) || String(n);
function policyMapIf(net, n, only) {
  const P = net.P[n], out = [];
  const lines = (name, dir, ifn, path, ind, parentRate) => {
    const pm = P.pmaps[name] || [];
    const list = pm.some((c) => c.cls === 'class-default') ? pm : [...pm, { cls: 'class-default' }];
    const sp = ' '.repeat(ind);
    for (const c of list) {
      const cm = P.cmaps[c.cls];
      const e = net.qosHits[[n, ifn, dir, ...path, name, c.cls].join('|')] || { pkts: 0, bytes: 0 };
      out.push('', `${sp}Class-map: ${c.cls} (${cm ? cm.type : 'match-any'})  `, `${sp}  ${e.pkts} packets, ${e.bytes} bytes`, `${sp}  5 minute offered rate 0000 bps, drop rate 0000 bps`);
      if (cm) for (const m of cm.matches) { const w = m.split(' '); out.push(`${sp}  Match: ${w[1] === 'dscp' ? ` dscp ${w.slice(2).map((x) => `${x} (${dscpNum(x)})`).join(' ')}` : m.replace(/^match /, '')}`); } else out.push(`${sp}  Match: any `);
      if (c.set != null) out.push(`${sp}  QoS Set`, `${sp}    dscp ${dscpName(c.set)}`, `${sp}      Marker statistics: Disabled`);
      if (c.prio) { const kb = c.prio.pct ? Math.round((parentRate / 1000) * c.prio.pct / 100) : c.prio.kbps; out.push(`${sp}  Priority: ${c.prio.pct ? c.prio.pct + '% (' + kb + ' kbps)' : (kb ? kb + ' kbps' : 'Strict, No rate limit')}, burst bytes ${Math.max(1500, Math.round((kb || 0) * 25))}, b/w exceed drops: 0`, ''); }
      if (c.bw || c.fq || c.shape || (c.cls === 'class-default' && !c.prio && dir === 'output')) out.push(`${sp}  Queueing`, `${sp}  queue limit 64 packets`, `${sp}  (queue depth/total drops/no-buffer drops) 0/0/0`, `${sp}  (pkts output/bytes output) ${e.pkts}/${e.bytes}`);
      if (c.bw) out.push(`${sp}  bandwidth ${c.bw.rem ? 'remaining ' + c.bw.rem + '%' : c.bw.pct ? c.bw.pct + '% (' + Math.round(parentRate / 1000 * c.bw.pct / 100) + ' kbps)' : c.bw.kbps + ' kbps'}`);
      if (c.shape) { const r = c.shape.pct ? Math.round(parentRate * c.shape.pct / 100) : c.shape.bps; out.push(`${sp}  shape (average) cir ${r}, bc ${Math.round(r / 250)}, be ${Math.round(r / 250)}`, `${sp}  target shape rate ${r}`); }
      if (c.fq) out.push(`${sp}  Fair-queue: per-flow queue limit 16 packets`);
      if (c.police) out.push(`${sp}  police:`, `${sp}      cir ${c.police.split(' ')[1]} bps`, `${sp}    conformed ${e.pkts} packets, ${e.bytes} bytes; actions:`, `${sp}      transmit `);
      if (c.child) { out.push('', `${sp}  Service-policy : ${c.child}`); const r = c.shape ? (c.shape.pct ? Math.round(parentRate * c.shape.pct / 100) : c.shape.bps) : parentRate; lines(c.child, dir, ifn, [...path, name, c.cls], ind + 4, r); }
    }
  };
  for (const I of Object.values(P.ifs).sort((a, b) => sortIfs(a.name, b.name))) {
    if (only && I.name !== only) continue;
    if (!I.svcIn && !I.svcOut) continue;
    out.push(` ${I.name} `);
    for (const [dir, name] of [['input', I.svcIn], ['output', I.svcOut]]) if (name) { out.push('', `  Service-policy ${dir}: ${name}`); lines(name, dir, I.name, [], 4, I.bw * 1000); }
    out.push('');
  }
  return out;
}

// ---------------------------------------------------------------- show commands that live here
export function showExt(net, dev, c, v) {
  const n = dev.name, P = net.P[n];
  if (!P) return null;
  if (P.l2 && P.stp.mode === 'mst' && net.mst[n]) {
    let m = /^spanning-tree mst(?: (\d+))?$/.exec(c);
    if (m) return mstShow(net, n, m[1] != null ? +m[1] : null);
    if (c === 'spanning-tree mst configuration') return mstConfigShow(P.stp.mst);
    if (c === 'spanning-tree' || /^spanning-tree vlan \d+$/.test(c)) {
      if (!/vlan/.test(c)) return mstShow(net, n, null);
      const vl = +v[3], i = P.stp.mst.map.get(vl) || 0;
      if (!P.vlans.has(vl)) return [`Spanning tree instance(s) for vlan ${vl} does not exist.`];
      return mstShow(net, n, i);
    }
    if (c === 'spanning-tree summary') {
      const R = net.mst[n], roots = Object.entries(R.insts).filter(([, s]) => s.isRoot).map(([i]) => 'MST' + String(i).padStart(4, '0'));
      return ['Switch is in mst mode (IEEE Standard)', `Root bridge for: ${roots.join(', ') || 'none'}`, 'EtherChannel misconfig guard            is enabled', `Portfast Default                        is ${P.stp.pfDefault ? 'enabled' : 'disabled'}`, `PortFast BPDU Guard Default             is ${P.stp.bpduDefault ? 'enabled' : 'disabled'}`, `Portfast BPDU Filter Default            is ${P.stp.filterDefault ? 'enabled' : 'disabled'}`, `Loopguard Default                       is ${P.stp.loopDefault ? 'enabled' : 'disabled'}`, 'Pathcost method used                    is long'];
    }
  } else if (/^spanning-tree mst/.test(c)) return P.l2 ? (c === 'spanning-tree mst configuration' ? mstConfigShow(P.stp.mst) : ['Switch is not in mst mode']) : null;
  if (c === 'aaa servers') return aaaServers(net, n);
  if (c === 'vlan remote-span') return ['', 'Remote SPAN VLANs', '------------------------------------------------------------------------------', vlist([...P.rspan])];
  if (/^policy-map interface/.test(c)) return policyMapIf(net, n, v[3] || null);
  if (/^monitor session/.test(c)) {
    const ids = v[3] === 'all' ? Object.keys(P.span) : [v[3]];
    const out = [];
    for (const id of ids) {
      const m = P.span[id]; if (!m) continue;
      out.push(`Session ${id}`, '---------');
      const dir = m.dir === 'rx' ? 'RX Only' : m.dir === 'tx' ? 'TX Only' : 'Both';
      if (m.dstRemote) out.push('Type                     : Remote Source Session', 'Source Ports             :', `    ${dir.padEnd(21)}: ${m.src.map(shortIf).join(',')}`, `Dest RSPAN VLAN          : ${m.dstRemote}`);
      else if (m.srcRemote) out.push('Type                     : Remote Destination Session', `Source RSPAN VLAN        : ${m.srcRemote}`, `Destination Ports        : ${m.dst ? shortIf(m.dst) : ''}`, '    Encapsulation        : Native', '          Ingress        : Disabled');
      else out.push('Type                     : Local Session', 'Source Ports             :', `    ${dir.padEnd(21)}: ${m.src.map(shortIf).join(',')}`, `Destination Ports        : ${m.dst ? shortIf(m.dst) : ''}`, '    Encapsulation        : Native', '          Ingress        : Disabled');
      out.push('');
    }
    return out;
  }
  return null;
}
