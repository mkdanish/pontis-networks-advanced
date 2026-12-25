# Pontis Networks: Advanced

A free, open trainer for the CCNP **ENARSI (300-410 v1.1)** exam that runs in your browser. Hands-on labs on simulated
routers, trouble tickets, a study chapter for every exam topic, flashcard drills with spaced repetition and practice
exams, all in one HTML file. It is the advanced companion to
[Pontis Labs](https://github.com/mkdanish/pontis-labs) (CCNA).

[![Tests](https://github.com/mkdanish/pontis-networks-advanced/actions/workflows/tests.yml/badge.svg)](https://github.com/mkdanish/pontis-networks-advanced/actions/workflows/tests.yml)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Content: CC BY-SA 4.0](https://img.shields.io/badge/content-CC%20BY--SA%204.0-lightgrey.svg)](LICENSE-CONTENT.md)
[![Support me on Ko-fi](https://img.shields.io/badge/Ko--fi-support%20me-72a4f2?logo=ko-fi&logoColor=white)](https://ko-fi.com/nominalpotato)

![A trouble ticket: the symptoms on the left, the live topology and the consoles on the right](docs/enarsi-ticket.png)

## Download

Get **PontisNetworks-Advanced-ENARSI.html** from the
[latest release](https://github.com/mkdanish/pontis-networks-advanced/releases/latest) and open it in Chrome, Edge,
Firefox or Safari. One file: nothing to install, no account, no network. Your progress is saved in that browser.

## What is inside

| | |
| --- | --- |
| Hands-on labs | 15 labs, 142 checked tasks |
| Trouble tickets | 16, on their own with hints and in the exam simulation without |
| Final challenge | One network with six faults, against a 40-minute clock |
| Walkthroughs | 5: MPLS labels, MPLS Layer 3 VPN, IPv6 first-hop security, BFD, Catalyst Center Assurance |
| Study Along chapters | 25, one per exam topic |
| Troubleshooting guides | 5 flowcharts and a command sheet |
| "What's wrong here?" drills | 41 |
| Flashcards | 649 cards in 22 decks |
| Practice questions | 216 |
| Exam simulation | 60 questions + 2 trouble tickets, 90 minutes |

- **Labs**: EIGRP named mode, OSPF area types, BGP path policy, mutual redistribution with tags, path control with
  IP SLA, tracking and PBR, VRF-Lite, DMVPN Phase 3 with IPsec, infrastructure security (AAA with TACACS+, VTY ACLs,
  uRPF, CoPP), services (DHCP relay, syslog, SNMPv3, Flexible NetFlow), administrative distance, device access (SSH,
  SCP, TFTP, HTTPS), BGP route reflection with peer groups, aggregation and prefix limits, EIGRP and OSPFv3 for IPv6,
  OSPF virtual links, and DHCPv6.
- **Trouble tickets**: networks that start broken, from a wrong route-map to a control-plane policy that drops OSPF.
  You get the symptoms and find the faults.
- **"What's wrong here?"**: read `show` and `debug` output, name the fault, and see which lines gave it away.
- **A simulated IOS** with abbreviations, Tab completion, `?` help, `--More--` paging, `show` output modelled on
  IOS and a running-config that reflects what you typed. Every task is checked against the live state of the
  simulated network, not against what you typed.
- **A live topology diagram**: port lights, adjacencies and tunnels as they happen.
- **Study Along**: an original chapter for every exam topic, with configurations, troubleshooting tables, worked
  examples, self-check questions, links to the sources, and shortcuts to the lab, deck and quiz on the same topic.
- **Drills**: flashcards graded on a Leitner schedule, fill-in tables, put-in-order drills, cheat sheets and a
  speed round, organised by exam domain.
- **Practice exams** drawn from original questions weighted like the blueprint: quick sets, by domain or topic,
  retry-what-you-missed, and a timed simulation that includes trouble tickets.

![The DMVPN lab, with the hub and spokes on the live diagram](docs/enarsi-lab.png)

![A Study Along chapter](docs/study-along.png)

![The drills page](docs/drills.png)

## Build it yourself

```
git clone https://github.com/mkdanish/pontis-networks-advanced.git
cd pontis-networks-advanced
npm install

npm run build          # dist/PontisNetworks-Advanced-ENARSI.html
npm test               # plays every lab's solution, checks the tickets and the content
npm run test:ui        # the app in a real browser (needs Playwright, see CONTRIBUTING.md)
```

Node 20 or newer. The only build dependency is esbuild; the app has no runtime dependencies.

---

## For developers

| Folder | What it holds |
| --- | --- |
| `src/engine/` | The simulated IOS: grammar (`grammar.js`), sessions (`session.js`), commands (`cmds.js`), configuration tree (`config.js`), show output (`show.js`, `show2.js`). The network: `net.js` (interfaces, routing table, forwarding, logs), `parse.js` (configuration into structures), `eigrp.js`, `ospf.js`, `bgp.js`, `l2.js` (DTP, EtherChannel, per-VLAN STP), `svc.js` (HSRP, VRRP, NAT, NTP), `v6.js` (IPv6 and OSPFv3), `eigrp6.js` (EIGRP for IPv6), `dhcp6.js` (SLAAC and DHCPv6), `files.js` (file copies, SCP, Telnet and web access), `ext.js` (MST, AAA servers, syslog/SNMP delivery, RSPAN, QoS). Grading helpers (`checks.js`), the host shell (`pcshell.js`). The app: `ui.js` (labs and the workbench), `kit.js` (drills and exams), `study.js` and `studydoc.js` (Study Along), `extras.js` (walkthroughs, fault drills, troubleshooting guides), `dom.js`, `decks.js`, `q.js`, `app.css`. |
| `src/editions/enarsi/` | The exam's content: `labs.js`, `tickets.js` (exam trouble tickets), decks `d*.js`, question banks `bank*.js`, `walks.js`, `faults.js` and `guides.js`, the Study Along chapters `study/*.md` (one file per domain, listed in `study.js`), `blueprint.js` (exam topics, weights, settings), `theme.css` (colours) and `index.js`, which gathers them for the engine. |
| `web/index.html` | The page shell. `build.mjs` fills in the edition and inlines the styles, fonts and script. |
| `test/` | `run-labs.mjs`, `run-tickets.mjs`, `content.mjs`, and the browser tests `ui-*.mjs` (`ui-run.mjs` runs them all). |

The engine imports the edition through the `@edition` alias, which `build.mjs` points at
`src/editions/enarsi/index.js`. The chapters come in the same way through `@study`. Another exam would be
another folder with the same exports, added to the lists in `build.mjs` and `test/ed.mjs`.

**Follow one command through the code.** The console (`ui.js`) hands a line to the device's `Session`, which matches
it against the patterns in `cmds.js` and changes the device's configuration tree. `Net.compute()` reparses every
configuration and works out links, spanning tree, adjacencies and routing tables; the lab view then runs each
task's `ok()` check against that state and saves progress in `localStorage`.

**Security.** The single-file build carries a strict Content-Security-Policy (no network access, script allowed
only by hash). Everything the learner types is shown as text, never as HTML. Saved progress is treated as
untrusted input when it is read back.

## Contributing

Corrections and additions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). One rule above all others: nothing
taken from a real exam, a dump site or anyone's paid course, flashcards or labs.

## Licence

| | |
| --- | --- |
| The code | [MIT](LICENSE) |
| The study content — cards, questions, labs, explanations | [CC BY-SA 4.0](LICENSE-CONTENT.md) |
| Fonts and build tools | [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) |

If you reuse the study content, this is the notice to carry with it:

> "Pontis Networks: Advanced" by Muhammad Khan is licensed under CC BY-SA 4.0.
>
> Note: Portions of this study material were generated with AI assistance and curated/edited by the author.

## Trademarks and disclaimer

CCNP, ENARSI, Cisco, Catalyst and IOS are trademarks or registered trademarks of Cisco Systems, Inc. and/or
its affiliates in the U.S. and other countries. Pontis Networks: Advanced is an independent study tool. It is not
affiliated with, sponsored by or endorsed by Cisco.

It contains no Cisco software. The routers, switches and their commands are simulated, and their behaviour and
output can differ from real equipment. The practice questions and labs are original and are not taken from any
Cisco exam. Using Pontis Networks: Advanced does not guarantee a passing score.

## Support

Pontis Networks: Advanced is free and always will be. If it helped you pass, you can buy me a coffee. Starring the
repository and reporting a wrong answer help just as much.

[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/I1Z62CEYZ4)
