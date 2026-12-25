// Reads a device's configuration tree into the structures the network engine works from.
import { ip2n, mask2len, wild2len, netOf, classfulLen, canonIf, len2n } from './util.js';
import { parseV6 } from './v6.js';
import { parseExt } from './ext.js';

const IFDEF = { GigabitEthernet: [1000000, 10], FastEthernet: [100000, 100], Ethernet: [10000, 1000], Loopback: [8000000, 5000], Tunnel: [100, 50000], Serial: [1544, 20000], Vlan: [1000000, 10], 'Port-channel': [1000000, 10] };
const typeOf = (n) => (/^[A-Za-z-]+/.exec(n) || [''])[0];
const areaId = (a) => (/^\d+$/.test(a) ? String(+a) : String(ip2n(a)));
export { areaId };

export function parseDevice(dev) {
  const c = dev.cfg;
  const P = { ifs: {}, statics: [], eigrp: [], ospf: [], bgp: null, rmaps: {}, plists: {}, clists: {}, acls: {}, sla: {}, tracks: {}, vrfs: new Set(), crypto: { pol: [], keys: [], tsets: {}, profs: {} }, pools: [], excl: [], flow: { rec: {}, exp: {}, mon: {} }, cmaps: {}, pmaps: {}, cp: null, misc: {} };
  // interfaces: every port exists even when unconfigured
  const names = new Set(dev.ports);
  for (const s of c.secs('interface')) names.add(s.line.slice(10));
  for (const n of names) {
    const s = c.find('interface ' + n);
    const t = typeOf(n);
    const d = IFDEF[t] || [1000000, 10];
    const I = { name: n, type: t, phys: !!dev.ports.includes(n.replace(/\.\d+$/, '')) && !/^(Loopback|Tunnel)/.test(n), sub: /\.\d+$/.test(n), shut: false, ip: null, len: null, sec: [], vrf: '', bw: d[0], delay: d[1], ospf: {}, eigrp: {}, helpers: [], nhrp: { maps: [], mcast: [], nhs: [] }, tun: {}, policy: null, accIn: null, accOut: null, urpf: null, flowIn: null, flowOut: null, vlan: null, native: false, routed: false, sw: { mode: 'auto', vlan: 1, native: 1, allowed: null, enc: null, nonego: false }, cg: null, portfast: false, bpduguard: false, rootguard: false, hsrp: {}, hsrpVer: 1, vrrp: {}, nat: null };
    if (!I.phys && !/^(Loopback|Tunnel|Vlan|Port-channel|Null)/.test(n) && I.sub) I.phys = true;
    if (/^(GigabitEthernet|FastEthernet|Ethernet|Serial)/.test(n) && !s) I.shut = !dev.portsUp;
    if (s) {
      I.shut = false;
      if (s.has('shutdown')) I.shut = true;
      for (const k of s.kids) {
        const l = k.line, w = l.split(' ');
        if (w[0] === 'ip' && w[1] === 'address') { if (w[4] === 'secondary') I.sec.push({ ip: w[2], len: mask2len(w[3]) }); else { I.ip = w[2]; I.len = mask2len(w[3]); } }
        else if (w[0] === 'vrf' && w[1] === 'forwarding') I.vrf = w[2];
        else if (w[0] === 'bandwidth') I.bw = +w[1];
        else if (w[0] === 'delay') I.delay = +w[1] * 10;
        else if (w[0] === 'description') I.desc = w.slice(1).join(' ');
        else if (w[0] === 'encapsulation') { I.vlan = +w[2]; I.native = w[3] === 'native'; }
        else if (l === 'no switchport') I.routed = true;
        else if (w[0] === 'switchport') {
          if (w[1] === 'mode') I.sw.mode = w[2] === 'dynamic' ? w[3] : w[2];
          else if (w[1] === 'access' && w[2] === 'vlan') I.sw.vlan = +w[3];
          else if (w[1] === 'trunk' && w[2] === 'native') I.sw.native = +w[4];
          else if (w[1] === 'trunk' && w[2] === 'allowed') I.sw.allowed = vlanList(w.slice(4).join(' '));
          else if (w[1] === 'trunk' && w[2] === 'encapsulation') I.sw.enc = w[3];
          else if (w[1] === 'nonegotiate') I.sw.nonego = true;
        } else if (w[0] === 'channel-group') I.cg = { id: +w[1], mode: w[3] || 'on' };
        else if (l === 'spanning-tree portfast' || l === 'spanning-tree portfast edge' || l === 'spanning-tree portfast trunk') I.portfast = true;
        else if (l === 'spanning-tree bpduguard enable') I.bpduguard = true;
        else if (l === 'spanning-tree guard root') I.rootguard = true;
        else if (w[0] === 'standby') {
          if (w[1] === 'version') I.hsrpVer = +w[2];
          else { const g = (I.hsrp[w[1]] ||= { grp: +w[1], prio: 100, preempt: false, vip: null, track: [] }); if (w[2] === 'ip') g.vip = w[3]; else if (w[2] === 'priority') g.prio = +w[3]; else if (w[2] === 'preempt') g.preempt = true; else if (w[2] === 'track') g.track.push({ obj: +w[3], dec: w[4] === 'decrement' ? +w[5] : 10 }); }
        } else if (w[0] === 'vrrp') {
          const g = (I.vrrp[w[1]] ||= { grp: +w[1], prio: 100, preempt: true, vip: null, track: [] }); if (w[2] === 'ip') g.vip = w[3]; else if (w[2] === 'priority') g.prio = +w[3]; else if (w[2] === 'track') g.track.push({ obj: +w[3], dec: w[4] === 'decrement' ? +w[5] : 10 });
        } else if (l.startsWith('no vrrp ') && w[3] === 'preempt') { const g = (I.vrrp[w[2]] ||= { grp: +w[2], prio: 100, preempt: true, vip: null, track: [] }); g.preempt = false; }
        else if (l === 'ip nat inside') I.nat = 'inside';
        else if (l === 'ip nat outside') I.nat = 'outside';
        else if (l.startsWith('ip ospf ')) {
          if (/^\d+$/.test(w[2]) && w[3] === 'area') { I.ospf.pid = +w[2]; I.ospf.area = areaId(w[4]); }
          else if (w[2] === 'network') I.ospf.net = w[3];
          else if (w[2] === 'cost') I.ospf.cost = +w[3];
          else if (w[2] === 'priority') I.ospf.prio = +w[3];
          else if (w[2] === 'hello-interval') I.ospf.hello = +w[3];
          else if (w[2] === 'dead-interval') I.ospf.dead = +w[3];
          else if (w[2] === 'authentication') I.ospf.auth = w[3] || 'plain';
          else if (w[2] === 'message-digest-key') I.ospf.md5 = w[w.length - 1];
        } else if (l.startsWith('ip summary-address eigrp ')) (I.eigrp.summ ||= []).push({ asn: +w[3], net: w[4], len: mask2len(w[5]) });
        else if (l.startsWith('ip authentication mode eigrp ')) (I.eigrp.auth ||= {})[w[4]] = { ...(I.eigrp.auth?.[w[4]] || {}), mode: 'md5' };
        else if (l.startsWith('ip authentication key-chain eigrp ')) (I.eigrp.auth ||= {})[w[4]] = { ...(I.eigrp.auth?.[w[4]] || {}), key: w[5] };
        else if (l.startsWith('no ip split-horizon eigrp ')) (I.eigrp.nosh ||= new Set()).add(+w[4]);
        else if (l.startsWith('ip helper-address ')) I.helpers.push(w[2]);
        else if (l.startsWith('ip policy route-map ')) I.policy = w[3];
        else if (l.startsWith('ip access-group ')) { if (w[3] === 'in') I.accIn = w[2]; else I.accOut = w[2]; }
        else if (l.startsWith('ip verify unicast source reachable-via ')) I.urpf = { mode: w[5], allowDefault: w.includes('allow-default') };
        else if (l.startsWith('ip flow monitor ')) { if (w[4] === 'input') I.flowIn = w[3]; else I.flowOut = w[3]; }
        else if (l.startsWith('ip nhrp network-id ')) I.nhrp.id = +w[3];
        else if (l.startsWith('ip nhrp authentication ')) I.nhrp.auth = w[3];
        else if (l.startsWith('ip nhrp map multicast ')) I.nhrp.mcast.push(w[4]);
        else if (l.startsWith('ip nhrp map ')) I.nhrp.maps.push({ tun: w[3], nbma: w[4] });
        else if (l.startsWith('ip nhrp nhs ')) { const e = { ip: w[3], nbma: w.includes('nbma') ? w[w.indexOf('nbma') + 1] : null, mcast: w.includes('multicast') }; I.nhrp.nhs.push(e); }
        else if (l === 'ip nhrp redirect') I.nhrp.redirect = true;
        else if (l === 'ip nhrp shortcut') I.nhrp.shortcut = true;
        else if (l.startsWith('ip mtu ')) I.mtu = +w[2];
        else if (l.startsWith('ip tcp adjust-mss ')) I.mss = +w[3];
        else if (l.startsWith('tunnel source ')) I.tun.src = canonIf(w[2]) || w[2];
        else if (l.startsWith('tunnel destination ')) I.tun.dst = w[2];
        else if (l === 'tunnel mode gre multipoint') I.tun.mgre = true;
        else if (l.startsWith('tunnel key ')) I.tun.key = +w[2];
        else if (l.startsWith('tunnel protection ipsec profile ')) I.tun.prot = w[4];
      }
    }
    I.l2 = !!dev.l2 && !I.routed && !I.sub && (I.phys || /^Port-channel/.test(n));
    P.ifs[n] = I;
  }
  for (const k of c.kids) {
    const l = k.line, w = l.split(' ');
    if (l.startsWith('ip route ')) {
      let i = 2, vrf = '';
      if (w[2] === 'vrf') { vrf = w[3]; i = 4; }
      const r = { vrf, net: w[i], len: mask2len(w[i + 1]), ad: 1, nh: null, ifn: null, track: null, tag: 0, line: l };
      for (let j = i + 2; j < w.length; j++) {
        const x = w[j];
        if (/^\d+\.\d+\.\d+\.\d+$/.test(x)) r.nh = x;
        else if (canonIf(x)) r.ifn = canonIf(x);
        else if (x === 'track') r.track = +w[++j];
        else if (x === 'tag') r.tag = +w[++j];
        else if (x === 'name') j++;
        else if (/^\d+$/.test(x)) r.ad = +x;
      }
      P.statics.push(r);
    } else if (l.startsWith('route-map ')) {
      const e = { name: w[1], act: w[2], seq: +w[3], match: {}, set: {} };
      for (const kk of k.kids) {
        const q = kk.line.split(' ');
        if (kk.line.startsWith('match ip address prefix-list ')) e.match.pl = q.slice(4);
        else if (kk.line.startsWith('match ip address ')) e.match.acl = q.slice(3);
        else if (kk.line.startsWith('match tag ')) e.match.tag = q.slice(2).map(Number);
        else if (kk.line.startsWith('set local-preference ')) e.set.lp = +q[2];
        else if (kk.line.startsWith('set weight ')) e.set.weight = +q[2];
        else if (kk.line.startsWith('set metric-type ')) e.set.mtype = q[2];
        else if (kk.line.startsWith('set metric ')) e.set.metric = q.slice(2).map(Number);
        else if (kk.line.startsWith('set tag ')) e.set.tag = +q[2];
        else if (kk.line.startsWith('set ip next-hop ')) e.set.nh = q[3];
        else if (kk.line.startsWith('set ip default next-hop ')) e.set.defnh = q[4];
        else if (kk.line.startsWith('set interface ')) e.set.iface = q[2];
        else if (kk.line.startsWith('set as-path prepend ')) e.set.prepend = q.slice(3);
        else if (kk.line.startsWith('set community ')) e.set.comm = { list: q.slice(2).filter((x) => x !== 'additive'), add: q.includes('additive') };
        else if (kk.line.startsWith('match community ')) e.match.comm = q.slice(2);
      }
      (P.rmaps[w[1]] ||= []).push(e);
    } else if (l.startsWith('ip prefix-list ') && w[3] === 'seq') {
      const [net, len] = w[6].split('/');
      const e = { seq: +w[4], act: w[5], net, len: +len, ge: null, le: null };
      for (let j = 7; j < w.length; j += 2) e[w[j]] = +w[j + 1];
      (P.plists[w[2]] ||= []).push(e);
    } else if (l.startsWith('ip community-list standard ')) (P.clists[w[3]] ||= []).push({ act: w[4], list: w.slice(5) });
    else if (l.startsWith('access-list ')) (P.acls[w[1]] ||= []).push(parseAce(w.slice(2), +w[1] < 100));
    else if (l.startsWith('ip access-list ')) P.acls[w[3]] = k.kids.map((kk) => parseAce(kk.line.split(' ').slice(1), w[2] === 'standard'));
    else if (l.startsWith('ip sla schedule ')) { const s = (P.sla[w[3]] ||= {}); s.sched = { life: w.includes('life') ? w[w.indexOf('life') + 1] : '3600', start: w.includes('start-time') ? w[w.indexOf('start-time') + 1] : 'pending' }; }
    else if (/^ip sla \d+$/.test(l)) {
      const s = (P.sla[w[2]] ||= {}); s.freq = 60; s.timeout = 5000; s.threshold = 5000;
      for (const kk of k.kids) {
        const q = kk.line.split(' ');
        if (q[0] === 'icmp-echo') { s.type = 'icmp-echo'; s.target = q[1]; if (q[2] === 'source-interface') s.srcIf = q[3]; if (q[2] === 'source-ip') s.srcIp = q[3]; }
        else if (q[0] === 'udp-jitter') { s.type = 'udp-jitter'; s.target = q[1]; s.port = +q[2]; }
        else if (q[0] === 'frequency') s.freq = +q[1]; else if (q[0] === 'timeout') s.timeout = +q[1]; else if (q[0] === 'threshold') s.threshold = +q[1];
      }
    } else if (l.startsWith('track ')) {
      const t = { id: +w[1] };
      if (w[2] === 'ip') { t.kind = 'sla'; t.sla = w[4]; t.what = w[5] || 'state'; } else { t.kind = 'if'; t.ifn = w[3]; t.what = w.slice(4).join(' '); }
      for (const kk of k.kids) if (kk.line.startsWith('delay ')) t.delay = kk.line.slice(6);
      P.tracks[w[1]] = t;
    } else if (l.startsWith('vrf definition ')) { P.vrfs.add(w[2]); }
    else if (l.startsWith('crypto isakmp policy ')) { const p = { prio: +w[3], encr: 'des', hash: 'sha', auth: 'rsa-sig', group: '1' }; for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'encr') p.encr = q.slice(1).join(' '); else if (q[0] === 'hash') p.hash = q[1]; else if (q[0] === 'authentication') p.auth = q[1]; else if (q[0] === 'group') p.group = q[1]; } P.crypto.pol.push(p); }
    else if (l.startsWith('crypto isakmp key ')) P.crypto.keys.push({ key: w[3], addr: w[5] });
    else if (l.startsWith('crypto ipsec transform-set ')) P.crypto.tsets[w[3]] = { xf: w.slice(4).join(' '), mode: k.has('mode transport') ? 'transport' : 'tunnel' };
    else if (l.startsWith('crypto ipsec profile ')) { const ts = k.get('set transform-set'); P.crypto.profs[w[3]] = { tset: ts ? ts.split(' ')[2] : null }; }
    else if (l.startsWith('ip dhcp excluded-address ')) P.excl.push([w[3], w[4] || w[3]]);
    else if (l.startsWith('ip dhcp pool ')) { const p = { name: w[3] }; for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'network') { p.net = q[1]; p.len = mask2len(q[2]); } else if (q[0] === 'default-router') p.gw = q[1]; else if (q[0] === 'dns-server') p.dns = q.slice(1); else if (q[0] === 'domain-name') p.domain = q[1]; else if (q[0] === 'lease') p.lease = q.slice(1).join(' '); } P.pools.push(p); }
    else if (l.startsWith('flow record ')) P.flow.rec[w[2]] = k.kids.map((x) => x.line);
    else if (l.startsWith('flow exporter ')) { const e = { name: w[2] }; for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'destination') e.dst = q[1]; else if (q[0] === 'transport') e.port = +q[2]; else if (q[0] === 'export-protocol') e.proto = q[1]; else if (q[0] === 'source') e.src = q[1]; } P.flow.exp[w[2]] = e; }
    else if (l.startsWith('flow monitor ')) { const m = { name: w[2], exporters: [] }; for (const kk of k.kids) { const q = kk.line.split(' '); if (q[0] === 'record') m.record = q.slice(1).join(' '); else if (q[0] === 'exporter') m.exporters.push(q[1]); else if (q[0] === 'cache') m[q[2]] = +q[3]; } P.flow.mon[w[2]] = m; }
    else if (l.startsWith('class-map ')) P.cmaps[w[2]] = { type: w[1], matches: k.kids.map((x) => x.line) };
    else if (l.startsWith('policy-map ')) P.pmaps[w[1]] = k.kids.filter((x) => x.line.startsWith('class ')).map((x) => ({ cls: x.line.slice(6), police: x.get('police'), drop: x.has('drop') }));
    else if (l === 'control-plane') { const sp = k.get('service-policy input'); P.cp = sp ? sp.split(' ')[2] : null; }
  }
  // EIGRP
  for (const s of c.secs('router eigrp')) {
    const id = s.line.split(' ')[2];
    if (/^\d+$/.test(id)) P.eigrp.push(eigrpInst(s, s, null, +id, false, ''));
    else for (const af of s.secs('address-family ipv4')) {
      const w = af.line.split(' ');
      const vrf = w.includes('vrf') ? w[w.indexOf('vrf') + 1] : '';
      P.eigrp.push(eigrpInst(af, af, af.find('topology base'), +w[w.length - 1], true, vrf, id));
    }
  }
  // OSPFv3 processes that carry the IPv4 address family run through the same engine as OSPFv2
  const ospfSecs = c.secs('router ospf').map((s) => { const w = s.line.split(' '); return { pid: +w[2], vrf: w[4] || '', kids: s.kids }; });
  for (const s of c.secs('router ospfv3')) { const af = s.kids.find((k) => k.line === 'address-family ipv4 unicast'); if (af || c.secs('interface').some((i) => i.kids.some((k) => k.line.startsWith(`ospfv3 ${s.line.split(' ')[2]} ipv4 area `)))) ospfSecs.push({ pid: +s.line.split(' ')[2], vrf: '', v3: true, kids: [...s.kids.filter((k) => !k.sec), ...(af ? af.kids : [])] }); }
  for (const s of ospfSecs) {
    const o = { pid: s.pid, vrf: s.vrf, v3: !!s.v3, rid: null, nets: [], areas: {}, pdef: false, passive: new Set(), nopass: new Set(), redist: [], defOrig: null, ref: 100000, distance: 110, dist: {}, distSrc: [], summ: [], dlIn: null, psupp: false };
    for (const k of s.kids) {
      const q = k.line.split(' ');
      if (q[0] === 'router-id') o.rid = q[1];
      else if (q[0] === 'network') o.nets.push({ ip: q[1], wild: q[2], area: areaId(q[4]) });
      else if (q[0] === 'area') {
        const a = (o.areas[areaId(q[1])] ||= { type: 'normal', nosum: false, ranges: [], cost: 1 });
        if (q[2] === 'stub') { a.type = 'stub'; a.nosum = q.includes('no-summary'); }
        else if (q[2] === 'nssa') { a.type = 'nssa'; a.nosum = q.includes('no-summary'); a.nssaDef = q.includes('default-information-originate'); }
        else if (q[2] === 'range') a.ranges.push({ net: q[3], len: mask2len(q[4]), noadv: q.includes('not-advertise') });
        else if (q[2] === 'default-cost') a.cost = +q[3];
        else if (q[2] === 'authentication') a.auth = q[3] ? 'md5' : 'plain';
        else if (q[2] === 'virtual-link') { const v = ((a.vl ||= {})[q[3]] ||= { rid: q[3], auth: null, key: null }); if (q[4] === 'authentication') v.auth = q[5] === 'null' ? 'null' : q[5] ? 'md5' : 'plain'; else if (q[4] === 'message-digest-key') v.key = q[7]; }
      } else if (k.line === 'passive-interface default') o.pdef = true;
      else if (q[0] === 'passive-interface') o.passive.add(q[1]);
      else if (q[0] === 'no' && q[1] === 'passive-interface') o.nopass.add(q[2]);
      else if (q[0] === 'redistribute') o.redist.push(parseRedist(q));
      else if (q[0] === 'default-information') o.defOrig = { always: q.includes('always'), metric: q.includes('metric') ? +q[q.indexOf('metric') + 1] : 1, type: q.includes('metric-type') ? +q[q.indexOf('metric-type') + 1] : 2 };
      else if (q[0] === 'auto-cost') o.ref = +q[2] * 1000;
      else if (q[0] === 'distribute-list' && q[1] === 'prefix' && q[3] === 'in') o.dlIn = q[2];
      else if (q[0] === 'distance' && q[1] === 'ospf') { for (let i = 2; i < q.length; i += 2) o.dist[q[i]] = +q[i + 1]; }
      else if (q[0] === 'distance' && q[2]) o.distSrc.push({ ad: +q[1], ip: q[2], wild: q[3], acl: q[4] || null });
      else if (q[0] === 'distance') o.distance = +q[1];
      else if (k.line === 'prefix-suppression') o.psupp = true;
      else if (q[0] === 'summary-address') o.summ.push({ net: q[1], len: mask2len(q[2]) });
    }
    P.ospf.push(o);
  }
  const b = c.secs('router bgp')[0];
  if (b) {
    const B = { asn: b.line.split(' ')[2], rid: null, nbrs: {}, nets: [], redist: [], aggs: [], groups: {}, distance: [20, 200, 200] };
    const all = {};
    for (const k of b.kids) {
      const q = k.line.split(' ');
      if (q[0] === 'bgp' && q[1] === 'router-id') B.rid = q[2];
      else if (q[0] === 'network') { const len = q[2] === 'mask' ? mask2len(q[3]) : classfulLen(q[1]); B.nets.push({ net: q[1], len }); }
      else if (q[0] === 'redistribute') B.redist.push(parseRedist(q));
      else if (q[0] === 'aggregate-address') B.aggs.push({ net: q[1], len: mask2len(q[2]), only: q.includes('summary-only'), asSet: q.includes('as-set') });
      else if (q[0] === 'distance') B.distance = q.slice(2).map(Number);
      else if (q[0] === 'neighbor') {
        const n = (all[q[1]] ||= { ip: q[1] });
        const a = q[2];
        if (a === 'remote-as') n.ras = q[3];
        else if (a === 'update-source') n.us = canonIf(q[3]) || q[3];
        else if (a === 'next-hop-self') n.nhs = true;
        else if (a === 'ebgp-multihop') n.mh = +q[3] || 255;
        else if (a === 'password') n.pw = q.slice(3).join(' ');
        else if (a === 'route-map') n[q[4] === 'in' ? 'rmIn' : 'rmOut'] = q[3];
        else if (a === 'prefix-list') n[q[4] === 'in' ? 'plIn' : 'plOut'] = q[3];
        else if (a === 'default-originate') n.defOrig = true;
        else if (a === 'route-reflector-client') n.rrc = true;
        else if (a === 'shutdown') n.shut = true;
        else if (a === 'weight') n.weight = +q[3];
        else if (a === 'description') n.desc = q.slice(3).join(' ');
        else if (a === 'peer-group') { if (q[3]) n.pg = q[3]; else n.group = true; }
        else if (a === 'maximum-prefix') { n.maxpfx = +q[3]; n.maxwarn = q.includes('warning-only'); }
        else if (a === 'allowas-in') n.allow = +q[3] || 3;
        else if (a === 'send-community') n.sc = true;
        else if (a === 'soft-reconfiguration') n.soft = true;
      }
    }
    // members of a peer group inherit its settings; their own lines win
    for (const n of Object.values(all)) if (n.group) B.groups[n.ip] = n;
    for (const n of Object.values(all)) if (!n.group) B.nbrs[n.ip] = { weight: 0, ...(n.pg && B.groups[n.pg]), group: false, ...n };
    P.bgp = B;
  }
  // switching, NAT, NTP, SPAN, EEM
  P.l2 = !!dev.l2;
  P.routing = !c.has('no ip routing');
  P.vlans = new Map([[1, 'default']]);
  P.stp = { mode: 'pvst', prio: {}, pfDefault: false, bpduDefault: false };
  P.nat = { statics: [], dyn: [], pools: {} };
  P.ntp = { servers: [], master: null };
  P.span = {}; P.eem = {}; P.yang = { netconf: c.has('netconf-yang'), restconf: c.has('restconf') };
  for (const k of c.kids) {
    const l = k.line, w = l.split(' ');
    if (/^vlan \d+$/.test(l)) { const nm = k.get('name'); P.vlans.set(+w[1], nm ? nm.slice(5) : 'VLAN' + String(w[1]).padStart(4, '0')); }
    else if (l.startsWith('spanning-tree mode ')) P.stp.mode = w[2];
    else if (l.startsWith('spanning-tree vlan ')) for (const v of vlanList(w[2])) P.stp.prio[v] = w[3] === 'priority' ? +w[4] : w[4] === 'primary' ? 24576 : 28672;
    else if (l === 'spanning-tree portfast default' || l === 'spanning-tree portfast edge default') P.stp.pfDefault = true;
    else if (l === 'spanning-tree portfast bpduguard default' || l === 'spanning-tree portfast edge bpduguard default') P.stp.bpduDefault = true;
    else if (l.startsWith('ip nat pool ')) { const len = w[5] === 'netmask' ? mask2len(w[6]) : +w[6]; P.nat.pools[w[3]] = { start: w[4], end: w[5] === 'netmask' || w[5] === 'prefix-length' ? w[4] : w[5], len }; if (w[5] !== 'netmask' && w[5] !== 'prefix-length') P.nat.pools[w[3]].len = w[7] === 'netmask' ? mask2len(w[8]) : +w[8]; }
    else if (l.startsWith('ip nat inside source static ')) P.nat.statics.push({ local: w[5], global: w[6] });
    else if (l.startsWith('ip nat inside source list ')) P.nat.dyn.push({ acl: w[5], pool: w[6] === 'pool' ? w[7] : null, ifn: w[6] === 'interface' ? canonIf(w[7]) || w[7] : null, overload: w.includes('overload') });
    else if (l.startsWith('ntp server ')) P.ntp.servers.push({ ip: w[2], prefer: w.includes('prefer') });
    else if (l.startsWith('ntp master')) P.ntp.master = w[2] ? +w[2] : 8;
    else if (l.startsWith('monitor session ')) { const m = (P.span[w[2]] ||= { src: [], dst: null, dir: 'both' }); if (w[3] === 'source') { m.src.push(canonIf(w[5]) || w[5]); if (w[6]) m.dir = w[6]; } else if (w[3] === 'destination') m.dst = canonIf(w[5]) || w[5]; }
    else if (l.startsWith('event manager applet ')) { const a = { name: w[3], event: null, actions: [] }; for (const kk of k.kids) { const q = kk.line; if (q.startsWith('event ')) a.event = q; else if (q.startsWith('action ')) { const m = /^action (\S+) (cli command|syslog msg) "(.*)"$/.exec(q); if (m) a.actions.push({ label: m[1], kind: m[2], arg: m[3] }); } } P.eem[w[3]] = a; }
  }
  parseV6(dev, P, c);
  parseExt(dev, P, c);
  return P;
}
function parseRedist(q) {
  const r = { src: q[1], id: /^(ospf|eigrp|bgp)$/.test(q[1]) ? q[2] : null };
  for (let i = 2; i < q.length; i++) {
    if (q[i] === 'metric') { const m = []; while (/^\d+$/.test(q[i + 1] || '')) m.push(+q[++i]); r.metric = m; }
    else if (q[i] === 'metric-type') r.mtype = +q[++i];
    else if (q[i] === 'route-map') r.rm = q[++i];
    else if (q[i] === 'tag') r.tag = +q[++i];
  }
  return r;
}
export function eigrpInst(sec, af, topo, asn, named, vrf, name) {
  const I = { asn, named, vrf, name, nets: [], rid: null, stub: null, pdef: false, passive: new Set(), nopass: new Set(), afi: {}, redist: [], defMetric: null, variance: 1, maxPaths: 4, distance: [90, 170], distSrc: [], dl: [], offs: [] };
  for (const k of af.kids) {
    const q = k.line.split(' ');
    if (q[0] === 'network') I.nets.push({ ip: q[1], wild: q[2] || null });
    else if (q[0] === 'eigrp' && q[1] === 'router-id') I.rid = q[2];
    else if (q[0] === 'eigrp' && q[1] === 'stub') I.stub = new Set(q.slice(2));
    else if (k.line === 'passive-interface default') I.pdef = true;
    else if (q[0] === 'passive-interface') I.passive.add(q[1]);
    else if (q[0] === 'no' && q[1] === 'passive-interface') I.nopass.add(q[2]);
    else if (q[0] === 'af-interface') {
      const st = { auth: null, summ: [], passive: k.has('passive-interface'), nopass: k.has('no passive-interface'), nosh: k.has('no split-horizon'), shut: k.has('shutdown'), noshut: k.has('no shutdown') };
      for (const kk of k.kids) {
        const z = kk.line.split(' ');
        if (z[0] === 'authentication' && z[1] === 'mode') st.auth = { ...(st.auth || {}), mode: z[2], key: z[2] === 'hmac-sha-256' ? z[3] : (st.auth || {}).key };
        else if (z[0] === 'authentication' && z[1] === 'key-chain') st.auth = { ...(st.auth || {}), chain: z[2] };
        else if (z[0] === 'summary-address') st.summ.push(z[1].includes(':') ? { v6: z[1] } : { net: z[1], len: mask2len(z[2]) });
      }
      I.afi[q[1] === 'default' ? 'default' : q[1]] = st;
    }
    else if (!named) readTopo(I, k.line);
  }
  if (topo) for (const k of topo.kids) readTopo(I, k.line);
  return I;
}
function readTopo(I, l) {
  const q = l.split(' ');
  if (q[0] === 'redistribute') I.redist.push(parseRedist(q));
  else if (q[0] === 'default-metric') I.defMetric = q.slice(1).map(Number);
  else if (q[0] === 'variance') I.variance = +q[1];
  else if (q[0] === 'maximum-paths') I.maxPaths = +q[1];
  else if (q[0] === 'distance' && q[1] === 'eigrp') I.distance = [+q[2], +q[3]];
  else if (q[0] === 'distance') I.distSrc.push({ ad: +q[1], ip: q[2], wild: q[3], acl: q[4] || null });
  else if (q[0] === 'distribute-list') { const pl = q[1] === 'prefix'; const i = pl ? 3 : 2; I.dl.push({ kind: pl ? 'pl' : 'acl', name: q[i - 1], dir: q[i], ifn: q[i + 1] || null }); }
  else if (q[0] === 'offset-list') I.offs.push({ acl: q[1], dir: q[2], by: +q[3], ifn: q[4] || null });
}
function parseAce(w, std) {
  const a = { act: w[0] };
  let i = 1;
  const addr = () => {
    if (w[i] === 'any') { i++; return { any: true }; }
    if (w[i] === 'host') { const r = { ip: w[i + 1], wild: '0.0.0.0' }; i += 2; return r; }
    const r = { ip: w[i], wild: /^\d+\.\d+\.\d+\.\d+$/.test(w[i + 1] || '') ? w[i + 1] : '0.0.0.0' }; i += /^\d+\.\d+\.\d+\.\d+$/.test(w[i + 1] || '') ? 2 : 1; return r;
  };
  const port = () => { if (['eq', 'gt', 'lt', 'neq'].includes(w[i])) { const r = { op: w[i], p: portNum(w[i + 1]) }; i += 2; return r; } if (w[i] === 'range') { const r = { op: 'range', p: portNum(w[i + 1]), p2: portNum(w[i + 2]) }; i += 3; return r; } return null; };
  if (std) { a.proto = 'ip'; a.src = addr(); a.dst = { any: true }; return a; }
  a.proto = w[i++];
  a.src = addr(); a.sport = port(); a.dst = addr(); a.dport = port();
  a.est = w.includes('established'); a.log = w.includes('log');
  return a;
}
const PORTS = { www: 80, http: 80, https: 443, ssh: 22, telnet: 23, domain: 53, bgp: 179, snmp: 161, snmptrap: 162, ntp: 123, tacacs: 49, isakmp: 500, 'non500-isakmp': 4500, syslog: 514, ftp: 21, smtp: 25, bootps: 67, bootpc: 68, tftp: 69 };
const portNum = (s) => (/^\d+$/.test(s) ? +s : PORTS[s] ?? -1);
export { PORTS };
// does an ACL permit a packet {src, dst, proto, sport, dport}? (implicit deny at the end)
export function aclPermits(P, name, pkt) {
  const list = P.acls[name];
  if (!list) return true; // a missing ACL filters nothing
  for (const a of list) if (aceMatch(a, pkt)) { a.hits = (a.hits || 0); return a.act === 'permit'; }
  return false;
}
export function aceMatch(a, pkt) {
  const addrOk = (x, ip) => x.any || (((ip2n(ip) & ~ip2n(x.wild)) >>> 0) === ((ip2n(x.ip) & ~ip2n(x.wild)) >>> 0));
  if (!addrOk(a.src, pkt.src) || !addrOk(a.dst, pkt.dst)) return false;
  const pr = { ip: null, icmp: 'icmp', tcp: 'tcp', udp: 'udp', eigrp: 'eigrp', ospf: 'ospf', gre: 'gre', esp: 'esp' }[a.proto];
  if (pr && pr !== pkt.proto) return false;
  const portOk = (c, p) => !c || (c.op === 'eq' ? p === c.p : c.op === 'neq' ? p !== c.p : c.op === 'gt' ? p > c.p : c.op === 'lt' ? p < c.p : p >= c.p && p <= c.p2);
  return portOk(a.sport, pkt.sport) && portOk(a.dport, pkt.dport);
}
// prefix-list and route-map evaluation
export function plPermits(P, name, net, len) {
  const list = P.plists[name];
  if (!list) return true;
  for (const e of list.slice().sort((a, b) => a.seq - b.seq)) {
    const ge = e.ge ?? (e.le != null ? e.len : null), le = e.le ?? (e.ge != null ? 32 : null);
    let lenOk = ge == null && le == null ? len === e.len : len >= (ge ?? e.len) && len <= (le ?? 32);
    if (lenOk && len >= e.len && netOf(net, e.len) === e.net) return e.act === 'permit';
  }
  return false;
}
// runs a route through a route-map: returns null (denied) or the set actions
export function rmapEval(P, name, r) {
  const list = P.rmaps[name];
  if (!list) return null; // a route-map that does not exist denies everything
  for (const e of list.slice().sort((a, b) => a.seq - b.seq)) {
    let ok = true;
    if (e.match.pl) ok = ok && e.match.pl.some((n) => plPermits(P, n, r.net, r.len));
    if (e.match.acl) ok = ok && e.match.acl.some((n) => aclPermits(P, n, { src: r.net, dst: r.net, proto: 'ip' }));
    if (e.match.tag) ok = ok && e.match.tag.includes(r.tag || 0);
    if (e.match.comm) ok = ok && e.match.comm.some((n) => { for (const c of (P.clists || {})[n] || []) if (c.list.every((x) => x === 'internet' || (r.comm || []).includes(x))) return c.act === 'permit'; return false; });
    if (ok) return e.act === 'permit' ? { ...e.set, _seq: e.seq } : null;
  }
  return null;
}
export function eigrpEnabled(inst, I) {
  if (!I.ip || I.vrf !== inst.vrf) return false;
  return inst.nets.some((n) => (n.wild ? ((ip2n(I.ip) & ~ip2n(n.wild)) >>> 0) === ((ip2n(n.ip) & ~ip2n(n.wild)) >>> 0) : netOf(I.ip, classfulLen(n.ip)) === netOf(n.ip, classfulLen(n.ip))));
}
export function ospfArea(o, I) {
  if (!I.ip || I.vrf !== o.vrf) return null;
  if (o.v3) return I.v6 && I.v6.enabled && I.v6.ospf4 && I.v6.ospf4.pid === o.pid ? I.v6.ospf4.area : null;
  if (I.ospf.pid === o.pid && I.ospf.area != null) return I.ospf.area;
  for (const n of o.nets) if (((ip2n(I.ip) & ~ip2n(n.wild)) >>> 0) === ((ip2n(n.ip) & ~ip2n(n.wild)) >>> 0)) return n.area;
  return null;
}
export { wild2len, len2n };

// "10,20,30-32" or "all" / "none" / "add 40" into a set of VLAN numbers (null = all)
export function vlanList(t) {
  t = String(t || '').trim();
  if (!t || t === 'all') return null;
  if (t === 'none') return new Set();
  const out = new Set();
  for (const part of t.replace(/^(add|remove|except) /, '').split(',')) { const [a, b] = part.split('-').map(Number); for (let v = a; v <= (b || a); v++) out.add(v); }
  return out;
}
