// How an IPv6 host gets its addresses: router advertisements (SLAAC and the M and O flags) and DHCPv6, with relay.
import { v6fmt, v6net, v6parse, reach6 } from './v6.js';

const macBits = (mac) => BigInt('0x' + mac.replace(/[^0-9a-f]/gi, ''));
const eui = (mac) => { const m = macBits(mac); return ((((m >> 24n) << 40n) | (0xfffen << 24n) | (m & 0xffffffn)) ^ (1n << 57n)) & ((1n << 64n) - 1n); };
// the routers a host hears on its link
function heard(net, name) {
  if (!net.ifUp(name, 'eth0')) return [];
  return (net.segMembers[net.segOf(name, 'eth0')] || []).filter((m) => net.devs[m.dev].kind === 'router' && net.P[m.dev].v6.routing && net.ifUp(m.dev, m.ifn))
    .map((m) => ({ ...m, I: net.P[m.dev].ifs[m.ifn], a: net.v6.addrs[m.dev][m.ifn] })).filter((m) => m.a && !m.I.v6.nd.suppress);
}
// the host's state: link-local, SLAAC and DHCPv6 addresses, default gateway, DNS
export function hostV6(net, name) {
  const pc = net.devs[name].pc, ll = (0xfe80n << 112n) | eui(pc.mac), ras = heard(net, name), addrs = [];
  for (const r of ras) for (const g of r.a.glob) {
    const o = r.I.v6.nd.pfx[`${v6fmt(v6net(g.ip, g.len))}/${g.len}`] || r.I.v6.nd.pfx.default || {};
    if (g.len === 64 && !o.noauto && !o.noadv) addrs.push({ ip: v6net(g.ip, 64) | eui(pc.mac), from: 'slaac' });
  }
  const L = pc.v6.lease;
  if (L && L.ip) addrs.push({ ip: v6parse(L.ip), from: 'dhcp' });
  return { ll, addrs, gw: ras[0] ? { dev: ras[0].dev, ifn: ras[0].ifn, ll: ras[0].a.ll } : null, dns: L ? L.dns : [], domain: L ? L.domain : null, m: ras.some((r) => r.I.v6.nd.m), o: ras.some((r) => r.I.v6.nd.o) };
}
// one DHCPv6 exchange, started by the flags in the router advertisement
export function renew6(net, name) {
  const D = net.devs[name], H = net.v6.hosts[name];
  D.pc.v6.lease = null;
  if (!H.gw) return 'nora';
  if (!H.m && !H.o) return 'noflag';
  const R = net.P[H.gw.dev], I = R.ifs[H.gw.ifn];
  const serve = (dev, pool, link) => {
    const p = net.P[dev].v6.pools[pool]; if (!p) return null;
    if (!H.m) return { ip: null, dns: p.dns, domain: p.domain, server: dev };
    if (!p.pfx || v6net(link, p.pfx.len) !== p.pfx.net) return null;
    const ip = v6fmt(p.pfx.net | (eui(D.pc.mac) * 0x9e3779b97f4a7c15n & ((1n << 62n) - 1n)));
    const b = (net.devs[dev].bind6 ||= []).filter((x) => x.host !== name); b.push({ host: name, ll: v6fmt(H.ll), ip, pool, mac: D.pc.mac, t: Date.now() }); net.devs[dev].bind6 = b;
    return { ip, dns: p.dns, domain: p.domain, server: dev };
  };
  const link = net.v6.addrs[H.gw.dev][H.gw.ifn].glob[0];
  if (!link) return 'noserver';
  let lease = I.v6.dhcp ? serve(H.gw.dev, I.v6.dhcp, link.ip) : null;
  if (!lease) for (const to of I.v6.relay) {
    const f = reach6(net, H.gw.dev, link.ip, to);
    if (!f || !f.hops.length) continue;
    // the server answers on the interface the relayed message arrives on
    const J = net.P[f.dev] && net.P[f.dev].ifs[f.hops[f.hops.length - 1].ifn];
    if (J && J.v6.dhcp) { lease = serve(f.dev, J.v6.dhcp, link.ip); if (lease) { lease.relay = H.gw.dev; break; } }
  }
  if (!lease) return 'noserver';
  D.pc.v6.lease = lease;
  return 'ok';
}
export function hostLines(net, name) {
  const H = net.v6.hosts[name]; if (!H) return [];
  const out = H.addrs.map((a) => `   IPv6 Address. . . . . . . . . . . : ${v6fmt(a.ip).toLowerCase()}${a.from === 'dhcp' ? ' (DHCPv6)' : ' (SLAAC)'}`);
  out.push(`   Link-local IPv6 Address . . . . . : ${v6fmt(H.ll).toLowerCase()}`, `   IPv6 Default Gateway. . . . . . . : ${H.gw ? v6fmt(H.gw.ll).toLowerCase() : ''}`, `   IPv6 DNS Servers. . . . . . . . . : ${(H.dns || []).join(', ').toLowerCase()}`);
  if (H.domain) out.push(`   DNS Suffix. . . . . . . . . . . . : ${H.domain}`);
  return out;
}
export function hostPing6(net, name, dst, count) {
  const H = net.v6.hosts[name], t = v6parse(dst), out = ['', `Pinging ${v6fmt(t).toLowerCase()} with 32 bytes of data:`];
  const src = H && H.addrs[0] && H.addrs[0].ip, ok = !!src && !!reach6(net, name, src, t);
  for (let i = 0; i < count; i++) out.push({ delay: ok ? 200 : 500 }, ok ? `Reply from ${v6fmt(t).toLowerCase()}: time=${1 + (i % 2)}ms` : !src ? 'PING: transmit failed. General failure. ' : 'Request timed out.');
  out.push('', `    Packets: Sent = ${count}, Received = ${ok ? count : 0}, Lost = ${ok ? 0 : count} (${ok ? 0 : 100}% loss)`);
  (net.v6pings ||= []).push({ dev: name, dst: v6fmt(t), ok });
  return out;
}
export function showDhcp6(net, n, c) {
  const P = net.P[n], out = [];
  if (/^ipv6 dhcp pool/.test(c)) {
    for (const p of Object.values(P.v6.pools)) {
      out.push(`DHCPv6 pool: ${p.name}`);
      if (p.pfx) out.push(`  Address allocation prefix: ${v6fmt(p.pfx.net)}/${p.pfx.len} valid 172800 preferred 86400 (${(net.devs[n].bind6 || []).filter((b) => b.pool === p.name).length} in use, 0 conflicts)`);
      for (const d of p.dns) out.push(`  DNS server: ${d}`);
      if (p.domain) out.push(`  Domain name: ${p.domain}`);
      out.push(`  Active clients: ${(net.devs[n].bind6 || []).filter((b) => b.pool === p.name).length}`);
    }
    return out;
  }
  if (c === 'ipv6 dhcp binding') {
    for (const b of net.devs[n].bind6 || []) out.push(`Client: ${b.ll} `, `  DUID: 00010001${b.mac.replace(/\W/g, '').toUpperCase()}`, '  Username : unassigned', '  VRF : default', '  IA NA: IA ID 0x00030001, T1 43200, T2 69120', `    Address: ${b.ip}`, '            preferred lifetime 86400, valid lifetime 172800');
    return out;
  }
  if (/^ipv6 dhcp interface/.test(c)) {
    for (const I of Object.values(P.ifs)) {
      if (I.v6.dhcp) out.push(`${I.name} is in server mode`, `  Using pool: ${I.v6.dhcp}`, '  Preference value: 0', '  Hint from client: ignored', '  Rapid-Commit: disabled');
      else if (I.v6.relay.length) out.push(`${I.name} is in relay mode`, '  Relay destinations:', ...I.v6.relay.map((x) => `    ${v6fmt(x)}`));
    }
    return out;
  }
  return null;
}
