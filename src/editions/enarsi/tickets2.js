// More trouble tickets, and the mixed final challenge. Same format as tickets.js: the brief gives symptoms, never the fault.
const R = (x, y, name) => ({ name, kind: 'router', x, y });
const PC = (x, y, name, ip, gw, n, extra = {}) => ({ name, kind: 'pc', x, y, pc: { ip, len: 24, gw, mac: `0050.7966.${n}` }, ...extra });
const BASE = (h) => `hostname ${h}\nno ip domain lookup\n`;
const IFS = (list) => list.map(([ifn, ip, mask, extra]) => `interface ${ifn}\n${ip ? ` ip address ${ip} ${mask}\n` : ''}${extra || ''} no shutdown\n`).join('');
const G = (n) => `GigabitEthernet0/${n}`;
const L = (a, ai, b, bi) => ({ a, ai: G(ai), b, bi: G(bi) });
const M24 = '255.255.255.0', M32 = '255.255.255.255', M30 = '255.255.255.252';
const none = { facts: [], links: [] };
const LINE3 = [L('R1', 0, 'R2', 0), L('R2', 1, 'R3', 1)];
const DEV3 = [R(160, 180, 'R1'), R(500, 180, 'R2'), R(840, 180, 'R3')];
const T = (bp, extra) => ({ bp, obj: bp.split(' · '), domain: +bp[0], level: 'Exam', exam: true, docs: none, ...extra });

export const MORE = [
T('1.5', {
  id: 'tt-summary', title: 'Ticket: half a summary', short: 'Summarization ticket', topic: 'Summarization', mins: 8,
  brief: ['R3\'s branch has four LANs, <code>10.1.4.0/24</code> to <code>10.1.7.0/24</code>, in OSPF area 1. R2 is the area border router.', 'The design says R1 sees <b>one</b> route for all four. Users near R1 say two of the LANs cannot be reached, and R1 does not show the route in the design.'],
  devices: DEV3, links: LINE3, proto: 'ospf', areas: { 'R1-R2': 'Area 0', 'R2-R3': 'Area 1' },
  init: {
    R1: BASE('R1') + IFS([['Loopback0', '1.1.1.1', M32], [G(0), '10.0.12.1', M24]]) + 'router ospf 1\n router-id 1.1.1.1\n network 1.1.1.1 0.0.0.0 area 0\n network 10.0.12.0 0.0.0.255 area 0\n',
    R2: BASE('R2') + IFS([['Loopback0', '2.2.2.2', M32], [G(0), '10.0.12.2', M24], [G(1), '10.0.23.2', M24]]) + 'router ospf 1\n router-id 2.2.2.2\n area 1 range 10.1.4.0 255.255.254.0\n area 1 range 10.1.6.0 255.255.254.0 not-advertise\n network 10.0.12.0 0.0.0.255 area 0\n network 10.0.23.0 0.0.0.255 area 1\n',
    R3: BASE('R3') + IFS([['Loopback0', '3.3.3.3', M32], ...[4, 5, 6, 7].map((i) => [`Loopback${i}`, `10.1.${i}.1`, M24, ' ip ospf network point-to-point\n']), [G(1), '10.0.23.3', M24]]) + 'router ospf 1\n router-id 3.3.3.3\n network 3.3.3.3 0.0.0.0 area 1\n network 10.1.4.0 0.0.3.255 area 1\n network 10.0.23.0 0.0.0.255 area 1\n',
  },
  tasks: [
    { dev: 'R1', t: 'R1 reaches all four LANs (10.1.4.1, 10.1.5.1, 10.1.6.1 and 10.1.7.1).', hint: 'Compare the LANs on R3 with <code>show running-config | section ospf</code> on R2. One keyword there hides routes.', why: 'The second range had <code>not-advertise</code>, which suppresses everything inside it.', sol: ['R2(config)#router ospf 1', 'R2(config-router)#no area 1 range 10.1.6.0 255.255.254.0', 'R2(config-router)#no area 1 range 10.1.4.0 255.255.254.0', 'R2(config-router)#area 1 range 10.1.4.0 255.255.252.0'], ok: (L) => [4, 5, 6, 7].every((i) => L.reach('R1', `10.1.${i}.1`)) },
    { dev: 'R1', t: 'R1 has exactly one route for them: <code>10.1.4.0/22</code>, inter-area.', hint: 'Four /24s need a /22, which is 255.255.252.0. The range in place is a /23.', why: 'A /23 only covers 10.1.4.0 and 10.1.5.0.', sol: [], ok: (L) => L.route('R1', '10.1.4.0/22', 'O IA') && L.rib('R1').filter((r) => /^10\.1\./.test(r.net)).length === 1 },
  ],
}),
T('1.2 · 1.4', {
  id: 'tt-routemap', title: 'Ticket: a route-map that blocks too much', short: 'Route-map ticket', topic: 'Route maps', mins: 8,
  brief: ['R2 redistributes EIGRP routes from R3 into OSPF through route-map <code>FILTER</code>. The only network that must stay out of OSPF is the lab subnet <code>10.9.9.0/24</code>.', 'Since the route-map went in, R1 sees none of R3\'s networks.'],
  devices: DEV3, links: LINE3, proto: 'any', areas: { 'R1-R2': 'OSPF area 0', 'R2-R3': 'EIGRP 100' },
  init: {
    R1: BASE('R1') + IFS([['Loopback0', '1.1.1.1', M32], [G(0), '10.0.12.1', M24]]) + 'router ospf 1\n router-id 1.1.1.1\n network 1.1.1.1 0.0.0.0 area 0\n network 10.0.12.0 0.0.0.255 area 0\n',
    R2: BASE('R2') + IFS([[G(0), '10.0.12.2', M24], [G(1), '10.0.23.2', M24]]) + 'ip prefix-list LAB seq 5 permit 10.9.0.0/16 le 24\nroute-map FILTER deny 10\n match ip address prefix-list LAB\nrouter eigrp 100\n network 10.0.23.0 0.0.0.255\nrouter ospf 1\n router-id 2.2.2.2\n network 10.0.12.0 0.0.0.255 area 0\n redistribute eigrp 100 subnets route-map FILTER\n',
    R3: BASE('R3') + IFS([['Loopback1', '10.9.1.1', M24], ['Loopback2', '10.9.2.1', M24], ['Loopback9', '10.9.9.1', M24], ['Loopback0', '3.3.3.3', M32], [G(1), '10.0.23.3', M24]]) + 'router eigrp 100\n network 10.0.0.0\n network 3.3.3.3 0.0.0.0\n',
  },
  tasks: [
    { dev: 'R1', t: 'R1 learns <code>3.3.3.3/32</code> as an OSPF external route.', hint: 'What happens to a route that matches no clause of a route-map? Look at <code>show route-map FILTER</code>.', why: 'The route-map had only a deny clause. Everything else hit the implicit deny at the end.', sol: ['R2(config)#route-map FILTER permit 20'], ok: (L) => L.route('R1', '3.3.3.3/32', 'O E2') },
    { dev: 'R1', t: 'R1 learns <code>10.9.1.0/24</code> and <code>10.9.2.0/24</code>.', hint: 'Which prefixes does <code>10.9.0.0/16 le 24</code> match? Compare with <code>show ip prefix-list</code>.', why: 'The prefix list matched every /16 to /24 inside 10.9.0.0/16, not only the lab subnet.', sol: ['R2(config)#no ip prefix-list LAB', 'R2(config)#ip prefix-list LAB seq 5 permit 10.9.9.0/24'], ok: (L) => L.route('R1', '10.9.1.0/24', 'O E2') && L.route('R1', '10.9.2.0/24', 'O E2') },
    { dev: 'R2', t: 'The lab subnet <code>10.9.9.0/24</code> stays out of OSPF, and <code>FILTER</code> is still in use.', hint: 'Keep the route-map on the redistribute line.', why: '', sol: [], ok: (L) => L.route('R1', '3.3.3.3/32', 'O E2') && L.route('R1', '10.9.1.0/24') && !L.route('R1', '10.9.9.0/24') && L.has('R2', /^router ospf 1$/, /^redistribute eigrp 100 .*route-map FILTER/) },
  ],
}),
T('1.7', {
  id: 'tt-vrf', title: 'Ticket: customer B lost its router', short: 'VRF-Lite ticket', topic: 'VRF-Lite', mins: 8,
  brief: ['R1 serves two customers in separate VRFs. Both use <code>192.168.1.0/24</code> for their LAN and <code>10.0.0.0/30</code> on the link to R1. Customer A works.', 'Customer B\'s link was moved to a new port, <code>Gi0/2</code>, and nothing works since. R1 is 10.0.0.1 on both links and each CE is 10.0.0.2. Do not break customer A.'],
  devices: [R(160, 80, 'CE-A'), R(160, 300, 'CE-B'), R(600, 190, 'R1')], links: [L('CE-A', 0, 'R1', 1), L('CE-B', 0, 'R1', 2)], proto: 'any',
  init: {
    'CE-A': BASE('CE-A') + IFS([['Loopback1', '192.168.1.1', M24], [G(0), '10.0.0.2', M30]]) + 'ip route 0.0.0.0 0.0.0.0 10.0.0.1\n',
    'CE-B': BASE('CE-B') + IFS([['Loopback1', '192.168.1.1', M24], [G(0), '10.0.0.2', M30]]) + 'ip route 0.0.0.0 0.0.0.0 10.0.0.1\n',
    R1: BASE('R1') + 'vrf definition CUST-A\n address-family ipv4\n exit-address-family\nvrf definition CUST-B\n address-family ipv4\n exit-address-family\n' +
      `interface ${G(1)}\n vrf forwarding CUST-A\n ip address 10.0.0.1 ${M30}\n no shutdown\ninterface ${G(2)}\n description Customer B\n ip address 10.0.0.1 ${M30}\n no shutdown\n` + 'ip route vrf CUST-A 192.168.1.0 255.255.255.0 10.0.0.2\nip route 192.168.1.0 255.255.255.0 10.0.0.2\n',
  },
  tasks: [
    { dev: 'R1', t: 'R1 can ping CE-B: <code>ping vrf CUST-B 10.0.0.2</code>.', hint: 'Check <code>show vrf</code>: which interfaces belong to CUST-B? After you change the VRF of an interface, look at its address.', why: 'Gi0/2 was in the global table. <code>vrf forwarding</code> also removes the interface\'s IPv4 address, so it must be entered again.', sol: ['R1(config)#interface GigabitEthernet0/2', 'R1(config-if)#vrf forwarding CUST-B', 'R1(config-if)#ip address 10.0.0.1 255.255.255.252'], ok: (L) => L.reach('R1', '10.0.0.2', 'CUST-B') },
    { dev: 'R1', t: 'R1 reaches customer B\'s LAN in the right table: <code>ping vrf CUST-B 192.168.1.1</code>.', hint: 'Compare <code>show ip route vrf CUST-A static</code> with the same command for CUST-B.', why: 'The static route for customer B had no <code>vrf</code> keyword, so it was in the global table.', sol: ['R1(config)#no ip route 192.168.1.0 255.255.255.0 10.0.0.2', 'R1(config)#ip route vrf CUST-B 192.168.1.0 255.255.255.0 10.0.0.2'], ok: (L) => L.route('R1', '192.168.1.0/24', 'S', 'CUST-B') && L.reach('R1', '192.168.1.1', 'CUST-B') },
    { dev: 'R1', t: 'Customer A still works, and the global table has no customer routes.', hint: '<code>show ip route</code> without a VRF name should be empty of 192.168.1.0/24.', why: 'Leftover global routes are harmless today, and confusing tomorrow.', sol: [], ok: (L) => L.reach('R1', '192.168.1.1', 'CUST-A') && !L.rib('R1').some((r) => r.net === '192.168.1.0') && !L.P('R1').statics.some((r) => !r.vrf) },
  ],
}),
T('4.5', {
  id: 'tt-sla', title: 'Ticket: the backup link is always in use', short: 'IP SLA ticket', topic: 'IP SLA', mins: 8,
  brief: ['R1 should send Internet traffic through ISP-A, and move to ISP-B only while ISP-A\'s gateway does not answer.', 'All traffic uses the slow ISP-B link, although ISP-A is healthy.'],
  devices: [R(140, 190, 'R1'), R(560, 70, 'ISP-A'), R(560, 310, 'ISP-B')], links: [L('R1', 0, 'ISP-A', 0), L('R1', 1, 'ISP-B', 0)], proto: 'any',
  init: {
    R1: BASE('R1') + IFS([[G(0), '203.0.113.2', M30, ' description ISP-A\n'], [G(1), '198.51.100.2', M30, ' description ISP-B, slow\n']]) + 'ip sla 1\n icmp-echo 203.0.113.1 source-interface GigabitEthernet0/1\n frequency 10\ntrack 1 ip sla 1 reachability\nip route 0.0.0.0 0.0.0.0 203.0.113.1 track 1\nip route 0.0.0.0 0.0.0.0 198.51.100.1 10\n',
    'ISP-A': BASE('ISP-A') + IFS([['Loopback0', '8.8.8.8', M32], [G(0), '203.0.113.1', M30]]),
    'ISP-B': BASE('ISP-B') + IFS([['Loopback0', '8.8.8.8', M32], [G(0), '198.51.100.1', M30]]),
  },
  tasks: [
    { dev: 'R1', t: 'IP SLA operation 1 runs and reports OK.', hint: 'Follow the chain from the bottom: <code>show ip sla statistics</code>, <code>show ip sla configuration</code>, then <code>show track</code>. There are two faults in the SLA.', why: 'The operation was never scheduled, and it sent its probes with ISP-B\'s interface as the source, so the replies from ISP-A had nowhere to go.', sol: ['R1(config)#no ip sla 1', 'R1(config)#ip sla 1', 'R1(config-ip-sla)#icmp-echo 203.0.113.1 source-interface GigabitEthernet0/0', 'R1(config-ip-sla-echo)#frequency 10', 'R1(config-ip-sla-echo)#exit', 'R1(config)#ip sla schedule 1 life forever start-time now'], ok: (L) => { const x = (L.net.slaStats.R1 || {})['1']; return !!(x && x.running && x.rc === 'OK'); } },
    { dev: 'R1', t: 'The default route points to ISP-A (203.0.113.1).', hint: 'It returns by itself once track 1 is up.', why: 'The tracked route is installed only while the track is up.', sol: [], ok: (L) => L.trackUp('R1', '1') && L.route('R1', '0.0.0.0/0', 'S', '', '203.0.113.1') },
    { dev: 'R1', t: 'The failover design is intact: the primary route still follows track 1, and the ISP-B route is still a floating static.', hint: 'Do not remove <code>track 1</code> to make the symptom go away.', why: 'Taking the track off would hide the fault and leave no failover.', sol: [], ok: (L) => L.trackUp('R1', '1') && L.P('R1').statics.some((r) => r.nh === '203.0.113.1' && r.track === 1) && L.P('R1').statics.some((r) => r.nh === '198.51.100.1' && r.ad > 1) },
  ],
}),
T('3.1', {
  id: 'tt-aaa', title: 'Ticket: nobody can log in', short: 'AAA ticket', topic: 'AAA', mins: 10,
  brief: ['R1 authenticates administrators with TACACS+ on the server ISE (<code>10.0.0.5</code>). The key on ISE is <code>T4c-Key</code>, and ISE only accepts requests from <code>10.0.0.1</code>.', 'Since this morning, <code>alice</code> (password <code>Al1ce-pw</code>) cannot log in from ADMIN. The break-glass account <code>rescue</code> (secret <code>Br3ak-Glass</code>) did not work during the outage either. SSH itself is fine.'],
  devices: [PC(90, 80, 'ADMIN', '10.0.0.50', '10.0.0.1', '6851'), { name: 'ISE', kind: 'server', x: 90, y: 300, pc: { ip: '10.0.0.5', len: 24, gw: '10.0.0.1', mac: '0050.7966.6852' }, srv: { aaa: { tacacs: { key: 'T4c-Key', clients: ['10.0.0.1'], users: { alice: { pw: 'Al1ce-pw', priv: 15 } } } } } }, { name: 'SW1', kind: 'switch', x: 330, y: 190, ports: ['Gi0/1', 'Gi0/2', 'Gi0/3'] }, R(640, 190, 'R1')],
  links: [{ a: 'ADMIN', ai: 'eth0', b: 'SW1', bi: 'Gi0/1' }, { a: 'ISE', ai: 'eth0', b: 'SW1', bi: 'Gi0/2' }, { a: 'SW1', ai: 'Gi0/3', b: 'R1', bi: G(0) }], proto: 'any',
  init: { R1: BASE('R1') + 'ip domain name lab.example\n' + IFS([['Loopback0', '10.255.0.1', M32], [G(0), '10.0.0.1', M24]]) + 'aaa new-model\ntacacs server ISE\n address ipv4 10.0.0.5\n key T4c-key\naaa authentication login default group tacacs+\nip tacacs source-interface Loopback0\nusername rescue privilege 15 secret Br3ak-Glass\ncrypto key generate rsa modulus 2048\nline vty 0 4\n transport input ssh\n' },
  tasks: [
    { dev: 'ADMIN', t: 'alice logs in from ADMIN with SSH and is authenticated by TACACS+.', hint: 'Use <code>test aaa group tacacs+ alice Al1ce-pw legacy</code> on R1 and <code>authlog</code> on ISE. ISE\'s log names each problem in turn: first an unknown device, then the key.', why: 'R1 sent its requests from Loopback0, which ISE does not know, and the key had the wrong case.', sol: ['R1(config)#no ip tacacs source-interface Loopback0', 'R1(config)#tacacs server ISE', 'R1(config-server-tacacs)#key T4c-Key', 'ADMIN> ssh -l alice 10.0.0.1', 'ADMIN> Al1ce-pw'], ok: (L) => L.ssh('ADMIN', 'R1', 'tacacs+', 'alice') },
    { dev: 'R1', t: 'If ISE stops answering, logins fall back to the local accounts.', hint: 'Look at the method list: <code>show running-config | include aaa authentication</code>. What comes after the server group?', why: 'The method list had no second method, so a silent server meant that no login was possible.', sol: ['R1(config)#aaa authentication login default group tacacs+ local'], ok: (L) => L.has('R1', /^aaa authentication login default group (tacacs\+|\S+) local(-case)?$/) },
    { dev: 'R1', t: 'TACACS+ is still tried first.', hint: 'The order in the method list is the order of the attempts.', why: 'With <code>local</code> first, ISE would never see accounts that also exist locally.', sol: [], ok: (L) => L.ssh('ADMIN', 'R1', 'tacacs+', 'alice') && L.has('R1', /^aaa authentication login default group /) },
  ],
}),
T('3.2', {
  id: 'tt-acl', title: 'Ticket: the edge filter that broke routing', short: 'ACL and uRPF ticket', topic: 'ACL · uRPF', mins: 10,
  brief: ['Security added ACL <code>EDGE-IN</code> and Unicast RPF to R1\'s <code>Gi0/0</code>. R1 and EDGE run OSPF on that link, and R1\'s default route also points to EDGE.', 'Since then the OSPF neighbour is gone, and PC1 cannot ping <code>8.8.8.8</code>, a server on the Internet. The ACL and uRPF must both stay on the interface. OSPF will not carry a route to 8.8.8.8: only the default route covers it.'],
  devices: [PC(90, 190, 'PC1', '10.1.1.10', '10.1.1.1', '6861'), R(380, 190, 'R1'), R(670, 190, 'EDGE'), R(930, 190, 'INET')],
  links: [{ a: 'PC1', ai: 'eth0', b: 'R1', bi: G(1) }, L('R1', 0, 'EDGE', 0), L('EDGE', 1, 'INET', 0)], proto: 'ospf',
  init: {
    R1: BASE('R1') + 'ip access-list extended EDGE-IN\n 10 deny ip 10.1.1.0 0.0.0.255 any\n 20 permit icmp any any\n 30 permit tcp any any established\n 40 deny ip any any log\n' + IFS([['Loopback0', '1.1.1.1', M32], [G(0), '203.0.113.2', M30, ' ip access-group EDGE-IN in\n ip verify unicast source reachable-via rx\n'], [G(1), '10.1.1.1', M24]]) + 'ip route 0.0.0.0 0.0.0.0 203.0.113.1\nrouter ospf 1\n router-id 1.1.1.1\n network 203.0.113.0 0.0.0.3 area 0\n network 10.1.1.0 0.0.0.255 area 0\n',
    EDGE: BASE('EDGE') + IFS([['Loopback0', '2.2.2.2', M32], [G(0), '203.0.113.1', M30], [G(1), '198.51.100.1', M30]]) + 'ip route 8.8.8.8 255.255.255.255 198.51.100.2\nip route 10.1.1.0 255.255.255.0 203.0.113.2 200\nrouter ospf 1\n router-id 2.2.2.2\n network 203.0.113.0 0.0.0.3 area 0\n network 2.2.2.2 0.0.0.0 area 0\n',
    INET: BASE('INET') + IFS([['Loopback0', '8.8.8.8', M32], [G(0), '198.51.100.2', M30]]) + 'ip route 0.0.0.0 0.0.0.0 198.51.100.1\n',
  },
  tasks: [
    { dev: 'R1', t: 'R1 and EDGE are FULL again, with <code>EDGE-IN</code> still applied inbound on <code>Gi0/0</code>.', hint: 'Read <code>show ip access-lists EDGE-IN</code> from top to bottom as if you were an OSPF hello. Named ACL entries have sequence numbers, so you can insert one.', why: 'OSPF is IP protocol 89, neither TCP nor ICMP, so it fell through to the final deny.', sol: ['R1(config)#ip access-list extended EDGE-IN', 'R1(config-ext-nacl)#25 permit ospf any any'], ok: (L) => L.ospfFull('R1', 'EDGE') && L.P('R1').ifs['GigabitEthernet0/0'].accIn === 'EDGE-IN' && (L.P('R1').acls['EDGE-IN'] || []).length > 1 },
    { dev: 'PC1', t: 'PC1 pings <code>8.8.8.8</code>, with Unicast RPF still on <code>Gi0/0</code>.', hint: 'Check "verification drops" in <code>show ip interface GigabitEthernet0/0</code>. Which route would R1 use to get back to 8.8.8.8?', why: 'Strict uRPF ignores the default route unless you add <code>allow-default</code>, so replies from Internet addresses were dropped.', sol: ['R1(config)#interface GigabitEthernet0/0', 'R1(config-if)#ip verify unicast source reachable-via rx allow-default', 'PC1> ping 8.8.8.8'], ok: (L) => { const I = L.P('R1').ifs['GigabitEthernet0/0']; return !!I.urpf && L.reach('PC1', '8.8.8.8'); } },
    { dev: 'R1', t: 'Packets that claim to come from R1\'s own LAN are still denied from outside.', hint: 'Keep line 10 above every permit.', why: 'An outside packet with an inside source address is spoofed. Where you insert a line matters as much as what it says.', sol: [], ok: (L) => { const a = L.P('R1').acls['EDGE-IN'] || []; return L.ospfFull('R1', 'EDGE') && !!a[0] && a[0].act === 'deny' && a[0].src.ip === '10.1.1.0'; } },
  ],
}),
T('3.3', {
  id: 'tt-copp', title: 'Ticket: control plane policing dropped the wrong things', short: 'CoPP ticket', topic: 'CoPP', mins: 10,
  brief: ['A Control Plane Policing policy, <code>PM-COPP</code>, was applied to R1 last night. It polices routing protocols and management traffic in their own classes, and drops everything else in <code>class-default</code>.', 'This morning R1 has no OSPF neighbour, and admins on <code>10.0.0.0/24</code> cannot open SSH (<code>netadmin</code>, password <code>L4b-Admin</code>). The policy and its strict class-default must stay.'],
  devices: [PC(100, 190, 'ADMIN', '10.0.0.50', '10.0.0.1', '6871'), R(450, 190, 'R1'), R(800, 190, 'R2')], links: [{ a: 'ADMIN', ai: 'eth0', b: 'R1', bi: G(1) }, L('R1', 0, 'R2', 0)], proto: 'ospf',
  init: {
    R1: BASE('R1') + 'ip domain name lab.example\nusername netadmin privilege 15 secret L4b-Admin\ncrypto key generate rsa modulus 2048\n' + IFS([['Loopback0', '1.1.1.1', M32], [G(0), '10.0.12.1', M24], [G(1), '10.0.0.1', M24]]) +
      'ip access-list extended COPP-ROUTING\n permit eigrp any any\n permit tcp any any eq bgp\n permit tcp any eq bgp any\nip access-list extended COPP-MGMT\n permit tcp 10.0.9.0 0.0.0.255 any eq 22\n permit udp 10.0.9.0 0.0.0.255 any eq snmp\nclass-map match-all CM-ROUTING\n match access-group name COPP-ROUTING\nclass-map match-all CM-MGMT\n match access-group name COPP-MGMT\npolicy-map PM-COPP\n class CM-ROUTING\n  police 1000000 conform-action transmit exceed-action transmit\n class CM-MGMT\n  police 256000 conform-action transmit exceed-action drop\n class class-default\n  police 8000 conform-action drop exceed-action drop\ncontrol-plane\n service-policy input PM-COPP\n' +
      'router ospf 1\n router-id 1.1.1.1\n network 1.1.1.1 0.0.0.0 area 0\n network 10.0.0.0 0.0.255.255 area 0\nline vty 0 4\n login local\n transport input ssh\n',
    R2: BASE('R2') + IFS([['Loopback0', '2.2.2.2', M32], [G(0), '10.0.12.2', M24]]) + 'router ospf 1\n router-id 2.2.2.2\n network 0.0.0.0 255.255.255.255 area 0\n',
  },
  tasks: [
    { dev: 'R1', t: 'R1 and R2 are FULL.', hint: '<code>show policy-map control-plane</code> shows the class of each kind of traffic. Then read the ACL behind CM-ROUTING. Which protocols does it name?', why: 'OSPF was in no class of its own, so class-default dropped it. In a CoPP ACL, a permit means "belongs to this class".', sol: ['R1(config)#ip access-list extended COPP-ROUTING', 'R1(config-ext-nacl)#permit ospf any any'], ok: (L) => L.ospfFull('R1', 'R2') },
    { dev: 'ADMIN', t: 'An admin on ADMIN logs in to R1 with SSH.', hint: 'Compare the source in <code>COPP-MGMT</code> with ADMIN\'s address.', why: 'The management ACL had the wrong subnet, so SSH also fell into class-default.', sol: ['R1(config)#ip access-list extended COPP-MGMT', 'R1(config-ext-nacl)#permit tcp 10.0.0.0 0.0.0.255 any eq 22', 'ADMIN> ssh -l netadmin 10.0.0.1', 'ADMIN> L4b-Admin'], ok: (L) => L.ssh('ADMIN', 'R1', 'local', 'netadmin') },
    { dev: 'R1', t: 'The policy still protects R1: <code>PM-COPP</code> is applied, and <code>class-default</code> still drops.', hint: 'Fix the classification, not the policy.', why: 'Loosening class-default would hide the fault and remove the protection.', sol: [], ok: (L) => { const P = L.P('R1'), d = (P.pmaps['PM-COPP'] || []).find((c) => c.cls === 'class-default'); return L.ospfFull('R1', 'R2') && P.cp === 'PM-COPP' && !!d && L.net.coppDrops('R1', { src: '10.0.12.2', dst: '1.1.1.1', proto: 'gre' }); } },
  ],
}),
T('4.2', {
  id: 'tt-snmp', title: 'Ticket: SNMPv3 polling fails', short: 'SNMPv3 ticket', topic: 'SNMP', mins: 8,
  brief: ['The management server NMS (<code>10.0.0.20</code>) polls R1 as SNMPv3 user <code>monitor</code>, with authentication SHA <code>Auth-Pass1</code> and privacy AES 128 <code>Priv-Pass1</code>. On NMS, <code>snmpget 10.0.0.1</code> runs one poll.', 'Polling has never worked since R1 was installed. Only NMS may poll R1, so the group must keep its access list.'],
  devices: [{ name: 'NMS', kind: 'server', x: 200, y: 190, pc: { ip: '10.0.0.20', len: 24, gw: '10.0.0.1', mac: '0050.7966.6881' }, srv: { poller: { user: 'monitor', auth: 'SHA', apw: 'Auth-Pass1', priv: 'AES128', ppw: 'Priv-Pass1' } } }, R(650, 190, 'R1')],
  links: [{ a: 'NMS', ai: 'eth0', b: 'R1', bi: G(0) }], proto: 'any',
  init: { R1: BASE('R1') + IFS([[G(0), '10.0.0.1', M24]]) + 'access-list 20 permit 10.0.0.2\nsnmp-server group NMS-RO v3 priv access 20\nsnmp-server user monitor NMS_RO v3 auth sha Auth-Pass1 priv 3des Priv-Pass1\n' },
  tasks: [
    { dev: 'NMS', t: '<code>snmpget 10.0.0.1</code> on NMS returns R1\'s name.', hint: 'Run the poll and read the error, then compare <code>show snmp user</code> and <code>show snmp group</code> on R1 with the brief. There are three faults, and each one hides the next. To change a user, remove it and add it again.', why: 'The user had the wrong privacy algorithm and a group that did not exist, and ACL 20 permitted 10.0.0.2 in place of 10.0.0.20.', sol: ['R1(config)#no snmp-server user monitor NMS_RO v3', 'R1(config)#snmp-server user monitor NMS-RO v3 auth sha Auth-Pass1 priv aes 128 Priv-Pass1', 'R1(config)#no access-list 20', 'R1(config)#access-list 20 permit 10.0.0.20', 'NMS> snmpget 10.0.0.1'], ok: (L) => L.polled('NMS', 'R1') },
    { dev: 'R1', t: 'The group still demands encryption (<code>priv</code>), and only NMS is allowed to poll.', hint: 'Keep <code>v3 priv</code> and <code>access 20</code> on the group.', why: '<code>show snmp user</code> is the only place to see users, because <code>show running-config</code> does not list them.', sol: [], ok: (L) => { const g = L.net.devs.R1.cfg.get('snmp-server group NMS-RO') || ''; const a = L.P('R1').acls['20'] || []; return L.polled('NMS', 'R1') && / v3 priv\b.* access 20/.test(g) && a.length === 1 && a[0].src.ip === '10.0.0.20'; } },
  ],
}),
T('4.4', {
  id: 'tt-dhcp', title: 'Ticket: a new floor without addresses', short: 'DHCP ticket', topic: 'DHCP', mins: 8,
  brief: ['The third floor uses <code>10.3.3.0/24</code> behind R1. Its DHCP server is SRV (<code>10.0.0.10</code>), one hop away. The gateway on the floor is <code>10.3.3.1</code>.', 'PC1 gets no address. When a colleague gave a PC a lease by another route, it could not reach anything outside its own floor.'],
  devices: [{ name: 'PC1', kind: 'pc', x: 100, y: 190, pc: { dhcp: true, ip: null, len: 24, gw: null, mac: '0050.7966.6891' } }, R(460, 190, 'R1'), R(820, 190, 'SRV')], links: [{ a: 'PC1', ai: 'eth0', b: 'R1', bi: G(1) }, L('R1', 0, 'SRV', 0)], proto: 'any',
  init: {
    R1: BASE('R1') + IFS([[G(0), '10.0.0.1', M24, ' description Servers\n ip helper-address 10.0.0.10\n'], [G(1), '10.3.3.1', M24, ' description Third floor\n']]),
    SRV: BASE('SRV') + 'ip dhcp excluded-address 10.3.3.1 10.3.3.254\nip dhcp pool FLOOR3\n network 10.3.3.0 255.255.255.0\n default-router 10.3.3.254\n dns-server 10.0.0.10\n' + IFS([[G(0), '10.0.0.10', M24]]) + 'ip route 0.0.0.0 0.0.0.0 10.0.0.1\n',
  },
  tasks: [
    { dev: 'PC1', t: 'PC1 gets an address in 10.3.3.0/24 by DHCP.', hint: 'Follow the DISCOVER: does R1 relay it from the interface that hears it? Then look at the pool: <code>show ip dhcp pool</code> on SRV shows how many addresses are excluded.', why: 'The helper address was on the interface facing the server, and the excluded range covered the whole subnet.', sol: ['R1(config)#interface GigabitEthernet0/1', 'R1(config-if)#ip helper-address 10.0.0.10', 'SRV(config)#no ip dhcp excluded-address 10.3.3.1 10.3.3.254', 'SRV(config)#ip dhcp excluded-address 10.3.3.1 10.3.3.20', 'SRV(config)#ip dhcp pool FLOOR3', 'SRV(dhcp-config)#default-router 10.3.3.1', 'PC1> ipconfig /renew'], ok: (L) => { const p = L.net.devs.PC1.pc; return !!(p.leased && p.ip && p.ip.startsWith('10.3.3.')); } },
    { dev: 'PC1', t: 'PC1 can ping SRV at <code>10.0.0.10</code>.', hint: 'Check the gateway PC1 was given with <code>ipconfig /all</code>. After you change the pool, renew the lease.', why: 'The pool gave out 10.3.3.254 as the default router, and nothing has that address.', sol: ['PC1> ping 10.0.0.10'], ok: (L) => L.net.devs.PC1.pc.gw === '10.3.3.1' && L.reach('PC1', '10.0.0.10') },
    { dev: 'SRV', t: 'The gateway address 10.3.3.1 can never be leased to a PC.', hint: 'Keep an exclusion for it.', why: 'Without an exclusion, the server might offer the gateway\'s own address.', sol: [], ok: (L) => !!L.net.devs.PC1.pc.leased && L.P('SRV').excl.some(([a, b]) => { const n = (x) => +x.split('.')[3]; return a.startsWith('10.3.3.') && n(a) <= 1 && n(b) >= 1; }) },
  ],
}),
T('4.6', {
  id: 'tt-netflow', title: 'Ticket: an empty NetFlow collector', short: 'NetFlow ticket', topic: 'NetFlow', mins: 8,
  brief: ['R1 should export flow records about traffic <b>from the users</b> on <code>Gi0/1</code> to the collector NMS (<code>10.0.0.20</code>), UDP port <b>2055</b>, as NetFlow version 9.', 'The collector has received nothing. Flexible NetFlow is configured, and <code>show running-config</code> looks fine at first sight.'],
  devices: [PC(90, 190, 'USER', '10.1.1.10', '10.1.1.1', '68a1'), R(460, 190, 'R1'), { name: 'NMS', kind: 'server', x: 830, y: 190, pc: { ip: '10.0.0.20', len: 24, gw: '10.0.0.1', mac: '0050.7966.68a2' } }], links: [{ a: 'USER', ai: 'eth0', b: 'R1', bi: G(1) }, { a: 'R1', ai: G(0), b: 'NMS', bi: 'eth0' }], proto: 'any',
  init: { R1: BASE('R1') + 'flow record FR\n match ipv4 source address\n match ipv4 destination address\n match ipv4 protocol\n collect counter bytes\n collect counter packets\nflow exporter FE\n destination 10.0.0.20\n source GigabitEthernet0/0\n transport udp 9996\n export-protocol netflow-v9\nflow monitor FM\n record FR\n cache timeout active 60\n' + IFS([[G(0), '10.0.0.1', M24, ' ip flow monitor FM input\n'], [G(1), '10.1.1.1', M24]]) },
  tasks: [
    { dev: 'R1', t: 'Monitor <code>FM</code> sees traffic that enters from the users: USER pings <code>10.0.0.20</code>, and the flow appears in <code>show flow monitor FM cache</code>.', hint: 'On which interface, and in which direction, do user packets enter R1?', why: 'The monitor was on Gi0/0 inbound, so it only saw traffic going back to the users.', sol: ['R1(config)#interface GigabitEthernet0/0', 'R1(config-if)#no ip flow monitor FM input', 'R1(config-if)#interface GigabitEthernet0/1', 'R1(config-if)#ip flow monitor FM input', 'USER> ping 10.0.0.20'], ok: (L) => L.P('R1').ifs['GigabitEthernet0/1'].flowIn === 'FM' && ((L.net.devs.R1.flows || {}).FM || []).some((f) => f.src === '10.1.1.10') },
    { dev: 'R1', t: 'The monitor exports to NMS on UDP port 2055.', hint: 'Read <code>show flow monitor FM</code> and <code>show flow exporter</code>. A Flexible NetFlow monitor needs a record, an exporter and an interface.', why: 'The exporter used port 9996, and no monitor referred to it. An exporter that is not attached to a monitor sends nothing.', sol: ['R1(config)#flow exporter FE', 'R1(config-flow-exporter)#transport udp 2055', 'R1(config-flow-exporter)#flow monitor FM', 'R1(config-flow-monitor)#exporter FE'], ok: (L) => { const F = L.P('R1').flow, m = F.mon.FM; return !!m && m.exporters.some((x) => F.exp[x] && F.exp[x].dst === '10.0.0.20' && F.exp[x].port === 2055 && (F.exp[x].proto || 'netflow-v9') === 'netflow-v9'); } },
  ],
}),
T('1.10', {
  id: 'tt-ospfv3', title: 'Ticket: OSPFv3 works on one side only', short: 'OSPFv3 ticket', topic: 'OSPFv3', mins: 10,
  brief: ['Three routers run OSPFv3 for IPv6. R1 and R2 share area 0. R2 and R3 share area 1, which is a <b>totally stubby</b> area by design.', 'R1 has no neighbour at all, and R3 lost its neighbour after a change on R2. None of the routers uses IPv4.'],
  devices: DEV3, links: LINE3, proto: 'any', areas: { 'R1-R2': 'Area 0', 'R2-R3': 'Area 1' },
  init: {
    R1: BASE('R1') + `ipv6 unicast-routing\ninterface Loopback0\n ipv6 address 2001:DB8:1::1/128\n ospfv3 1 ipv6 area 0\ninterface ${G(0)}\n ipv6 address 2001:DB8:12::1/64\n ospfv3 1 ipv6 area 0\n no shutdown\nrouter ospfv3 1\n address-family ipv6 unicast\n`,
    R2: BASE('R2') + `ipv6 unicast-routing\ninterface ${G(0)}\n ipv6 address 2001:DB8:12::2/64\n ospfv3 1 ipv6 area 0\n no shutdown\ninterface ${G(1)}\n ipv6 address 2001:DB8:23::2/64\n ospfv3 1 ipv6 area 1\n no shutdown\nrouter ospfv3 1\n router-id 2.2.2.2\n address-family ipv6 unicast\n`,
    R3: BASE('R3') + `ipv6 unicast-routing\ninterface Loopback0\n ipv6 address 2001:DB8:3::3/128\n ospfv3 1 ipv6 area 1\ninterface ${G(1)}\n ipv6 address 2001:DB8:23::3/64\n ospfv3 1 ipv6 area 1\n no shutdown\nrouter ospfv3 1\n router-id 3.3.3.3\n area 1 stub\n address-family ipv6 unicast\n`,
  },
  tasks: [
    { dev: 'R1', t: 'R1 and R2 are OSPFv3 neighbours.', hint: '<code>show ospfv3</code> on R1 shows its router ID. Where would R1 get one, with no IPv4 address?', why: 'R1 had no IPv4 address and no configured router ID, so its OSPFv3 process could not start.', sol: ['R1(config)#router ospfv3 1', 'R1(config-router)#router-id 1.1.1.1'], ok: (L) => L.ospf6Full('R1', 'R2') },
    { dev: 'R3', t: 'R3\'s only inter-area route is a default route, as the design says.', hint: 'Compare the area 1 settings on R2 and R3. Remember which router carries <code>no-summary</code>.', why: 'R2 had lost its stub setting, so the stub flags in the hellos differed. <code>no-summary</code> belongs on the area border router.', sol: ['R2(config)#router ospfv3 1', 'R2(config-router)#area 1 stub no-summary'], ok: (L) => L.ospf6Full('R2', 'R3') && L.route6('R3', '::/0', 'OI') && (L.net.v6.rib.R3 || []).filter((r) => r.code === 'OI').length === 1 },
    { dev: 'R1', t: 'R1 can ping R3\'s loopback, <code>2001:DB8:3::3</code>.', hint: 'Once both adjacencies are up, run the ping from R1.', why: '', sol: ['R1#ping 2001:DB8:3::3'], ok: (L) => L.ping6('R1', '2001:DB8:3::3') },
  ],
}),
];

// ---------------------------------------------------------------- the final challenge
const crypto = 'crypto isakmp policy 10\n encryption aes 256\n hash sha256\n authentication pre-share\n group 14\ncrypto isakmp key DMVPN-K3y address 0.0.0.0\ncrypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\n mode transport\ncrypto ipsec profile DMVPN\n set transform-set TS\n';
const spokeTun = (n, auth, extra = ' ip nhrp shortcut\n') => `interface Tunnel0\n ip address 172.16.0.${n} 255.255.255.0\n ip mtu 1400\n ip nhrp authentication ${auth}\n ip nhrp network-id 1\n ip nhrp nhs 172.16.0.1 nbma 198.51.100.1 multicast\n${extra} ip tcp adjust-mss 1360\n tunnel source GigabitEthernet0/0\n tunnel mode gre multipoint\n tunnel protection ipsec profile DMVPN\n`;
export const CHALLENGES = [
T('1.4 · 1.9 · 1.10 · 1.11 · 2.3', {
  id: 'final', title: 'Final challenge: six faults, one network', short: 'Final challenge', topic: 'Everything', level: 'Challenge', mins: 40, timed: 40, challenge: true,
  brief: [
    'You take over a small company network the morning after a rushed migration. There are <b>six faults</b>, spread over OSPF, EIGRP, BGP, DMVPN and redistribution. You have 40 minutes.',
    '<b>How it should work.</b> HUB is the centre. CORE and HUB run OSPF in area 0, and CORE holds the data centre LAN <code>172.20.0.0/24</code>. HUB peers with ISP in BGP: HUB is AS 65001, ISP is AS 65010, and HUB announces the public block <code>192.0.2.0/24</code>.',
    'SPOKE1 (LAN <code>10.1.1.0/24</code>) and SPOKE2 (LAN <code>10.2.2.0/24</code>) join HUB over a <b>Phase 3 DMVPN</b> with IPsec, running EIGRP AS 100. The NHRP password is <code>NHRPkey</code>. HUB redistributes between OSPF and EIGRP in both directions, and sends the spokes the summary <code>10.0.0.0/8</code>.',
    'The pre-shared key and the ISP router are known to be correct. Work from the bottom up: links, then tunnels, then neighbours, then routes.',
  ],
  devices: [R(90, 190, 'CORE'), R(330, 190, 'HUB'), R(620, 190, 'ISP'), R(900, 70, 'SPOKE1'), R(900, 310, 'SPOKE2')],
  links: [L('CORE', 0, 'HUB', 1), L('HUB', 0, 'ISP', 0), L('SPOKE1', 0, 'ISP', 1), L('SPOKE2', 0, 'ISP', 2)], proto: 'tunnel',
  init: {
    CORE: BASE('CORE') + IFS([['Loopback0', '10.0.255.2', M32], ['Loopback1', '172.20.0.1', M24, ' ip ospf network point-to-point\n'], [G(0), '10.0.1.2', M24, ' ip ospf hello-interval 30\n']]) + 'router ospf 1\n router-id 10.0.255.2\n network 10.0.255.2 0.0.0.0 area 0\n network 172.20.0.0 0.0.0.255 area 0\n network 10.0.1.0 0.0.0.255 area 0\n',
    HUB: BASE('HUB') + crypto + IFS([['Loopback0', '10.0.255.1', M32], [G(0), '198.51.100.1', M30], [G(1), '10.0.1.1', M24]]) +
      'interface Tunnel0\n ip address 172.16.0.1 255.255.255.0\n ip mtu 1400\n ip nhrp authentication NHRPkey\n ip nhrp network-id 1\n ip nhrp map multicast dynamic\n ip nhrp redirect\n ip tcp adjust-mss 1360\n ip summary-address eigrp 100 10.0.0.0 255.0.0.0\n tunnel source GigabitEthernet0/0\n tunnel mode gre multipoint\n tunnel protection ipsec profile DMVPN\n' +
      'ip route 0.0.0.0 0.0.0.0 198.51.100.2\nip route 192.0.2.0 255.255.255.128 Null0\nrouter eigrp 100\n network 172.16.0.0 0.0.0.255\n redistribute ospf 1\n eigrp router-id 10.0.255.1\nrouter ospf 1\n router-id 10.0.255.1\n network 10.0.255.1 0.0.0.0 area 0\n network 10.0.1.0 0.0.0.255 area 0\n redistribute eigrp 100 subnets\nrouter bgp 65001\n bgp router-id 10.0.255.1\n network 192.0.2.0\n neighbor 198.51.100.2 remote-as 65100\n',
    ISP: BASE('ISP') + IFS([['Loopback0', '203.0.113.1', M32], [G(0), '198.51.100.2', M30], [G(1), '198.51.100.6', M30], [G(2), '198.51.100.10', M30]]) + 'router bgp 65010\n bgp router-id 203.0.113.1\n network 203.0.113.1 mask 255.255.255.255\n neighbor 198.51.100.1 remote-as 65001\n',
    SPOKE1: BASE('SPOKE1') + crypto + IFS([['Loopback1', '10.1.1.1', M24], [G(0), '198.51.100.5', M30]]) + spokeTun(11, 'NHRPKey') + 'ip route 0.0.0.0 0.0.0.0 198.51.100.6\nrouter eigrp 100\n network 10.1.1.0 0.0.0.255\n network 172.16.0.0 0.0.0.255\n eigrp router-id 10.1.1.1\n',
    SPOKE2: BASE('SPOKE2') + crypto + IFS([['Loopback1', '10.2.2.1', M24], [G(0), '198.51.100.9', M30]]) + spokeTun(12, 'NHRPkey') + 'ip route 0.0.0.0 0.0.0.0 198.51.100.10\nrouter eigrp 100\n network 10.2.2.0 0.0.0.255\n network 172.16.0.0 0.0.0.255\n passive-interface default\n eigrp router-id 10.2.2.1\n',
  },
  tasks: [
    { dev: 'CORE', t: 'CORE and HUB are OSPF neighbours.', hint: 'Compare <code>show ip ospf interface GigabitEthernet0/0</code> on CORE with Gi0/1 on HUB.', why: '<b>Fault 1.</b> CORE used a hello interval of 30 seconds, and HUB used 10.', sol: ['CORE(config)#interface GigabitEthernet0/0', 'CORE(config-if)#no ip ospf hello-interval'], ok: (L) => L.ospfFull('CORE', 'HUB') },
    { dev: 'SPOKE1', t: 'SPOKE1 registers with HUB over DMVPN.', hint: '<code>show dmvpn</code> on SPOKE1 is stuck in state NHRP. Check every NHRP setting against HUB, letter by letter.', why: '<b>Fault 2.</b> The NHRP password had a capital K: NHRPKey in place of NHRPkey.', sol: ['SPOKE1(config)#interface Tunnel0', 'SPOKE1(config-if)#ip nhrp authentication NHRPkey'], ok: (L) => L.nhrpPeers('HUB').includes('SPOKE1') },
    { dev: 'SPOKE2', t: 'HUB has EIGRP neighbours on both spokes.', hint: 'SPOKE2\'s tunnel is up, but EIGRP is silent. Run <code>show ip protocols</code> on SPOKE2.', why: '<b>Fault 3.</b> <code>passive-interface default</code> on SPOKE2 stopped hellos on the tunnel too.', sol: ['SPOKE2(config)#router eigrp 100', 'SPOKE2(config-router)#no passive-interface Tunnel0'], ok: (L) => L.eigrpNbr('HUB', 'SPOKE1') && L.eigrpNbr('HUB', 'SPOKE2') },
    { dev: 'HUB', t: 'Both spokes have an external EIGRP route to the data centre, <code>172.20.0.0/24</code>.', hint: 'HUB has the route from OSPF. What does EIGRP need before it accepts routes from another protocol?', why: '<b>Fault 4.</b> The redistribution from OSPF into EIGRP had no seed metric.', sol: ['HUB(config)#router eigrp 100', 'HUB(config-router)#redistribute ospf 1 metric 100000 10 255 1 1400'], ok: (L) => L.route('SPOKE1', '172.20.0.0/24', 'D EX') && L.route('SPOKE2', '172.20.0.0/24', 'D EX') },
    { dev: 'HUB', t: 'HUB\'s BGP session with ISP is Established.', hint: 'Read the remote AS in <code>show ip bgp summary</code> and compare it with the brief.', why: '<b>Fault 5.</b> The remote AS was 65100 in place of 65010.', sol: ['HUB(config)#router bgp 65001', 'HUB(config-router)#no neighbor 198.51.100.2 remote-as 65100', 'HUB(config-router)#neighbor 198.51.100.2 remote-as 65010'], ok: (L) => L.bgpUp('HUB', '198.51.100.2') },
    { dev: 'HUB', t: 'ISP learns the public block <code>192.0.2.0/24</code> from HUB.', hint: 'A network statement needs an exact match in the routing table. Compare the mask of the static route.', why: '<b>Fault 6.</b> The static route to Null0 was a /25, so <code>network 192.0.2.0</code> had nothing to match.', sol: ['HUB(config)#no ip route 192.0.2.0 255.255.255.128 Null0', 'HUB(config)#ip route 192.0.2.0 255.255.255.0 Null0'], ok: (L) => !!L.bgpEntry('ISP', '192.0.2.0/24') },
    { dev: 'CORE', t: 'End to end: CORE\'s LAN (172.20.0.1) and both spoke LANs reach each other.', hint: '<code>ping 10.1.1.1 source Loopback1</code> on CORE, and the same for 10.2.2.1.', why: 'All the pieces work together: OSPF, redistribution, EIGRP and the tunnels.', sol: ['CORE#ping 10.1.1.1 source Loopback1', 'CORE#ping 10.2.2.1 source Loopback1'], ok: (L) => L.net.reach('CORE', '10.1.1.1', '172.20.0.1', '') && L.net.reach('CORE', '10.2.2.1', '172.20.0.1', '') },
    { dev: 'SPOKE1', t: 'Traffic from SPOKE1\'s LAN to SPOKE2\'s LAN takes a direct spoke-to-spoke tunnel.', hint: '<code>ping 10.2.2.1 source Loopback1</code> on SPOKE1, then <code>show dmvpn</code>.', why: 'Phase 3 still works: HUB redirects, and the spokes build a shortcut.', sol: ['SPOKE1#ping 10.2.2.1 source Loopback1'], ok: (L) => L.shortcut('SPOKE1', 'SPOKE2') },
  ],
}),
];
