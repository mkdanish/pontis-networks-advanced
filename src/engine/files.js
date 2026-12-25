// Copying configurations and files: tftp, ftp and scp URLs on the router, and what a file server on the network holds.
import { renderTree } from './config.js';
import { sshLogin } from './ext.js';

const size = (d) => 1200 + renderTree(d.cfg).join('\n').length;
const flash = (d) => (d.files ||= [{ n: 'vios-adventerprisek9-m', b: 104857600 }]);
export function dirFlash(d) {
  return ['Directory of flash0:/', '', ...flash(d).map((f, i) => `  ${String(i + 1).padStart(3)}  -rw-  ${String(f.b).padStart(12)}   Dec 1 2026 09:00:00 +00:00  ${f.n}`), '', `2142715904 bytes total (${2142715904 - flash(d).reduce((t, f) => t + f.b, 0)} bytes free)`];
}
// scheme://[user:password@]host/name
const url = (t) => { const m = /^(tftp|ftp|scp):\/\/(?:([^:@/]+)(?::([^@/]*))?@)?([\d.]+)\/+(\S+)$/i.exec(t); return m && { kind: m[1].toLowerCase(), user: m[2], pw: m[3], host: m[4], name: m[5] }; };
export function copyUrl(S, from, to) {
  const net = S.net, d = S.dev;
  const local = (x) => /^flash:/i.test(x) || !/:/.test(x);
  const name = (x) => x.replace(/^flash:\/*/i, '');
  const far = local(from) ? to : from, u = local(far) ? null : url(far);
  if (local(from) && local(to)) {
    const src = /^flash:/i.test(from) ? flash(d).find((f) => f.n === name(from)) : { b: size(d) };
    if (!src) return [`%Error opening ${from} (No such file or directory)`];
    if (!name(to)) return ['% Give the destination file a name, for example flash:backup.cfg'];
    d.files = flash(d).filter((f) => f.n !== name(to)).concat({ n: name(to), b: src.b });
    return [`Destination filename [${name(to)}]? `, `${src.b} bytes copied in 0.412 secs`];
  }
  if (!u) return ['% Write the whole URL, for example tftp://10.0.0.5/R1.cfg'];
  const e = net.egress(d.name, u.host, ''), own = net.owner(u.host, ''), srv = own && net.devs[own.dev].srv;
  const open = !!(e && srv && (srv.serves || []).includes(u.kind) && net.reach(d.name, u.host, e.srcIp, ''));
  const out = [`Address or name of remote host [${u.host}]? `, `${far === to ? 'Destination' : 'Source'} filename [${u.name}]? `];
  if (!open) return [...out, `%Error opening ${far} (${u.kind === 'tftp' ? 'Timed out' : 'Connection refused'})`];
  if (u.kind !== 'tftp' && !(srv.login && srv.login.user === u.user && srv.login.pw === u.pw)) return [...out, `%Error opening ${far} (Permission denied)`];
  srv.files ||= [];
  if (far === to) {
    const f = local(from) && /^flash:/i.test(from) ? flash(d).find((x) => x.n === name(from)) : { b: size(d) };
    if (!f) return [`%Error opening ${from} (No such file or directory)`];
    srv.files = srv.files.filter((x) => x.n !== u.name).concat({ n: u.name, b: f.b, from: d.name, by: u.kind });
    return [...out, { marks: '!!' }, `${f.b} bytes copied in 1.204 secs (${Math.round(f.b / 1.2)} bytes/sec)`];
  }
  const f = srv.files.find((x) => x.n === u.name);
  if (!f) return [...out, `%Error opening ${far} (No such file or directory)`];
  const as = /^flash:/i.test(to) ? name(to) || u.name : u.name;
  d.files = flash(d).filter((x) => x.n !== as).concat({ n: as, b: f.b });
  return [...out, `Accessing ${far}...`, { marks: '!!' }, `[OK - ${f.b} bytes]`];
}
// scp from a host to a router's flash, once the login has been checked
export function scpPut(net, from, fromIp, host, user, pw, file, as) {
  const r = sshLogin(net, from, fromIp, host, user, pw);
  if (!r.ok) return r;
  const D = net.devs[r.dev];
  if (!D.cfg.has('ip scp server enable')) return { ok: false, msg: 'Administratively disabled.' };
  if (r.priv < 15) return { ok: false, msg: 'Privilege denied.' };
  const src = (net.devs[from].files || []).find((f) => f.n === file) || (net.devs[from].srv && (net.devs[from].srv.files || []).find((f) => f.n === file));
  if (!src) return { ok: false, msg: `scp: ${file}: No such file or directory` };
  D.files = flash(D).filter((f) => f.n !== as).concat({ n: as, b: src.b });
  (net.sshLog ||= []).push({ from, to: r.dev, user, ok: true, by: 'scp', t: Date.now() });
  return { ok: true, done: `${file}    100% ${Math.round(src.b / 1024)}KB   1.2MB/s   00:01` };
}
// telnet and web access from a host
export function telnetProbe(net, from, fromIp, host) {
  const o = net.owner(host);
  if (!o || net.devs[o.dev].kind !== 'router' || !net.tcpPath(from, host, fromIp, 23)) return { msg: `Connecting To ${host}...Could not open connection to the host, on port 23: Connect failed` };
  const P = net.P[o.dev], V = P.aaa.vty, tr = V.transport;
  if ((tr && !tr.includes('telnet') && !tr.includes('all')) || !net.vtyOk(o.dev, fromIp, host, 23)) return { msg: `Connecting To ${host}...Could not open connection to the host, on port 23: Connect failed` };
  if (!P.aaa.newModel && V.login !== 'local' && !V.pw) return { msg: 'Password required, but none set' };
  return { dev: o.dev, needUser: P.aaa.newModel || V.login === 'local' };
}
export function webGet(net, from, fromIp, https, host, user, pw) {
  const o = net.owner(host), port = https ? 443 : 80;
  const no = { ok: false, msg: `${host} refused to connect (port ${port})` };
  if (!o || net.devs[o.dev].kind !== 'router' || !net.tcpPath(from, host, fromIp, port)) return { ok: false, msg: `${host} took too long to respond (port ${port})` };
  const D = net.devs[o.dev];
  if (!D.cfg.has(https ? 'ip http secure-server' : 'ip http server')) return no;
  const acl = (D.cfg.get('ip http access-class') || '').split(' ').pop();
  if (acl && !net.aclOk(o.dev, acl, { src: fromIp, dst: host, proto: 'tcp', dport: port })) return { ok: false, msg: '403 Forbidden' };
  if (user == null) return { ok: false, ask: true };
  const u = (net.P[o.dev].aaa.users || {})[user];
  if (!D.cfg.has('ip http authentication local')) return { ok: false, msg: '401 Unauthorized (the web server is using the enable password: ip http authentication is not set to local)' };
  const good = net.localLogin(o.dev, user, pw);
  if (!good || u.priv < 15) return { ok: false, msg: `401 Unauthorized${good ? ' (the account needs privilege 15)' : ''}` };
  (net.webLog ||= []).push({ from, to: o.dev, https, user });
  return { ok: true, msg: `200 OK: ${D.hostname} home page${https ? '' : ' (sent in clear text)'}` };
}
// an SNMPv3 poll from a management server that holds the user's settings
export function snmpGet(net, from, fromIp, host) {
  const o = net.owner(host), m = net.devs[from].srv.poller, timeout = `Timeout: No Response from ${host}`;
  const log = (ok) => (net.snmpLog ||= []).push({ from, to: o && o.dev, ok });
  if (!o || net.devs[o.dev].kind !== 'router') return [timeout];
  const D = net.devs[o.dev], pkt = { src: fromIp, dst: host, proto: 'udp', sport: 40000, dport: 161 };
  if (!net.forward(from, pkt, { record: false }).ok) return [timeout];
  const u = D.hidden.snmpUsers.get(m.user);
  if (!u) return ['snmpget: Unknown user name'];
  if (u.auth !== m.auth || u.apw !== m.apw) return ['snmpget: Authentication failure (incorrect password, community or key)'];
  if ((u.priv || null) !== m.priv || u.ppw !== m.ppw) return ['snmpget: Decryption error'];
  const g = D.cfg.kids.find((k) => k.line.startsWith(`snmp-server group ${u.group} v3 `));
  if (!g) return [`Error in packet: authorizationError (user ${m.user} is in group ${u.group}, which this router does not have)`];
  const w = g.line.split(' '), acl = w.includes('access') ? w[w.indexOf('access') + 1] : null;
  if (acl && !net.aclOk(o.dev, acl, pkt)) return [timeout];
  log(true);
  return [`SNMPv2-MIB::sysName.0 = STRING: ${D.hostname}`, `(Simulator: SNMPv3 user ${m.user}, ${w[4]} level, answered.)`];
}
