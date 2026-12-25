// A small Windows-style command prompt for PCs and servers: ipconfig, ping, tracert.
import { len2mask, ip2n, isIp } from './util.js';
import { sshLogin } from './ext.js';
import { scpPut, telnetProbe, webGet, snmpGet } from './files.js';
import { hostLines, hostPing6, renew6 } from './dhcp6.js';
import { isV6 } from './v6.js';

export class PcShell {
  constructor(dev, net) { this.dev = dev; this.net = net; this.termLen = 0; }
  get prompt() { return this.pending ? this.pending.prompt : 'C:\\>'; }
  get secret() { return !!this.pending; }
  get pc() { return this.dev.pc; }
  run(raw) {
    const line = raw.trim();
    if (this.pending) return this.password(raw);
    if (!line) return [];
    const w = line.split(/\s+/);
    const cmd = w[0].toLowerCase();
    this.dev.histCanon.push(line.toLowerCase());
    if (cmd === 'ipconfig') return this.ipconfig((w[1] || '').toLowerCase());
    if (cmd === 'ping') return this.ping(w.slice(1));
    if (cmd === 'tracert' || cmd === 'traceroute') return this.tracert(w[1]);
    if (cmd === 'ssh') return this.ssh(w.slice(1));
    if (cmd === 'telnet') return this.telnet(w[1]);
    if (cmd === 'scp') return this.scp(w.slice(1));
    if (cmd === 'browse') return this.browse(w[1]);
    if (cmd === 'dir') { const f = [...(this.dev.files || []), ...((this.dev.srv || {}).files || [])]; return f.length ? [' Directory of C:\\', ...f.map((x) => `  ${String(x.b).padStart(12)}  ${x.n}${x.from ? `   (from ${x.from}, ${x.by})` : ''}`)] : ['File Not Found']; }
    const srv = this.dev.srv || {};
    if (cmd === 'syslog' && srv.syslog) return this.box(srv.syslogRx, 'syslog messages received on UDP 514');
    if (cmd === 'snmpget' && srv.poller) { if (!isIp(w[1] || '')) return ['usage: snmpget <address>']; const o = snmpGet(this.net, this.dev.name, this.pc.ip, w[1]); this.net.changed(this.dev); return o; }
    if (cmd === 'traps' && srv.trap) return this.box(srv.trapRx, 'SNMP traps received on UDP 162');
    if (cmd === 'authlog' && srv.aaa) return this.box((srv.authlog || []).map((e) => ({ t: e.t, from: e.client, text: `${e.proto} ${e.user}: ${e.res.toUpperCase()} (${e.note})` })), 'AAA requests');
    if (cmd === 'capture' && srv.sniffer) return this.box((srv.cap || []).map((e) => ({ t: e.t, from: e.via, text: e.line })), 'mirrored frames on eth0');
    if (cmd === 'help' || cmd === '?') return ['Commands:', '  ipconfig [/all | /renew | /release]', '  ping <address> [-n count]', '  tracert <address>', '  ssh -l <user> <address>', '  telnet <address>', '  scp <file> <user>@<address>:flash:<name>', '  browse http://<address> or https://<address>', '  dir                 files on this machine', ...(this.pc.v6 ? ['  ipconfig /renew6    ask for IPv6 settings again', '  ping <IPv6 address>'] : []), ...(srv.syslog ? ['  syslog              messages this syslog server received'] : []), ...(srv.poller ? [`  snmpget <address>   poll a router as SNMPv3 user ${srv.poller.user}`] : []), ...(srv.trap ? ['  traps               SNMP traps this server received'] : []), ...(srv.aaa ? ['  authlog             TACACS+ and RADIUS requests this server handled'] : []), ...(srv.sniffer ? ['  capture             frames copied to this port by SPAN or RSPAN'] : []), '  cls'];
    if (cmd === 'cls') return [{ cls: true }];
    return [`'${w[0]}' is not recognized as an internal or external command,`, 'operable program or batch file.'];
  }
  ipconfig(opt) {
    const p = this.pc, out = ['', 'Windows IP Configuration', ''];
    if (opt === '/release') { if (p.dhcp) { this.release(); out.push('Ethernet adapter Ethernet0:', '', '   IPv4 address released.', ''); } else out.push('The operation failed as no adapter is in the state permissible for this operation.'); return out; }
    if (opt === '/renew') {
      if (!p.dhcp) return [...out, 'The operation failed as no adapter is in the state permissible for this operation.'];
      const lease = this.net.dhcp(this.dev.name);
      if (!lease) { this.release(); out.push('An error occurred while renewing interface Ethernet0 : unable to contact your DHCP server. Request has timed out.', ''); return out; }
      Object.assign(p, { ip: lease.ip, len: lease.len, gw: lease.gw, dns: lease.dns, server: lease.relay ? (this.net.P[lease.server].ifs[Object.keys(this.net.P[lease.server].ifs).find((k) => this.net.P[lease.server].ifs[k].ip)] || {}).ip : null, leased: true, apipa: false });
      this.net.changed(this.dev);
    }
    if (opt === '/renew6') {
      if (!p.v6) return [...out, 'IPv6 is not enabled on this adapter.'];
      const r = renew6(this.net, this.dev.name);
      this.net.changed(this.dev);
      if (r === 'nora') return [...out, 'No router advertisement was received on Ethernet0.'];
      if (r === 'noserver') out.push('An error occurred while renewing interface Ethernet0 : unable to contact your DHCPv6 server. Request has timed out.', '');
    }
    out.push('Ethernet adapter Ethernet0:', '', ...(p.v6 ? hostLines(this.net, this.dev.name) : []));
    if (p.v6 && !p.ip && !p.dhcp) return out;
    if (opt === '/all') out.push('   Physical Address. . . . . . . . . : ' + p.mac.replace(/\./g, '').replace(/(..)(?=.)/g, '$1-').toUpperCase(), `   DHCP Enabled. . . . . . . . . . . : ${p.dhcp ? 'Yes' : 'No'}`);
    if (!p.ip) { const a = `169.254.${ip2n('0.0.' + p.mac.slice(-4, -2).replace(/\D/g, '1') + '.1') % 250 + 1}.${parseInt(p.mac.slice(-2), 16) || 7}`; out.push(`   Autoconfiguration IPv4 Address. . : ${a}(Preferred)`, '   Subnet Mask . . . . . . . . . . . : 255.255.0.0', '   Default Gateway . . . . . . . . . : '); return out; }
    out.push(`   IPv4 Address. . . . . . . . . . . : ${p.ip}${opt === '/all' ? '(Preferred)' : ''}`, `   Subnet Mask . . . . . . . . . . . : ${len2mask(p.len)}`, `   Default Gateway . . . . . . . . . : ${p.gw || ''}`);
    if (opt === '/all' && p.dhcp) out.push(`   DHCP Server . . . . . . . . . . . : ${p.server || ''}`, `   DNS Servers . . . . . . . . . . . : ${p.dns || ''}`);
    out.push('');
    return out;
  }
  release() { const p = this.pc; Object.assign(p, { ip: null, gw: null, dns: null, server: null, leased: false }); this.net.changed(this.dev); }
  ping(args) {
    const six = args.find((a) => isV6(a));
    if (six && this.pc.v6) { const o = hostPing6(this.net, this.dev.name, six, 4); this.net.changed(this.dev); return o; }
    const dst = args.find((a) => isIp(a));
    if (!dst) return ['Ping request could not find host. Please check the name and try again.'];
    const ni = args.indexOf('-n'); const count = ni >= 0 ? Math.max(1, Math.min(20, +args[ni + 1] || 4)) : 4;
    const out = ['', `Pinging ${dst} with 32 bytes of data:`];
    if (!this.pc.ip) { for (let i = 0; i < count; i++) out.push('PING: transmit failed. General failure. '); return out; }
    let ok = 0;
    for (let i = 0; i < count; i++) {
      const r = this.net.pingOnce(this.dev.name, dst, this.pc.ip, '', true, { size: 74 });
      if (r.ok) { ok++; out.push({ delay: 250 }, `Reply from ${dst}: bytes=32 time=${1 + ((ip2n(dst) + i) % 3)}ms TTL=${255 - r.f.hops.length}`); }
      else if (r.code === 'U') out.push({ delay: 250 }, `Reply from ${this.pc.gw}: Destination host unreachable.`);
      else out.push({ delay: 600 }, 'Request timed out.');
    }
    out.push('', `Ping statistics for ${dst}:`, `    Packets: Sent = ${count}, Received = ${ok}, Lost = ${count - ok} (${Math.round(100 * (count - ok) / count)}% loss),`);
    if (ok) out.push('Approximate round trip times in milli-seconds:', '    Minimum = 1ms, Maximum = 3ms, Average = 2ms');
    this.net.changed(this.dev);
    return out;
  }
  tracert(dst) {
    if (!dst || !isIp(dst)) return ['Unable to resolve target system name.'];
    const out = ['', `Tracing route to ${dst} over a maximum of 30 hops`, ''];
    if (!this.pc.ip) return [...out, 'Transmit error: code 1231.'];
    const r = this.net.pingOnce(this.dev.name, dst, this.pc.ip, '', true, { size: 74 });
    let n = 0;
    const ms = () => String(1 + ((ip2n(dst) + n) % 3)).padStart(2) + ' ms';
    r.f.hops.forEach((h, i) => { n++; const ip = r.f.ok && i === r.f.hops.length - 1 ? dst : h.ip; out.push({ delay: 200 }, `  ${String(n).padStart(2)}  ${ms()}  ${ms()}  ${ms()}  ${ip}`); });
    if (!r.f.ok) for (let k = 0; k < 2; k++) { n++; out.push({ delay: 500 }, `  ${String(n).padStart(2)}     *        *        *     Request timed out.`); }
    out.push('', r.f.ok ? 'Trace complete.' : 'Trace incomplete.');
    this.net.changed(this.dev);
    return out;
  }
  box(list, what) {
    const l = list || [];
    if (!l.length) return [`No ${what} yet.`];
    const t = (x) => new Date(x).toTimeString().slice(0, 8);
    return [`Last ${Math.min(20, l.length)} ${what}:`, ...l.slice(-20).map((e) => `  ${t(e.t)}  ${e.from.padEnd(16)} ${e.text}`)];
  }
  ssh(args) {
    let user = null, host = null;
    for (let i = 0; i < args.length; i++) { if (args[i] === '-l') user = args[++i]; else if (/@/.test(args[i])) [user, host] = args[i].split('@'); else host = args[i]; }
    if (!user || !host || !isIp(host)) return ['usage: ssh -l <user> <address>   or   ssh <user>@<address>'];
    if (!this.pc.ip) return [`ssh: connect to host ${host} port 22: Network is unreachable`];
    const probe = sshLogin(this.net, this.dev.name, this.pc.ip, host, user, null, true);
    if (probe.msg) return [probe.msg];
    this.pending = { user, host, prompt: `${user}@${host}'s password: `, tries: 0 };
    return [];
  }
  telnet(host) {
    if (!host || !isIp(host)) return ['usage: telnet <address>'];
    const r = telnetProbe(this.net, this.dev.name, this.pc.ip, host);
    if (r.msg) return [r.msg];
    (this.net.telnetLog ||= []).push({ from: this.dev.name, to: r.dev });
    this.net.changed(this.dev);
    return ['User Access Verification', '', r.needUser ? 'Username: ' : 'Password: ', '(Simulator: the router answered on TCP port 23. Everything typed here, passwords included, would cross the network in clear text.)'];
  }
  scp(a) {
    const m = a.length === 2 && /^([^@]+)@([\d.]+):(?:flash:)?\/*(\S*)$/.exec(a[1]);
    if (!m || !isIp(m[2])) return ['usage: scp <file> <user>@<address>:flash:<name>'];
    const probe = sshLogin(this.net, this.dev.name, this.pc.ip, m[2], m[1], null, true);
    if (probe.msg) return [probe.msg, 'lost connection'];
    this.pending = { user: m[1], host: m[2], scp: { file: a[0], as: m[3] || a[0] }, prompt: `${m[1]}@${m[2]}'s password: `, tries: 0 };
    return [];
  }
  browse(u) {
    const m = /^(https?):\/\/([\d.]+)\/?$/.exec(u || '');
    if (!m || !isIp(m[2])) return ['usage: browse http://<address> or browse https://<address>'];
    const r = webGet(this.net, this.dev.name, this.pc.ip, m[1] === 'https', m[2]);
    if (!r.ask) return [r.msg];
    this.pending = { web: m[1] === 'https', host: m[2], prompt: 'user:password for the page: ', tries: 0 };
    return [];
  }
  password(pw) {
    const p = this.pending;
    if (p.web != null) { this.pending = null; const [u, ...x] = pw.trim().split(':'); const r = webGet(this.net, this.dev.name, this.pc.ip, p.web, p.host, u, x.join(':')); this.net.changed(this.dev); return [r.msg]; }
    if (p.scp) {
      const r = scpPut(this.net, this.dev.name, this.pc.ip, p.host, p.user, pw, p.scp.file, p.scp.as);
      this.net.changed(this.dev);
      if (r.ok) { this.pending = null; return [r.done]; }
      if (r.msg) { this.pending = null; return [r.msg, 'lost connection']; }
      if (++p.tries >= 3) { this.pending = null; return [`${p.user}@${p.host}: Permission denied (password).`, 'lost connection']; }
      return ['Permission denied, please try again.'];
    }
    const r = sshLogin(this.net, this.dev.name, this.pc.ip, p.host, p.user, pw);
    this.net.changed(this.dev);
    if (r.ok) { this.pending = null; return ['', `${r.host}${r.priv >= 15 ? '#' : '>'}exit`, `Connection to ${p.host} closed.`, `(Simulator: logged in, authenticated by ${r.by === 'local' ? 'the local database' : r.by.toUpperCase()}; the session closes straight away.)`]; }
    if (r.msg) { this.pending = null; return [r.msg]; }
    if (++p.tries >= 3) { this.pending = null; return [`${p.user}@${p.host}: Permission denied (password).`]; }
    return ['Permission denied, please try again.'];
  }
  help() { return ['  ipconfig  ping  tracert  ssh  cls  help']; }
  complete() { return null; }
}
