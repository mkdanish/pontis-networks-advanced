// Guided walkthroughs, the "What's wrong here?" drills, and the troubleshooting guides. An edition supplies the content
// (WALKS, FAULTS, FLOWS, COMMANDS); one without it simply does not show these pages.
import * as E from '@edition';
import { h, store, shuffle, backLink } from './dom.js';
import { rich } from './studydoc.js';
import { shell } from './kit.js';
import { esc } from './util.js';

export const WALKS = E.WALKS || [], FAULTS = E.FAULTS || [], FLOWS = E.FLOWS || [], COMMANDS = E.COMMANDS || [];
const { OBJ, DOMAINS } = E;
const code = (t, marks = []) => {
  let s = esc(t);
  for (const m of marks) s = s.split(esc(m)).join(`<mark>${esc(m)}</mark>`);
  return h('pre', { class: 'exhibit', tabindex: 0, html: s });
};
const table = (head, rows, cap) => h('div', { class: 'scroll', tabindex: 0 }, h('table', { class: 'grid' }, cap ? h('caption', {}, cap) : null,
  h('thead', {}, h('tr', {}, head.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', { html: rich(String(c)) })))))));

// four options, one right (the first in the data); calls back once with whether the first try was right
function ask(options, why, chosen, onPick) {
  const box = h('div', { class: 'opts' }), fb = h('div', { 'aria-live': 'polite' });
  const order = shuffle(options.map((_, i) => i));
  const reveal = (i) => {
    box.querySelectorAll('button').forEach((b, k) => { b.disabled = true; if (order[k] === 0) b.classList.add('right'); else if (order[k] === i) b.classList.add('wrong'); });
    fb.replaceChildren(h('div', { class: 'q-fb ' + (i === 0 ? 'ok' : 'bad') }, h('strong', {}, i === 0 ? 'Right.' : 'Not quite.'), h('p', { html: rich(why) })));
  };
  box.append(...order.map((i) => h('button', { type: 'button', class: 'chip-btn big', html: rich(options[i]), onclick: () => { reveal(i); onPick(i); } })));
  if (chosen != null) reveal(chosen);
  return h('div', {}, box, fb);
}

// ================================================================ walkthroughs
export const walkState = (w) => { const s = store.get('walk:' + w.id, null) || { i: 0, a: {}, done: false }; return { ...s, i: Math.min(Math.max(0, s.i | 0), w.steps.length - 1), a: s.a || {} }; };
const SHAPE = {
  router: '<circle class="body" r="20"/><path class="sym" d="M-6 -6L-13 -13M-13 -8V-13H-8M6 6L13 13M13 8V13H8M13 -13L6 -6M6 -11V-6H11M-13 13L-6 6M-6 11V6H-11"/>',
  switch: '<rect class="body" x="-25" y="-16" width="50" height="32" rx="4"/><path class="sym" d="M-15 -5H14M9 -9L14 -5L9 -1M15 6H-14M-9 2L-14 6L-9 10"/>',
  pc: '<rect class="body" x="-22" y="-17" width="44" height="29" rx="3"/><rect class="screen" x="-18" y="-13" width="36" height="21" rx="1"/><path class="stand" d="M0 12v6M-9 18h18"/>',
  server: '<rect class="body" x="-13" y="-22" width="26" height="44" rx="3"/><path class="sym" d="M-8 -12h16M-8 -4h16M-8 4h16"/>',
};
function map(w, at) {
  const pos = Object.fromEntries(w.nodes.map((n) => [n[0], n])), on = new Set([].concat(at)), pair = Array.isArray(at) ? at : null;
  const linked = (a, b) => w.links.some((l) => l.includes(a) && l.includes(b));
  const arcs = w.steps.some((s) => Array.isArray(s.at) && !linked(...s.at)); // leave room for arcs only where the walk draws one
  const minY = Math.min(...w.nodes.map((n) => n[2])) - (arcs ? 92 : 40), maxY = Math.max(...w.nodes.map((n) => n[2])) + 76;
  let s = '';
  for (const [a, b] of w.links) { const hot = pair && pair.includes(a) && pair.includes(b); s += `<line class="cable${hot ? ' hot' : ''}" x1="${pos[a][1]}" y1="${pos[a][2]}" x2="${pos[b][1]}" y2="${pos[b][2]}"/>`; }
  // a step between two devices with no direct link (a BGP session, a path) is drawn as an arc over the map
  if (pair && !linked(...pair)) { const [a, b] = pair.map((n) => pos[n]); s += `<path class="arc" d="M${a[1]} ${a[2] - 26} Q${(a[1] + b[1]) / 2} ${Math.min(a[2], b[2]) - 86} ${b[1]} ${b[2] - 26}"/>`; }
  for (const [n, x, y, kind, note] of w.nodes) s += `<g class="dv dv-${kind}${on.has(n) ? ' on' : ''}" transform="translate(${x} ${y})">${on.has(n) ? '<circle class="ring" r="31"/>' : ''}${SHAPE[kind]}<text class="dname" y="46" text-anchor="middle">${esc(n)}</text><text class="dnote" y="62" text-anchor="middle">${esc(note || '')}</text></g>`;
  return h('div', { class: 'walk-map scroll', tabindex: 0, role: 'img', 'aria-label': `Diagram. This step is at ${[].concat(at).join(' and ')}.`, html: `<svg viewBox="0 ${minY} 980 ${maxY - minY}">${s}</svg>` });
}
export function renderWalk(id, focus) {
  const w = WALKS.find((x) => x.id === id);
  if (!w) { location.replace('#/labs'); return; }
  const st = walkState(w), s = w.steps[st.i], last = st.i === w.steps.length - 1;
  const save = () => store.set('walk:' + w.id, st);
  const go = (i) => { st.i = i; save(); renderWalk(id, true); };
  const locked = () => !!s.ask && st.a[st.i] == null;
  const next = last ? h('button', { type: 'button', class: 'btn', onclick: () => { st.done = true; st.i = 0; save(); location.hash = '#/labs'; } }, 'Finish') : h('button', { type: 'button', class: 'btn', onclick: () => go(st.i + 1) }, 'Next step');
  const wait = h('span', { class: 'muted' }, 'Answer the question to go on.');
  const lock = () => { next.disabled = locked(); wait.hidden = !locked(); };
  const title = h('h2', { tabindex: -1 }, s.title);
  const asks = w.steps.map((x, i) => (x.ask ? i : -1)).filter((i) => i >= 0), right = asks.filter((i) => st.a[i] === 0).length;
  shell(h('div', { class: 'band walk' },
    h('div', { class: 'page-head' }, backLink('#/labs', 'Labs'), h('h1', {}, w.title)),
    st.i === 0 ? h('p', { class: 'lede' }, w.intro) : null,
    map(w, s.at),
    h('div', { class: 'walk-step' },
      h('p', { class: 'kicker' }, `Step ${st.i + 1} of ${w.steps.length} · ${[].concat(s.at).join(' to ')}`), title,
      h('p', { html: rich(s.text) }),
      s.stack ? h('div', { class: 'stack', role: 'img', 'aria-label': 'The packet, outermost header first: ' + s.stack.map((x) => `${x.n}, ${x.what}`).join('; ') }, s.stack.map((x) => h('div', { class: 'lb lb-' + x.c }, h('b', {}, x.n), h('span', {}, x.what)))) : null,
      s.table ? table(s.table.head, s.table.rows, s.table.cap) : null, s.code ? code(s.code) : null,
      s.ask ? h('div', { class: 'walk-q' }, h('p', { class: 'q-text', html: rich(s.ask.q) }), ask(s.ask.options, s.ask.why, st.a[st.i], (i) => { st.a[st.i] = i; save(); lock(); })) : null,
      last ? h('div', { class: 'walk-end' }, h('p', {}, asks.length ? `You answered ${right} of ${asks.length} questions right the first time. ` : '', 'Read more: '), h('ul', { class: 'src' }, w.links2.map(([t, u]) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, t))), h('li', {}, h('a', { href: '#/study/' + w.bp }, `Chapter ${w.bp} in Study Along`)))) : null,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', disabled: st.i === 0, onclick: () => go(st.i - 1) }, 'Back'), next, wait))));
  lock();
  // on a narrow screen the diagram scrolls: bring this step's device into view
  const box = document.querySelector('.walk-map'), x = [].concat(s.at).reduce((t, n) => t + w.nodes.find((d) => d[0] === n)[1], 0) / [].concat(s.at).length;
  box.scrollLeft = (x / 980) * box.scrollWidth - box.clientWidth / 2;
  if (focus) title.focus({ preventScroll: true });
}

// ================================================================ What's wrong here?
const seen = () => store.get('faults', {}); // id -> 1 right, 0 wrong (last try)
export const faultCount = () => ({ n: FAULTS.length, right: FAULTS.filter((f) => seen()[f.id] === 1).length });
export function renderFaults() {
  if (!FAULTS.length) { location.replace('#/drills'); return; }
  const doms = [...new Set(FAULTS.map((f) => +f.obj.split('.')[0]))];
  let dom = 0;
  const pool = () => FAULTS.filter((f) => !dom || +f.obj.split('.')[0] === dom);
  const body = h('div', {});
  const start = () => {
    const S = seen(), p = pool(), fresh = p.filter((f) => S[f.id] == null), miss = p.filter((f) => S[f.id] === 0);
    const go = (label, list, ghost) => (list.length ? h('button', { type: 'button', class: 'btn' + (ghost ? ' ghost' : ''), onclick: () => run(shuffle(list)) }, `${label} (${list.length})`) : null);
    body.replaceChildren(h('div', { class: 'chips' }, [0, ...doms].map((d) => h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(d === dom), onclick: () => { dom = d; start(); } }, d ? DOMAINS[d] : 'All domains'))),
      h('p', { class: 'muted' }, `${p.filter((f) => S[f.id] === 1).length} of ${p.length} solved.`),
      h('div', { class: 'row' }, go('New ones', fresh), go('Retry the ones you missed', miss, fresh.length > 0), go('All of them', p, fresh.length > 0 || miss.length > 0)));
  };
  const run = (list) => {
    let i = 0, good = 0;
    const show = () => {
      if (i >= list.length) {
        body.replaceChildren(h('div', { class: 'done-box' }, h('h3', {}, `${good} of ${list.length} right`), h('p', {}, good === list.length ? 'You read every one of them correctly.' : 'The ones you missed are waiting under "Retry".')), h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: start }, 'Back to the start')));
        window.scrollTo(0, 0); return;
      }
      const f = list[i], out = h('div', {}, code(f.out)), after = h('div', {});
      const head = h('h2', { tabindex: -1 }, f.scene);
      const next = h('button', { type: 'button', class: 'btn', onclick: () => { i++; show(); } }, i + 1 < list.length ? 'Next one' : 'See the result');
      body.replaceChildren(h('div', { class: 'speed-bar' }, h('span', { class: 'muted' }, `${i + 1} of ${list.length}`), h('button', { type: 'button', class: 'link', onclick: start }, 'Stop')), head, out,
        h('p', { class: 'q-text' }, 'What is wrong?'), ask(f.options, f.why, null, (k) => {
          if (k === 0) good++;
          store.set('faults', { ...seen(), [f.id]: k === 0 ? 1 : 0 });
          out.replaceChildren(code(f.out, f.marks));
          after.replaceChildren(h('p', { class: 'fix' }, h('strong', {}, 'Fix: '), f.fix), h('p', { class: 'q-topic' }, h('a', { href: '#/study/' + f.obj }, `${f.obj} ${OBJ[f.obj].t}`)), h('div', { class: 'row' }, next));
          next.focus({ preventScroll: true });
        }), after);
      window.scrollTo(0, 0); head.focus({ preventScroll: true });
    };
    show();
  };
  shell(h('section', { class: 'band faults' }, h('div', { class: 'page-head' }, backLink('#/drills', 'Drills'), h('h1', {}, 'What’s wrong here?')),
    h('p', { class: 'lede' }, 'Read the situation and the output, then name the fault. After your answer, the lines that give it away are marked. The output is written for this trainer and shortened.'), body));
  start();
}

// ================================================================ troubleshooting guides
export const guideLinks = () => [...FLOWS.map((f) => ['#/guide/' + f.id, `${f.title} flowchart`, `${f.steps.length} checks`]), ...(COMMANDS.length ? [['#/guide/commands', 'Which command answers it?', `${COMMANDS.reduce((n, g) => n + g.rows.length, 0)} questions`]] : [])];
export function renderGuide(id) {
  const f = FLOWS.find((x) => x.id === id);
  if (!f && !(id === 'commands' && COMMANDS.length)) { location.replace('#/study'); return; }
  const tabs = h('nav', { class: 'chips guide-tabs', 'aria-label': 'Guides' }, [...FLOWS.map((x) => [x.id, x.title]), ['commands', 'Commands']].map(([k, t]) => h('a', { class: 'chip-btn', href: '#/guide/' + k, 'aria-current': k === id ? 'page' : null }, t)));
  if (f) {
    shell(h('div', { class: 'band guide' }, h('div', { class: 'page-head' }, backLink('#/study', 'Study Along'), h('h1', {}, `${f.title}: find the fault`)), tabs, h('p', { class: 'lede' }, f.start),
      h('ol', { class: 'flow' }, f.steps.map((s, i) => h('li', {},
        h('div', { class: 'fq' }, h('span', { class: 'fn', 'aria-hidden': 'true' }, String(i + 1)), h('div', {}, h('p', { html: rich(s.q) }), h('code', {}, s.cmd))),
        h('div', { class: 'fno' }, h('span', { class: 'fl' }, 'If not'), h('dl', {}, s.no.map(([see, act]) => [h('dt', { html: rich(see) }), h('dd', { html: rich(act) })]))),
        h('p', { class: 'fyes' }, i < f.steps.length - 1 ? 'Yes' : 'Yes: the protocol is fine')))),
      h('p', { class: 'muted' }, 'If every answer is yes, look at the application, a firewall, or the return path from the other end. Chapters: ', f.obj.map((o, i) => [i ? ', ' : '', h('a', { href: '#/study/' + o }, `${o} ${OBJ[o].t.replace(/^\w+ /, '').split(/[,(]/)[0].trim()}`)]), '.')));
    return;
  }
  const find = h('input', { type: 'search', class: 'deck-find', placeholder: 'Filter: neighbour, DHCP, label…', 'aria-label': 'Filter commands' });
  const groups = COMMANDS.map((g) => { const el = h('section', {}, h('h2', {}, g.t), table(['You ask', 'Command', 'Look for'], g.rows.map(([q, c, l]) => [q, '`' + c + '`', l]))); return el; });
  const none = h('p', { class: 'muted', hidden: true }, 'No command matches.');
  find.addEventListener('input', () => {
    const t = find.value.trim().toLowerCase(); let any = false;
    for (const g of groups) { let k = 0; const all = g.querySelector('h2').textContent.toLowerCase().includes(t); for (const tr of g.querySelectorAll('tbody tr')) { const ok = all || tr.textContent.toLowerCase().includes(t); tr.hidden = !ok; if (ok) k++; } g.hidden = !k; any ||= k > 0; }
    none.hidden = any;
  });
  shell(h('div', { class: 'band guide commands' }, h('div', { class: 'page-head' }, backLink('#/study', 'Study Along'), h('h1', {}, 'Which command answers it?')), tabs, h('p', { class: 'lede' }, 'Start from the question, not from the command. Most of these work in the labs too.'), h('div', { class: 'deck-tools' }, find), none, groups));
}
