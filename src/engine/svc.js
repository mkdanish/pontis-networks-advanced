// IP services: HSRP and VRRP elections, NAT and PAT, NTP synchronisation and EEM applets.
import { ip2n, netOf } from './util.js';
import { aclPermits } from './parse.js';

// ---------------------------------------------------------------- HSRP and VRRP
export function computeFhrp(net) {
  const prev = net.fhrp || {};
  const res = {}, vips = {};
  const groups = {};
  for (const d of net.routers()) for (const I of Object.values(net.P[d].ifs)) {
    for (const [proto, map] of [['hsrp', I.hsrp], ['vrrp', I.vrrp]]) for (const g of Object.values(map || {})) {
      if (!I.ip) continue;
      const seg = net.segOf(d, I.name);
      (groups[`${proto}#${seg}#${g.grp}#${proto === "hsrp" ? I.hsrpVer : 3}`] ||= []).push({ dev: d, ifn: I.name, I, g, proto, seg, up: net.ifUp(d, I.name) });
    }
  }
  for (const [key, list] of Object.entries(groups)) {
    const proto = list[0].proto, seg = list[0].seg;
    const vip = (list.find((x) => x.g.vip) || {}).g?.vip || null;
    const eff = (x) => {
      if (proto === 'vrrp' && x.I.ip === vip) return 255;
      let p = x.g.prio;
      for (const t of x.g.track) if (!net.trackUp(x.dev, String(t.obj))) p -= t.dec;
      return Math.max(0, p);
    };
    const cand = list.filter((x) => x.up && vip && netOf(vip, x.I.len) === netOf(x.I.ip, x.I.len)).map((x) => ({ ...x, eff: eff(x) }));
    cand.sort((a, b) => b.eff - a.eff || ip2n(b.I.ip) - ip2n(a.I.ip));
    const was = (x) => (prev[x.dev] && prev[x.dev][x.ifn] && prev[x.dev][x.ifn][proto + x.g.grp]) || null;
    const ACT = proto === 'hsrp' ? 'Active' : 'Master';
    let active = cand.find((x) => was(x) && was(x).state === ACT) || null;
    const best = cand[0] || null;
    if (!active) active = best;
    else if (best && best !== active && best.eff > active.eff && best.g.preempt) active = best;
    const rest = cand.filter((x) => x !== active);
    const standby = proto === 'hsrp' ? rest[0] || null : null;
    for (const x of list) {
      const c = cand.find((y) => y.dev === x.dev && y.ifn === x.ifn);
      let state = !x.up ? 'Init' : !vip ? 'Init' : x === active || (c && c === active) ? ACT : proto === 'hsrp' ? (c === standby ? 'Standby' : 'Listen') : 'Backup';
      if (c && active && c.dev === active.dev && c.ifn === active.ifn) state = ACT;
      const old = was(x);
      const rec = { proto, grp: x.g.grp, vip, prio: x.g.prio, eff: c ? c.eff : x.g.prio, preempt: x.g.preempt, state, ver: x.I.hsrpVer, track: x.g.track,
        active: active ? (active.dev === x.dev && active.ifn === x.ifn ? 'local' : active.I.ip) : 'unknown', activePrio: active ? active.eff : 0,
        standby: standby ? (standby.dev === x.dev && standby.ifn === x.ifn ? 'local' : standby.I.ip) : 'unknown', standbyPrio: standby ? standby.eff : 0,
        changes: (old ? old.changes : 0) + (old && old.state !== state ? 1 : old ? 0 : 1), since: old && old.state === state ? old.since : Date.now() };
      ((res[x.dev] ||= {})[x.ifn] ||= {})[proto + x.g.grp] = rec;
    }
    if (active && vip) vips[seg + '|' + vip] = { dev: active.dev, ifn: active.ifn, proto, grp: active.g.grp };
  }
  net.fhrp = res;
  net.vips = vips;
}
export const vmac = (r) => (r.proto === 'vrrp' ? `0000.5e00.01${r.grp.toString(16).padStart(2, '0')}` : r.ver === 2 ? `0000.0c9f.f${r.grp.toString(16).padStart(3, '0')}` : `0000.0c07.ac${r.grp.toString(16).padStart(2, '0')}`);

// ---------------------------------------------------------------- NAT
// translate the source of a packet leaving an outside interface, if it came in on an inside one
export function natOut(net, dev, inIf, egIf, pkt, record) {
  const P = net.P[dev], A = P.ifs[inIf], B = P.ifs[egIf];
  if (!A || !B || A.nat !== 'inside' || B.nat !== 'outside') return null;
  const st = P.nat.statics.find((s) => s.local === pkt.src);
  let global = null, isStatic = false;
  if (st) { global = st.global; isStatic = true; }
  else for (const r of P.nat.dyn) {
    if (!P.acls[r.acl] || !aclPermits(P, r.acl, pkt)) continue;
    if (r.ifn) { const X = P.ifs[r.ifn]; if (X && X.ip) global = X.ip; }
    else if (r.pool && P.nat.pools[r.pool]) {
      const pool = P.nat.pools[r.pool];
      if (r.overload) global = pool.start;
      else {
        const used = (net.natAlloc[dev] ||= {});
        if (used[pkt.src]) global = used[pkt.src];
        else {
          const taken = new Set(Object.values(used));
          for (let n = ip2n(pool.start); n <= ip2n(pool.end); n++) { const a = [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255].join('.'); if (!taken.has(a)) { global = a; break; } }
          if (global && record) used[pkt.src] = global;
        }
      }
    }
    if (global) { r.hits = (r.hits || 0) + 1; break; }
  }
  if (!global) { if (record) net.natStats[dev] = { ...(net.natStats[dev] || { hits: 0, misses: 0 }), misses: (net.natStats[dev]?.misses || 0) + 1 }; return null; }
  const t = { dev, local: pkt.src, global, out: pkt.dst, proto: pkt.proto, isStatic };
  if (record) {
    const tab = (net.natTab[dev] ||= []);
    if (!tab.some((x) => x.local === t.local && x.global === t.global && x.out === t.out && x.proto === t.proto)) tab.push({ ...t, at: Date.now() });
    const s = (net.natStats[dev] ||= { hits: 0, misses: 0 }); s.hits++;
  }
  return t;
}
// translate the destination of a packet arriving on an outside interface (static entries, or replies to earlier traffic)
export function natIn(net, dev, inIf, pkt, rev) {
  const P = net.P[dev], A = P.ifs[inIf];
  if (!A || A.nat !== 'outside') return null;
  const st = P.nat.statics.find((s) => s.global === pkt.dst);
  if (st) return st.local;
  const t = (rev || []).find((x) => x.dev === dev && x.global === pkt.dst && x.out === pkt.src);
  return t ? t.local : null;
}

// ---------------------------------------------------------------- NTP
export function computeNtp(net) {
  const res = {};
  for (const d of net.routers()) { const N = net.P[d].ntp; res[d] = { stratum: N.master ? N.master : 16, ref: N.master ? '127.127.1.1' : null, peers: [] }; }
  for (let it = 0; it < 4; it++) for (const d of net.routers()) {
    const N = net.P[d].ntp; if (!N.servers.length) continue;
    const peers = [];
    let best = null;
    for (const s of N.servers) {
      const o = net.owner(s.ip, '');
      const up = !!o && !!net.egress(d, s.ip, '') && net.reach(d, s.ip, net.egress(d, s.ip, '').srcIp, '');
      const srv = o && res[o.dev];
      const st = up && srv && srv.stratum < 16 ? srv.stratum : 16;
      peers.push({ ip: s.ip, up, stratum: st, ref: up && srv ? (srv.ref ? (srv.ref === '127.127.1.1' ? '.LOCL.' : srv.ref) : '.INIT.') : '.INIT.', prefer: s.prefer });
      if (up && st < 16 && (!best || s.prefer || st < best.stratum)) best = { ip: s.ip, stratum: st };
    }
    const own = N.master ? { stratum: N.master, ref: '127.127.1.1' } : null;
    if (best && (!own || best.stratum + 1 < own.stratum)) res[d] = { stratum: best.stratum + 1, ref: best.ip, peers, sys: best.ip };
    else res[d] = { stratum: own ? own.stratum : 16, ref: own ? own.ref : null, peers, sys: null };
  }
  net.ntp = res;
}
