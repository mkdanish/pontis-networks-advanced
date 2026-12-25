// Trouble tickets for the exam simulation: short labs that start broken. The brief gives the symptom, not the fault,
// and the requirements describe the result. Nothing is marked until the exam is submitted.
const R = (x, y, name) => ({ name, kind: 'router', x, y });
const BASE = (h) => `hostname ${h}\nno ip domain lookup\n`;
const IFS = (list) => list.map(([ifn, ip, mask]) => `interface ${ifn}\n ip address ${ip} ${mask}\n no shutdown\n`).join('');
const LINE3 = [{ a: 'R1', ai: 'GigabitEthernet0/0', b: 'R2', bi: 'GigabitEthernet0/0' }, { a: 'R2', ai: 'GigabitEthernet0/1', b: 'R3', bi: 'GigabitEthernet0/1' }];
const DEV3 = [R(160, 180, 'R1'), R(500, 180, 'R2'), R(840, 180, 'R3')];
const R1IF = [['Loopback0', '1.1.1.1', '255.255.255.255'], ['GigabitEthernet0/0', '10.0.12.1', '255.255.255.0']];
const R2IF = [['Loopback0', '2.2.2.2', '255.255.255.255'], ['GigabitEthernet0/0', '10.0.12.2', '255.255.255.0'], ['GigabitEthernet0/1', '10.0.23.2', '255.255.255.0']];
const R3IF = [['Loopback0', '3.3.3.3', '255.255.255.255'], ['GigabitEthernet0/1', '10.0.23.3', '255.255.255.0']];
const none = { facts: [], links: [] };

export const EXAM_LABS = [
{
  id: 'tt-eigrp', title: 'Ticket: a branch router that will not join EIGRP', short: 'EIGRP ticket', topic: 'EIGRP', bp: '1.9', obj: ['1.9'], domain: 1, level: 'Exam', mins: 8, exam: true,
  brief: ['R1 was installed last night and cannot reach anything. R2 and R3 run EIGRP AS 100 and are working.', 'Company standard: every EIGRP router uses <code>passive-interface default</code> and turns hellos on only toward other routers.'],
  devices: DEV3, links: LINE3, proto: 'eigrp',
  init: {
    R1: BASE('R1') + IFS(R1IF) + 'router eigrp 10\n network 1.1.1.1 0.0.0.0\n network 10.0.12.0 0.0.0.255\n',
    R2: BASE('R2') + IFS(R2IF) + 'router eigrp 100\n passive-interface default\n no passive-interface GigabitEthernet0/1\n network 2.2.2.2 0.0.0.0\n network 10.0.12.0 0.0.0.255\n network 10.0.23.0 0.0.0.255\n',
    R3: BASE('R3') + IFS(R3IF) + 'router eigrp 100\n network 3.3.3.3 0.0.0.0\n network 10.0.23.0 0.0.0.255\n',
  },
  tasks: [
    { dev: 'R1', t: 'R1 forms an EIGRP adjacency with R2.', hint: 'Compare <code>show ip protocols</code> on R1 and R2. There is one fault on each router: the AS number, and a passive interface.', why: 'R1 used AS 10, and R2 kept Gi0/0 passive.', sol: ['R1(config)#no router eigrp 10', 'R1(config)#router eigrp 100', 'R1(config-router)#network 1.1.1.1 0.0.0.0', 'R1(config-router)#network 10.0.12.0 0.0.0.255', 'R2(config)#router eigrp 100', 'R2(config-router)#no passive-interface GigabitEthernet0/0'], ok: (L) => L.eigrpNbr('R1', 'R2') },
    { dev: 'R1', t: 'R1 learns R3\'s Loopback0 (3.3.3.3/32) from EIGRP.', hint: 'It appears as soon as the adjacency is up. If not, check <code>show ip eigrp topology</code> on R2.', why: '', sol: [], ok: (L) => L.route('R1', '3.3.3.3/32', 'D') },
    { dev: 'R2', t: 'R2 still follows the company standard: <code>passive-interface default</code> stays in place.', hint: 'Make an exception for one interface with <code>no passive-interface</code>, and leave the default alone.', why: '', sol: [], ok: (L) => L.eigrpNbr('R1', 'R2') && L.has('R2', /^router eigrp 100$/, /^passive-interface default$/) },
  ],
  docs: none,
},
{
  id: 'tt-ospf', title: 'Ticket: OSPF neighbours down after a change window', short: 'OSPF ticket', topic: 'OSPF', bp: '1.10', obj: ['1.10'], domain: 1, level: 'Exam', mins: 8, exam: true,
  brief: ['After last night\'s change window, R2 has no OSPF neighbours. R1 and R2 share area 0; R2 and R3 share area 1.', 'Area 1 is meant to be a <b>stub area</b>. Do not change that design.'],
  devices: DEV3, links: LINE3, proto: 'ospf', areas: { 'R1-R2': 'Area 0', 'R2-R3': 'Area 1' },
  init: {
    R1: BASE('R1') + 'interface Loopback0\n ip address 1.1.1.1 255.255.255.255\ninterface GigabitEthernet0/0\n ip address 10.0.12.1 255.255.255.0\n ip ospf hello-interval 5\n no shutdown\n' + 'router ospf 1\n router-id 1.1.1.1\n network 1.1.1.1 0.0.0.0 area 0\n network 10.0.12.0 0.0.0.255 area 0\n',
    R2: BASE('R2') + IFS(R2IF) + 'router ospf 1\n router-id 2.2.2.2\n network 2.2.2.2 0.0.0.0 area 0\n network 10.0.12.0 0.0.0.255 area 0\n network 10.0.23.0 0.0.0.255 area 1\n',
    R3: BASE('R3') + IFS(R3IF) + 'router ospf 1\n router-id 3.3.3.3\n area 1 stub\n network 3.3.3.3 0.0.0.0 area 1\n network 10.0.23.0 0.0.0.255 area 1\n',
  },
  tasks: [
    { dev: 'R1', t: 'R1 and R2 reach the FULL state.', hint: 'Compare <code>show ip ospf interface GigabitEthernet0/0</code> on both routers, above all the timers.', why: 'R1\'s hello interval (5 s, dead 20 s) did not match R2\'s defaults.', sol: ['R1(config)#interface GigabitEthernet0/0', 'R1(config-if)#no ip ospf hello-interval'], ok: (L) => L.ospfFull('R1', 'R2') },
    { dev: 'R2', t: 'R2 and R3 reach the FULL state, with area 1 still a stub area.', hint: 'Every router in a stub area must say so. Compare <code>show ip ospf</code> on R2 and R3.', why: 'Only R3 had <code>area 1 stub</code>, so the stub flags in the hellos differed.', sol: ['R2(config)#router ospf 1', 'R2(config-router)#area 1 stub'], ok: (L) => L.ospfFull('R2', 'R3') && L.has('R3', /^router ospf 1$/, /^area 1 stub/) && L.has('R2', /^router ospf 1$/, /^area 1 stub/) },
    { dev: 'R1', t: 'R1 reaches R3\'s Loopback0 (3.3.3.3) through an inter-area route.', hint: 'This follows once both adjacencies are FULL.', why: '', sol: [], ok: (L) => L.route('R1', '3.3.3.3/32', 'O IA') && L.reach('R1', '3.3.3.3') },
  ],
  docs: none,
},
{
  id: 'tt-bgp', title: 'Ticket: an eBGP session between loopbacks', short: 'BGP ticket', topic: 'BGP', bp: '1.11', obj: ['1.11'], domain: 1, level: 'Exam', mins: 10, exam: true,
  brief: ['R1 (AS 65001) and R2 (AS 65002) must peer between their Loopback0 addresses. Static routes to the loopbacks are already in place.', 'Each router should advertise its LAN: 172.16.1.0/24 on R1 and 172.16.2.0/24 on R2. Nothing is working yet.'],
  devices: [R(250, 180, 'R1'), R(750, 180, 'R2')], links: [{ a: 'R1', ai: 'GigabitEthernet0/0', b: 'R2', bi: 'GigabitEthernet0/0' }], proto: 'bgp',
  init: {
    R1: BASE('R1') + IFS([['Loopback0', '1.1.1.1', '255.255.255.255'], ['Loopback1', '172.16.1.1', '255.255.255.0'], ['GigabitEthernet0/0', '10.0.12.1', '255.255.255.252']]) + 'ip route 2.2.2.2 255.255.255.255 10.0.12.2\nrouter bgp 65001\n neighbor 2.2.2.2 remote-as 65002\n neighbor 2.2.2.2 update-source Loopback0\n neighbor 2.2.2.2 ebgp-multihop 2\n network 172.16.0.0 mask 255.255.0.0\n',
    R2: BASE('R2') + IFS([['Loopback0', '2.2.2.2', '255.255.255.255'], ['Loopback1', '172.16.2.1', '255.255.255.0'], ['GigabitEthernet0/0', '10.0.12.2', '255.255.255.252']]) + 'ip route 1.1.1.1 255.255.255.255 10.0.12.1\nrouter bgp 65002\n neighbor 1.1.1.1 remote-as 65010\n neighbor 1.1.1.1 ebgp-multihop 2\n network 172.16.2.0 mask 255.255.255.0\n',
  },
  tasks: [
    { dev: 'R2', t: 'The eBGP session between 1.1.1.1 and 2.2.2.2 is Established.', hint: 'On R2, compare the remote AS with the brief. Then ask which source address R2 uses toward 1.1.1.1. If you remove a <code>remote-as</code> line, the neighbour\'s other lines go with it.', why: 'R2 had the wrong remote AS and sourced the session from Gi0/0.', sol: ['R2(config)#router bgp 65002', 'R2(config-router)#no neighbor 1.1.1.1 remote-as 65010', 'R2(config-router)#neighbor 1.1.1.1 remote-as 65001', 'R2(config-router)#neighbor 1.1.1.1 update-source Loopback0', 'R2(config-router)#neighbor 1.1.1.1 ebgp-multihop 2'], ok: (L) => L.bgpUp('R1', '2.2.2.2') && L.bgpUp('R2', '1.1.1.1') },
    { dev: 'R1', t: 'R1 has a BGP route to 172.16.2.0/24.', hint: 'R2 already announces it. It arrives with the session.', why: '', sol: [], ok: (L) => L.route('R1', '172.16.2.0/24', 'B') },
    { dev: 'R1', t: 'R2 has a BGP route to 172.16.1.0/24.', hint: 'A <code>network</code> statement needs exactly the same prefix and mask as the routing table. Compare <code>show ip route connected</code> with R1\'s BGP configuration.', why: 'A network statement needs an exact match in the routing table; R1 had a /16 mask.', sol: ['R1(config)#router bgp 65001', 'R1(config-router)#no network 172.16.0.0 mask 255.255.0.0', 'R1(config-router)#network 172.16.1.0 mask 255.255.255.0'], ok: (L) => L.route('R2', '172.16.1.0/24', 'B') },
  ],
  docs: none,
},
{
  id: 'tt-redist', title: 'Ticket: routes missing after redistribution', short: 'Redistribution ticket', topic: 'Redistribution', bp: '1.4', obj: ['1.4', '1.2'], domain: 1, level: 'Exam', mins: 10, exam: true,
  brief: ['R2 joins OSPF area 0 (toward R1) and EIGRP AS 100 (toward R3), and redistributes in both directions.', 'R3 has no route to R1\'s Loopback0, and R1 sees only one of R3\'s two loopbacks. Keep route-map <code>E2O</code> on the redistribution into OSPF; it will be extended for more filtering later.'],
  devices: DEV3, links: LINE3, proto: 'eigrp', areas: { 'R1-R2': 'OSPF area 0', 'R2-R3': 'EIGRP 100' },
  init: {
    R1: BASE('R1') + IFS(R1IF) + 'router ospf 1\n router-id 1.1.1.1\n network 1.1.1.1 0.0.0.0 area 0\n network 10.0.12.0 0.0.0.255 area 0\n',
    R2: BASE('R2') + IFS(R2IF) + 'ip prefix-list R3-LOOPS seq 5 permit 3.3.3.3/32\nroute-map E2O permit 10\n match ip address prefix-list R3-LOOPS\nrouter eigrp 100\n network 10.0.23.0 0.0.0.255\n redistribute ospf 1\nrouter ospf 1\n router-id 2.2.2.2\n network 10.0.12.0 0.0.0.255 area 0\n redistribute eigrp 100 subnets route-map E2O\n',
    R3: BASE('R3') + IFS([...R3IF, ['Loopback1', '33.33.33.33', '255.255.255.255']]) + 'router eigrp 100\n network 3.3.3.3 0.0.0.0\n network 33.33.33.33 0.0.0.0\n network 10.0.23.0 0.0.0.255\n',
  },
  tasks: [
    { dev: 'R3', t: 'R3 learns 1.1.1.1/32 as an external EIGRP route.', hint: 'EIGRP ignores routes from OSPF that have no metric. Look at the redistribute line on R2.', why: 'EIGRP needs a seed metric for routes from OSPF.', sol: ['R2(config)#router eigrp 100', 'R2(config-router)#redistribute ospf 1 metric 10000 100 255 1 1500'], ok: (L) => L.route('R3', '1.1.1.1/32', 'D EX') },
    { dev: 'R1', t: 'R1 learns both 3.3.3.3/32 and 33.33.33.33/32 as OSPF external routes.', hint: 'Follow the filter: redistribute line, route-map <code>E2O</code>, then its prefix list.', why: 'The prefix list behind E2O only allowed 3.3.3.3/32.', sol: ['R2(config)#ip prefix-list R3-LOOPS seq 10 permit 33.33.33.33/32'], ok: (L) => L.route('R1', '3.3.3.3/32', 'O E2') && L.route('R1', '33.33.33.33/32', 'O E2') },
    { dev: 'R2', t: 'Redistribution into OSPF still uses route-map <code>E2O</code>.', hint: 'Extend the prefix list. Leave the route-map where it is.', why: '', sol: [], ok: (L) => L.route('R1', '33.33.33.33/32', 'O E2') && L.has('R2', /^router ospf 1$/, /^redistribute eigrp 100 .*route-map E2O/) },
  ],
  docs: none,
},
{
  id: 'tt-dmvpn', title: 'Ticket: a DMVPN spoke that will not register', short: 'DMVPN ticket', topic: 'DMVPN', bp: '2.3', obj: ['2.3'], domain: 2, level: 'Exam', mins: 10, exam: true,
  brief: ['HUB and SPOKE2 are working in a Phase 3 DMVPN protected with IPsec. SPOKE1 was configured from a copy of an old template and never comes up.', 'SPOKE2\'s configuration is correct; compare against it.'],
  devices: [R(120, 180, 'HUB'), R(470, 180, 'INET'), R(840, 70, 'SPOKE1'), R(840, 290, 'SPOKE2')],
  links: [{ a: 'HUB', ai: 'GigabitEthernet0/0', b: 'INET', bi: 'GigabitEthernet0/0' }, { a: 'SPOKE1', ai: 'GigabitEthernet0/0', b: 'INET', bi: 'GigabitEthernet0/1' }, { a: 'SPOKE2', ai: 'GigabitEthernet0/0', b: 'INET', bi: 'GigabitEthernet0/2' }],
  proto: 'tunnel',
  init: (() => {
    const crypto = (key) => `crypto isakmp policy 10\n encryption aes 256\n hash sha256\n authentication pre-share\n group 14\ncrypto isakmp key ${key} address 0.0.0.0\ncrypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\n mode transport\ncrypto ipsec profile DMVPN\n set transform-set TS\n`;
    const spoke = (n, ip, extra) => `interface Tunnel0\n ip address 172.16.0.${n} 255.255.255.0\n ip mtu 1400\n ip nhrp network-id 1\n ip nhrp nhs 172.16.0.1 nbma 198.51.100.1 multicast\n ip nhrp shortcut\n ip tcp adjust-mss 1360\n tunnel source GigabitEthernet0/0\n tunnel mode gre multipoint\n${extra} tunnel protection ipsec profile DMVPN\n`;
    return {
      INET: BASE('INET') + IFS([['GigabitEthernet0/0', '198.51.100.2', '255.255.255.252'], ['GigabitEthernet0/1', '198.51.100.6', '255.255.255.252'], ['GigabitEthernet0/2', '198.51.100.10', '255.255.255.252']]),
      HUB: BASE('HUB') + crypto('DMVPN-K3y') + IFS([['Loopback1', '10.0.0.1', '255.255.255.0'], ['GigabitEthernet0/0', '198.51.100.1', '255.255.255.252']]) +
        'interface Tunnel0\n ip address 172.16.0.1 255.255.255.0\n ip mtu 1400\n ip nhrp network-id 1\n ip nhrp map multicast dynamic\n ip nhrp redirect\n ip tcp adjust-mss 1360\n ip summary-address eigrp 100 10.0.0.0 255.0.0.0\n tunnel source GigabitEthernet0/0\n tunnel mode gre multipoint\n tunnel protection ipsec profile DMVPN\n' +
        'ip route 0.0.0.0 0.0.0.0 198.51.100.2\nrouter eigrp 100\n network 10.0.0.0 0.0.0.255\n network 172.16.0.0 0.0.0.255\n eigrp router-id 10.0.0.1\n',
      SPOKE1: BASE('SPOKE1') + crypto('Old-K3y') + IFS([['Loopback1', '10.1.1.1', '255.255.255.0'], ['GigabitEthernet0/0', '198.51.100.5', '255.255.255.252']]) + spoke(11, '', ' tunnel key 100\n') +
        'ip route 0.0.0.0 0.0.0.0 198.51.100.6\nrouter eigrp 100\n network 10.1.1.0 0.0.0.255\n network 172.16.0.0 0.0.0.255\n eigrp router-id 10.1.1.1\n',
      SPOKE2: BASE('SPOKE2') + crypto('DMVPN-K3y') + IFS([['Loopback1', '10.2.2.1', '255.255.255.0'], ['GigabitEthernet0/0', '198.51.100.9', '255.255.255.252']]) + spoke(12, '', '') +
        'ip route 0.0.0.0 0.0.0.0 198.51.100.10\nrouter eigrp 100\n network 10.2.2.0 0.0.0.255\n network 172.16.0.0 0.0.0.255\n eigrp router-id 10.2.2.1\n',
    };
  })(),
  tasks: [
    { dev: 'SPOKE1', t: 'SPOKE1 registers with HUB over an IPsec-protected tunnel.', hint: 'Compare SPOKE1 with SPOKE2 line by line: <code>show running-config interface Tunnel0</code>, then <code>show running-config | include isakmp key</code>. There are two differences that matter.', why: 'SPOKE1 had an old pre-shared key and a tunnel key the rest of the cloud does not use.', sol: ['SPOKE1(config)#no crypto isakmp key Old-K3y address 0.0.0.0', 'SPOKE1(config)#crypto isakmp key DMVPN-K3y address 0.0.0.0', 'SPOKE1(config)#interface Tunnel0', 'SPOKE1(config-if)#no tunnel key 100'], ok: (L) => L.nhrpPeers('HUB').includes('SPOKE1') },
    { dev: 'SPOKE1', t: 'SPOKE1 learns the hub\'s EIGRP summary 10.0.0.0/8.', hint: 'It arrives once the tunnel is up and EIGRP has formed over it.', why: '', sol: [], ok: (L) => L.route('SPOKE1', '10.0.0.0/8', 'D') },
    { dev: 'SPOKE1', t: 'Traffic from SPOKE1\'s LAN (10.1.1.1) to SPOKE2\'s LAN (10.2.2.1) succeeds and builds a direct spoke-to-spoke path.', hint: '<code>ping 10.2.2.1 source Loopback1</code> on SPOKE1. Then check <code>show dmvpn</code>.', why: 'The first packets go through the hub; its NHRP redirect makes the spokes resolve each other and install H routes.', sol: ['SPOKE1#ping 10.2.2.1 source Loopback1'], ok: (L) => L.shortcut('SPOKE1', 'SPOKE2') },
  ],
  docs: none,
},
];
