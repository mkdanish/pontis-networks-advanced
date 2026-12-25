// The 300-410 ENARSI v1.1 exam topics (Cisco's list as revised in 2025, in short form) and how the exam weights each domain.
export const EXAM = { code: '300-410', name: 'ENARSI', ver: 'v1.1', minutes: 90, store: 'enarsi-trainer-v2', simQ: 60, filterHint: 'OSPF, 2.3, uRPF…', devices: 'routers' };
export const DOMAINS = { 1: 'Layer 3 Technologies', 2: 'VPN Technologies', 3: 'Infrastructure Security', 4: 'Infrastructure Services' };
export const WEIGHTS = { 1: 35, 2: 20, 3: 20, 4: 25 };
export const OBJECTIVES = [
  { id: '1.1', d: 1, t: 'Troubleshoot administrative distance (all routing protocols)' },
  { id: '1.2', d: 1, t: 'Troubleshoot route maps for any routing protocol (attributes, tagging, filtering)' },
  { id: '1.3', d: 1, t: 'Troubleshoot loop prevention (filtering, tagging, split horizon, route poisoning)' },
  { id: '1.4', d: 1, t: 'Troubleshoot redistribution between routing protocols and sources' },
  { id: '1.5', d: 1, t: 'Troubleshoot manual and automatic summarization with any routing protocol' },
  { id: '1.6', d: 1, t: 'Configure and verify policy-based routing' },
  { id: '1.7', d: 1, t: 'Configure and verify VRF-Lite' },
  { id: '1.8', d: 1, t: 'Describe Bidirectional Forwarding Detection' },
  { id: '1.9', d: 1, t: 'Troubleshoot EIGRP, classic and named mode, VRF and global (address families, neighbours and authentication, loop-free paths, stubs, load balancing, metrics)' },
  { id: '1.10', d: 1, t: 'Troubleshoot OSPFv2 and OSPFv3 (address families, neighbours and authentication, network, area and router types, virtual links, path preference)' },
  { id: '1.11', d: 1, t: 'Troubleshoot iBGP and eBGP, unicast and VRF-Lite (address families, neighbours, path preference, a single route reflector, policies)' },
  { id: '2.1', d: 2, t: 'Describe MPLS operations (LSR, LDP, label switching, LSP)' },
  { id: '2.2', d: 2, t: 'Describe MPLS Layer 3 VPN' },
  { id: '2.3', d: 2, t: 'Configure and verify single-hub DMVPN (GRE and mGRE, NHRP, IPsec, dynamic neighbours, spoke-to-spoke)' },
  { id: '3.1', d: 3, t: 'Troubleshoot device security with IOS AAA (TACACS+, RADIUS, local database)' },
  { id: '3.2', d: 3, t: 'Troubleshoot router security (IPv4 ACLs: standard, extended and time-based; IPv6 traffic filters; uRPF)' },
  { id: '3.3', d: 3, t: 'Troubleshoot control plane policing (Telnet, SSH, HTTP(S), SNMP, EIGRP, OSPF, BGP)' },
  { id: '3.4', d: 3, t: 'Describe IPv6 first-hop security (RA guard, DHCP guard, binding table, ND inspection and snooping, source guard)' },
  { id: '4.1', d: 4, t: 'Troubleshoot device management (console and VTY, Telnet, HTTP(S), SSH, SCP, (T)FTP)' },
  { id: '4.2', d: 4, t: 'Troubleshoot SNMP (v2c, v3)' },
  { id: '4.3', d: 4, t: 'Troubleshoot with logging (local, syslog, debugs, conditional debugs, timestamps, telemetry)' },
  { id: '4.4', d: 4, t: 'Troubleshoot DHCP for IPv4 and IPv6 (client, IOS server, relay, options)' },
  { id: '4.5', d: 4, t: 'Troubleshoot performance with IP SLA (jitter, tracking objects, delay, connectivity)' },
  { id: '4.6', d: 4, t: 'Troubleshoot NetFlow (v9, Flexible NetFlow, IPFIX)' },
  { id: '4.7', d: 4, t: 'Troubleshoot with Cisco Catalyst Center Assurance, formerly DNA Center (connectivity, monitoring, device and network health)' },
];
export const OBJ = Object.fromEntries(OBJECTIVES.map((o) => [o.id, o]));
// sorts topic numbers as numbers: 1.9 before 1.10
export const objCmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); return (x[0] - y[0]) || ((x[1] || 0) - (y[1] || 0)); };
