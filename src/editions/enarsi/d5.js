// Extra decks for the features added to the labs and chapters. Written for this trainer.
export default [
  {
    id: 'bgp-scale', title: 'BGP: reflectors, limits and AS tricks', domain: 1, obj: ['1.11', '1.5'],
    blurb: 'Route reflection, peer groups, aggregates, maximum-prefix, local-as, allowas-in and dampening.',
    tables: [
      { name: 'Who does a route reflector tell?', cols: ['Route learned from', 'Sent to'], ask: [1], q: { 1: 'A route reflector learns a route from {rl}. Who gets it?' }, rows: [['An eBGP peer', 'All clients and non-clients'], ['A client', 'All other clients and non-clients'], ['A non-client', 'Clients only']] },
      { name: 'Neighbour commands that solve a problem', cols: ['Problem', 'Command'], ask: [1], q: { 1: '{r}: which neighbor command?' }, rows: [['iBGP peer cannot reach the eBGP next hop', '`next-hop-self`'], ['Too many routes from a peer', '`maximum-prefix`'], ['My own AS is in the path (customer side)', '`allowas-in`'], ['Customer sites share an AS (provider side)', '`as-override`'], ['Peer expects my old AS number', '`local-as`'], ['Communities do not arrive', '`send-community`'], ['eBGP between loopbacks', '`ebgp-multihop`']] },
      { name: 'Dampening defaults in Cisco IOS', cols: ['Value', 'Default'], ask: [1], q: { 1: 'BGP dampening: default {rl}?' }, rows: [['Penalty for each flap', '1000'], ['Suppress limit', '2000'], ['Reuse limit', '750'], ['Half-life', '15 minutes'], ['Maximum suppress time', '60 minutes']] },
    ],
    cards: [
      { q: 'What does `Idle (PfxCt)` mean?', a: 'The neighbour sent more prefixes than `maximum-prefix` allows, and the session was closed.' },
      { q: 'How do you bring back a session in `Idle (PfxCt)`?', a: 'Fix the cause or the limit, then `clear ip bgp` for that neighbour. With `restart`, it returns by itself.' },
      { q: 'At what percentage does `maximum-prefix` warn by default?', a: '75 percent', alt: ['75', '75%'] },
      { q: 'What do the originator ID and the cluster list do?', a: 'They stop loops of reflected routes: a router ignores a route that carries its own ID or cluster ID.' },
      { q: 'What does `summary-only` do with an aggregate?', a: 'It suppresses the more specific routes, shown with `s`, so only the aggregate is advertised.' },
      { q: 'When does a BGP aggregate disappear?', a: 'When the last more specific route inside it leaves the BGP table.' },
      { q: 'What does `local-as 65010 no-prepend replace-as` achieve?', a: 'Routes from that peer do not get 65010 added, and routes to it show only 65010 in place of the real AS.' },
      { q: 'Does a route reflector change the next hop?', a: 'No. The next hop must be reachable through the IGP, or be set by the border router.' },
    ],
  },
  {
    id: 'ospf-extras', title: 'OSPF: virtual links, OSPFv3 families and suppression', domain: 1, obj: ['1.10'],
    blurb: 'Repairs and refinements that turn up in trouble tickets.',
    cards: [
      { q: 'What do you put in `area 1 virtual-link X`: which area and which address?', a: 'The transit area, and the router ID of the other ABR.' },
      { q: 'Which area types cannot be a transit area?', a: 'Stub areas and NSSAs.' },
      { q: 'Which authentication does a virtual link use?', a: 'That of area 0, because the link belongs to area 0.' },
      { q: 'Which command checks a virtual link?', a: '`show ip ospf virtual-links`', alt: ['show ip ospf virtual-links'] },
      { q: 'What must an interface have before `ospfv3 1 ipv4 area 0` works?', a: 'IPv6 enabled, for example with `ipv6 enable`.' },
      { q: 'How many adjacencies do two routers have when OSPFv3 carries IPv4 and IPv6 on one link?', a: 'Two, one for each address family.' },
      { q: 'What does prefix suppression keep in the LSAs?', a: 'Loopbacks, secondary addresses and passive interfaces.' },
      { q: 'What does an area need when an ABR has no connection to area 0?', a: 'A virtual link, or a real link or tunnel into area 0.' },
    ],
  },
  {
    id: 'dhcpv6', title: 'IPv6 addressing for hosts: flags and DHCPv6', domain: 4, obj: ['4.4'],
    blurb: 'M, O and A flags, stateless and stateful, relay and ports.',
    tables: [
      { name: 'What a host does with the RA flags', cols: ['Flags', 'Address from', 'DNS from'], ask: [1, 2], q: { 1: 'RA with {r}: where does the address come from?', 2: 'RA with {r}: where does DNS come from?' }, rows: [['M=0, O=0', 'SLAAC', 'The RA itself, if present'], ['M=0, O=1', 'SLAAC', 'Stateless DHCPv6'], ['M=1, prefix with A=0', 'Stateful DHCPv6', 'Stateful DHCPv6']] },
      { name: 'Interface commands', cols: ['Goal', 'Command'], ask: [1], q: { 1: '{r}: which interface command?' }, rows: [['Set the M flag', '`ipv6 nd managed-config-flag`'], ['Set the O flag', '`ipv6 nd other-config-flag`'], ['Serve a pool', '`ipv6 dhcp server LAN`'], ['Relay to a server', '`ipv6 dhcp relay destination 2001:DB8::5`']] },
    ],
    cards: [
      { q: 'Which UDP ports does DHCPv6 use?', a: '546 for clients, 547 for servers and relays.' },
      { q: 'To which address does a DHCPv6 client send its first message?', a: 'FF02::1:2, all DHCP relay agents and servers.', alt: ['ff02::1:2'] },
      { q: 'What is the message order in stateful DHCPv6?', a: 'SOLICIT, ADVERTISE, REQUEST, REPLY.' },
      { q: 'Which prefix length does SLAAC need?', a: '/64', alt: ['64'] },
      { q: 'A router has IPv6 addresses, but hosts get no RA. What is missing?', a: '`ipv6 unicast-routing`', alt: ['ipv6 unicast-routing'] },
    ],
  },
  {
    id: 'files', title: 'Copying files and undoing changes', domain: 4, obj: ['4.1'],
    blurb: 'SCP and TFTP errors, the configuration archive and automatic rollback.',
    tables: [
      { name: 'Read the error', cols: ['Message', 'Meaning'], ask: [1], q: { 1: 'What does "{r}" tell you?' }, rows: [['Connection refused (SSH)', 'The router answered, but SSH is off or not allowed on the lines'], ['Administratively disabled (SCP)', '`ip scp server enable` is missing'], ['Privilege denied (SCP)', 'The user is not authorized at privilege 15'], ['Password required, but none set (Telnet)', '`login` without a line password'], ['Timed out (TFTP)', 'No path to the server, or the wrong source address'], ['No such file or directory (TFTP)', 'The server answered, but the file or path is wrong']] },
    ],
    cards: [
      { q: 'Which command makes the running configuration equal to a saved file?', a: '`configure replace`', alt: ['configure replace'] },
      { q: 'How do you make a change that undoes itself?', a: '`configure terminal revert timer 5`, then `configure confirm` if all is well.' },
      { q: 'What must be configured before the revert timer works?', a: 'The configuration archive: `archive` with a `path`.' },
      { q: 'Which command shows the difference between two configurations?', a: '`show archive config differences`', alt: ['show archive config differences'] },
      { q: 'Which command saves a copy to the archive now?', a: '`archive config`', alt: ['archive config'] },
    ],
  },
];
