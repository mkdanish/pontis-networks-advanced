// Pontis Networks: Advanced, the app: lab list and the lab workbench (brief, live topology, consoles). Drills and exams live in kit.js.
import * as ED from '@edition';
import { h, store } from './dom.js';
import { initKit, renderDrills, renderDeck, renderReview, renderSpeed, renderExam, leaveExam } from './kit.js';
import { renderStudy, renderChapter } from './study.js';
import { WALKS, walkState, renderWalk, renderFaults, renderGuide } from './extras.js';
import { Net } from './net.js';
import { makeL } from './checks.js';
import { esc, shortIf } from './util.js';

const { LABS, EXAM } = ED;
// tickets with hints can be practised outside the exam; challenges run against a clock
const TICKETS = ED.EXAM_LABS.filter((l) => l.tasks[0].hint), CHALLENGES = ED.CHALLENGES || [];
const BENCH = [...LABS, ...TICKETS, ...CHALLENGES];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = document.getElementById('view');
let current = null;

// ---------- theme ----------
function applyTheme(t) { document.documentElement.dataset.theme = t; const b = document.getElementById('themeb'); if (b) { b.textContent = t === 'dark' ? '☾' : '☀'; b.title = t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'; } }
applyTheme(store.get('theme', 'dark'));
document.getElementById('themeb').onclick = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; store.set('theme', t); applyTheme(t); };

// ---------- routing ----------
function route() {
  if (current && current.destroy) current.destroy();
  current = null;
  leaveExam();
  const hash = location.hash || '#/labs';
  const [, page, arg] = hash.split('/');
  const tab = { lab: 'labs', deck: 'drills', review: 'drills', speed: 'drills', cards: 'drills', faults: 'drills', quiz: 'exam', walk: 'labs', guide: 'study' }[page] || page;
  document.querySelectorAll('.tabs a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.page === (tab || 'labs')));
  view.className = ''; document.body.classList.remove('app');
  const lab = page === 'lab' && BENCH.find((l) => l.id === arg);
  if (lab) { view.className = 'wide'; document.body.classList.add('app'); current = new LabView(lab); return; }
  if (page === 'walk') return renderWalk(arg);
  if (page === 'faults') return renderFaults();
  if (page === 'guide') return renderGuide(arg);
  if (page === 'drills' || page === 'cards') return renderDrills();
  if (page === 'deck') return renderDeck(arg, hash.split('/')[3]);
  if (page === 'review') return renderReview();
  if (page === 'speed') return renderSpeed();
  if (page === 'exam' || page === 'quiz') return renderExam();
  if (page === 'study') return arg ? renderChapter(arg) : renderStudy();
  renderLabs();
}
addEventListener('hashchange', route);

// ---------- lab list ----------
function labProgress(lab) { const s = store.get('lab:' + lab.id, null); const d = s && s.done ? s.done.filter(Boolean).length : 0; return { d, n: lab.tasks.length }; }
function renderLabs() {
  const total = LABS.reduce((n, l) => n + l.tasks.length, 0), done = LABS.reduce((n, l) => n + labProgress(l).d, 0);
  // [id, heading, text, items, name of one item]
  const more = [
    ['tickets', 'Trouble tickets', 'Networks that start broken. You get the symptoms, as you would from a user, and you find the faults. The same tickets can come up in the exam simulation, there without hints.', TICKETS, 'Ticket'],
    ['final', 'Final challenge', 'Everything at once, against the clock. Do it when the tickets feel easy.', CHALLENGES, 'Challenge'],
    ['walks', 'Walkthroughs', 'For the topics that the exam asks you to describe: follow a packet or a problem one step at a time, with questions on the way.', WALKS, 'Walkthrough'],
  ].filter((g) => g[3].length);
  view.replaceChildren(h('div', { class: 'band' },
    h('h1', {}, 'Labs'),
    h('p', { class: 'lede' }, `${LABS.length} hands-on labs for the CCNP ${EXAM.name} exam (${EXAM.code} ${EXAM.ver}). Each one runs a simulated IOS network in your browser: configure it at real consoles, watch adjacencies come up on the diagram, and verify with show commands. Every task is checked against the network's live state. ${done} of ${total} tasks done.`),
    more.length ? h('nav', { class: 'chips lab-jump', 'aria-label': 'On this page' }, [['labs', `Labs (${LABS.length})`], ...more.map(([id, t, , list]) => [id, `${t} (${list.length})`])].map(([id, t]) => h('button', { type: 'button', class: 'chip-btn', onclick: () => { const e = document.getElementById('g-' + id); e.scrollIntoView({ block: 'start' }); e.focus({ preventScroll: true }); } }, t))) : null,
    more.length ? h('h2', { id: 'g-labs', tabindex: -1 }, 'Labs') : null,
    h('div', { class: 'lab-cards' }, LABS.map((l, i) => card(l, `Lab ${i + 1} · ${l.topic}`))),
    more.map(([id, t, text, list, name]) => [h('h2', { id: 'g-' + id, tabindex: -1 }, t), h('p', { class: 'lede' }, text), h('div', { class: 'lab-cards' }, list.map((l, i) => (id === 'walks' ? walkCard(l) : card(l, `${name}${list.length > 1 ? ' ' + (i + 1) : ''} · ${l.topic}`))))])), footer());
}
function card(l, over) {
  const p = labProgress(l);
  return h('a', { class: 'lab-card', href: '#/lab/' + l.id },
    h('span', { class: 'n' }, over), h('span', { class: 't' }, l.title.replace(/^Ticket: (.)/, (m, c) => c.toUpperCase())),
    h('span', { class: 'chips' }, h('span', { class: 'chip' }, 'Blueprint ' + l.bp), h('span', { class: 'chip' }, l.timed ? 'Against the clock' : l.exam ? 'Trouble ticket' : l.level), h('span', { class: 'chip' }, l.mins + ' min')),
    h('span', { class: 'row' }, h('span', { class: 'meter' + (p.d === p.n ? ' done' : '') }, h('i', { style: `width:${Math.round(100 * p.d / p.n)}%` })), `${p.d} of ${p.n} ${l.exam ? 'requirements' : 'tasks'}`));
}
function walkCard(w) {
  const s = walkState(w);
  return h('a', { class: 'lab-card', href: '#/walk/' + w.id }, h('span', { class: 'n' }, w.topic), h('span', { class: 't' }, w.title),
    h('span', { class: 'chips' }, h('span', { class: 'chip' }, 'Blueprint ' + w.bp), h('span', { class: 'chip' }, 'Step by step'), h('span', { class: 'chip' }, w.mins + ' min')),
    h('span', { class: 'row' }, h('span', { class: 'meter' + (s.done ? ' done' : '') }, h('i', { style: `width:${s.done ? 100 : Math.round((100 * s.i) / w.steps.length)}%` })), s.done ? 'Finished' : s.i ? `Step ${s.i + 1} of ${w.steps.length}` : `${w.steps.length} steps`));
}
function footer() { return h('div', { class: 'foot' }, `The ${EXAM.devices} are simulated, so output follows IOS closely but not exactly. Documentation links open cisco.com.`); }

// ---------- the lab workbench ----------
class LabView {
  constructor(lab, opt = {}) {
    this.lab = lab;
    this.opt = opt;
    this.exam = opt.exam || null;
    this.devNames = lab.devices.map((d) => d.name);
    this.load();
    this.terms = {}; this.logQ = [];
    this.sel = (lab.tasks[this.nowIndex()] || lab.tasks[0]).dev;
    if (!this.devNames.includes(this.sel)) this.sel = lab.devices.find((d) => d.kind === 'router').name;
    this.paging = store.get('paging', true);
    this.build();
    this.check(true);
  }
  load() {
    const saved = this.exam ? this.exam.state : store.get('lab:' + this.lab.id, null);
    this.net = new Net(this.lab);
    let ok = false;
    if (saved && saved.net) { try { this.net.load(saved.net); ok = true; } catch (e) { this.net = new Net(this.lab); } }
    if (!ok) this.net.boot(this.lab.init);
    this.done = (saved && saved.done) || [];
    this.t0 = (saved && saved.t0) || null; this.t1 = (saved && saved.t1) || null;
    this.L = makeL(this.net);
    this.net.on((kind, dev, line) => { if (kind === 'log') this.logQ.push([dev, line]); });
  }
  persist() { const v = { net: this.net.save(), done: this.done, t0: this.t0, t1: this.t1 }; if (this.exam) { this.exam.state = v; this.exam.save(v); } else store.set('lab:' + this.lab.id, v); }
  save() { clearTimeout(this.st); this.st = setTimeout(() => this.persist(), 250); }
  nowIndex() { const i = this.lab.tasks.findIndex((_, k) => !this.done[k]); return i < 0 ? this.lab.tasks.length : i; }
  destroy() { clearTimeout(this.st); clearInterval(this.tick); this.persist(); if (this.ro) this.ro.disconnect(); for (const t of Object.values(this.terms || {})) if (t.destroy) t.destroy(); }

  build() {
    const lab = this.lab;
    this.progEl = h('span', {});
    this.meter = h('i', {});
    this.clock = lab.timed && !this.exam ? h('span', { class: 'clock', role: 'timer' }) : null;
    const head = this.exam ? h('div', { class: 'lab-head' }, h('span', { class: 'chip' }, lab.topic), h('span', { class: 'prog' }, h('button', { class: 'btn ghost small', onclick: () => this.reset() }, 'Reset lab'))) : h('div', { class: 'lab-head' },
      h('a', { class: 'back', href: '#/labs' }, '‹ Labs'),
      h('h1', {}, lab.title),
      h('div', { class: 'chips' }, h('span', { class: 'chip' }, lab.topic), lab.exam && !lab.timed ? null : h('span', { class: 'chip' }, lab.level), h('span', { class: 'chip' }, lab.mins + ' min'), h('span', { class: 'chip' }, 'Blueprint ' + lab.bp)),
      h('span', { class: 'prog' }, h('span', { class: 'meter' }, this.meter), this.progEl, this.clock, h('button', { class: 'btn ghost small', onclick: () => this.reset() }, 'Reset lab')));
    this.brief = h('div', { class: 'brief' });
    this.renderBrief();
    // topology
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('role', 'group'); this.svg.setAttribute('aria-label', 'Lab topology. Choose a device to open its console.');
    this.zoom = 1;
    this.zpct = h('span', { class: 'zpct' }, '100%');
    const legend = h('div', { class: 'legend' },
      h('span', { class: 'lg' }, ledIcon('up'), 'Up'), h('span', { class: 'lg' }, ledIcon('down'), 'Down'),
      h('span', { class: 'lg', html: '<svg width="26" height="10"><line x1="1" y1="5" x2="25" y2="5" class="cable adj"/></svg>' }, lab.proto === 'bgp' ? 'Peering up' : 'Adjacency up'),
      lab.proto === 'tunnel' ? h('span', { class: 'lg', html: '<svg width="26" height="10"><line x1="1" y1="5" x2="25" y2="5" class="tun"/></svg>' }, lab.tunLabel || 'DMVPN tunnel') : null,
      lab.devices.some((d) => d.l2) ? h('span', { class: 'lg', html: '<svg width="26" height="10"><line x1="1" y1="5" x2="25" y2="5" class="cable trunk"/></svg>' }, '802.1Q trunk') : null,
      lab.devices.some((d) => d.l2) ? h('span', { class: 'lg', html: '<svg width="14" height="14" viewBox="-8 -8 16 16"><circle class="led led-blk" r="5"/></svg>' }, `STP blocking (VLAN ${lab.stpVlan || 10})`) : null);
    const zb = (t, title, fn) => h('button', { type: 'button', title, 'aria-label': title, onclick: fn }, t);
    const bar = h('div', { class: 'topo-bar' }, legend, h('div', { class: 'zoom' }, zb('−', 'Zoom out', () => this.setZoom(this.zoom / 1.25)), this.zpct, zb('+', 'Zoom in', () => this.setZoom(this.zoom * 1.25)), zb('Fit', 'Fit the diagram', () => this.setZoom(1))));
    this.topoEl = h('div', { class: 'topo' }, this.svg);
    const split = h('div', { class: 'split', title: 'Drag to resize' });
    const topoBox = h('div', { class: 'topo-box' }, bar, this.topoEl, split);
    // console
    this.tabsEl = h('div', { class: 'dev-tabs', role: 'tablist' });
    this.conName = h('strong', {}); this.conModel = h('span', {});
    const pg = h('input', { type: 'checkbox' }); pg.checked = this.paging; pg.onchange = () => { this.paging = pg.checked; store.set('paging', pg.checked); };
    const conHead = h('div', { class: 'con-head' }, this.conName, this.conModel, h('label', {}, pg, '--More-- paging'), h('button', { class: 'link', onclick: () => this.term && this.term.clear() }, 'Clear screen'));
    this.termHost = h('div', { class: 'term', style: 'flex:1;min-height:0;display:flex;flex-direction:column' });
    const key = (label, title, fn) => h('button', { type: 'button', class: 'key', title, onpointerdown: (e) => e.preventDefault(), onclick: () => { if (this.term) { fn(this.term); this.term.focus(); } } }, label);
    const keys = h('div', { class: 'keys' }, key('Tab', 'Complete the word', (t) => t.complete()), key('?', 'Context help', (t) => t.help()), key('↑', 'Previous command', (t) => t.history(-1)), key('↓', 'Next command', (t) => t.history(1)), key('^Z', 'Back to privileged EXEC', (t) => t.ctrl('z')), key('^C', 'Break', (t) => t.ctrl('c')));
    const conBox = h('div', { class: 'con-box' }, this.tabsEl, conHead, this.termHost, keys);
    this.bench = h('div', { class: 'bench' }, topoBox, conBox);
    const savedH = store.get('topoH', null); if (savedH) this.bench.style.setProperty('--topo-h', savedH + 'px');
    split.addEventListener('pointerdown', (e) => {
      split.setPointerCapture(e.pointerId);
      const top = this.bench.getBoundingClientRect().top;
      const mv = (ev) => { const y = Math.max(140, Math.min(ev.clientY - top, this.bench.clientHeight - 160)); this.bench.style.setProperty('--topo-h', y + 'px'); this.drawTopo(); };
      const up = () => { split.removeEventListener('pointermove', mv); split.removeEventListener('pointerup', up); const v = parseInt(this.bench.style.getPropertyValue('--topo-h')); if (v) store.set('topoH', v); };
      split.addEventListener('pointermove', mv); split.addEventListener('pointerup', up);
    });
    this.root = h('div', { class: 'lab' }, head, h('div', { class: 'lab-grid' }, this.brief, this.bench));
    (this.opt.host || view).replaceChildren(this.root);
    this.renderTabs();
    this.select(this.sel, false);
    this.ro = new ResizeObserver(() => this.drawTopo());
    this.ro.observe(this.topoEl);
    this.updateProgress();
    if (this.clock) { this.tick = setInterval(() => this.drawClock(), 1000); this.drawClock(); }
  }
  drawClock() {
    if (!this.t0) { this.clock.textContent = 'Clock not started'; return; }
    const left = this.lab.timed * 60 - Math.floor(((this.t1 || Date.now()) - this.t0) / 1000), a = Math.abs(left);
    const t = `${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
    this.clock.textContent = this.t1 ? (left >= 0 ? `Solved with ${t} left` : `Solved ${t} over time`) : left >= 0 ? `${t} left` : `${t} over time`;
    this.clock.classList.toggle('low', !this.t1 && left < 300);
  }
  renderBrief() {
    const lab = this.lab, now = this.nowIndex();
    if (this.exam) {
      this.brief.replaceChildren(h('h2', { style: 'margin-top:0' }, 'Ticket'), ...lab.brief.map((p) => h('p', { html: p })), h('h2', {}, 'Requirements'),
        h('ol', { class: 'tasks' }, lab.tasks.map((t) => h('li', { class: 'task' }, h('span', { class: 'mark' }), h('div', { class: 'tbody' }, h('p', {}, h('button', { class: 'tdev', style: 'border:0;cursor:pointer', onclick: () => this.select(t.dev) }, t.dev), h('span', { html: t.t })))))),
        h('p', { class: 'muted' }, 'Requirements are checked when you submit the exam. Use show commands to confirm your fix.'));
      return;
    }
    const intro = h('details', { class: 'intro', open: store.get('briefOpen:' + lab.id, true) }, h('summary', {}, lab.exam ? 'Ticket' : 'Lab brief'), ...lab.brief.map((p) => h('p', { html: p })));
    const begin = lab.timed && !this.t0 ? h('div', { class: 'row clock-go' }, h('button', { type: 'button', class: 'btn', onclick: () => { this.t0 = Date.now(); this.persist(); this.renderBrief(); this.drawClock(); } }, `Start the ${lab.timed}-minute clock`), h('span', { class: 'muted' }, 'You can also work without it.')) : null;
    intro.addEventListener('toggle', () => store.set('briefOpen:' + lab.id, intro.open));
    const list = h('ol', { class: 'tasks' });
    lab.tasks.forEach((t, i) => {
      const ok = !!this.done[i];
      const hint = h('div', { class: 'hint', hidden: true, html: t.hint });
      const sol = h('pre', { class: 'code', hidden: true }, t.sol.join('\n'));
      const li = h('li', { class: `task${ok ? ' ok' : ''}${i === now && !lab.exam ? ' now' : ''}${t.verify ? ' verify' : ''}`, 'data-i': i },
        h('span', { class: 'mark', title: ok ? 'Done' : t.verify ? 'Verification step' : 'To do' }),
        h('div', { class: 'tbody' },
          h('p', {}, h('button', { class: 'tdev', style: 'border:0;cursor:pointer', title: 'Open the ' + t.dev + ' console', onclick: () => this.select(t.dev) }, t.dev), h('span', { html: t.t })),
          ok && t.why ? h('p', { class: 'why', html: t.why }) : null,
          h('div', { class: 'tlinks' }, h('button', { class: 'link', onclick: () => { hint.hidden = !hint.hidden; } }, 'Hint'), t.sol.length ? h('button', { class: 'link', onclick: () => { sol.hidden = !sol.hidden; } }, 'Solution') : null),
          hint, sol));
      list.append(li);
    });
    const allDone = now >= lab.tasks.length;
    if (allDone && this.t0 && !this.t1) { this.t1 = Date.now(); this.persist(); }
    const docs = !lab.docs.links.length ? null : h('details', { class: 'docs', open: store.get('docsOpen', false) }, h('summary', {}, 'From Cisco\'s documentation'),
      h('ul', {}, lab.docs.facts.map((f) => h('li', { html: f }))),
      h('p', { class: 'src muted' }, 'Sources:'), h('ul', { class: 'src' }, lab.docs.links.map(([t, u]) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, t)))));
    if (docs) docs.addEventListener('toggle', () => store.set('docsOpen', docs.open));
    const scroll = this.brief.scrollTop;
    this.brief.replaceChildren(...[intro, begin, h('h2', {}, lab.exam ? 'Requirements' : 'Tasks'), list,
      allDone ? h('div', { class: 'done-box' }, h('h3', {}, lab.exam ? 'Solved' : 'Lab complete'), h('p', {}, lab.exam ? 'Every requirement is met. Read the notes under each one: they name the faults. Then reset the ticket and solve it again without the hints.' : 'Every task is checked against the live network. Keep experimenting: break something on purpose and use show commands to work out why it stopped working.')) : null, docs].filter(Boolean));
    this.brief.scrollTop = scroll;
  }
  updateProgress() {
    if (this.exam) return;
    const d = this.done.filter(Boolean).length, n = this.lab.tasks.length;
    this.progEl.textContent = `${d} of ${n} ${this.lab.exam ? 'met' : 'tasks'}`;
    this.meter.style.width = Math.round((100 * d) / n) + '%';
    this.meter.parentElement.classList.toggle('done', d === n);
  }
  check(quiet) {
    let changed = false;
    const s = { done: this.done };
    for (let pass = 0; pass < 2; pass++) this.lab.tasks.forEach((t, i) => {
      if (this.done[i]) return;
      let ok = false;
      try { ok = !!t.ok(this.L, s); } catch (e) { ok = false; }
      if (ok) { this.done[i] = true; changed = true; this.justDone = i; }
    });
    if (changed && this.exam) { this.save(); return; }
    if (changed) {
      this.renderBrief(); this.updateProgress(); this.save();
      if (!quiet) { const li = this.brief.querySelector(`.task[data-i="${this.justDone}"]`); if (li) { li.classList.add('flash'); li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } }
    }
  }
  afterCommand() {
    this.check(false);
    this.drawTopo();
    this.save();
    if (this.logQ.length) {
      const q = this.logQ.splice(0);
      setTimeout(() => { for (const [dev, line] of q) this.termFor(dev).log(line); this.renderTabs(); }, 450);
    }
  }
  reset() {
    if (!confirmBox(this.root, 'Reset this lab? Every device goes back to its starting configuration and your task progress is cleared.', () => {
      if (this.exam) this.exam.state = null; else store.del('lab:' + this.lab.id);
      this.load(); this.t0 = this.t1 = null; if (this.clock) this.drawClock(); if (this.exam) this.persist(); this.terms = {}; this.logQ = [];
      this.renderBrief(); this.updateProgress(); this.renderTabs(); this.select(this.lab.tasks[0].dev, false); this.drawTopo();
    })) return;
  }
  renderTabs() {
    this.tabsEl.replaceChildren(...this.lab.devices.map((d) => {
      const t = this.terms[d.name];
      return h('button', { role: 'tab', 'aria-selected': d.name === this.sel ? 'true' : 'false', class: t && t.unread && d.name !== this.sel ? 'unread' : '', onclick: () => this.select(d.name) }, h('span', { class: 'dot' }), d.name);
    }));
  }
  termFor(name) { return (this.terms[name] ||= new Term(this, name)); }
  select(name, focus = true) {
    this.sel = name;
    const d = this.net.devs[name];
    this.conName.textContent = name;
    this.conModel.textContent = d.l2 ? 'Cisco IOSvL2 multilayer switch (IOS 15.2)' : d.kind === 'router' ? 'Cisco IOSv router (IOS 15.9)' : d.kind === 'switch' ? 'Unmanaged switch' : d.kind === 'server' ? 'Server' : 'PC';
    if (d.kind === 'switch') { this.term = null; this.termHost.replaceChildren(h('div', { class: 'sw-note' }, `${name} is an unmanaged Layer 2 switch: it has no console. It just joins its ports into one segment.`)); }
    else { this.term = this.termFor(name); this.term.unread = false; this.termHost.replaceChildren(this.term.el); this.term.toBottom(); if (focus) this.term.focus(); }
    this.renderTabs(); this.drawTopo();
  }
  setZoom(z) { this.zoom = Math.max(0.5, Math.min(3, z)); this.zpct.textContent = Math.round(this.zoom * 100) + '%'; this.drawTopo(); }

  // ---------- topology drawing ----------
  endUp(dev, ifn) { const d = this.net.devs[dev]; if (d.kind === 'switch') return true; return !!this.net.ifUp(dev, d.kind === 'router' ? ifn : 'eth0'); }
  adjOn(dev, ifn, other) {
    const n = this.net;
    if (n.devs[dev].kind !== 'router') return false;
    if ((n.eig[dev] || []).some((E) => E.nbrs.some((x) => x.ifn === ifn))) return true;
    if ((n.osp[dev] || []).some((R) => R.nbrs.some((x) => x.ifn === ifn && x.state === 'FULL' && !x.ntMismatch))) return true;
    if (n.v6 && n.v6.ospf[dev] && n.v6.ospf[dev].nbrs.some((x) => x.ifn === ifn)) return true;
    const B = n.bgp[dev];
    if (B) for (const p of Object.values(B.peers)) if (p.state === 'Established' && (p.peerDev === other)) return true;
    return false;
  }
  drawTopo() {
    const svg = this.svg, r = this.topoEl.getBoundingClientRect();
    if (!r.width) return;
    const devs0 = this.lab.devices, n = this.net;
    // positions fit the box (zoom spreads them out or pulls them in); symbols and labels keep their size
    const small = r.height < 260, padX = 64, padT = small ? 30 : 40, padB = small ? 54 : 62;
    const xs = devs0.map((d) => d.x), ys = devs0.map((d) => d.y);
    const minX = Math.min(...xs), minY = Math.min(...ys), rx = Math.max(1, Math.max(...xs) - minX), ry = Math.max(1, Math.max(...ys) - minY);
    const kFit = Math.min((r.width - 2 * padX) / rx, (r.height - padT - padB) / ry, 1.5);
    const k = Math.max(kFit, r.width < 700 ? 0.62 : 0.3) * this.zoom;
    // on a small screen the drawing keeps a readable spacing and the box scrolls
    const W = Math.max(r.width - 1, rx * k + 2 * padX), H = Math.max(r.height - 1, ry * k + padT + padB);
    svg.style.width = W + 'px'; svg.style.height = H + 'px';
    const ox = (W - rx * k) / 2 - minX * k, oy = padT + Math.max(0, (H - padT - padB - ry * k) / 2) - minY * k;
    const devs = devs0.map((d) => ({ ...d, x: Math.round(ox + d.x * k), y: Math.round(oy + d.y * k) }));
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const pos = Object.fromEntries(devs.map((d) => [d.name, d]));
    let out = '';
    const lab = this.lab;
    const pairN = {}, pairI = {};
    for (const l of lab.links) { const k = [l.a, l.b].sort().join('|'); pairN[k] = (pairN[k] || 0) + 1; }
    for (const l of lab.links) {
      const k = [l.a, l.b].sort().join('|'), idx = (pairI[k] = (pairI[k] ?? -1) + 1), cnt = pairN[k];
      const a0 = pos[l.a], b0 = pos[l.b];
      const ang0 = Math.atan2(b0.y - a0.y, b0.x - a0.x), off = (idx - (cnt - 1) / 2) * 16, ox = -Math.sin(ang0) * off, oy = Math.cos(ang0) * off;
      const a = { ...a0, x: a0.x + ox, y: a0.y + oy }, b = { ...b0, x: b0.x + ox, y: b0.y + oy };
      const up = this.endUp(l.a, l.ai) && this.endUp(l.b, l.bi);
      const adj = up && (this.adjOn(l.a, l.ai, l.b) || this.adjOn(l.b, l.bi, l.a));
      const tr = up && n.l2 && ((n.l2.port[l.a] || {})[l.ai]?.op === 'trunk' || (n.l2.port[l.b] || {})[l.bi]?.op === 'trunk');
      out += `<line class="cable ${up ? (adj ? 'adj' : tr ? 'trunk' : '') : 'down'}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
      const ang = Math.atan2(b.y - a.y, b.x - a.x), len = Math.hypot(b.x - a.x, b.y - a.y);
      for (const [d, ifn, s] of [[a, l.ai, 1], [b, l.bi, -1]]) {
        const k = Math.min(44, len * 0.22);
        const px = d.x + s * Math.cos(ang) * k, py = d.y + s * Math.sin(ang) * k;
        const ledUp = this.endUp(d.name, ifn);
        let blk = false;
        if (ledUp && n.stp && n.stp[d.name]) { const S = n.stp[d.name][lab.stpVlan || 10]; const st = n.l2.port[d.name] && n.l2.port[d.name][ifn]; const pn = st && st.bundled ? 'Port-channel' + st.chan : ifn; blk = !!(S && S.ports[pn] && S.ports[pn].state !== 'FWD'); }
        out += `<g transform="translate(${px.toFixed(1)} ${py.toFixed(1)})">${!ledUp ? '<circle class="led led-down" r="4.2"/>' : blk ? '<circle class="led led-blk" r="5"/>' : '<circle class="led led-up" r="5"/>'}</g>`;
        const lk = Math.min(66, len * 0.32) + (cnt > 1 ? idx * 30 : 0), nx = Math.sin(ang) * 12, ny = -Math.cos(ang) * 12;
        const tx = d.x + s * Math.cos(ang) * lk + nx, ty = d.y + s * Math.sin(ang) * lk + ny + 4;
        out += `<text class="port" x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle">${esc(n.devs[d.name].kind === 'router' ? shortIf(ifn) : ifn)}</text>`;
      }
      const label = this.linkLabel(l);
      if (label) { const mx = (a.x + b.x) / 2 - Math.sin(ang) * 15, my = (a.y + b.y) / 2 + Math.cos(ang) * 15 + 4; out += `<text class="ltag" x="${mx.toFixed(1)}" y="${my.toFixed(1)}" text-anchor="middle">${esc(label)}</text>`; }
    }
    // DMVPN overlay
    if (n.nhrp) {
      const seen = new Set();
      for (const [dev, T] of Object.entries(n.nhrp)) for (const t of Object.values(T)) for (const p of t.peers) {
        const key = [dev, p.dev].sort().join('|');
        if (seen.has(key) || !pos[dev] || !pos[p.dev]) continue;
        seen.add(key);
        const a = pos[dev], b = pos[p.dev];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
        const bend = p.shortcut ? 60 : 46;
        const qx = mx - (dy / L) * bend, qy = my + (dx / L) * bend * (p.shortcut ? -1 : 1);
        out += `<path class="tun${p.shortcut ? ' sc' : ''}" d="M${a.x} ${a.y} Q${qx.toFixed(1)} ${qy.toFixed(1)} ${b.x} ${b.y}"/>`;
      }
    }
    for (const d of devs) {
      const kind = d.kind;
      out += `<g class="dv dv-${kind}" data-dev="${esc(d.name)}" tabindex="0" role="button" aria-label="${esc(d.name)} console" transform="translate(${d.x} ${d.y})"><circle class="hit" r="34"/>${d.name === this.sel ? '<circle class="ring" r="30"/>' : ''}${glyph(this.net.devs[d.name].l2 ? 'mls' : kind, 22)}<text class="dname" y="44" text-anchor="middle">${esc(d.name)}</text></g>`;
    }
    svg.innerHTML = out;
    svg.querySelectorAll('.dv').forEach((g) => { g.onclick = () => this.select(g.dataset.dev); g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.select(g.dataset.dev); } }; });
  }
  linkLabel(l) {
    const lab = this.lab, n = this.net;
    if (lab.areas) { const k = lab.areas[`${l.a}-${l.b}`] || lab.areas[`${l.b}-${l.a}`]; if (k) return k; }
    if (lab.proto === 'bgp') {
      const B = n.bgp[l.a];
      if (B) for (const p of Object.values(B.peers)) if (p.state === 'Established' && p.peerDev === l.b) return p.ebgp ? 'eBGP' : 'iBGP';
    }
    return null;
  }
}
function ledIcon(state) { return h('span', { html: `<svg width="14" height="14" viewBox="-8 -8 16 16">${state === 'up' ? '<circle class="led led-up" r="6"/>' : '<circle class="led led-down" r="5.2"/>'}</svg>` }); }
// device symbols, drawn the same way as in Pontis Labs
function glyph(kind, r) {
  const a = (x1, y1, x2, y2) => { const ang = Math.atan2(y2 - y1, x2 - x1), k = r * 0.24; const p1 = [x2 - k * Math.cos(ang - 0.5), y2 - k * Math.sin(ang - 0.5)], p2 = [x2 - k * Math.cos(ang + 0.5), y2 - k * Math.sin(ang + 0.5)]; return `M${x1} ${y1}L${x2} ${y2}M${p1[0].toFixed(1)} ${p1[1].toFixed(1)}L${x2} ${y2}L${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`; };
  if (kind === 'router') { const q = r * 0.62, i = r * 0.16; return `<circle class="body" r="${r}"/><ellipse class="rim" rx="${r}" ry="${r * 0.32}" cy="${-r * 0.02}"/><path class="sym" d="${a(-i, -i, -q, -q)}${a(i, i, q, q)}${a(q, -q, i, -i)}${a(-q, q, -i, i)}"/>`; }
  if (kind === 'mls') { const w = r * 1.25, hh = r * 0.78, x = r * 0.72; return `<rect class="body" x="${-w}" y="${-hh}" width="${2 * w}" height="${2 * hh}" rx="${r * 0.18}"/><path class="sym" d="${a(-x, -r * 0.3, x, -r * 0.3)}${a(x, r * 0.3, -x, r * 0.3)}"/><path class="sym" d="M${-r * 0.22} ${-hh}v${-r * 0.001}" /><circle class="sym" r="${r * 0.12}" cy="0" style="fill:var(--dev-sym)"/>`; }
  if (kind === 'switch') { const w = r * 1.25, hh = r * 0.78, x = r * 0.72; return `<rect class="body" x="${-w}" y="${-hh}" width="${2 * w}" height="${2 * hh}" rx="${r * 0.18}"/><path class="sym" d="${a(-x, -r * 0.3, x, -r * 0.3)}${a(x, r * 0.3, -x, r * 0.3)}"/>`; }
  if (kind === 'server') { const w = r * 0.62, hh = r * 1.05; return `<rect class="body" x="${-w}" y="${-hh}" width="${2 * w}" height="${2 * hh}" rx="${r * 0.12}"/><path class="sym" d="M${-w * 0.6} ${-hh * 0.55}h${w * 1.2}M${-w * 0.6} ${-hh * 0.2}h${w * 1.2}M${-w * 0.6} ${hh * 0.15}h${w * 1.2}"/><circle class="sled" cx="0" cy="${hh * 0.6}" r="${r * 0.1}"/>`; }
  const w = r * 1.05, hh = r * 0.7;
  return `<rect class="body" x="${-w}" y="${-hh - r * 0.12}" width="${2 * w}" height="${2 * hh}" rx="${r * 0.12}"/><rect class="screen" x="${-w + r * 0.16}" y="${-hh + r * 0.04}" width="${2 * w - r * 0.32}" height="${2 * hh - r * 0.32}" rx="${r * 0.05}"/><path class="stand" d="M0 ${hh - r * 0.12}v${r * 0.3}M${-r * 0.42} ${hh + r * 0.2}h${r * 0.84}"/>`;
}
function confirmBox(root, text, yes) {
  const old = root.querySelector('.confirm'); if (old) old.remove();
  const box = h('div', { class: 'hint confirm', style: 'margin:10px 14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, h('span', { style: 'flex:1 1 300px' }, text),
    h('button', { class: 'btn small', onclick: () => { box.remove(); yes(); } }, 'Reset'), h('button', { class: 'btn ghost small', onclick: () => box.remove() }, 'Cancel'));
  root.querySelector('.lab-head').after(box);
  return true;
}

// ---------- console terminal ----------
class Term {
  constructor(lv, name) {
    this.lv = lv; this.name = name;
    this.s = lv.net.session(name);
    this.ios = lv.net.devs[name].kind === 'router';
    this.hist = []; this.hi = null; this.more = null; this.busy = false; this.unread = false;
    this.out = h('div', { class: 'term-out', role: 'log', 'aria-live': 'polite' });
    this.promptEl = h('span', { class: 'term-prompt' });
    this.input = h('input', { class: 'term-in', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': name + ' console input', maxlength: 512 });
    this.lineEl = h('label', { class: 'term-line' }, this.promptEl, this.input);
    this.moreEl = h('div', { class: 'term-more', hidden: true, onclick: () => this.more && this.more('page') }, ' --More-- ');
    this.scroll = h('div', { class: 'term-scroll' }, this.out, this.moreEl, this.lineEl);
    this.el = h('div', { class: 'term' }, this.scroll);
    this.scroll.addEventListener('mouseup', () => { if (!String(window.getSelection() || '')) this.focus(); });
    this.input.addEventListener('keydown', (e) => this.key(e));
    this.input.addEventListener('beforeinput', (e) => { if (this.more || this.busy) { e.preventDefault(); return; } if (e.data === '?' && this.ios) { e.preventDefault(); this.help(); } });
    this.input.addEventListener('paste', (e) => {
      const text = (e.clipboardData || window.clipboardData).getData('text');
      if (!text || !/\n/.test(text)) return;
      e.preventDefault();
      this.typeLines(text.replace(/\r/g, '').split('\n').slice(0, 400));
    });
    if (this.ios) ['', `${lv.net.devs[name].hostname} con0 is now available`, '', '', 'Press RETURN to get started.', ''].forEach((l) => this.line(l));
    else ['Host command prompt. Type help for the commands you can use.', ''].forEach((l) => this.line(l));
    this.refresh();
  }
  focus() { this.input.focus({ preventScroll: true }); }
  refresh() { this.input.type = this.s.secret ? 'password' : 'text'; this.promptEl.textContent = this.more ? '' : this.s.prompt; this.input.readOnly = this.busy || !!this.more; this.lineEl.classList.toggle('paging', !!this.more); this.toBottom(); }
  toBottom() { this.scroll.scrollTop = this.scroll.scrollHeight; }
  line(text, cls) { const d = h('div', { class: 'tl' + (cls ? ' ' + cls : '') }); d.textContent = text === '' ? '\u200b' : text; this.out.append(d); while (this.out.childElementCount > 3000) this.out.firstChild.remove(); return d; }
  clear() { this.out.textContent = ''; this.focus(); }
  log(text) { this.line(text, 'tl-msg'); this.toBottom(); if (this.lv.sel !== this.name) this.unread = true; }
  key(e) {
    if (this.more) { e.preventDefault(); if (e.key === ' ') this.more('page'); else if (e.key === 'Enter') this.more('line'); else this.more('quit'); return; }
    if (this.busy) { e.preventDefault(); return; }
    const k = e.key;
    if (k === 'Enter') { e.preventDefault(); this.submit(); }
    else if (k === 'Tab') { e.preventDefault(); this.complete(); }
    else if (k === 'ArrowUp') { e.preventDefault(); this.history(-1); }
    else if (k === 'ArrowDown') { e.preventDefault(); this.history(1); }
    else if (e.ctrlKey && (k === 'z' || k === 'Z')) { e.preventDefault(); this.ctrl('z'); }
    else if (e.ctrlKey && (k === 'c' || k === 'C') && !String(window.getSelection() || '')) { e.preventDefault(); this.ctrl('c'); }
  }
  history(dir) {
    if (!this.hist.length) return;
    if (this.hi == null) { this.draft = this.input.value; this.hi = this.hist.length; }
    this.hi = Math.max(0, Math.min(this.hist.length, this.hi + dir));
    this.input.value = this.hi === this.hist.length ? this.draft : this.hist[this.hi];
    this.input.setSelectionRange(this.input.value.length, this.input.value.length);
  }
  complete() { if (!this.ios) return; const r = this.s.complete(this.input.value); if (r) this.input.value = r; }
  help() {
    if (!this.ios) return;
    const v = this.input.value;
    this.line(this.s.prompt + v + '?');
    for (const l of this.s.help(v)) this.line(l);
    this.line('');
    this.refresh();
  }
  ctrl(c) {
    if (!this.ios) { this.line(this.s.prompt + this.input.value + '^C'); this.input.value = ''; this.refresh(); return; }
    const cfg = this.s.isConfig();
    this.line(this.s.prompt + this.input.value + (c === 'z' ? '^Z' : '^C'));
    this.input.value = '';
    if (cfg) { this.s.end(); this.lv.afterCommand(); }
    this.refresh();
  }
  async typeLines(lines) { for (const l of lines) { this.input.value = l; await this.submit(true); } }
  async submit(fast) {
    const cmd = this.input.value, secret = !!this.s.secret;
    this.input.value = ''; this.hi = null;
    this.line(this.s.prompt + (secret ? '' : cmd));
    if (!secret && cmd.trim() && this.hist[this.hist.length - 1] !== cmd) this.hist.push(cmd);
    if (this.hist.length > 100) this.hist.shift();
    let out;
    try { out = this.s.run(cmd); } catch (e) { console.error(e); out = ['% Internal simulator error: ' + e.message]; }
    await this.play(out || [], fast);
    this.lv.afterCommand();
    this.refresh();
  }
  async play(items, fast) {
    const plain = items.every((x) => typeof x === 'string');
    const len = this.s.termLen || 0;
    if (plain && this.lv.paging && len > 0 && items.length > len - 1) return this.page(items, len - 1);
    this.busy = items.some((x) => typeof x !== 'string'); this.refresh();
    for (const it of items) {
      if (typeof it === 'string') { for (const l of it.split('\n')) this.line(l, /^%[A-Z]/.test(l) ? 'tl-msg' : null); }
      else if (it.cls) this.out.textContent = '';
      else if (it.delay) { if (!fast) await sleep(Math.min(it.delay, 900)); }
      else if (it.marks != null) { const d = this.line(''); d.textContent = ''; for (const ch of it.marks) { d.textContent += ch; this.toBottom(); if (!fast) await sleep(ch === '.' ? 260 : 90); } }
      this.toBottom();
    }
    this.busy = false;
  }
  page(lines, n) {
    return new Promise((resolve) => {
      let i = 0;
      const show = (k) => { const end = Math.min(lines.length, i + k); for (; i < end; i++) this.line(lines[i]); };
      show(n);
      const finish = () => { this.more = null; this.moreEl.hidden = true; this.refresh(); resolve(); };
      if (i >= lines.length) { resolve(); return; }
      this.more = (mode) => {
        if (mode === 'quit') return finish();
        show(mode === 'page' ? n : 1);
        if (i >= lines.length) finish(); else this.toBottom();
      };
      this.moreEl.hidden = false; this.refresh();
    });
  }
}

initKit({ LabView, footer, view });
route();
