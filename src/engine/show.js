// show commands: IOS-style output built from the live network state.
import { renderTree } from './config.js';
import { ip2n, n2ip, netOf, len2mask, classfulLen, shortIf, upt, pad, padL, clock, sortIfs, mask2len } from './util.js';
import { eigrpIfSet, eigrpComposite } from './eigrp.js';
import { areaName } from './ospf.js';
import { show2 } from './show2.js';
import { show6 } from './v6.js';
import { showExt } from './ext.js';

const chk = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return '0x00' + (h & 0xffff).toString(16).toUpperCase().padStart(4, '0'); };
const age = (net, k) => upt(net.since[k] || Date.now() - 60000);
const mac = (dev, ifn) => { let h = 0; for (const c of dev + ifn) h = (h * 33 + c.charCodeAt(0)) >>> 0; const x = (h & 0xffffff).toString(16).padStart(6, '0'); return `5254.00${x.slice(0, 2)}.${x.slice(2)}`; };

export function showCmd(net, dev, v, S) {
  const c = v.slice(1).join(' ');
  const n = dev.name;
  { const r = showExt(net, dev, c, v) || show6(net, dev, c, v) || show2(net, dev, c, v); if (r) return r; }
  if (/^running-config interface /.test(c)) return runIf(net, dev, v[3]);
  if (/^running-config/.test(c)) return runCfg(net, dev);
  if (c === 'startup-config') return dev.startup ? ['Using 1234 out of 262144 bytes', ...runTreeFrom(dev, dev.startup)] : ['startup-config is not present'];
  if (c === 'version') return version(net, dev);
  if (c === 'clock') return [clock()];
  if (c === 'history') return dev.histCanon.slice(-10).map((h) => '  ' + h);
  if (c === 'users') return ['    Line       User       Host(s)              Idle       Location', '*  0 con 0                idle                 00:00:00   ', '', '  Interface    User               Mode         Idle     Peer Address'];
  if (c === 'debugging') return (dev.debugs || []).length ? ['IP routing:', ...(dev.debugs || []).map((d) => `  ${d} debugging is on`)] : [];
  if (c === 'ip interface brief') return ipIntBrief(net, n);
  if (/^ip interface/.test(c)) return ipInterface(net, n, v[3]);
  if (c === 'interfaces description') return intDesc(net, n);
  if (/^interfaces/.test(c)) return interfaces(net, n, v[2]);
  if (/^ip route/.test(c)) return ipRoute(net, n, v.slice(3));
  if (/^ip protocols/.test(c)) return ipProtocols(net, n);
  if (/^(ip eigrp|eigrp address-family ipv4)( vrf \S+)? neighbors/.test(c)) return eigrpNbrs(net, n, c.includes('detail'));
  if (/^ip eigrp topology \d/.test(c)) return eigrpTopo(net, n, true, v[4].includes('/') ? v[4] : `${v[4]}/${mask2len(v[5])}`);
  if (/^(ip eigrp|eigrp address-family ipv4) topology/.test(c)) return eigrpTopo(net, n, c.includes('all-links'));
  if (/^(ip eigrp|eigrp address-family ipv4) interfaces/.test(c)) return eigrpIfs(net, n, c.includes('detail'));
  if (c === 'eigrp protocols') return ipProtocols(net, n, 'eigrp');
  if (c === 'ip ospf') return ospfProc(net, n);
  if (/^ip ospf neighbor/.test(c)) return ospfNbrs(net, n);
  if (c === 'ip ospf interface brief') return ospfIfBrief(net, n);
  if (/^ip ospf interface/.test(c)) return ospfIf(net, n, v[4]);
  if (/^ip ospf database/.test(c)) return ospfDb(net, n, v[4]);
  if (c === 'ip ospf border-routers') return ospfBr(net, n);
  if (c === 'ip ospf virtual-links') return ospfVl(net, n);
  if (/^ip bgp peer-group/.test(c)) return bgpGroups(net, n, v[4]);
  if (/^ip community-list/.test(c)) return Object.entries(net.P[n].clists).filter(([k]) => !v[3] || k === v[3]).flatMap(([k, l]) => [`Named Community standard list ${k}`, ...l.map((e) => `    ${e.act} ${e.list.join(' ')}`)]);
  if (c === 'ip http server status') return ['HTTP server status: ' + (dev.cfg.has('ip http server') ? 'Enabled' : 'Disabled'), 'HTTP server port: 80', `HTTP server authentication method: ${dev.cfg.has('ip http authentication local') ? 'local' : 'enable'}`, `HTTP server access class: ${(dev.cfg.get('ip http access-class') || '0').split(' ').pop()}`, 'HTTP secure server status: ' + (dev.cfg.has('ip http secure-server') ? 'Enabled' : 'Disabled'), 'HTTP secure server port: 443'];
  if (c === 'control-plane host open-ports') { const V = net.P[n].aaa.vty, on = (k) => !V.transport || V.transport.includes(k) || V.transport.includes('all'); return ['Active internet connections (servers and established)', 'Prot               Local Address             Foreign Address                  Service    State', ...[[22, 'SSH-Server', dev.rsa && on('ssh')], [23, 'Telnet', on('telnet')], [80, 'HTTP CORE', dev.cfg.has('ip http server')], [443, 'HTTP CORE', dev.cfg.has('ip http secure-server')], [179, 'BGP', !!net.P[n].bgp]].filter((x) => x[2]).map(([p, s]) => ` tcp${' '.repeat(24 - String(p).length)}*:${p}                         *:0${s.padStart(25)}   LISTEN`)]; }
  if (c === 'archive') return ['The maximum archive configurations allowed is 10.', dev.cfg.find('archive') ? 'Archiving is configured. The trainer does not store old copies.' : 'Archive feature not enabled'];
  if (c === 'ip bgp summary') return bgpSum(net, n);
  if (/^ip bgp neighbors/.test(c)) return bgpNbr(net, n, v[4], v[5]);
  if (/^ip bgp \d/.test(c)) return bgpPrefix(net, n, v[3], v[4]);
  if (c === 'ip bgp') return bgpTable(net, n);
  if (c === 'ip policy') return ['Interface      Route map', ...Object.values(net.P[n].ifs).filter((I) => I.policy).map((I) => pad(shortIf(I.name), 15) + I.policy)];
  if (/^route-map/.test(c)) return routeMaps(net, n, v[2]);
  if (/^ip prefix-list/.test(c)) return prefixLists(net, n, v[3]);
  if (/^(ip )?access-lists/.test(c)) return acls(net, n, v[v.length - 1] === 'access-lists' ? null : v[v.length - 1]);
  if (/^ip sla/.test(c)) return sla(net, n, v[3], v[4]);
  if (/^track/.test(c)) return track(net, n, v[2] && /^\d+$/.test(v[2]) ? v[2] : null, c.includes('brief'));
  if (/^dmvpn/.test(c)) return dmvpn(net, n);
  if (/^ip nhrp/.test(c)) return nhrp(net, n);
  if (c === 'crypto isakmp sa') return isakmpSa(net, n);
  if (c === 'crypto ipsec sa') return ipsecSa(net, n);
  if (c === 'crypto session') return cryptoSession(net, n);
  if (c === 'crypto ipsec profile') return ipsecProfile(net, n);
  if (/^vrf/.test(c)) return vrfs(net, n);
  if (c === 'ip vrf interfaces' || c === 'ip vrf') return vrfIfs(net, n);
  if (c === 'snmp user') return snmpUser(dev);
  if (c === 'snmp group') return snmpGroup(net, n);
  if (c === 'snmp host') return snmpHost(net, n);
  if (c === 'logging') return logging(net, dev);
  if (/^flow monitor/.test(c)) return flowMon(net, dev, v[3], v[4]);
  if (/^flow exporter/.test(c)) return flowExp(net, n, v[3]);
  if (/^flow record/.test(c)) return flowRec(net, n, v[3]);
  if (c === 'policy-map control-plane') return coppShow(net, n);
  if (/^policy-map/.test(c)) return policyMap(net, n, v[2]);
  if (/^class-map/.test(c)) return classMap(net, n);
  if (c === 'ip dhcp binding') return dhcpBind(net, dev);
  if (/^ip dhcp pool/.test(c)) return dhcpPool(net, dev);
  if (c === 'ip ssh') return [`SSH ${dev.rsa ? 'Enabled - version 2.0' : 'Disabled - version 1.99'}`, 'Authentication methods:publickey,keyboard-interactive,password', 'Authentication timeout: 120 secs; Authentication retries: 3', dev.rsa ? `Minimum expected Diffie Hellman key size : 2048 bits` : '%Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).'];
  if (c === 'cdp neighbors') return cdp(net, n);
  return ['% This show command is not simulated in this trainer.'];
}

// ---------- configuration ----------
function runCfg(net, dev) {
  const body = renderTree(dev.cfg);
  const has = (re) => dev.cfg.kids.some((k) => re.test(k.line));
  const head = ['version 15.9'];
  if (!has(/^service timestamps debug/)) head.push('service timestamps debug datetime msec');
  if (!has(/^service timestamps log/)) head.push('service timestamps log datetime msec');
  if (!has(/^service password-encryption/)) head.push('no service password-encryption');
  const lines = [...head, '!', ...body.filter((l) => !/^version |^service timestamps|^no service password/.test(l) || dev.cfg.kids.some((k) => k.line === l.trim()))];
  const out = ['Building configuration...', '', `Current configuration : ${lines.join('\n').length + 120} bytes`, '!', `! Last configuration change at ${clock().slice(1).replace(/\.\d+/, '')}`, '!', ...dedupBang(lines), '!', 'end', ''];
  return out;
}
function dedupBang(lines) { const o = []; for (const l of lines) { if (l === '!' && o[o.length - 1] === '!') continue; o.push(l); } return o; }
function runTreeFrom(dev, json) { try { const { Node } = dev.cfg.constructor ? { Node: dev.cfg.constructor } : {}; const t = Node.from(JSON.parse(json)); return ['!', 'version 15.9', ...dedupBang(renderTree(t)), 'end']; } catch (e) { return []; } }
function runIf(net, dev, ifn) {
  const s = dev.cfg.find('interface ' + ifn);
  if (!s) return [' ^', "% Invalid input detected at '^' marker."];
  const tmp = new s.constructor('', null, true); tmp.kids = [s];
  const body = renderTree(tmp).filter((l) => l !== '!');
  return ['Building configuration...', '', `Current configuration : ${body.join('\n').length + 2} bytes`, '!', ...body, 'end', ''];
}
function version(net, dev) {
  if (dev.l2) return ['Cisco IOS Software, vios_l2 Software (vios_l2-ADVENTERPRISEK9-M), Experimental Version 15.2(20200924:215240) [sweickge-sep24-2020-l2iol-release 135]', 'Technical Support: http://www.cisco.com/techsupport', '', `${dev.hostname} uptime is 1 hour, 12 minutes`, 'System image file is "flash0:/vios_l2-adventerprisek9-m"', '', 'cisco IOSv (revision 1.0) with 1031716K/37888K bytes of memory.', `${dev.ports.length} Gigabit Ethernet interfaces`, '', 'Configuration register is 0x101', ''];
  return ['Cisco IOS Software, IOSv Software (VIOS-ADVENTERPRISEK9-M), Version 15.9(3)M6, RELEASE SOFTWARE (fc1)', 'Technical Support: http://www.cisco.com/techsupport', '',
    'ROM: Bootstrap program is IOSv', '', `${dev.hostname} uptime is 1 hour, 12 minutes`, 'System returned to ROM by reload', 'System image file is "flash0:/vios-adventerprisek9-m"', '',
    'Cisco IOSv (revision 1.0) with 460137K/62464K bytes of memory.', `${dev.ports.length} Gigabit Ethernet interfaces`, '256K bytes of non-volatile configuration memory.', '', 'Configuration register is 0x0', ''];
}

// ---------- interfaces ----------
function ifList(net, n) { return Object.keys(net.P[n].ifs).sort(sortIfs); }
function stateWords(net, n, ifn) {
  const s = net.ifst[n][ifn] || {};
  const I = net.P[n].ifs[ifn];
  if (I.shut) return ['administratively down', 'down'];
  if (s.err) return ['down', 'down (err-disabled)'];
  return [s.proto ? 'up' : (/^Tunnel/.test(ifn) ? 'up' : 'down'), s.proto ? 'up' : 'down'];
}
function ipIntBrief(net, n) {
  const out = ['Interface                  IP-Address      OK? Method Status                Protocol'];
  for (const ifn of ifList(net, n)) {
    const I = net.P[n].ifs[ifn];
    const [st, pr] = stateWords(net, n, ifn);
    out.push(ifn.padEnd(27) + (I.ip || 'unassigned').padEnd(16) + 'YES ' + (I.ip ? 'manual' : 'unset').padEnd(7) + st.padEnd(22) + pr);
  }
  return out;
}
function intDesc(net, n) {
  const out = ['Interface                      Status         Protocol Description'];
  for (const ifn of ifList(net, n)) { const I = net.P[n].ifs[ifn]; const [st, pr] = stateWords(net, n, ifn); out.push(pad(shortIf(ifn), 30) + pad(st === 'administratively down' ? 'admin down' : st, 14) + pad(pr, 8) + (I.desc || '')); }
  return out;
}
function interfaces(net, n, only) {
  const out = [];
  for (const ifn of ifList(net, n)) {
    if (only && ifn !== only) continue;
    const I = net.P[n].ifs[ifn];
    const [st, pr] = stateWords(net, n, ifn);
    out.push(`${ifn} is ${st}, line protocol is ${pr} `);
    if (/^Tunnel/.test(ifn)) out.push('  Hardware is Tunnel');
    else if (/^Loopback/.test(ifn)) out.push('  Hardware is Loopback');
    else out.push(`  Hardware is iGbE, address is ${mac(n, ifn)} (bia ${mac(n, ifn)})`);
    if (I.desc) out.push(`  Description: ${I.desc}`);
    if (I.ip) out.push(`  Internet address is ${I.ip}/${I.len}`);
    out.push(`  MTU ${/^Tunnel/.test(ifn) ? 17916 : /^Loopback/.test(ifn) ? 1514 : 1500} bytes, BW ${I.bw} Kbit/sec, DLY ${I.delay} usec, `, '     reliability 255/255, txload 1/255, rxload 1/255');
    if (/^Tunnel/.test(ifn)) {
      const src = I.tun.src;
      const sI = src && (/^\d/.test(src) ? null : net.P[n].ifs[src]);
      out.push(`  Encapsulation TUNNEL, loopback not set`, '  Keepalive not set');
      out.push(`  Tunnel linestate evaluation ${pr}`);
      out.push(`  Tunnel source ${sI && sI.ip ? sI.ip + ' (' + src + ')' : src || 'UNKNOWN'}${I.tun.dst ? ', destination ' + I.tun.dst : ''}`);
      out.push(`  Tunnel protocol/transport ${I.tun.mgre ? 'multi-GRE/IP' : 'GRE/IP'}`, `    Key ${I.tun.key != null ? '0x' + I.tun.key.toString(16).toUpperCase() + ', ' : 'disabled, '}sequencing disabled`);
      if (I.tun.prot) out.push(`  Tunnel protection via IPSec (profile "${I.tun.prot}")`);
    } else out.push('  Encapsulation ARPA, loopback not set', '  Keepalive set (10 sec)');
    out.push('  Last input 00:00:01, output 00:00:00, output hang never', '  5 minute input rate 0 bits/sec, 0 packets/sec');
  }
  return out.length ? out : ["% Invalid input detected at '^' marker."];
}
function ipInterface(net, n, only) {
  const out = [];
  for (const ifn of ifList(net, n)) {
    if (only && ifn !== only) continue;
    const I = net.P[n].ifs[ifn];
    const [st, pr] = stateWords(net, n, ifn);
    out.push(`${ifn} is ${st}, line protocol is ${pr}`);
    if (!I.ip) { out.push('  Internet protocol processing disabled'); continue; }
    out.push(`  Internet address is ${I.ip}/${I.len}`, '  Broadcast address is 255.255.255.255', '  Address determined by non-volatile memory', `  MTU is ${I.mtu || 1500} bytes`);
    out.push(I.helpers.length ? `  Helper address${I.helpers.length > 1 ? 'es are' : ' is'} ${I.helpers.join(', ')}` : '  Helper address is not set');
    if (I.vrf) out.push(`  VPN Routing/Forwarding "${I.vrf}"`);
    out.push(`  Outgoing access list is ${I.accOut || 'not set'}`, `  Inbound  access list is ${I.accIn || 'not set'}`, '  Proxy ARP is enabled', '  ICMP redirects are always sent');
    if (I.urpf) {
      const k = n + '|' + ifn;
      out.push(`  IP verify source reachable-via ${I.urpf.mode === 'rx' ? 'RX' : 'ANY'}${I.urpf.allowDefault ? ', allow default' : ''}`, `   ${net.urpfDrops[k] || 0} verification drops`, '   0 suppressed verification drops', '   0 verification drop-rate');
    }
    out.push(`  Policy routing is ${I.policy ? 'enabled, using route map ' + I.policy : 'disabled'}`);
    if (I.mss) out.push(`  TCP Adjust MSS is ${I.mss}`);
    const feats = [I.policy ? 'Policy Routing' : null, I.urpf ? 'Verify Unicast Reverse-Path' : null, I.flowIn ? 'Netflow(v9)' : null, I.accIn ? 'Access List' : null, 'MCI Check'].filter(Boolean);
    out.push(`  Input features: ${feats.join(', ')}`);
  }
  return out.length ? out : ["% Invalid input detected at '^' marker."];
}

// ---------- routing table ----------
const CODES = ['Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP', '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area ',
  '       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2', '       E1 - OSPF external type 1, E2 - OSPF external type 2',
  '       i - IS-IS, su - IS-IS summary, L1 - IS-IS level-1, L2 - IS-IS level-2', '       ia - IS-IS inter area, * - candidate default, U - per-user static route',
  '       o - ODR, P - periodic downloaded static route, H - NHRP, l - LISP', '       a - application route', '       + - replicated route, % - next hop override, p - overrides from PfR', ''];
function routeLines(net, n, vrf, r, sub) {
  const code = r.len === 0 ? r.code.replace(/^(\w)( ?)/, '$1*') .replace('* ', '*') : r.code;
  const pfx = sub ? `${r.net}${sub === 'var' ? '/' + r.len : ''}` : `${r.net}/${r.len}`;
  const lead = pad(code, sub ? 9 : 6).slice(0, Math.max(code.length + 1, sub ? 9 : 6)) + pfx;
  const ak = `rt|${n}|${vrf}|${r.net}/${r.len}|${r.code}`;
  const a = upt(net.routeSince(ak));
  if (r.code === 'C' || r.code === 'L') return [`${lead} is directly connected, ${r.nhs[0].ifn}`];
  if (r.summary) return [`${lead} is a summary, ${a}, Null0`];
  if (r.agg) return [`${lead} [${r.ad}/0] via 0.0.0.0, ${a}, Null0`];
  if (r.nhs[0].ifn === 'Null0') return [`${lead} is directly connected, Null0`];
  const out = [];
  r.nhs.forEach((h, i) => {
    const via = r.code === 'S' ? (h.ip ? `via ${h.ip}${h.ifn ? ', ' + h.ifn : ''}` : `is directly connected, ${h.ifn}`) : (r.code === 'B' ? `via ${h.ip}, ${a}` : `via ${h.ip}, ${a}, ${h.ifn}`);
    const txt = r.code === 'S' && !h.ip ? via : `[${r.ad}/${r.metric}] ${via}`;
    out.push(i === 0 ? `${lead} ${txt}` : `${' '.repeat(lead.length)} ${txt}`);
  });
  return out;
}
function ipRoute(net, n, args) {
  let vrf = '';
  if (args[0] === 'vrf') { vrf = args[1]; args = args.slice(2); if (!net.P[n].vrfs.has(vrf)) return [`% IP routing table ${vrf} does not exist`]; }
  const list = (net.rib[n] && net.rib[n][vrf]) || [];
  if (args[0] && /^\d/.test(args[0])) return routeDetail(net, n, vrf, args[0], args[1]);
  const filt = { connected: (r) => r.code === 'C' || r.code === 'L', static: (r) => r.code === 'S', ospf: (r) => r.src === 'ospf', eigrp: (r) => r.src === 'eigrp', bgp: (r) => r.src === 'bgp', nhrp: (r) => r.src === 'nhrp' }[args[0]];
  const out = [];
  if (vrf) out.push('', `Routing Table: ${vrf}`);
  if (args[0] === 'summary') return [`IP routing table name is ${vrf || 'default'} (0x0)`, 'Route Source    Networks    Subnets     Replicates  Overhead    Memory (bytes)', ...['connected', 'static', 'eigrp', 'ospf', 'bgp'].map((s) => pad(s, 16) + pad(0, 12) + pad(list.filter((r) => r.src === s).length, 12) + pad(0, 12) + pad(0, 12) + '0'), `Total           0           ${list.length}`];
  out.push(...CODES);
  const def = list.find((r) => r.len === 0);
  if (def) { const h = def.nhs[0]; out.push(`Gateway of last resort is ${h.ip || '0.0.0.0'} to network 0.0.0.0`, ''); } else out.push('Gateway of last resort is not set', '');
  const shown = list.filter((r) => !filt || filt(r)).sort((a, b) => ip2n(a.net) - ip2n(b.net) || a.len - b.len || (a.code === 'C' ? -1 : 1));
  // group by classful network like IOS does
  const groups = new Map();
  for (const r of shown) { const cl = classfulLen(r.net); const major = r.len >= cl ? netOf(r.net, cl) + '/' + cl : null; const k = major || ('x' + r.net + r.len); if (!groups.has(k)) groups.set(k, { major, cl, rs: [] }); groups.get(k).rs.push(r); }
  for (const g of groups.values()) {
    if (!g.major || (g.rs.length === 1 && g.rs[0].len === g.cl)) { for (const r of g.rs) out.push(...routeLines(net, n, vrf, r, null)); continue; }
    const masks = new Set(g.rs.map((r) => r.len));
    if (masks.size === 1) { out.push(`      ${g.major.split('/')[0]}/${[...masks][0]} is subnetted, ${g.rs.length} subnets`); for (const r of g.rs) out.push(...routeLines(net, n, vrf, r, 'one')); }
    else { out.push(`      ${g.major} is variably subnetted, ${g.rs.length} subnets, ${masks.size} masks`); for (const r of g.rs) out.push(...routeLines(net, n, vrf, r, 'var')); }
  }
  return out;
}
function routeDetail(net, n, vrf, ip, mask) {
  const list = (net.rib[n] && net.rib[n][vrf]) || [];
  let r;
  if (mask) r = list.find((x) => x.net === ip && x.len === mask2len(mask));
  else r = net.lookup(n, vrf, ip);
  if (!r) return ['% Network not in table'];
  const src = r.src === 'connected' ? 'connected' : r.src === 'static' ? 'static' : r.src === 'eigrp' ? `eigrp ${r.asn}` : r.src === 'ospf' ? `ospf ${r.pid}` : r.src === 'bgp' ? `bgp ${net.P[n].bgp.asn}` : 'nhrp';
  const out = [`Routing entry for ${r.net}/${r.len}${r.len === 0 ? ', supernet' : ''}`];
  const ext = /^O (E|N)/.test(r.code);
  let known = `  Known via "${src}", distance ${r.ad}, metric ${r.metric}`;
  if (r.code === 'O') known += ', type intra area';
  else if (r.code === 'O IA') known += ', type inter area';
  else if (r.code === 'D EX' || (r.code === 'B' && r.bgp && r.bgp.ebgp)) known += ', type external';
  else if (r.code === 'D' && !r.summary) known += ', type internal';
  else if (r.code === 'B') known += ', type internal';
  if (r.len === 0) known += ', candidate default path';
  out.push(known);
  if (ext) out.push(`  Tag ${r.tag || 0}, type ${r.code.includes('N') ? 'NSSA extern' : 'extern'} ${r.code.endsWith('1') ? 1 : 2}, forward metric ${r.fwd ?? 1}`);
  if (r.code === 'C' || r.code === 'L') { out.push('  Routing Descriptor Blocks:', `  * directly connected, via ${r.nhs[0].ifn}`, '      Route metric is 0, traffic share count is 1'); return out; }
  if (r.summary || r.nhs[0].ifn === 'Null0') { out.push('  Routing Descriptor Blocks:', '  * directly connected, via Null0', `      Route metric is ${r.metric}, traffic share count is 1`); return out; }
  const k = `rt|${n}|${vrf}|${r.net}/${r.len}|${r.code}`;
  const t = upt(net.routeSince(k));
  if (r.nhs[0].ip) out.push(`  Last update from ${r.nhs[0].ip}${r.nhs[0].ifn ? ' on ' + r.nhs[0].ifn : ''}, ${t} ago`);
  out.push('  Routing Descriptor Blocks:');
  r.nhs.forEach((h, i) => {
    const from = r.src === 'ospf' ? `, from ${h.adv || r.adv || h.ip}` : r.src === 'bgp' ? `, from ${h.ip}` : '';
    out.push(`  ${i === 0 ? '*' : ' '} ${h.ip || 'directly connected'}${from}, ${t} ago${h.ifn ? ', via ' + h.ifn : ''}`);
    out.push(`      Route metric is ${r.metric}, traffic share count is 1`);
    if (r.src === 'eigrp') out.push(`      Total delay is ${r.delay ?? 0} microseconds, minimum bandwidth is ${r.bw ?? 0} Kbit`, '      Reliability 255/255, minimum MTU 1500 bytes', `      Loading 1/255, Hops ${r.hops ?? 1}`);
    if (r.tag) out.push(`      Route tag ${r.tag}`);
  });
  if (r.src === 'bgp') out.push(`      AS Hops ${r.bgp.path.length}`, '      MPLS label: none');
  return out;
}

// ---------- routing protocols summary ----------
const distRules = (l) => (l.length ? ['    Address         Wild mask       Distance  List', ...l.map((d) => `    ${pad(d.ip, 16)}${pad(d.wild, 16)}${padL(d.ad, 8)}  ${d.acl || ''}`)] : []);
function ipProtocols(net, n, only) {
  const out = ['*** IP Routing is NSF aware ***', ''];
  const P = net.P[n];
  for (const E of net.eig[n] || []) {
    const I = E.inst;
    out.push(`Routing Protocol is "eigrp ${I.asn}"`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set', '  Default networks flagged in outgoing updates', '  Default networks accepted from incoming updates');
    if (I.redist.length) out.push(`  Redistributing: ${I.redist.map((r) => r.src + (r.id ? ' ' + r.id : '')).join(', ')}`);
    out.push(I.named ? `  EIGRP-IPv4 VR(${I.name}) Address-Family Protocol for AS(${I.asn})` : `  EIGRP-IPv4 Protocol for AS(${I.asn})`);
    out.push(`    Metric weight K1=1, K2=0, K3=1, K4=0, K5=0${I.named ? ' K6=0' : ''}`);
    if (I.named) out.push('    Metric rib-scale 128', '    Metric version 64bit');
    out.push('    Soft SIA disabled', '    NSF-aware route hold timer is 240', `    Router-ID: ${E.rid}`);
    if (I.stub) out.push(`    Stub, ${[...I.stub].join(', ')}`);
    out.push('    Topology : 0 (base) ', '      Active Timer: 3 min', `      Distance: internal ${I.distance[0]} external ${I.distance[1]}`, `      Maximum path: ${I.maxPaths}`, '      Maximum hopcount 100', `      Maximum metric variance ${I.variance}`, '');
    out.push('  Automatic Summarization: disabled', `  Maximum path: ${I.maxPaths}`, '  Routing for Networks:');
    for (const x of I.nets) out.push(`    ${x.ip}${x.wild ? '/' + (32 - Math.log2(ip2n(x.wild) + 1)) : ''}`);
    const pas = Object.values(P.ifs).filter((x) => E.ifs.includes(x.name) && eigrpIfSet(I, x).passive).map((x) => x.name);
    if (pas.length) { out.push('  Passive Interface(s):'); for (const p of pas) out.push(`    ${p}`); }
    out.push('  Routing Information Sources:', '    Gateway         Distance      Last Update');
    for (const nb of E.nbrs) out.push(`    ${pad(nb.ip, 15)}${padL(I.distance[0], 8)}      ${age(net, `eigrp|${n}|${I.asn}|${nb.ip}|${nb.ifn}`)}`);
    out.push(`  Distance: internal ${I.distance[0]} external ${I.distance[1]}`, ...distRules(I.distSrc), '');
  }
  if (only === 'eigrp') return out;
  for (const R of v2(net, n)) {
    const o = R.o;
    out.push(`Routing Protocol is "ospf ${o.pid}"`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set', `  Router ID ${R.rid}`);
    if (R.abr) out.push('  It is an area border router');
    if (R.asbr) out.push('  It is an autonomous system boundary router');
    if (o.redist.length) out.push(`  Redistributing External Routes from,`, ...o.redist.map((r) => `    ${r.src}${r.id ? ' ' + r.id : ''}${r.src !== 'connected' ? ' with metric mapped to ' + (r.metric ? r.metric[0] : 20) : ''}, includes subnets in redistribution`));
    const types = [...R.areas].map((a) => (o.areas[a] || {}).type || 'normal');
    out.push(`  Number of areas in this router is ${R.areas.size}. ${types.filter((t) => t === 'normal').length} normal ${types.filter((t) => t === 'stub').length} stub ${types.filter((t) => t === 'nssa').length} nssa`, '  Maximum path: 4', '  Routing for Networks:');
    for (const x of o.nets) out.push(`    ${x.ip} ${x.wild} area ${areaName(x.area)}`);
    const ifa = R.ifs.filter((x) => x.I.ospf.pid === o.pid && x.I.ospf.area != null);
    if (ifa.length) { out.push('  Routing on Interfaces Configured Explicitly (Area ' + areaName(ifa[0].area) + '):'); for (const x of ifa) out.push(`    ${x.ifn}`); }
    const pas = R.ifs.filter((x) => x.passive).map((x) => x.ifn);
    if (pas.length) { out.push('  Passive Interface(s):'); for (const p of pas) out.push(`    ${p}`); }
    out.push('  Routing Information Sources:', '    Gateway         Distance      Last Update');
    for (const nb of R.nbrs) out.push(`    ${pad(nb.rid, 15)}${padL(o.distance, 8)}      ${age(net, `ospf|${n}|${o.pid}|${nb.rid}|${nb.ifn}`)}`);
    out.push(Object.keys(o.dist).length ? `  Distance: intra-area ${o.dist['intra-area'] || o.distance} inter-area ${o.dist['inter-area'] || o.distance} external ${o.dist.external || o.distance}` : `  Distance: (default is ${o.distance})`, ...distRules(o.distSrc), '');
  }
  const B = net.bgp[n];
  if (B) {
    const cfg = P.bgp;
    out.push(`Routing Protocol is "bgp ${B.asn}"`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set', '  IGP synchronization is disabled', '  Automatic route summarization is disabled');
    if (cfg.redist.length) out.push(`  Redistributing: ${cfg.redist.map((r) => r.src + (r.id ? ' ' + r.id : '')).join(', ')}`);
    out.push('  Neighbor(s):', '    Address          FiltIn FiltOut DistIn DistOut Weight RouteMap');
    for (const nb of Object.values(cfg.nbrs)) out.push(`    ${pad(nb.ip, 16)} ${pad(nb.plIn ? 'PL' : '', 6)} ${pad(nb.plOut ? 'PL' : '', 7)} ${pad('', 6)} ${pad('', 7)} ${pad(nb.weight || '', 6)} ${nb.rmIn || nb.rmOut || ''}`);
    out.push('  Maximum path: 1', '  Routing Information Sources:', '    Gateway         Distance      Last Update');
    for (const p of Object.values(B.peers)) if (p.state === 'Established') out.push(`    ${pad(p.ip, 15)}${padL(cfg.distance[p.ebgp ? 0 : 1], 8)}      ${age(net, `bgp|${n}|${p.ip}`)}`);
    out.push(`  Distance: external ${cfg.distance[0]} internal ${cfg.distance[1]} local ${cfg.distance[2]}`, '');
  }
  return out;
}

// ---------- EIGRP ----------
function eigrpTitle(E, what) { return E.named ? `EIGRP-IPv4 VR(${E.inst.name}) Address-Family ${what} for AS(${E.inst.asn})` : `EIGRP-IPv4 ${what} for AS(${E.inst.asn})`; }
function eigrpNbrs(net, n, detail) {
  const out = [];
  for (const E of net.eig[n] || []) {
    out.push(eigrpTitle(E, 'Neighbors') + (E.inst.vrf ? ` VRF(${E.inst.vrf})` : ''));
    out.push('H   Address                 Interface              Hold Uptime   SRTT   RTO  Q  Seq', '                                                   (sec)         (ms)       Cnt Num');
    E.nbrs.forEach((nb, i) => {
      const k = `eigrp|${n}|${E.inst.asn}|${nb.ip}|${nb.ifn}`;
      out.push(`${pad(i, 3)} ${pad(nb.ip, 23)} ${pad(shortIf(nb.ifn), 22)} ${padL(11 + (i % 4), 3)} ${upt(net.since[k] || Date.now())} ${padL(1 + i, 4)}   ${padL(100, 4)}  0  ${3 + i * 2}`);
      if (detail) { out.push(`   Version 23.0/2.0, Retrans: 0, Retries: 0, Prefixes: ${[...nb.peer.topo.values()].length}`, '   Topology-ids from peer - 0 '); if (nb.stub) out.push(`   Stub Peer Advertising (${[...nb.stub].map((s) => s.toUpperCase()).join(' ')} ) Routes`, '   Suppressing queries'); }
    });
    out.push('');
  }
  return out.length ? out : [];
}
function eigrpTopo(net, n, all, only) {
  const out = [];
  for (const E of net.eig[n] || []) {
    out.push(E.named ? `EIGRP-IPv4 VR(${E.inst.name}) Topology Table for AS(${E.inst.asn})/ID(${E.rid})` : `EIGRP-IPv4 Topology Table for AS(${E.inst.asn})/ID(${E.rid})`);
    out.push('Codes: P - Passive, A - Active, U - Update, Q - Query, R - Reply,', '       r - reply Status, s - sia Status ', '');
    const sums = new Map();
    for (const ifn of E.ifs) for (const s of eigrpIfSet(E.inst, net.P[n].ifs[ifn]).summ) sums.set(s.net + '/' + s.len, s);
    const ents = [...E.topo.values()];
    for (const s of sums.values()) if (!E.topo.has(s.net + '/' + s.len)) ents.push({ net: s.net, len: s.len, summ: true });
    ents.sort((a, b) => ip2n(a.net) - ip2n(b.net) || a.len - b.len);
    if (only && !ents.some((x) => `${x.net}/${x.len}` === only)) { out.push(`% Topology entry for ${only} not found`); continue; }
    for (const ent of ents) {
      if (only && `${ent.net}/${ent.len}` !== only) continue;
      if (ent.summ) {
        const rr = (net.rib[n][E.inst.vrf] || []).find((r) => r.summary && r.net === ent.net && r.len === ent.len);
        if (!rr) continue;
        const fd = E.named ? rr.metric * 128 : rr.metric;
        out.push(`P ${ent.net}/${ent.len}, 1 successors, FD is ${fd}`, `        via Summary (${fd}/0), Null0`);
        continue;
      }
      if (ent.local) {
        out.push(`P ${ent.net}/${ent.len}, 1 successors, FD is ${ent.fd}${ent.local.tag ? ', tag is ' + ent.local.tag : ''}`);
        out.push(ent.local.conn ? `        via Connected, ${ent.local.ifn}` : `        via Redistributed (${ent.fd}/0)`);
        continue;
      }
      if (!ent.best) continue;
      const shown = all ? ent.paths : ent.paths.filter((p) => ent.succ.includes(p) || p.rd < ent.fd);
      out.push(`P ${ent.net}/${ent.len}, ${ent.succ.length} successors, FD is ${ent.fd}${ent.best.tag ? ', tag is ' + ent.best.tag : ''}`);
      for (const p of shown.sort((a, b) => a.fd - b.fd)) out.push(`        via ${p.via} (${p.fd}/${p.rd}), ${p.ifn}`);
    }
    out.push('');
  }
  return out;
}
function eigrpIfs(net, n, detail) {
  const out = [];
  for (const E of net.eig[n] || []) {
    out.push(eigrpTitle(E, 'Interfaces'), '                              Xmit Queue   PeerQ        Mean   Pacing Time   Multicast    Pending', 'Interface              Peers  Un/Reliable  Un/Reliable  SRTT   Un/Reliable   Flow Timer   Routes');
    for (const ifn of E.ifs) {
      const I = net.P[n].ifs[ifn], set = eigrpIfSet(E.inst, I);
      if (set.passive) continue;
      out.push(`${pad(shortIf(ifn), 22)} ${padL(E.nbrs.filter((x) => x.ifn === ifn).length, 5)}        0/0       0/0           1       0/0           50           0`);
      if (detail) {
        out.push('  Hello-interval is 5, Hold-time is 15', `  Split-horizon is ${set.sh ? 'enabled' : 'disabled'}`, '  Next xmit serial <none>', '  Packetized sent/expedited: 3/0', '  Hello\'s sent/expedited: 220/2');
        out.push(set.auth ? `  Authentication mode is ${set.auth.mode === 'hmac-sha-256' ? 'HMAC-SHA-256' : 'md5'}, key-chain is ${set.auth.chain ? '"' + set.auth.chain + '"' : 'not set'}` : '  Authentication mode is not set');
        if (set.summ.length) out.push(...set.summ.map((s) => `  Topology-ids on interface - 0 `), ...set.summ.map((s) => `  Interface has summary ${s.net}/${s.len}`));
      }
    }
    out.push('');
  }
  return out;
}

// ---------- OSPF ----------
function ospfNbrs(net, n) {
  const out = [];
  for (const R of v2(net, n)) {
    if (!out.length) out.push('', 'Neighbor ID     Pri   State           Dead Time   Address         Interface');
    for (const nb of R.nbrs) {
      const x = R.ifs.find((y) => y.ifn === nb.ifn) || { dead: 40 };
      const p2p = nb.role === '-';
      out.push(`${pad(nb.rid, 15)} ${padL(p2p ? 0 : nb.prio, 3)}   ${pad(nb.state + '/' + (p2p ? '  -' : nb.role), 15)} 00:00:${String(x.dead - 5 - (ip2n(nb.rid) % 8)).padStart(2, '0')}    ${pad(nb.ip, 15)} ${nb.ifn}`);
    }
  }
  return out;
}
function ospfIfBrief(net, n) {
  const out = ['Interface    PID   Area            IP Address/Mask    Cost  State Nbrs F/C'];
  for (const R of v2(net, n)) for (const x of R.ifs) {
    const nbrs = R.nbrs.filter((y) => y.ifn === x.ifn);
    out.push(`${pad(shortIf(x.ifn), 12)} ${pad(R.o.pid, 5)} ${pad(areaName(x.area), 15)} ${pad(x.I.ip + '/' + x.I.len, 18)} ${pad(x.cost, 5)} ${pad(x.role === 'DROTH' ? 'DROTH' : x.role, 5)} ${nbrs.filter((y) => y.state === 'FULL').length}/${nbrs.length}`);
  }
  return out;
}
function ospfIf(net, n, only) {
  const out = [];
  for (const R of v2(net, n)) for (const x of R.ifs) {
    if (only && x.ifn !== only) continue;
    const nbrs = R.nbrs.filter((y) => y.ifn === x.ifn);
    out.push(`${x.ifn} is up, line protocol is up `, `  Internet Address ${x.I.ip}/${x.I.len}, Area ${areaName(x.area)}, Attached via ${x.I.ospf.area != null ? 'Interface Enable' : 'Network Statement'}`);
    out.push(`  Process ID ${R.o.pid}, Router ID ${R.rid}, Network Type ${x.nt === 'loopback' ? 'LOOPBACK' : x.nt.toUpperCase().replace(/-/g, '_')}, Cost: ${x.cost}`);
    if (x.nt === 'loopback') { out.push('  Loopback interface is treated as a stub Host'); continue; }
    out.push(`  Transmit Delay is 1 sec, State ${x.role === 'DROTH' ? 'DROTHER' : x.role === 'P2P' ? 'POINT_TO_POINT' : x.role}${x.role !== 'P2P' ? ', Priority ' + x.prio : ''}`);
    if (x.dr) out.push(`  Designated Router (ID) ${x.dr.rid}, Interface address ${x.dr.ip}`);
    if (x.bdr) out.push(`  Backup Designated router (ID) ${x.bdr.rid}, Interface address ${x.bdr.ip}`);
    out.push(`  Timer intervals configured, Hello ${x.hello}, Dead ${x.dead}, Wait ${x.dead}, Retransmit 5`);
    if (x.passive) out.push('    No Hellos (Passive interface) ');
    else out.push(`    Hello due in 00:00:0${(ip2n(x.I.ip) % 9) + 1}`);
    if (x.auth) out.push(x.auth === 'message-digest' || x.auth === 'md5' ? '  Cryptographic authentication enabled' : '  Simple password authentication enabled');
    out.push(`  Neighbor Count is ${nbrs.length}, Adjacent neighbor count is ${nbrs.filter((y) => y.state === 'FULL').length} `);
    for (const nb of nbrs.filter((y) => y.state === 'FULL')) out.push(`    Adjacent with neighbor ${nb.rid}${nb.role === 'DR' ? '  (Designated Router)' : nb.role === 'BDR' ? '  (Backup Designated Router)' : ''}`);
  }
  return out;
}
function ospfProc(net, n) {
  const out = [];
  for (const R of v2(net, n)) {
    const o = R.o;
    out.push(` Routing Process "ospf ${o.pid}" with ID ${R.rid}`, ' Start time: 00:00:04.215, Time elapsed: 01:12:31.004', ' Supports only single TOS(TOS0) routes', ' Supports opaque LSA', ' Supports Link-local Signaling (LLS)', ' Supports area transit capability', ' Supports NSSA (compatible with RFC 3101)');
    if (R.abr) out.push(' It is an area border router');
    if (R.asbr) out.push(' It is an autonomous system boundary router', ' Redistributing External Routes from,', ...o.redist.map((r) => `    ${r.src}${r.id ? ' ' + r.id : ''}, includes subnets in redistribution`));
    out.push(` Router is not originating router-LSAs with maximum metric`, ` Reference bandwidth unit is ${o.ref / 1000} mbps`);
    const types = [...R.areas].map((a) => (o.areas[a] || {}).type || 'normal');
    out.push(` Number of areas in this router is ${R.areas.size}. ${types.filter((t) => t === 'normal').length} normal ${types.filter((t) => t === 'stub').length} stub ${types.filter((t) => t === 'nssa').length} nssa`);
    for (const a of [...R.areas].sort((x, y) => +x - +y)) {
      const at = o.areas[a] || { type: 'normal' };
      out.push(a === '0' ? '    Area BACKBONE(0)' : `    Area ${areaName(a)}`, `        Number of interfaces in this area is ${R.ifs.filter((x) => x.area === a).length}`);
      if (at.type === 'stub') { out.push(at.nosum ? '        It is a stub area, no summary LSA in this area' : '        It is a stub area'); if (R.abr) out.push(`          generates stub default route with cost ${at.cost || 1}`); }
      if (at.type === 'nssa') { out.push(at.nosum ? '        It is a NSSA area, no summary LSA in this area' : '        It is a NSSA area'); if (R.abr) out.push('        Perform type-7/type-5 LSA translation'); }
      out.push(`        Area has ${at.auth ? (at.auth === 'md5' ? 'message digest authentication' : 'simple password authentication') : 'no authentication'}`);
      for (const rg of at.ranges || []) out.push(`        Area ranges are`, `           ${rg.net}/${rg.len} ${rg.noadv ? 'DoNotAdvertise' : 'Active(' + 1 + ') Advertise'}`);
    }
    out.push('');
  }
  return out;
}
function ospfDb(net, n, kind) {
  const out = [];
  for (const R of v2(net, n)) {
    const L = R.lsdb;
    out.push('', `            OSPF Router with ID (${R.rid}) (Process ID ${R.o.pid})`);
    const ag = (s) => padL(30 + (ip2n(s) % 900), 4);
    for (const a of [...R.areas].sort((x, y) => +x - +y)) {
      if (!kind || kind === 'router') {
        out.push('', `		Router Link States (Area ${areaName(a)})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum Link count');
        for (const [X] of [...L.spfOf(R, a)].sort((p, q) => ip2n(p[0].rid) - ip2n(q[0].rid))) out.push(`${pad(X.rid, 15)} ${pad(X.rid, 15)} ${pad(ag(X.rid), 11)} 0x80000004 ${chk(X.rid + a)} ${X.ifs.filter((y) => y.area === a).length}`);
      }
      if (!kind || kind === 'network') {
        const nets = [];
        for (const [X] of L.spfOf(R, a)) for (const x of X.ifs) if (x.area === a && x.role === 'DR' && X.nbrs.some((nb) => nb.ifn === x.ifn)) nets.push({ ip: x.I.ip, rid: X.rid });
        if (nets.length) { out.push('', `		Net Link States (Area ${areaName(a)})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum'); for (const x of nets) out.push(`${pad(x.ip, 15)} ${pad(x.rid, 15)} ${pad(ag(x.ip), 11)} 0x80000001 ${chk(x.ip)}`); }
      }
      if (!kind || kind === 'summary') {
        const sums = [];
        for (const [X] of L.spfOf(R, a)) if (X.abr) for (const s of (L.sums.get(X.dev + '|' + X.o.pid + '|' + a) || [])) sums.push({ ...s, rid: X.rid });
        if (sums.length) { out.push('', `		Summary Net Link States (Area ${areaName(a)})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum'); for (const s of sums.sort((p, q) => ip2n(p.net) - ip2n(q.net))) out.push(`${pad(s.net, 15)} ${pad(s.rid, 15)} ${pad(ag(s.net), 11)} 0x80000001 ${chk(s.net + s.rid)}`); }
      }
      if (!kind || kind === 'nssa-external') {
        const e7 = L.ext7.filter((e) => e.area === a && (L.spfOf(R, a).has(e.from)));
        if (e7.length) { out.push('', `		Type-7 AS External Link States (Area ${areaName(a)})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum Tag'); for (const e of e7) out.push(`${pad(e.net, 15)} ${pad(e.adv, 15)} ${pad(ag(e.net), 11)} 0x80000001 ${chk(e.net + e.adv)} ${e.tag || 0}`); }
      }
    }
    if (!kind || kind === 'external') {
      const normal = [...R.areas].some((a) => !['stub', 'nssa'].includes((R.o.areas[a] || {}).type));
      const e5 = normal ? [...L.ext5, ...L.translated] : [];
      if (e5.length) { out.push('', '		Type-5 AS External Link States', '', 'Link ID         ADV Router      Age         Seq#       Checksum Tag'); for (const e of e5) out.push(`${pad(e.net, 15)} ${pad(e.adv, 15)} ${pad(ag(e.net), 11)} 0x80000001 ${chk(e.net + e.adv)} ${e.tag || 0}`); }
    }
  }
  return out;
}
function ospfVl(net, n) {
  const out = [];
  for (const R of v2(net, n)) (R.vlinks || []).forEach((v, i) => {
    out.push(`Virtual Link OSPF_VL${i} to router ${v.rid} is ${v.up ? 'up' : 'down'}`, '  Run as demand circuit', '  DoNotAge LSA allowed.', `  Transit area ${areaName(v.area)}${v.up ? `, via interface ${v.hops[0].ifn}` : ''}`, ` Topology-MTID    Cost    Disabled     Shutdown      Topology Name`, `        0          ${v.up ? v.cost : 65535}       no          no            Base`, `  Transmit Delay is 1 sec, State ${v.up ? 'POINT_TO_POINT' : 'DOWN'},`, '  Timer intervals configured, Hello 10, Dead 40, Wait 40, Retransmit 5');
    if (v.up) out.push('    Hello due in 00:00:04', '    Adjacency State FULL (Hello suppressed)');
  });
  return out;
}
const v2 = (net, n) => (net.osp[n] || []).filter((R) => !R.o.v3);
function bgpGroups(net, n, only) {
  const P = net.P[n]; if (!P.bgp) return ['% BGP not active'];
  return Object.values(P.bgp.groups).filter((g) => !only || g.ip === only).flatMap((g) => [`BGP peer-group is ${g.ip}${g.ras ? `,  remote AS ${g.ras}` : ''}`, '  BGP version 4', ...(g.rrc ? ['  Route-Reflector Client'] : []), ...(g.us ? [`  Update source is ${g.us}`] : []), ...(g.nhs ? ['  NEXT_HOP is always this router for eBGP paths'] : []), `  Members: ${Object.values(P.bgp.nbrs).filter((x) => x.pg === g.ip).map((x) => x.ip).join(' ') || 'none'}`]);
}
function ospfBr(net, n) {
  const out = [];
  for (const R of v2(net, n)) {
    out.push('', `            OSPF Router with ID (${R.rid}) (Process ID ${R.o.pid})`, '', '		Base Topology (MTID 0)', '', '		Internal Router Routing Table', 'Codes: i - Intra-area route, I - Inter-area route', '');
    for (const a of R.areas) for (const [X, v] of R.lsdb.spfOf(R, a)) if (X !== R && (X.abr || X.asbr) && v.hops[0]) out.push(`i ${X.rid} [${v.d}] via ${v.hops[0].ip}, ${v.hops[0].ifn}, ${X.abr ? 'ABR' : ''}${X.abr && X.asbr ? '/' : ''}${X.asbr ? 'ASBR' : ''}, Area ${areaName(a)}, SPF 4`);
  }
  return out;
}

// ---------- BGP ----------
const pfxStr = (net, len) => (len === 0 ? '0.0.0.0' : len === classfulLen(net) ? net : `${net}/${len}`);
function bgpLine(p, best, first, ent, rf) {
  // as on IOS, a path with an unreachable next hop keeps its * but is never best
  const st = (ent && ent.supp ? 's' : '*') + (p === best ? (rf ? 'r>' : '>') : ' ') + (!p.local && !p.ebgp ? 'i' : ' ');
  const status = ' ' + st.replace(/\s+$/, '').padEnd(4);
  const lp = !p.local && (!p.ebgp || p.lp !== 100) ? String(p.lp ?? 100) : '';
  const med = p.med != null ? String(p.med) : '';
  return status + pad(first ? pfxStr(ent.net, ent.len) : '', 17) + pad(p.nh, 20) + padL(med, 6) + padL(lp, 7) + padL(p.weight, 7) + ' ' + [...p.path, p.origin].join(' ');
}
const BGPHEAD = (B) => [`BGP table version is ${7 + B.table.size}, local router ID is ${B.rid}`, 'Status codes: s suppressed, d damped, h history, * valid, > best, i - internal, ', '              r RIB-failure, S Stale, m multipath, b backup-path, f RT-Filter, ', '              x best-external, a additional-path, c RIB-compressed, ', '              t secondary path, L long-lived-stale,', 'Origin codes: i - IGP, e - EGP, ? - incomplete', 'RPKI validation codes: V valid, I invalid, N Not found', '', '     Network          Next Hop            Metric LocPrf Weight Path'];
function bgpTable(net, n) {
  const B = net.bgp[n];
  if (!B) return ['% BGP not active'];
  const out = BGPHEAD(B);
  const ents = [...B.table.values()].sort((a, b) => ip2n(a.net) - ip2n(b.net) || a.len - b.len);
  for (const ent of ents) {
    const ps = ent.paths.slice().sort((a, b) => (a === ent.best ? -1 : b === ent.best ? 1 : 0));
    const rr = net.rib[n][''].find((r) => r.net === ent.net && r.len === ent.len);
    const rf = ent.best && !ent.best.local && rr && rr.src !== 'bgp';
    ps.forEach((p, i) => out.push(bgpLine(p, ent.best, i === 0, ent, rf)));
  }
  return out;
}
function bgpSum(net, n) {
  const B = net.bgp[n];
  if (!B) return ['% BGP not active'];
  const paths = [...B.table.values()].reduce((s, e) => s + e.paths.length, 0);
  const out = [`BGP router identifier ${B.rid}, local AS number ${B.asn}`, `BGP table version is ${7 + B.table.size}, main routing table version ${7 + B.table.size}`, `${B.table.size} network entries using ${B.table.size * 144} bytes of memory`, `${paths} path entries using ${paths * 84} bytes of memory`, '', 'Neighbor        V           AS MsgRcvd MsgSent   TblVer  InQ OutQ Up/Down  State/PfxRcd'];
  for (const p of Object.values(B.peers).sort((a, b) => ip2n(a.ip) - ip2n(b.ip))) {
    const up = p.state === 'Established';
    const k = `bgp|${n}|${p.ip}`;
    out.push(`${pad(p.ip, 15)} 4 ${padL(p.ras || '?', 12)} ${padL(up ? 12 + (ip2n(p.ip) % 20) : 0, 7)} ${padL(up ? 14 + (ip2n(p.ip) % 17) : 0, 7)} ${padL(up ? 7 + B.table.size : 1, 8)}    0    0 ${pad(net.since[k] && (up || net.prev) ? upt(p.up || net.since[k]) : 'never', 8)} ${up ? padL(p.pfx, 8) : p.state}`);
  }
  return out;
}
function bgpNbr(net, n, ip, what) {
  const B = net.bgp[n];
  if (!B) return ['% BGP not active'];
  const ps = Object.values(B.peers).filter((p) => !ip || p.ip === ip);
  if (!ps.length) return ['% No such neighbor or address family'];
  if (what) {
    const p = ps[0];
    if (what === 'received-routes' && !p.cfg.soft) return [`% Inbound soft reconfiguration not enabled on ${ip}`];
    const out = BGPHEAD(B);
    const local = (a) => { const e = B.table.get(a.net + '/' + a.len); return e && e.best ? e.best : { ...a, valid: true, weight: 0, path: [] }; };
    const list = what === 'advertised-routes' ? (B.sent[ip] || []).map((a) => ({ ...local(a), net: a.net, len: a.len })) : (B.adjIn[ip] || []).map((a) => ({ ...a, valid: true }));
    for (const a of list) out.push(bgpLine(a, a, true, a, false));
    out.push('', `Total number of prefixes ${list.length} `);
    return out;
  }
  const out = [];
  for (const p of ps) {
    const up = p.state === 'Established';
    out.push(`BGP neighbor is ${p.ip},  remote AS ${p.ras}, ${p.ras === B.asn ? 'internal' : 'external'} link`, `  BGP version 4, remote router ID ${up ? p.peerRid : '0.0.0.0'}`, `  BGP state = ${p.state}${up ? ', up for ' + upt(p.up || Date.now()) : ''}`);
    if (!up) out.push('  Last read never, last write never, hold time is 180, keepalive interval is 60 seconds');
    if (up) out.push('  Neighbor sessions:', '    1 active, is not multisession capable (disabled)', '  Neighbor capabilities:', '    Route refresh: advertised and received(new)', '    Four-octets ASN Capability: advertised and received');
    if (p.cfg.pg) out.push(` Member of peer-group ${p.cfg.pg} for session parameters`);
    if (p.cfg.rrc) out.push('  Route-Reflector Client');
    if (p.cfg.maxpfx) out.push(`  Maximum prefixes allowed ${p.cfg.maxpfx}${p.cfg.maxwarn ? ' (warning-only)' : ''}`);
    if (p.cfg.us) out.push(`  Update source is ${p.cfg.us}`);
    if (p.cfg.nhs) out.push('  NEXT_HOP is always this router for eBGP paths');
    if (p.cfg.rmIn) out.push(`  Route map for incoming advertisements is ${p.cfg.rmIn}`);
    if (p.cfg.rmOut) out.push(`  Route map for outgoing advertisements is ${p.cfg.rmOut}`);
    if (p.cfg.plIn) out.push(`  Incoming update prefix filter list is ${p.cfg.plIn}`);
    if (p.cfg.plOut) out.push(`  Outgoing update prefix filter list is ${p.cfg.plOut}`);
    if (up) out.push(`  Prefixes Current: ${(B.sent[p.ip] || []).length} sent, ${p.pfx} received`);
    out.push(`  ${p.ebgp ? 'External BGP neighbor may be up to 1 hop away.' : 'Internal BGP neighbor'}`, `  Local host: ${p.src || '0.0.0.0'}, Local port: 179`, `  Foreign host: ${p.ip}, Foreign port: ${30000 + (ip2n(p.ip) % 20000)}`, '');
  }
  return out;
}
function bgpPrefix(net, n, ip, mask) {
  const B = net.bgp[n];
  if (!B) return ['% BGP not active'];
  const len = mask ? mask2len(mask) : null;
  let ent = [...B.table.values()].find((e) => e.net === ip && (len == null || e.len === len));
  if (!ent) ent = [...B.table.values()].filter((e) => netOf(ip, e.len) === e.net).sort((a, b) => b.len - a.len)[0];
  if (!ent) return ['% Network not in table'];
  const bi = ent.paths.indexOf(ent.best) + 1;
  const out = [`BGP routing table entry for ${ent.net}/${ent.len}, version ${5 + ent.len}`, `Paths: (${ent.paths.length} available, best #${bi || 'none'}, table default)`, '  Advertised to update-groups:', '     1         '];
  ent.paths.forEach((p) => {
    out.push('  Refresh Epoch 1', `  ${p.path.length ? p.path.join(' ') : 'Local'}`);
    const igp = !p.local && !p.ebgp ? ` (metric ${p.igp})` : '';
    out.push(`    ${p.nh}${igp}${p.nh === '0.0.0.0' ? '' : (p.valid ? '' : ' (inaccessible)')} from ${p.local ? '0.0.0.0' : p.from} (${p.local ? B.rid : p.fromRid})`);
    const attrs = [`Origin ${p.origin === 'i' ? 'IGP' : p.origin === 'e' ? 'EGP' : 'incomplete'}`, p.med != null ? `metric ${p.med}` : null, `localpref ${p.lp ?? 100}`, p.weight ? `weight ${p.weight}` : null, 'valid', p.local ? 'sourced, local' : p.ebgp ? 'external' : 'internal', p === ent.best ? 'best' : null].filter(Boolean);
    out.push(`      ${attrs.join(', ')}`);
    if (p.agg) out.splice(out.length - 2, 1, `  ${p.path.length ? p.path.join(' ') : 'Local'}, (aggregated by ${B.asn} ${B.rid})`, out[out.length - 2]);
    if (p.comm && p.comm.length) out.push(`      Community: ${p.comm.join(' ')}`);
    if (p.orig) out.push(`      Originator: ${p.orig}, Cluster list: ${p.cl.join(', ')}`);
    out.push('      rx pathid: 0, tx pathid: ' + (p === ent.best ? '0x0' : '0'));
  });
  return out;
}

// ---------- policy ----------
function routeMaps(net, n, only) {
  const P = net.P[n], out = [];
  for (const [name, list] of Object.entries(P.rmaps)) {
    if (only && name !== only) continue;
    for (const e of list.slice().sort((a, b) => a.seq - b.seq)) {
      out.push(`route-map ${name}, ${e.act}, sequence ${e.seq}`, '  Match clauses:');
      if (e.match.acl) out.push(`    ip address (access-lists): ${e.match.acl.join(' ')} `);
      if (e.match.pl) out.push(`    ip address prefix-lists: ${e.match.pl.join(' ')} `);
      if (e.match.comm) out.push(`    community (community-list filter): ${e.match.comm.join(' ')} `);
      if (e.match.tag) out.push(`    tag ${e.match.tag.join(' ')} `);
      out.push('  Set clauses:');
      if (e.set.lp != null) out.push(`    local-preference ${e.set.lp}`);
      if (e.set.weight != null) out.push(`    weight ${e.set.weight}`);
      if (e.set.metric) out.push(`    metric ${e.set.metric.join(' ')}`);
      if (e.set.mtype) out.push(`    metric-type ${e.set.mtype}`);
      if (e.set.tag != null) out.push(`    tag ${e.set.tag}`);
      if (e.set.nh) out.push(`    ip next-hop ${e.set.nh}`);
      if (e.set.defnh) out.push(`    ip default next-hop ${e.set.defnh}`);
      if (e.set.comm) out.push(`    community ${e.set.comm.list.join(' ')}${e.set.comm.add ? ' additive' : ''}`);
      if (e.set.prepend) out.push(`    as-path prepend ${e.set.prepend.join(' ')}`);
      const hits = net.pbrHits[n + '|' + name + '|' + e.seq] || 0;
      out.push(`  Policy routing matches: ${hits} packets, ${hits * 114} bytes`);
    }
  }
  return out;
}
function prefixLists(net, n, only) {
  const out = [];
  for (const [name, list] of Object.entries(net.P[n].plists)) {
    if (only && name !== only) continue;
    out.push(`ip prefix-list ${name}: ${list.length} entries`);
    for (const e of list.slice().sort((a, b) => a.seq - b.seq)) out.push(`   seq ${e.seq} ${e.act} ${e.net}/${e.len}${e.ge != null ? ' ge ' + e.ge : ''}${e.le != null ? ' le ' + e.le : ''}`);
  }
  return out;
}
function acls(net, n, only) {
  const P = net.P[n], out = [];
  const lines = (name) => {
    const named = net.devs[n].cfg.find(`ip access-list standard ${name}`) || net.devs[n].cfg.find(`ip access-list extended ${name}`);
    if (named) return named.kids.map((k) => k.line);
    return net.devs[n].cfg.kids.filter((k) => k.line.startsWith(`access-list ${name} `)).map((k, i) => `${(i + 1) * 10} ${k.line.split(' ').slice(2).join(' ')}`);
  };
  for (const name of Object.keys(P.acls)) {
    if (only && name !== only) continue;
    const std = /^\d+$/.test(name) ? +name < 100 : !!net.devs[n].cfg.find(`ip access-list standard ${name}`);
    out.push(`${std ? 'Standard' : 'Extended'} IP access list ${name}`);
    for (const l of lines(name)) out.push(`    ${std ? l.replace(/ (\d+\.\d+\.\d+\.\d+) (\d+\.\d+\.\d+\.\d+)/, ' $1, wildcard bits $2') : l}`);
  }
  return out;
}

// ---------- IP SLA and tracking ----------
function sla(net, n, kind, id) {
  const P = net.P[n], st = net.slaStats[n] || {};
  const ids = Object.keys(P.sla).filter((x) => !id || x === id);
  if (kind === 'summary') {
    const out = ['IPSLAs Latest Operation Summary', 'Codes: * active, ^ inactive, ~ pending', 'All Stats are in milliseconds. Stats with u are in microseconds', '', 'ID           Type        Destination       Stats       Return      Last', '                                                       Code        Run ', '-----------------------------------------------------------------------'];
    for (const i of ids) { const s = P.sla[i], x = st[i] || {}; out.push(`${pad((x.running ? '*' : '~') + i, 12)} ${pad(s.type || '-', 11)} ${pad(s.target || '-', 17)} ${pad(x.rtt ? 'RTT=' + x.rtt : '-', 11)} ${pad(x.running ? x.rc : '-', 11)} ${x.running ? '3 seconds ago' : 'never'}`); }
    return out;
  }
  if (kind === 'configuration') {
    const out = [];
    for (const i of ids) { const s = P.sla[i]; out.push(`IP SLAs Infrastructure Engine-III`, `Entry number: ${i}`, `Type of operation to perform: ${s.type || 'none'}`, `Target address/Source interface: ${s.target || '-'}/${s.srcIf || 'none'}`, `Operation timeout (milliseconds): ${s.timeout}`, `Threshold (milliseconds): ${s.threshold}`, `Schedule:`, `   Operation frequency (seconds): ${s.freq}  (not considered if randomly scheduled)`, `   Next Scheduled Start Time: ${s.sched && s.sched.start === 'now' ? 'Start Time already passed' : 'Pending trigger'}`, `   Life (seconds): ${s.sched ? (s.sched.life === 'forever' ? 'Forever' : s.sched.life) : '3600'}`, ''); }
    return out;
  }
  const out = ['IPSLAs Latest Operation Statistics', ''];
  for (const i of ids) {
    const x = st[i] || {};
    out.push(`IPSLA operation id: ${i}`);
    if (!x.running) out.push('	Latest RTT: Unknown', 'Latest operation start time: Unknown', 'Latest operation return code: Unknown', 'Number of successes: 0', 'Number of failures: 0', 'Operation time to live: 0', '');
    else out.push(`	Latest RTT: ${x.rtt ? x.rtt + ' milliseconds' : 'NoConnection/Busy/Timeout'}`, `Latest operation start time: ${clock().slice(1).replace(/\.\d+/, '')}`, `Latest operation return code: ${x.rc}`, `Number of successes: ${x.ok}`, `Number of failures: ${x.fail}`, `Operation time to live: ${(net.P[n].sla[i].sched || {}).life === 'forever' ? 'Forever' : '3540 sec'}`, '');
  }
  return out;
}
function track(net, n, id, brief) {
  const P = net.P[n], st = net.track[n] || {};
  const ids = Object.keys(P.tracks).filter((x) => !id || x === id);
  if (brief) {
    const out = ['Track Type        Instance                   Parameter        State Last Change'];
    for (const i of ids) { const t = P.tracks[i]; out.push(`${pad(i, 5)} ${pad(t.kind === 'sla' ? 'ip sla' : 'interface', 11)} ${pad(t.kind === 'sla' ? t.sla : shortIf(t.ifn), 26)} ${pad(t.what, 16)} ${pad(st[i] ? 'Up' : 'Down', 5)} ${age(net, `track|${n}|${i}`)}`); }
    return out;
  }
  const out = [];
  for (const i of ids) {
    const t = P.tracks[i], up = st[i];
    out.push(`Track ${i}`);
    if (t.kind === 'sla') {
      const x = (net.slaStats[n] || {})[t.sla] || {};
      out.push(`  IP SLA ${t.sla} ${t.what}`, `  ${t.what === 'reachability' ? 'Reachability' : 'State'} is ${up ? 'Up' : 'Down'}`, `    1 change, last change ${age(net, `track|${n}|${i}`)}`, `  Latest operation return code: ${x.running ? x.rc : 'Unknown'}`);
      if (x.rtt) out.push(`  Latest RTT (millisecs) ${x.rtt}`);
    } else out.push(`  Interface ${t.ifn} ${t.what}`, `  ${t.what === 'line-protocol' ? 'Line protocol' : 'IP routing'} is ${up ? 'Up' : 'Down'}`, `    1 change, last change ${age(net, `track|${n}|${i}`)}`);
    if (t.delay) out.push(`  Delay ${t.delay}`);
    const users = P.statics.filter((r) => r.track === +i).length;
    out.push('  Tracked by:');
    if (users) out.push('    Static IP Routing 0');
  }
  return out.length ? out : [];
}

// ---------- DMVPN / crypto ----------
const DMVPN_LEGEND = ['Legend: Attrb --> S - Static, D - Dynamic, I - Incomplete', '	N - NATed, L - Local, X - No Socket', '	T1 - Route Installed, T2 - Nexthop-override', '	C - CTS Capable, I2 - Temporary', '	# Ent --> Number of NHRP entries with same NBMA peer', '	NHS Status: E --> Expecting Replies, R --> Responding, W --> Waiting', '	UpDn Time --> Up or Down Time for a Tunnel', '=========================================================================='];
function dmvpn(net, n) {
  const T = (net.nhrp && net.nhrp[n]) || {};
  if (!Object.keys(T).length) return [];
  const out = [...DMVPN_LEGEND];
  for (const [ifn, t] of Object.entries(T)) {
    const hub = !t.nhs.length;
    const peers = [...t.peers];
    if (!hub) for (const h of t.nhs) if (!h.up) peers.unshift({ tun: h.ip, nbma: h.nbma || 'UNKNOWN', type: 'S', down: true });
    out.push('', `Interface: ${ifn}, IPv4 NHRP Details `, `Type:${hub ? 'Hub' : 'Spoke'}, NHRP Peers:${peers.length},`, '', ' # Ent  Peer NBMA Addr Peer Tunnel Add State  UpDn Tm Attrb', ' ----- --------------- --------------- ----- -------- -----');
    for (const p of peers) {
      const k = p.type === 'S' ? `nhs|${n}|${ifn}|${p.tun}` : `nhc|${n}|${ifn}|${p.tun}`;
      const tm = p.since ? upt(p.since) : age(net, k);
      const sc = p.shortcut ? net.short.find((x) => (x.a === n && x.b === p.dev) || (x.b === n && x.a === p.dev)) : null;
      const pre = sc && (sc.a === n ? sc.pb : sc.pa);
      out.push(`${padL(pre ? 2 : 1, 6)} ${padL(p.nbma, 15)} ${padL(p.tun, 15)} ${padL(p.down ? 'NHRP' : 'UP', 5)} ${padL(tm, 8)} ${padL(p.shortcut ? 'DT1' : p.type, 5)}`);
      if (pre) out.push(`${padL(' ', 6)} ${padL(' ', 15)} ${padL(pre.net + '/' + pre.len, 15)} ${padL('UP', 5)} ${padL(tm, 8)} ${padL('DT1', 5)}`);
    }
  }
  out.push('');
  return out;
}
function nhrp(net, n) {
  const T = (net.nhrp && net.nhrp[n]) || {}, out = [];
  for (const [ifn, t] of Object.entries(T)) for (const p of t.peers) {
    out.push(`${p.tun}/32 via ${p.tun}`, `   ${ifn} created ${upt(p.since || net.since[`nhc|${n}|${ifn}|${p.tun}`] || net.since[`nhs|${n}|${ifn}|${p.tun}`] || Date.now())}, ${p.type === 'S' ? 'never expire ' : 'expire 01:56:47'}`, `   Type: ${p.type === 'S' ? 'static' : 'dynamic'}, Flags: ${p.type === 'S' ? 'used nhop' : p.shortcut ? 'router nhop rib' : 'registered nhop'} `, `   NBMA address: ${p.nbma} `);
  }
  return out;
}
function cryptoPeers(net, n) {
  const T = (net.nhrp && net.nhrp[n]) || {}, res = [];
  for (const [ifn, t] of Object.entries(T)) if (t.I.tun.prot) for (const p of t.peers) if (p.secure) res.push({ ifn, local: net.nbmaIp(n, t.I), peer: p.nbma, t: p.since });
  return res;
}
function isakmpSa(net, n) {
  const out = ['IPv4 Crypto ISAKMP SA', 'dst             src             state          conn-id status'];
  cryptoPeers(net, n).forEach((p, i) => out.push(`${pad(p.peer, 15)} ${pad(p.local, 15)} QM_IDLE        ${padL(1001 + i, 7)} ACTIVE`));
  out.push('', 'IPv6 Crypto ISAKMP SA', '');
  return out;
}
function ipsecSa(net, n) {
  const out = [];
  for (const p of cryptoPeers(net, n)) {
    const pk = 40 + (ip2n(p.peer) % 60);
    out.push('', `interface: ${p.ifn}`, `    Crypto map tag: ${p.ifn}-head-0, local addr ${p.local}`, '', `   protected vrf: (none)`, `   local  ident (addr/mask/prot/port): (${p.local}/255.255.255.255/47/0)`, `   remote ident (addr/mask/prot/port): (${p.peer}/255.255.255.255/47/0)`, `   current_peer ${p.peer} port 500`, '     PERMIT, flags={origin_is_acl,}', `    #pkts encaps: ${pk}, #pkts encrypt: ${pk}, #pkts digest: ${pk}`, `    #pkts decaps: ${pk - 1}, #pkts decrypt: ${pk - 1}, #pkts verify: ${pk - 1}`, '', `     local crypto endpt.: ${p.local}, remote crypto endpt.: ${p.peer}`, '     plaintext mtu 1438, path mtu 1500, ip mtu 1500, ip mtu idb GigabitEthernet0/0', '     current outbound spi: 0x1A2B3C4D(439041101)', '     PFS (Y/N): N, DH group: none', '', '     inbound esp sas:', '      spi: 0x5E6F7A8B(1584364171)', '        transform: esp-256-aes esp-sha256-hmac ,', '        in use settings ={Transport, }');
  }
  return out.length ? out : ['No SAs found'];
}
function cryptoSession(net, n) {
  const out = ['Crypto session current status', ''];
  for (const p of cryptoPeers(net, n)) out.push(`Interface: ${p.ifn}`, 'Session status: UP-ACTIVE     ', `Peer: ${p.peer} port 500 `, `  IKEv1 SA: local ${p.local}/500 remote ${p.peer}/500 Active `, `  IPSEC FLOW: permit 47 host ${p.local} host ${p.peer} `, '        Active SAs: 2, origin: crypto map', '');
  return out;
}
function ipsecProfile(net, n) {
  const C = net.P[n].crypto, out = [];
  for (const [name, p] of Object.entries(C.profs)) { const ts = C.tsets[p.tset]; out.push(`IPSEC profile ${name}`, '	Security association lifetime: 4608000 kilobytes/3600 seconds', '	Responder-Only (Y/N): N', '	PFS (Y/N): N', '	Mixed-mode : Disabled', '	Transform sets={ ', `		${p.tset || '(none)'}:  { ${ts ? ts.xf : ''}  } , `, '	}', ''); }
  return out;
}

// ---------- VRF ----------
function vrfs(net, n) {
  const P = net.P[n];
  const out = ['  Name                             Default RD            Protocols   Interfaces'];
  for (const v of P.vrfs) {
    const sec = net.devs[n].cfg.find('vrf definition ' + v);
    const rd = sec && sec.get('rd');
    const ifs = Object.values(P.ifs).filter((I) => I.vrf === v).map((I) => shortIf(I.name));
    out.push(`  ${pad(v, 32)} ${pad(rd ? rd.split(' ')[1] : '<not set>', 21)} ${pad(sec && sec.find('address-family ipv4') ? 'ipv4' : '', 11)} ${ifs[0] || ''}`);
    for (const i of ifs.slice(1)) out.push(`${' '.repeat(70)}${i}`);
  }
  return out;
}
function vrfIfs(net, n) {
  const out = ['Interface              IP-Address      VRF                              Protocol'];
  for (const I of Object.values(net.P[n].ifs).filter((x) => x.vrf)) out.push(`${pad(shortIf(I.name), 22)} ${pad(I.ip || 'unassigned', 15)} ${pad(I.vrf, 32)} ${net.ifUp(n, I.name) ? 'up' : 'down'}`);
  return out;
}

// ---------- management services ----------
function snmpUser(dev) {
  const out = [];
  for (const u of dev.hidden.snmpUsers.values()) out.push('', `User name: ${u.name}`, 'Engine ID: 800000090300525400123401', 'storage-type: nonvolatile	 active', `Authentication Protocol: ${u.auth || 'None'}`, `Privacy Protocol: ${u.priv || 'None'}`, `Group-name: ${u.group}`);
  return out;
}
function snmpGroup(net, n) {
  const out = [];
  for (const l of net.devs[n].cfg.getAll('snmp-server group')) { const w = l.split(' '); out.push(`groupname: ${pad(w[2], 31)}  security model:v3 ${w[4]} `, 'contextname: <no context specified>         storage-type: nonvolatile', `readview : ${w.includes('read') ? w[w.indexOf('read') + 1] : 'v1default'}                        writeview: <no writeview specified>        `, 'notifyview: <no notifyview specified>       ', 'row status: active', ''); }
  return out;
}
function snmpHost(net, n) {
  const out = [];
  for (const l of net.devs[n].cfg.getAll('snmp-server host')) { const w = l.split(' '); out.push(`Notification host: ${w[2]}	udp-port: 162	type: trap`, `user: ${w[w.length - 1]}	security model: ${w.includes('3') ? 'v3 ' + w[w.indexOf('3') + 1] : 'v2c'}`, ''); }
  return out;
}
function logging(net, dev) {
  const c = dev.cfg;
  const trap = (c.get('logging trap') || 'logging trap informational').split(' ')[2];
  const buf = c.get('logging buffered');
  const hosts = c.getAll('logging host').map((l) => l.split(' ')[2]);
  const out = ['Syslog logging: enabled (0 messages dropped, 0 messages rate-limited, 0 flushes, 0 overruns, xml disabled, filtering disabled)', '', 'No Active Message Discriminator.', '', '', 'No Inactive Message Discriminator.', '', '',
    `    Console logging: ${c.has('no logging console') ? 'disabled' : 'level debugging'}, ${dev.logbuf.length} messages logged, xml disabled,`, '                     filtering disabled', '    Monitor logging: level debugging, 0 messages logged, xml disabled,', '                     filtering disabled',
    `    Buffer logging:  level ${buf && buf.split(' ').find((x) => /^[a-z]+$/.test(x) && x !== 'logging' && x !== 'buffered') || 'debugging'}, ${dev.logbuf.length} messages logged, xml disabled,`, '                    filtering disabled', '    Exception Logging: size (4096 bytes)', '    Count and timestamp logging messages: disabled', '    Persistent logging: disabled', '',
    'No active filter modules.', '', `    Trap logging: level ${trap}, ${dev.logbuf.length + 3} message lines logged`];
  for (const h of hosts) out.push(`        Logging to ${h}  (udp port 514, audit disabled,`, `              link ${net.reach(dev.name, h, (net.egress(dev.name, h, '') || {}).srcIp || '0.0.0.0', '') ? 'up' : 'down'}),`, `              ${dev.logbuf.length} message lines logged, `, '              0 message lines rate-limited, ', '              0 message lines dropped-by-MD, ', '              xml disabled, sequence number disabled', '              filtering disabled');
  const sz = buf ? (buf.split(' ').find((x) => /^\d+$/.test(x)) || '8192') : '8192';
  const lsi = (c.get('logging source-interface') || '').split(' ')[2];
  out.push('        Logging Source-Interface:       VRF Name:', ...(lsi ? [`        ${lsi.padEnd(32)}`] : []), '', `Log Buffer (${sz} bytes):`, '', ...dev.logbuf.slice(-40));
  return out;
}
function flowMon(net, dev, name, cache) {
  const P = net.P[dev.name], out = [];
  for (const m of Object.values(P.flow.mon)) {
    if (name && m.name !== name) continue;
    if (cache) {
      const f = dev.flows[m.name] || [];
      out.push('  Cache type:                               Normal (Platform cache)', '  Cache size:                                 4096', `  Current entries:                            ${padL(f.length, 5)}`, '', `  Flows added:                                ${padL(f.length, 5)}`, '  Flows aged:                                     0', '');
      if (f.length) { out.push('IPV4 SRC ADDR    IPV4 DST ADDR    TRNS SRC PORT  TRNS DST PORT  INTF INPUT   IP PROT  bytes long  pkts long', '===============  ===============  =============  =============  ===========  =======  ==========  ========='); for (const e of f) out.push(`${pad(e.src, 16)} ${pad(e.dst, 16)} ${padL(e.sport, 13)}  ${padL(e.dport, 13)}  ${pad(shortIf(e.ifn), 11)}  ${padL({ icmp: 1, tcp: 6, udp: 17 }[e.proto] || 0, 7)}  ${padL(e.bytes, 10)}  ${padL(e.pkts, 9)}`); }
      continue;
    }
    out.push(`Flow Monitor ${m.name}:`, '  Description:       User defined', `  Flow Record:       ${m.record || 'not configured'}`, `  Flow Exporter:     ${m.exporters.join(', ') || 'not configured'}`, '  Cache:', '    Type:                 normal (Platform cache)', `    Status:               ${m.record ? 'allocated' : 'not allocated'}`, '    Size:                 4096 entries', `    Inactive Timeout:     ${m.inactive || 15} secs`, `    Active Timeout:       ${m.active || 1800} secs`, '');
  }
  return out.length ? out : [`% Flow Monitor: ${name} does not exist`];
}
function flowExp(net, n, name) {
  const out = [];
  for (const e of Object.values(net.P[n].flow.exp)) {
    if (name && e.name !== name) continue;
    const src = e.src ? (net.P[n].ifs[e.src] || {}).ip : (net.egress(n, e.dst || '0.0.0.0', '') || {}).srcIp;
    out.push(`Flow Exporter ${e.name}:`, '  Description:              User defined', `  Export protocol:          ${e.proto === 'ipfix' ? 'IPFIX (Version 10)' : e.proto === 'netflow-v5' ? 'NetFlow Version 5' : 'NetFlow Version 9'}`, '  Transport Configuration:', `    Destination IP address: ${e.dst || 'not configured'}`, `    Source IP address:      ${src || '0.0.0.0'}`, '    Transport Protocol:     UDP', `    Destination Port:       ${e.port || 9995}`, '    Source Port:            51345', '    DSCP:                   0x0', '    TTL:                    255', '    Output Features:        Not Used', '');
  }
  return out;
}
function flowRec(net, n, name) {
  const out = [];
  for (const [r, lines] of Object.entries(net.P[n].flow.rec)) { if (name && r !== name) continue; out.push(`flow record ${r}:`, '  Description:        User defined', `  No. of users:       1`, '  Total field space:  29 bytes', '  Fields:', ...lines.map((l) => '    ' + l)); }
  if (!name || name === 'netflow') out.push('flow record netflow ipv4 original-input:', '  Description:        Traditional IPv4 input NetFlow', '  Fields:', '    match ipv4 tos', '    match ipv4 protocol', '    match ipv4 source address', '    match ipv4 destination address', '    match transport source-port', '    match transport destination-port', '    match interface input', '    collect counter bytes', '    collect counter packets');
  return out;
}
function coppShow(net, n) {
  const P = net.P[n];
  if (!P.cp) return [];
  const pm = P.pmaps[P.cp] || [];
  const out = [' Control Plane ', '', `  Service-policy input: ${P.cp}`];
  const classes = pm.some((c) => c.cls === 'class-default') ? pm : [...pm, { cls: 'class-default' }];
  for (const c of classes) {
    const cm = P.cmaps[c.cls];
    const hits = net.copp[n + '|' + c.cls] || 0;
    out.push('', `    Class-map: ${c.cls} (${cm ? cm.type : 'match-any'})  `, `      ${hits} packets, ${hits * 114} bytes`, '      5 minute offered rate 0000 bps, drop rate 0000 bps');
    if (cm) for (const m of cm.matches) out.push(`      Match: ${m.replace(/^match /, '')}`); else out.push('      Match: any ');
    if (c.police) {
      const w = c.police.split(' ');
      out.push('      police:', `          cir ${w[1]} bps, bc ${Math.max(1500, Math.floor(+w[1] / 32))} bytes`, `        conformed ${hits} packets, ${hits * 114} bytes; actions:`, `          ${w.includes('conform-action') ? w[w.indexOf('conform-action') + 1] : 'transmit'} `, '        exceeded 0 packets, 0 bytes; actions:', `          ${w.includes('exceed-action') ? w[w.indexOf('exceed-action') + 1] : 'drop'} `, '        conformed 0000 bps, exceeded 0000 bps');
    }
  }
  return out;
}
function policyMap(net, n, only) {
  const P = net.P[n], out = [];
  for (const [name, cls] of Object.entries(P.pmaps)) { if (only && name !== only) continue; out.push(`  Policy Map ${name}`); for (const c of cls) { out.push(`    Class ${c.cls}`); if (c.police) out.push(`     police ${c.police.split(' ').slice(1).join(' ')}`); if (c.drop) out.push('      drop'); } }
  return out;
}
function classMap(net, n) {
  const out = [];
  for (const [name, c] of Object.entries(net.P[n].cmaps)) out.push(` Class Map ${c.type} ${name} (id 1)`, ...c.matches.map((m) => `   Match ${m.replace(/^match /, '')} `), '');
  out.push(' Class Map match-any class-default (id 0)', '   Match any ', '');
  return out;
}
function dhcpBind(net, dev) {
  const out = ['Bindings from all pools not associated with VRF:', 'IP address          Client-ID/	 	    Lease expiration        Type       State      Interface', '		    Hardware address/', '		    User name'];
  for (const b of dev.bindings) out.push(`${pad(b.ip, 19)} ${('01' + b.mac.replace(/\./g, '')).match(/.{1,4}/g).join('.').padEnd(23)} ${new Date(b.t + 86400000).toDateString().slice(4)} 02:15 PM    Automatic  Active     Unknown`);
  return out;
}
function dhcpPool(net, dev) {
  const P = net.P[dev.name], out = [];
  for (const p of P.pools) {
    const total = p.net ? 2 ** (32 - p.len) - 2 : 0;
    const ex = P.excl.reduce((s, [a, b]) => s + (p.net && netOf(a, p.len) === p.net ? ip2n(b) - ip2n(a) + 1 : 0), 0);
    const leased = dev.bindings.filter((b) => b.pool === p.name).length;
    out.push('', `Pool ${p.name} :`, ' Utilization mark (high/low)    : 100 / 0', ' Subnet size (first/next)       : 0 / 0 ', ` Total addresses                : ${total}`, ` Leased addresses               : ${leased}`, ` Excluded addresses             : ${ex}`, ' Pending event                  : none');
    if (p.net) out.push(' 1 subnet is currently in the pool :', ' Current index        IP address range                    Leased/Excluded/Total', ` ${pad(n2ip(ip2n(p.net) + 1 + leased + ex), 20)} ${pad(n2ip(ip2n(p.net) + 1), 16)} - ${pad(n2ip(ip2n(p.net) + total), 17)} ${pad(leased, 5)} / ${pad(ex, 5)} / ${total}`);
  }
  return out;
}
function cdp(net, n) {
  const out = ['Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge', '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone, ', '                  D - Remote, C - CVTA, M - Two-port Mac Relay ', '', 'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID'];
  for (const ifn of Object.keys(net.P[n].ifs)) { const pe = net.peerOf(n, ifn); if (!pe || !net.ifUp(n, ifn)) continue; const d = net.devs[pe.dev]; if (d.kind !== 'router') continue; out.push(`${pad(d.hostname, 16)} ${pad(shortIf(ifn), 17)} ${padL(150 + (ip2n(net.P[n].ifs[ifn].ip || '0.0.0.0') % 30), 7)}              R B             Gig ${pe.ifn.replace('GigabitEthernet', '')}`); }
  return out;
}
export { len2mask, eigrpComposite };
