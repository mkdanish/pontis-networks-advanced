// show commands for switching, FHRP, NAT, NTP, SPAN and EEM.
import { shortIf, sortIfs, upt, clock } from './util.js';
import { carries } from './l2.js';
import { vmac } from './svc.js';

const vname = (v) => 'VLAN' + String(v).padStart(4, '0');
const swPorts = (net, n) => Object.keys(net.l2.port[n] || {}).sort(sortIfs);
const listText = (a) => { a = [...a].sort((x, y) => x - y); const out = []; for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > i ? `${a[i]}-${a[j]}` : `${a[i]}`); i = j; } return out.join(',') || 'none'; };
export function show2(net, dev, c, v) {
  const n = dev.name, P = net.P[n];
  const l2 = P && P.l2;
  const need = () => ['                    ^', "% Invalid input detected at '^' marker.", ''];
  if (/^vlan/.test(c)) {
    if (!l2) return need();
    const out = ['', 'VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'];
    for (const [id, name] of [...P.vlans].sort((a, b) => a[0] - b[0])) {
      const ports = swPorts(net, n).filter((p) => { const st = net.l2.port[n][p]; return !st.bundled && (st.op === 'access' || !st.op) && (st.cfg.sw.vlan === id) && st.cfg.sw.mode !== 'trunk' && st.op !== 'trunk'; }).map(shortIf);
      const chunks = []; for (let i = 0; i < Math.max(1, ports.length); i += 4) chunks.push(ports.slice(i, i + 4).join(', '));
      out.push(String(id).padEnd(5) + name.slice(0, 32).padEnd(33) + 'active    ' + (chunks[0] || ''));
      for (const ch of chunks.slice(1)) out.push(' '.repeat(48) + ch);
    }
    out.push('1002 fddi-default                     act/unsup ', '1003 token-ring-default               act/unsup ', '1004 fddinet-default                  act/unsup ', '1005 trnet-default                    act/unsup ');
    return out;
  }
  if (c === 'interfaces trunk') {
    if (!l2) return need();
    const tr = [];
    const seen = new Set();
    for (const p of swPorts(net, n)) { const st = net.l2.port[n][p]; if (st.op !== 'trunk') continue; const name = st.bundled ? 'Port-channel' + st.chan : p; if (seen.has(name)) continue; seen.add(name); tr.push({ name, st }); }
    if (!tr.length) return [];
    const out = ['', 'Port        Mode             Encapsulation  Status        Native vlan'];
    for (const { name, st } of tr) out.push(shortIf(name).padEnd(12) + (st.cfg.sw.mode === 'trunk' ? 'on' : st.cfg.sw.mode).padEnd(17) + (st.cfg.sw.enc === 'dot1q' || st.cfg.sw.mode !== 'trunk' ? (st.cfg.sw.mode === 'trunk' ? '802.1q' : 'n-802.1q') : st.cfg.sw.enc).padEnd(15) + 'trunking'.padEnd(14) + st.cfg.sw.native);
    out.push('', 'Port        Vlans allowed on trunk');
    for (const { name, st } of tr) out.push(shortIf(name).padEnd(12) + (st.cfg.sw.allowed == null ? '1-4094' : listText(st.cfg.sw.allowed)));
    out.push('', 'Port        Vlans allowed and active in management domain');
    for (const { name } of tr) { const st = tr.find((x) => x.name === name).st; const c2 = carries(net, n, st); out.push(shortIf(name).padEnd(12) + listText([...(c2 ? c2.t : []), ...(c2 && c2.u != null ? [c2.u] : [])])); }
    out.push('', 'Port        Vlans in spanning tree forwarding state and not pruned');
    for (const { name } of tr) { const vs = Object.entries((net.stp[n]) || {}).filter(([, S]) => S.ports[name] && S.ports[name].state === 'FWD').map(([vv]) => +vv); out.push(shortIf(name).padEnd(12) + listText(vs)); }
    return out;
  }
  if (c === 'etherchannel summary') {
    if (!l2) return need();
    const chans = Object.values(net.l2.chans).filter((C) => C.dev === n).sort((a, b) => a.id - b.id);
    const out = ['Flags:  D - down        P - bundled in port-channel', '        I - stand-alone s - suspended', '        H - Hot-standby (LACP only)', '        R - Layer3      S - Layer2', '        U - in use      f - failed to allocate aggregator', '', '        M - not in use, minimum links not met', '        u - unsuitable for bundling', '        w - waiting to be aggregated', '        d - default port', '', '        A - formed by Auto LAG', '', '',
      `Number of channel-groups in use: ${chans.length}`, `Number of aggregators:           ${chans.length}`, '', 'Group  Port-channel  Protocol    Ports', '------+-------------+-----------+-----------------------------------------------'];
    for (const C of chans) {
      const up = C.bundled.length > 0;
      const proto = ['active', 'passive'].includes(C.mode) ? 'LACP' : ['desirable', 'auto'].includes(C.mode) ? 'PAgP' : '-';
      out.push(String(C.id).padEnd(7) + `Po${C.id}(${up ? 'SU' : 'SD'})`.padEnd(14) + proto.padEnd(12) + C.members.slice().sort(sortIfs).map((m) => `${shortIf(m)}(${C.state[m] || 'D'})`).join(' '));
    }
    return out;
  }
  if (/^spanning-tree summary/.test(c)) {
    if (!l2) return need();
    const vs = Object.keys(net.stp[n] || {}).map(Number).sort((a, b) => a - b);
    const roots = vs.filter((x) => net.stp[n][x].isRoot).map(vname);
    return [`Switch is in ${P.stp.mode} mode`, `Root bridge for: ${roots.join(', ') || 'none'}`, `EtherChannel misconfig guard            is enabled`, `Portfast Default                        is ${P.stp.pfDefault ? 'enabled' : 'disabled'}`, `PortFast BPDU Guard Default             is ${P.stp.bpduDefault ? 'enabled' : 'disabled'}`, `Pathcost method used                    is short`];
  }
  if (/^spanning-tree/.test(c)) {
    if (!l2) return need();
    const want = v[3] ? +v[3] : null;
    const out = [];
    const vs = Object.keys(net.stp[n] || {}).map(Number).filter((x) => !want || x === want).sort((a, b) => a - b);
    if (want && !vs.length) return [`Spanning tree instance(s) for vlan ${want} does not exist.`];
    for (const vv of vs) {
      const S = net.stp[n][vv];
      const proto = S.mode === 'rapid-pvst' ? 'rstp' : S.mode === 'mst' ? 'mstp' : 'ieee';
      out.push('', vname(vv), `  Spanning tree enabled protocol ${proto}`, `  Root ID    Priority    ${S.root.prio}`, `             Address     ${S.root.mac}`);
      if (S.isRoot) out.push('             This bridge is the root');
      else out.push(`             Cost        ${S.cost}`, `             Port        ${S.ports[S.rootPort].num} (${S.rootPort})`);
      out.push('             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec', '', `  Bridge ID  Priority    ${S.me.prio}  (priority ${S.me.prio - vv} sys-id-ext ${vv})`, `             Address     ${S.me.mac}`, '             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec', '             Aging Time  300 sec', '',
        'Interface           Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------');
      for (const [pn, p] of Object.entries(S.ports).sort((a, b) => (a[0].startsWith('Port') - b[0].startsWith('Port')) || sortIfs(a[0], b[0]))) out.push(shortIf(pn).padEnd(20) + p.role.padEnd(5) + (p.inc ? 'BKN' : p.state).padEnd(4) + String(p.cost).padEnd(10) + `${p.prio}.${p.num}`.padEnd(9) + p.type + (p.inc ? ' *ROOT_Inc' : ''));
    }
    return out.length ? out : ['No spanning tree instance exists.'];
  }
  if (c === 'interfaces status') {
    if (!l2) return need();
    const out = ['', 'Port      Name               Status       Vlan       Duplex  Speed Type'];
    for (const p of swPorts(net, n)) { const st = net.l2.port[n][p]; const I = P.ifs[p]; const status = I.shut ? 'disabled' : st.err ? 'err-disabled' : st.up ? 'connected' : 'notconnect'; out.push(shortIf(p).padEnd(10) + (I.desc || '').slice(0, 18).padEnd(19) + status.padEnd(13) + (st.op === 'trunk' ? 'trunk' : String(I.sw.vlan)).padEnd(11) + (st.up ? 'a-full' : 'auto').padEnd(8) + (st.up ? 'a-1000' : 'auto').padEnd(7) + 'RJ45'); }
    return out;
  }
  if (c === 'errdisable recovery') return ['ErrDisable Reason            Timer Status', '-----------------            --------------', 'bpduguard                    Disabled', '', 'Timer interval: 300 seconds', '', ...(net.errdis.size ? ['Interfaces that will be enabled at the next timeout:', '', 'Interface       Errdisable reason       Time left(sec)', '---------       -----------------       --------------'] : [])];
  if (/^standby/.test(c) || /^vrrp/.test(c)) {
    const proto = c.startsWith('standby') ? 'hsrp' : 'vrrp';
    const recs = [];
    for (const [ifn, gs] of Object.entries((net.fhrp || {})[n] || {})) for (const r of Object.values(gs)) if (r.proto === proto) recs.push({ ifn, r });
    recs.sort((a, b) => sortIfs(a.ifn, b.ifn) || a.r.grp - b.r.grp);
    if (/brief/.test(c)) {
      if (proto === 'hsrp') return ['                     P indicates configured to preempt.', '                     |', 'Interface   Grp  Pri P State   Active          Standby         Virtual IP', ...recs.map(({ ifn, r }) => shortIf(ifn).padEnd(12) + String(r.grp).padEnd(5) + String(r.eff).padEnd(4) + (r.preempt ? 'P ' : '  ') + r.state.padEnd(8) + String(r.active).padEnd(16) + String(r.state === 'Standby' ? 'local' : r.standby).padEnd(16) + (r.vip || 'unknown'))];
      return ['Interface          Grp Pri Time  Own Pre State   Master addr     Group addr', ...recs.map(({ ifn, r }) => shortIf(ifn).padEnd(19) + String(r.grp).padEnd(4) + String(r.eff).padEnd(4) + String(3609 - Math.round(r.eff * 3.9)).padEnd(6) + (r.eff === 255 ? 'Y   ' : '    ') + (r.preempt ? 'Y   ' : '    ') + r.state.padEnd(8) + String(r.active === 'local' ? net.P[n].ifs[ifn].ip : r.active).padEnd(16) + (r.vip || 'unknown'))];
    }
    const out = [];
    for (const { ifn, r } of recs) {
      if (proto === 'hsrp') {
        out.push(`${ifn} - Group ${r.grp}${r.ver === 2 ? ' (version 2)' : ''}`, `  State is ${r.state}`, `    ${r.changes} state change${r.changes === 1 ? '' : 's'}, last state change ${upt(r.since)}`, `  Virtual IP address is ${r.vip || 'unknown'}`, `  Active virtual MAC address is ${r.state === 'Init' ? 'unknown' : vmac(r)}${r.state === 'Active' ? ' (MAC In Use)' : ' (MAC Not In Use)'}`, `    Local virtual MAC address is ${vmac(r)} (v${r.ver} default)`,
          '  Hello time 3 sec, hold time 10 sec', '    Next hello sent in 1.104 secs', `  Preemption ${r.preempt ? 'enabled' : 'disabled'}`, `  Active router is ${r.active}${r.active !== 'local' && r.active !== 'unknown' ? `, priority ${r.activePrio} (expires in 9.216 sec)` : ''}`, `  Standby router is ${r.state === 'Standby' ? 'local' : r.standby}${r.standby !== 'local' && r.standby !== 'unknown' && r.state !== 'Standby' ? `, priority ${r.standbyPrio} (expires in 8.928 sec)` : ''}`,
          `  Priority ${r.eff} (configured ${r.prio})`, ...r.track.map((t) => `    Track object ${t.obj} state ${net.trackUp(n, String(t.obj)) ? 'Up' : 'Down'} decrement ${t.dec}`), `  Group name is "hsrp-${shortIf(ifn)}-${r.grp}" (default)`);
      } else {
        out.push(`${ifn} - Group ${r.grp}`, `  State is ${r.state}`, `  Virtual IP address is ${r.vip || 'unknown'}`, `  Virtual MAC address is ${vmac(r)}`, '  Advertisement interval is 1.000 sec', `  Preemption ${r.preempt ? 'enabled' : 'disabled'}`, `  Priority is ${r.eff}${r.eff !== r.prio && r.eff !== 255 ? ` (configured ${r.prio})` : ''}`, ...r.track.map((t) => `    Track object ${t.obj} state ${net.trackUp(n, String(t.obj)) ? 'Up' : 'Down'} decrement ${t.dec}`), `  Master Router is ${r.active === 'local' ? `${net.P[n].ifs[ifn].ip} (local)` : r.active}, priority is ${r.activePrio}`, '  Master Advertisement interval is 1.000 sec', `  Master Down interval is ${(3 + (256 - r.eff) / 256).toFixed(3)} sec`);
      }
      out.push('');
    }
    return out;
  }
  if (/^ip nat translations/.test(c)) {
    const t = (net.natTab[n] || []).slice();
    for (const s of P.nat.statics) if (!t.some((x) => x.isStatic && x.local === s.local && !x.out)) t.unshift({ local: s.local, global: s.global, isStatic: true, out: null, proto: null });
    if (!t.length) return [];
    const ov = (x) => !x.isStatic && P.nat.dyn.some((r) => r.overload);
    const port = (x, a) => (x.proto === 'icmp' && ov(x) ? a + ':1' : a);
    const row = (pro, a, b, c2, d) => (pro.padEnd(4) + ' ' + a.padEnd(19) + b.padEnd(19) + c2.padEnd(19) + d);
    return ['Pro  Inside global      Inside local       Outside local      Outside global', ...t.map((x) => (x.out ? row(x.proto === 'icmp' ? 'icmp' : '---', port(x, x.global), port(x, x.local), port(x, x.out), port(x, x.out)) : row('---', x.global, x.local, '---', '---'))), ''];
  }
  if (c === 'ip nat statistics') {
    const tab = net.natTab[n] || [], st = net.natStats[n] || { hits: 0, misses: 0 };
    const stat = P.nat.statics.length, dyn = tab.filter((x) => !x.isStatic).length;
    const ins = Object.values(P.ifs).filter((I) => I.nat === 'inside').map((I) => I.name), outs = Object.values(P.ifs).filter((I) => I.nat === 'outside').map((I) => I.name);
    const out = [`Total active translations: ${stat + dyn} (${stat} static, ${dyn} dynamic; ${tab.filter((x) => !x.isStatic && P.nat.dyn.some((r) => r.overload)).length} extended)`, 'Peak translations: ' + (stat + dyn), 'Outside interfaces:', '  ' + (outs.join(', ') || ''), 'Inside interfaces: ', '  ' + (ins.join(', ') || ''), `Hits: ${st.hits}  Misses: ${st.misses}`, 'Expired translations: 0', 'Dynamic mappings:'];
    if (P.nat.dyn.length) out.push('-- Inside Source');
    P.nat.dyn.forEach((r, i) => { out.push(`[Id: ${i + 1}] access-list ${r.acl} ${r.ifn ? 'interface ' + r.ifn : 'pool ' + r.pool} refcount ${tab.filter((x) => !x.isStatic).length}`); if (r.pool && P.nat.pools[r.pool]) { const pl = P.nat.pools[r.pool]; out.push(` pool ${r.pool}: id 1, netmask ${pl.len}`, `\tstart ${pl.start} end ${pl.end}`, '\ttype generic, total addresses ' + (1 + (ipn(pl.end) - ipn(pl.start))) + ', allocated ' + Object.keys(net.natAlloc[n] || {}).length); } });
    return out;
  }
  if (c === 'ntp status') {
    const N = net.ntp[n];
    if (N.stratum >= 16) return ['Clock is unsynchronized, stratum 16, no reference clock', 'nominal freq is 1000.0003 Hz, actual freq is 1000.0003 Hz, precision is 2**10', 'ntp uptime is 0 (1/100 of seconds), resolution is 1000', 'reference time is 00000000.00000000 (00:00:00.000 UTC Mon Jan 1 1900)', 'clock offset is 0.0000 msec, root delay is 0.00 msec', 'root dispersion is 0.00 msec, peer dispersion is 0.00 msec', 'loopfilter state is \'FSET\' (Drift set from file), drift is 0.000000000 s/s', 'system poll interval is 8, never updated.'];
    return [`Clock is synchronized, stratum ${N.stratum}, reference is ${N.ref}`, 'nominal freq is 1000.0003 Hz, actual freq is 1000.0003 Hz, precision is 2**10', 'ntp uptime is 360000 (1/100 of seconds), resolution is 1000', `reference time is E5F1A2B3.4C6A7E8F (${clock()})`, 'clock offset is -0.5000 msec, root delay is 1.00 msec', 'root dispersion is 3.83 msec, peer dispersion is 1.94 msec', 'loopfilter state is \'CTRL\' (Normal Controlled Loop), drift is 0.000000000 s/s', 'system poll interval is 64, last update was 12 sec ago.'];
  }
  if (c === 'ntp associations') {
    const N = net.ntp[n];
    const out = ['', '  address         ref clock       st   when   poll reach  delay  offset   disp'];
    if (P.ntp.master) out.push((N.ref === '127.127.1.1' ? '*~' : ' ~') + '127.127.1.1'.padEnd(16) + '.LOCL.'.padEnd(16) + String(P.ntp.master - 1).padStart(2) + '      6     16   377  0.000   0.000  0.236');
    for (const p of N.peers || []) out.push((N.sys === p.ip ? '*~' : ' ~') + p.ip.padEnd(16) + (p.up ? p.ref : '.INIT.').padEnd(16) + String(p.up ? p.stratum : 16).padStart(2) + (p.up ? '     12     64   377  1.000  -0.500  1.940' : '      -     64     0  0.000   0.000 15937.'));
    out.push(' * sys.peer, # selected, + candidate, - outlyer, x falseticker, ~ configured');
    return out;
  }
  if (c === 'event manager policy registered') {
    const list = Object.values(P.eem);
    if (!list.length) return [];
    const out = ['No.  Class     Type    Event Type          Trap  Time Registered           Secu  Name'];
    list.forEach((a, i) => {
      const et = !a.event ? 'none' : a.event.startsWith('event syslog') ? 'syslog' : a.event.startsWith('event timer') ? 'timer watchdog' : 'none';
      out.push(String(i + 1).padEnd(5) + 'applet    user    ' + et.padEnd(20) + 'Off   ' + clock().slice(0, 24).padEnd(26) + 'none  ' + a.name);
      if (a.event && a.event.startsWith('event syslog')) out.push(` pattern {${a.event.replace(/^event syslog pattern "|"$/g, '')}}`);
      for (const x of a.actions) out.push(` action ${x.label} ${x.kind} "${x.arg}"`);
      out.push('');
    });
    return out;
  }
  if (c === 'platform software yang-management process') {
    if (!P.yang.netconf && !P.yang.restconf) return ['confd            : Not Running', 'nesd             : Not Running', 'syncfd           : Not Running', 'ncsshd           : Not Running', 'dmiauthd         : Not Running', 'nginx            : Not Running', 'ndbmand          : Not Running', 'pubd             : Not Running'];
    const web = P.yang.restconf && dev.cfg.has('ip http secure-server');
    return ['confd            : Running', 'nesd             : Running', 'syncfd           : Running', `ncsshd           : ${P.yang.netconf ? 'Running' : 'Not Running'}`, 'dmiauthd         : Running', `nginx            : ${web ? 'Running' : 'Not Running'}`, 'ndbmand          : Running', 'pubd             : Running'];
  }
  return null;
}
const ipn = (a) => a.split('.').reduce((x, y) => x * 256 + +y, 0);
