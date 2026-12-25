// A small IOS-style command grammar: patterns with keywords, typed arguments, [optional] parts and (a|b) choices.
// Keywords may be shortened to any unique prefix; matching reports ambiguous, incomplete and invalid input the way IOS does.
import { isIp, mask2len, wild2len, ifType, canonIf } from './util.js';
import { isV6, isV6Pfx, v6parse, v6fmt, canonPfx } from './v6.js';

// help text for keywords (falls back to a generic description)
export const KWHELP = {
  'access-class': 'Filter connections based on an IP access list', 'access-list': 'Add an access list entry', 'address-family': 'Enter Address Family command mode',
  'af-interface': 'Enter Address Family interface configuration', area: 'OSPF area parameters', authentication: 'authentication subcommands', bgp: 'BGP specific commands',
  clear: 'Reset functions', 'configure': 'Enter configuration mode', copy: 'Copy from one file to another', crypto: 'Encryption module', debug: 'Debugging functions (see also \'undebug\')',
  'default-information': 'Control distribution of default information', 'default-metric': 'Set metric of redistributed routes', description: 'Interface specific description',
  disable: 'Turn off privileged commands', distance: 'Define an administrative distance', do: 'To run exec commands in config mode', eigrp: 'EIGRP specific commands',
  enable: 'Turn on privileged commands', end: 'Exit from configure mode', exit: 'Exit from the EXEC', hostname: 'Set system\'s network name', interface: 'Select an interface to configure',
  ip: 'Global IP configuration subcommands', ipv6: 'Global IPv6 configuration commands', line: 'Configure a terminal line', logging: 'Modify message logging facilities',
  match: 'Match values from routing table', neighbor: 'Specify a neighbor router', network: 'Enable routing on an IP network', no: 'Negate a command or set its defaults',
  'passive-interface': 'Suppress routing updates on an interface', ping: 'Send echo messages', redistribute: 'Redistribute information from another routing protocol',
  'route-map': 'Create route-map or enter route-map command mode', router: 'Enable a routing process', 'router-id': 'router-id for this OSPF process', set: 'Set values in destination routing protocol',
  show: 'Show running system information', shutdown: 'Shutdown the selected interface', 'summary-address': 'Perform address summarization', terminal: 'Set terminal line parameters',
  topology: 'Topology configuration mode', traceroute: 'Trace route to destination', track: 'Object tracking configuration commands', tunnel: 'protocol-over-protocol tunneling',
  variance: 'Control load balancing variance', vrf: 'VRF commands', write: 'Write running configuration to memory, network, or terminal', 'snmp-server': 'Modify SNMP engine parameters',
  aaa: 'Authentication, Authorization and Accounting.', 'tacacs': 'Modify TACACS query parameters', username: 'Establish User Name Authentication', 'service-policy': 'Configure Service Policy',
  'class-map': 'Configure CPL Class Map', 'policy-map': 'Configure QoS Service Policy', 'control-plane': 'Configure control plane services', flow: 'Global Flow configuration subcommands',
  running: 'Current operating configuration', 'running-config': 'Current operating configuration', 'startup-config': 'Contents of startup configuration', version: 'System hardware and software status',
  route: 'IP routing table', ospf: 'OSPF information', bgp_: 'BGP information', protocols: 'IP routing protocol process parameters and statistics', 'interface_': 'IP interface status and configuration',
  brief: 'Brief summary of IP status and configuration', neighbors: 'Show neighbors', neighbor_: 'Neighbor list', topology_: 'Select Topology', dmvpn: 'DMVPN information', nhrp: 'NHRP information',
  sla: 'IP Service Level Agreement', 'prefix-list': 'Build a prefix list', 'access-lists': 'List access lists', logging_: 'Show the contents of logging buffers', clock: 'Display the system clock',
  summary: 'Summary of neighbor status', database: 'Database summary', vrf_: 'VPN Routing/Forwarding instance information', snmp: 'snmp statistics', 'policy-map_': 'Show QoS Policy Map',
  'route-map_': 'route-map information', source: 'specify source address or name', repeat: 'specify repeat count', 'track_': 'Tracking information', crypto_: 'Encryption Module',
  'flow_': 'Flow information', dhcp: 'Show items in the DHCP database', binding: 'DHCP address bindings', pool: 'DHCP pools information', aaa_: 'Show AAA values', servers: 'Servers',
  section: 'Filter a section of output', include: 'Include lines that match', exclude: 'Exclude lines that match', begin: 'Begin with the line that matches',
};
// help that depends on the first word of the command
const CTXHELP = {
  router: { bgp: 'Border Gateway Protocol (BGP)', eigrp: 'Enhanced Interior Gateway Routing Protocol (EIGRP)', ospf: 'Open Shortest Path First (OSPF)' },
  show: { interfaces: 'Interface status and configuration', ip: 'IP information', interface: 'IP interface status and configuration', eigrp: 'Show IPv4 and IPv6 EIGRP information', bgp: 'BGP information',
    ospf: 'OSPF information', route: 'IP routing table', 'running-config': 'Current operating configuration', crypto: 'Encryption Module', vrf: 'VPN Routing/Forwarding instance information',
    track: 'Tracking information', flow: 'Flow information', 'policy-map': 'Show QoS Policy Map', 'class-map': 'CPL Class Map', 'route-map': 'route-map information', 'prefix-list': 'List IP prefix lists',
    logging: 'Show the contents of logging buffers', snmp: 'snmp statistics', aaa: 'Show AAA values', version: 'System hardware and software status', history: 'Display the session command history',
    debugging: 'State of each debugging option', users: 'Display information about terminal lines', cdp: 'CDP information', ssh: 'Status of SSH server connections', sla: 'IP Service Level Agreement',
    dhcp: 'Show items in the DHCP database', protocols: 'IP routing protocol process parameters and statistics', nhrp: 'NHRP information', 'access-lists': 'List IP access lists', clock: 'Display the system clock',
    'startup-config': 'Contents of startup configuration', dmvpn: 'DMVPN information' },
  neighbor: { 'remote-as': 'Specify a BGP neighbor', 'update-source': 'Source of routing updates', 'next-hop-self': 'Disable the next hop calculation for this neighbor', 'route-map': 'Apply route map to neighbor',
    'prefix-list': 'Filter updates to/from this neighbor', description: 'Neighbor specific description', 'default-originate': 'Originate default route to this neighbor',
    'ebgp-multihop': 'Allow EBGP neighbors not on directly connected networks', password: 'Set a password', shutdown: 'Administratively shut down this neighbor', weight: 'Set default weight for routes from this neighbor',
    timers: 'BGP per neighbor timers', 'soft-reconfiguration': 'Per neighbor soft reconfiguration', activate: 'Enable the Address Family for this Neighbor', 'route-reflector-client': 'Configure a neighbor as Route Reflector client' },
  ip: { ospf: 'OSPF interface commands', route: 'Establish static routes', 'prefix-list': 'Build a prefix list', sla: 'IP Service Level Agreement', 'access-list': 'Named access list', address: 'Set the IP address of an interface',
    'helper-address': 'Specify a destination address for UDP broadcasts', nhrp: 'NBMA Next Hop Resolution Protocol', policy: 'Enable policy routing', verify: 'Enable per packet validation', flow: 'NetFlow Related commands',
    mtu: 'Set IP Maximum Transmission Unit', tcp: 'TCP header compression and/or Adjust MSS parameters', 'summary-address': 'Perform address summarization', authentication: 'authentication subcommands',
    'split-horizon': 'Perform split horizon', dhcp: 'Configure DHCP server and relay parameters', domain: 'IP DNS Resolver', ssh: 'Configure ssh options', vrf: 'Configure an IP VPN Routing/Forwarding instance',
    'access-group': 'Specify access control for packets', bgp: 'BGP information', eigrp: 'IP-EIGRP show commands', interface: 'IP interface status and configuration', protocols: 'IP routing protocol process parameters and statistics' },
};
Object.assign(KWHELP, { ntp: 'Configure NTP', service: 'Modify use of network based services', 'tacacs-server': 'Modify TACACS query parameters', exit: 'Exit from configure mode', vrf: 'Configure a VRF' });
const ARGHELP = {
  WORD: 'WORD', 'A.B.C.D': 'A.B.C.D', MASK: 'A.B.C.D', WILD: 'A.B.C.D', PFX: 'A.B.C.D/nn', V6: 'X:X:X:X::X', V6P: 'X:X:X:X::X/<0-128>', IF: 'Interface name', LINE: 'LINE', PG: 'WORD', URL: 'tftp: | ftp: | scp: | flash:',
};
// patterns: '<A.B.C.D#Neighbor address>' gives an argument its own help text
function lex(p) { return p.match(/<[^>]*>|[[\]()|]|[^\s[\]()|<]+/g); }
function parseSeq(toks, i, stop) {
  const seq = [];
  while (i < toks.length && !stop.includes(toks[i])) {
    const t = toks[i];
    if (t === '[') { const r = parseAlt(toks, i + 1, ']'); seq.push({ opt: r.alt.length === 1 ? r.alt[0] : [{ alt: r.alt }] }); i = r.i + 1; }
    else if (t === '(') { const r = parseAlt(toks, i + 1, ')'); seq.push({ alt: r.alt }); i = r.i + 1; }
    else if (t[0] === '<') { const m = /^<([^#>]+)(?:#([^>]*))?>$/.exec(t); seq.push({ arg: m[1], help: (m[2] || '').replace(/_/g, ' ') }); i++; }
    else { seq.push({ kw: t.toLowerCase() }); i++; }
  }
  return { seq, i };
}
function parseAlt(toks, i, close) {
  const alt = [];
  for (;;) {
    const r = parseSeq(toks, i, ['|', close]);
    alt.push(r.seq); i = r.i;
    if (toks[i] === '|') { i++; continue; }
    return { alt, i };
  }
}
export function compile(p) { return parseSeq(lex(p), 0, []).seq; }

// matches one argument against the tokens at p; returns [{n, val}] (n = tokens used)
function matchArg(a, toks, p) {
  const t = toks[p];
  switch (a.arg) {
    case 'WORD': return [{ n: 1, val: t }];
    case 'LINE': return [{ n: toks.length - p, val: toks.slice(p).join(' ') }];
    case 'A.B.C.D': return isIp(t) ? [{ n: 1, val: t }] : [];
    case 'MASK': return isIp(t) && mask2len(t) >= 0 ? [{ n: 1, val: t }] : [];
    case 'WILD': return isIp(t) && wild2len(t) >= 0 ? [{ n: 1, val: t }] : (isIp(t) ? [{ n: 1, val: t }] : []);
    case 'PFX': { const m = /^(\d+\.\d+\.\d+\.\d+)\/(\d{1,2})$/.exec(t); return m && isIp(m[1]) && +m[2] <= 32 ? [{ n: 1, val: t }] : []; }
    case 'IF': {
      const c = canonIf(t);
      if (c) return [{ n: 1, val: c }];
      const ty = ifType(t);
      if (ty && p + 1 < toks.length && /^\d+(\/\d+)*(\.\d+)?$/.test(toks[p + 1])) return [{ n: 2, val: ty + toks[p + 1] }];
      return [];
    }
    case 'V6': return isV6(t) ? [{ n: 1, val: v6fmt(v6parse(t)) }] : [];
    case 'V6P': return isV6Pfx(t) ? [{ n: 1, val: canonPfx(t) }] : [];
    case 'PG': return /^[A-Za-z][\w-]*$/.test(t) ? [{ n: 1, val: t }] : [];
    case 'URL': return /^(tftp|ftp|scp|flash):\S*$/i.test(t) ? [{ n: 1, val: t }] : [];
    case 'HEX': return /^[0-9a-f]+$/i.test(t) ? [{ n: 1, val: t }] : [];
    case 'TIME': return /^\d{1,2}:\d{2}(:\d{2})?$/.test(t) ? [{ n: 1, val: t }] : [];
    default: {
      const m = /^(\d+)-(\d+)$/.exec(a.arg);
      if (m) return /^\d+$/.test(t) && +t >= +m[1] && +t <= +m[2] ? [{ n: 1, val: String(+t) }] : [];
      if (a.arg === 'AREA') return /^\d+$/.test(t) || isIp(t) ? [{ n: 1, val: t }] : [];
      if (a.arg === 'ASN') return /^\d+(\.\d+)?$/.test(t) ? [{ n: 1, val: t }] : [];
      return [];
    }
  }
}
// walks a pattern; yields every way it can consume the tokens; records what could come next at end of input
function* walk(seq, i, toks, p, out, ctx) {
  if (i === seq.length) { yield { p, out }; return; }
  const el = seq[i];
  if (el.opt) {
    for (const r of walk(el.opt, 0, toks, p, out, ctx)) yield* walk(seq, i + 1, toks, r.p, r.out, ctx);
    yield* walk(seq, i + 1, toks, p, out, ctx);
    return;
  }
  if (el.alt) {
    for (const s of el.alt) for (const r of walk(s, 0, toks, p, out, ctx)) yield* walk(seq, i + 1, toks, r.p, r.out, ctx);
    return;
  }
  if (p >= toks.length) { ctx.next.push(el); if (ctx.cur) ctx.ends.push({ spec: ctx.cur, out }); return; }
  let ms;
  if (el.kw) {
    const t = toks[p].toLowerCase();
    ms = el.kw.startsWith(t) ? [{ n: 1, val: el.kw, exact: el.kw === t, kw: true }] : [];
  } else ms = matchArg(el, toks, p);
  if (!ms.length) { if (p > ctx.far) ctx.far = p; return; }
  for (const m of ms) yield* walk(seq, i + 1, toks, p + m.n, out.concat([m]), ctx);
}
// splits a command line into words, remembering where each starts (for the ^ marker)
export function tokenize(line) {
  const toks = [], pos = [];
  const re = /\S+/g; let m;
  while ((m = re.exec(line))) { toks.push(m[0]); pos.push(m.index); }
  return { toks, pos };
}
const canonOf = (f) => f.out.map((x) => x.val).join(' ');
function pick(list, toks) {
  if (new Set(list.map(canonOf)).size > 1) {
    const score = (f) => f.out.filter((x) => x.exact).length;
    const top = Math.max(...list.map(score));
    list = list.filter((f) => score(f) === top);
    if (new Set(list.map(canonOf)).size > 1) {
      for (let i = 0; i < toks.length; i++) {
        const at = (f) => { let k = 0; for (const x of f.out) { if (k === i) return x.val; k += x.n; } return null; };
        if (new Set(list.map(at)).size > 1) return { err: 'amb', at: i };
      }
    }
  }
  const f = list[0];
  return { ok: true, spec: f.spec, out: f.out, vals: f.out.map((x) => x.val) };
}
// match a token list against a list of specs: returns {ok, spec, vals} or {err:'amb'|'inc'|'inv', at}
// with opts.partial, a command cut short (all words used, pattern unfinished) also matches: the "no" forms need that
export function matchSpecs(specs, toks, opts = {}) {
  const ctx = { next: [], far: 0, ends: [], cur: null };
  const full = [];
  for (const s of specs) {
    if (!s.ast) s.ast = compile(s.p);
    ctx.cur = s;
    for (const r of walk(s.ast, 0, toks, 0, [], ctx)) if (r.p === toks.length) full.push({ spec: s, out: r.out });
  }
  if (full.length) return pick(full, toks);
  if (opts.partial && ctx.ends.length) { const r = pick(ctx.ends, toks); if (r.ok) r.partial = true; return r; }
  if (ctx.next.length) return { err: 'inc' };
  return { err: 'inv', at: ctx.far };
}
// what may come next after these tokens (for ? help and Tab)
export function nextTokens(specs, toks) {
  const ctx = { next: [], far: 0 };
  let complete = false;
  for (const s of specs) {
    if (!s.ast) s.ast = compile(s.p);
    for (const r of walk(s.ast, 0, toks, 0, [], ctx)) if (r.p === toks.length) complete = true;
  }
  const kws = new Map(), args = new Map();
  const first = (toks[0] || '').toLowerCase(), lastw = ((toks[toks.length - 1] && /^\d/.test(toks[toks.length - 1]) ? toks[toks.length - 2] : toks[toks.length - 1]) || '').toLowerCase();
  const ctxh = first === 'show' ? (lastw === 'show' || lastw === 'ip' ? CTXHELP.show : {}) : (CTXHELP[lastw] || CTXHELP[first] || {});
  for (const el of ctx.next) {
    if (el.kw) { if (!kws.has(el.kw)) kws.set(el.kw, ctxh[el.kw] || KWHELP[el.kw] || helpFor(el.kw)); }
    else { const k = el.arg === 'A.B.C.D' || el.arg === 'MASK' || el.arg === 'WILD' ? 'A.B.C.D' : el.arg; const label = /^\d+-\d+$/.test(k) ? `<${k}>` : (ARGHELP[k] || k); if (!args.has(label)) args.set(label, el.help || ''); }
  }
  return { kws, args, complete };
}
function helpFor(kw) { return kw.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()); }
