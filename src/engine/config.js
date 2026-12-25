// The running configuration as a tree of lines and sections, and the show running-config renderer.
import { sortIfs, ip2n } from './util.js';

export class Node {
  constructor(line, parent = null, sec = false) { this.line = line; this.parent = parent; this.sec = sec; this.kids = []; }
  find(line) { return this.kids.find((k) => k.line === line); }
  findCI(line) { const l = line.toLowerCase(); return this.kids.find((k) => k.line.toLowerCase() === l); }
  starts(prefix) { return this.kids.filter((k) => k.line === prefix || k.line.startsWith(prefix + ' ')); }
  sub(line, create = true) {
    let n = this.find(line);
    if (!n && create) { n = new Node(line, this, true); this.kids.push(n); }
    return n;
  }
  // adds a line; with a key, replaces the line that starts with the key (in place)
  set(line, key) {
    if (key) {
      const i = this.kids.findIndex((k) => !k.sec && (k.line === key || k.line.startsWith(key + ' ')));
      if (i >= 0) { this.kids[i] = new Node(line, this); this.kids.splice(i + 1, 0, ...[]); this.dedupe(key, i); return; }
    }
    if (!this.find(line)) this.kids.push(new Node(line, this));
  }
  dedupe(key, keep) { this.kids = this.kids.filter((k, i) => i === keep || k.sec || !(k.line === key || k.line.startsWith(key + ' '))); }
  del(prefix) { const n = this.kids.length; this.kids = this.kids.filter((k) => !(k.line === prefix || k.line.startsWith(prefix + ' '))); return n - this.kids.length; }
  delExact(line) { const n = this.kids.length; this.kids = this.kids.filter((k) => k.line !== line); return n - this.kids.length; }
  has(line) { return !!this.find(line); }
  get(prefix) { const k = this.kids.find((x) => x.line === prefix || x.line.startsWith(prefix + ' ')); return k ? k.line : null; }
  getAll(prefix) { return this.kids.filter((x) => x.line === prefix || x.line.startsWith(prefix + ' ')).map((x) => x.line); }
  secs(prefix) { return this.kids.filter((k) => k.sec && (k.line === prefix || k.line.startsWith(prefix + ' '))); }
  toJSON() { return this.kids.length || this.sec ? { l: this.line, s: this.sec ? 1 : 0, k: this.kids.map((k) => k.toJSON()) } : this.line; }
  static from(j, parent = null) {
    if (typeof j === 'string') return new Node(j, parent);
    const n = new Node(j.l, parent, !!j.s);
    n.kids = (j.k || []).map((k) => Node.from(k, n));
    return n;
  }
}

// display order of top-level sections and lines
const TOP = [
  [/^version /, 0], [/^service /, 1], [/^hostname /, 2], [/^boot/, 3], [/^vrf definition /, 4], [/^enable /, 5], [/^aaa new-model/, 6], [/^aaa group server/, 7], [/^aaa /, 8],
  [/^(no )?ip domain|^ip cef|^no ipv6 cef|^ip dhcp excluded/, 9], [/^ip dhcp pool/, 10], [/^ipv6 unicast/, 11], [/^flow record/, 12], [/^flow exporter/, 13], [/^flow monitor/, 14],
  [/^username /, 15], [/^track /, 18], [/^ip ssh/, 19], [/^class-map /, 20], [/^policy-map /, 21], [/^crypto isakmp policy/, 22], [/^crypto isakmp key/, 23], [/^crypto ipsec transform-set/, 24],
  [/^crypto ipsec profile/, 25], [/^interface /, 30], [/^router eigrp/, 40], [/^router ospf/, 41], [/^router bgp/, 42], [/^ip forward-protocol/, 50], [/^(no )?ip http/, 51], [/^ip scp/, 52],
  [/^ip route /, 53], [/^ip access-list standard/, 54], [/^ip access-list extended/, 55], [/^ip prefix-list/, 56], [/^ip sla schedule/, 58], [/^ip sla /, 57], [/^logging /, 59], [/^access-list /, 60],
  [/^ipv6 /, 61], [/^route-map /, 62], [/^snmp-server /, 63], [/^tacacs/, 64], [/^control-plane/, 65], [/^line con/, 70], [/^line aux/, 71], [/^line vty/, 72], [/^ntp /, 80],
];
const topRank = (l) => { for (const [re, r] of TOP) if (re.test(l)) return r; return 45; };
// order inside an interface
const IFR = [[/^description/, 0], [/^bandwidth/, 1], [/^vrf forwarding/, 2], [/^encapsulation/, 3], [/^ip address/, 4], [/^no ip address/, 4], [/^no ip redirects/, 5], [/^ip mtu/, 6],
  [/^ip nhrp authentication/, 7], [/^ip nhrp map/, 8], [/^ip nhrp network-id/, 9], [/^ip nhrp holdtime/, 10], [/^ip nhrp nhs/, 11], [/^ip nhrp redirect/, 12], [/^ip nhrp shortcut/, 13],
  [/^ip access-group/, 14], [/^ip verify/, 15], [/^ip helper/, 16], [/^ip flow/, 17], [/^ip policy/, 18], [/^ip summary-address/, 19], [/^(no )?ip split-horizon/, 20], [/^ip authentication/, 21],
  [/^ip ospf/, 22], [/^ip tcp/, 23], [/^delay/, 24], [/^shutdown/, 30], [/^tunnel source/, 25], [/^tunnel destination/, 25.5], [/^tunnel mode/, 26], [/^tunnel key/, 27], [/^tunnel protection/, 28],
  [/^service-policy/, 29]];
const rank = (tbl, l, d = 50) => { for (const [re, r] of tbl) if (re.test(l)) return r; return d; };
const OSPFR = [[/^router-id/, 0], [/^auto-cost/, 1], [/^area .* (stub|nssa)/, 2], [/^area .* range/, 3], [/^area/, 4], [/^summary-address/, 5], [/^redistribute/, 6], [/^passive-interface default/, 7],
  [/^(no )?passive-interface/, 8], [/^network/, 9], [/^default-information/, 10], [/^distance/, 11]];
const EIGR = [[/^af-interface/, 0], [/^topology/, 1], [/^network/, 2], [/^variance|^maximum-paths/, 2.5], [/^redistribute|^default-metric/, 2.6], [/^passive/, 2.7], [/^eigrp router-id/, 3], [/^eigrp stub/, 4], [/^distance/, 5]];
const BGPR = [[/^bgp router-id/, 0], [/^bgp log/, 1], [/^bgp/, 2], [/^network/, 3], [/^aggregate/, 4], [/^redistribute/, 5], [/^neighbor/, 6]];
const NBR_ORDER = ['peer-group', 'remote-as', 'description', 'password', 'ebgp-multihop', 'update-source', 'timers', 'shutdown', 'route-reflector-client', 'next-hop-self', 'default-originate', 'send-community', 'soft-reconfiguration', 'weight', 'allowas-in', 'prefix-list', 'route-map', 'maximum-prefix'];

// peer groups first by name, then neighbours by address
const byPeer = (a, b) => { const x = /^\d/.test(a), y = /^\d/.test(b); return x && y ? ip2n(a) - ip2n(b) : x ? 1 : y ? -1 : a < b ? -1 : a > b ? 1 : 0; };
function sortKids(node) {
  const h = node.line;
  let ks = node.kids.slice();
  const stable = (f) => ks.map((k, i) => [k, i]).sort((a, b) => f(a[0]) - f(b[0]) || a[1] - b[1]).map((x) => x[0]);
  if (!node.parent) {
    ks = stable((k) => topRank(k.line));
    // interfaces in interface order; route-maps, prefix-lists and ACL entries stay grouped by name, ordered by sequence
    const ifs = ks.filter((k) => /^interface /.test(k.line)).sort((a, b) => sortIfs(a.line.slice(10), b.line.slice(10)));
    let j = 0; ks = ks.map((k) => (/^interface /.test(k.line) ? ifs[j++] : k));
    const rm = ks.filter((k) => /^route-map /.test(k.line));
    const rmName = (l) => l.split(' ')[1], rmSeq = (l) => +l.split(' ')[3] || 0;
    const order = []; for (const k of rm) if (!order.includes(rmName(k.line))) order.push(rmName(k.line));
    const rms = rm.slice().sort((a, b) => order.indexOf(rmName(a.line)) - order.indexOf(rmName(b.line)) || rmSeq(a.line) - rmSeq(b.line));
    j = 0; ks = ks.map((k) => (/^route-map /.test(k.line) ? rms[j++] : k));
    const pl = ks.filter((k) => /^ip prefix-list /.test(k.line));
    const plName = (l) => l.split(' ')[2], plSeq = (l) => { const m = / seq (\d+)/.exec(l); return m ? +m[1] : 0; };
    const po = []; for (const k of pl) if (!po.includes(plName(k.line))) po.push(plName(k.line));
    const pls = pl.slice().sort((a, b) => po.indexOf(plName(a.line)) - po.indexOf(plName(b.line)) || plSeq(a.line) - plSeq(b.line));
    j = 0; ks = ks.map((k) => (/^ip prefix-list /.test(k.line) ? pls[j++] : k));
    const rts = ks.filter((k) => /^ip route /.test(k.line)).sort((a, b) => routeKey(a.line) - routeKey(b.line));
    j = 0; ks = ks.map((k) => (/^ip route /.test(k.line) ? rts[j++] : k));
  } else if (/^interface /.test(h)) ks = stable((k) => rank(IFR, k.line));
  else if (/^router ospf/.test(h)) ks = stable((k) => rank(OSPFR, k.line));
  else if (/^address-family ipv4/.test(h) && /^router eigrp/.test(node.parent.line)) ks = stable((k) => rank(EIGR, k.line));
  else if (/^router eigrp \d/.test(h)) ks = stable((k) => rank([[/^network/, 0], [/^passive/, 1], [/^redistribute|^default-metric/, 2], [/^variance|^maximum/, 3], [/^eigrp router-id/, 4], [/^eigrp stub/, 5]], k.line));
  else if (/^router bgp/.test(h)) {
    ks = stable((k) => rank(BGPR, k.line));
    const nb = ks.filter((k) => /^neighbor /.test(k.line));
    const ipOf = (l) => l.split(' ')[1], attr = (l) => { const w = l.split(' ')[2]; const i = NBR_ORDER.indexOf(w); return i < 0 ? 99 : i; };
    const firstAt = {}; nb.forEach((k, i) => { if (!(ipOf(k.line) in firstAt)) firstAt[ipOf(k.line)] = i; });
    const nbs = nb.slice().sort((a, b) => byPeer(ipOf(a.line), ipOf(b.line)) || attr(a.line) - attr(b.line) || (a.line.endsWith(' in') ? -1 : 1));
    let j = 0; ks = ks.map((k) => (/^neighbor /.test(k.line) ? nbs[j++] : k));
  } else if (/^ip sla \d/.test(h)) ks = stable((k) => rank([[/^(icmp-echo|udp-jitter)/, 0], [/^threshold/, 2], [/^timeout/, 1], [/^frequency/, 3]], k.line));
  else if (/^line /.test(h)) ks = stable((k) => rank([[/^access-class/, 0], [/^exec-timeout/, 1], [/^password/, 2], [/^logging/, 3], [/^login/, 4], [/^transport/, 5]], k.line));
  return ks;
}
function routeKey(l) { const p = l.split(' '); const i = p[2] === 'vrf' ? 4 : 2; return (p[2] === 'vrf' ? 1e10 : 0) + ip2n(p[i]) / 1 + (p[i + 1] ? 0 : 0); }

// renders a section tree as IOS show running-config lines
export function renderTree(node, depth = 0, out = []) {
  const ind = ' '.repeat(depth);
  const kids = sortKids(node);
  const h = node.line;
  if (/^interface /.test(h) && !kids.some((k) => /^ip address /.test(k.line)) && !/\.\d+$/.test(h) && !kids.some((k) => /^no ip address/.test(k.line))) {
    // an interface without an address says so, after any description and VRF lines
    let i = 0; while (i < kids.length && /^(description|bandwidth|vrf forwarding|encapsulation)/.test(kids[i].line)) i++;
    kids.splice(i, 0, new Node('no ip address', node));
  }
  let lastRank = null;
  for (const k of kids) {
    const isSec = k.sec || k.kids.length;
    if (depth === 0) {
      const r = topRank(k.line);
      if (lastRank !== null && (r !== lastRank || isSec) && out[out.length - 1] !== '!') out.push('!');
      lastRank = r;
    }
    if (isSec) {
      if (depth > 0 && (/^(af-interface|topology|address-family)/.test(k.line) || /^router eigrp/.test(h))) out.push(ind + '!');
      out.push(ind + k.line);
      renderTree(k, depth + 1, out);
      if (/^af-interface/.test(k.line)) out.push(ind + 'exit-af-interface');
      else if (/^topology /.test(k.line)) out.push(ind + 'exit-af-topology');
      else if (/^address-family/.test(k.line) && depth >= 1) out.push(ind + 'exit-address-family');
      if (depth === 0) out.push('!');
    } else out.push(ind + k.line);
  }
  return out;
}
