// Drills (spaced-repetition flashcards, tables, ordering, cheat sheets, speed round) and practice exams
// (weighted sets, feedback, a timed simulation with trouble-ticket labs, results and review). Laid out like Pontis Labs.
import { h, md, shuffle, store, backLink } from './dom.js';
import { FAULTS, faultCount } from './extras.js';
import { DOMAINS, WEIGHTS, OBJ, OBJECTIVES, objCmp, EXAM, EXAM_LABS, BANK, DECKS } from '@edition';
import { allCards, asksOf, cellId, orderId, answerOk } from './decks.js';

let LabView = null, footer = () => null, view = null;
export function initKit(o) { LabView = o.LabView; footer = o.footer; view = o.view; }
const DOMS = Object.keys(DOMAINS).map(Number);
const plain = (s) => String(s).replace(/`/g, '');

// ================================================================ spaced repetition (Leitner boxes)
const DAY = 86400000;
const IV = [0, 1, 3, 7, 16, 35, 80];
export const CARDS = allCards(DECKS);
const BYID = Object.fromEntries(CARDS.map((c) => [c.id, c]));
const DECKMAP = Object.fromEntries(DECKS.map((d) => [d.id, d]));
const srs = () => store.get('srs', { cards: {} });
const stOf = (id) => srs().cards[id] || null;
const isDue = (st, now = Date.now()) => !!st && st.due <= now;
const mastered = (st) => !!st && st.s >= 3;
// Missed sends a card back to the first box, Shaky keeps its box, Got it and Easy move it up one or two boxes.
function grade(id, g, now = Date.now()) {
  const S = srs();
  const st = { s: 0, n: 0, lapse: 0, ...(S.cards[id] || {}) };
  if (g === 'again') { if (st.s > 0) st.lapse++; st.s = 0; st.due = now + 60000; }
  else if (g === 'hard') { st.s = Math.max(1, st.s); st.due = now + Math.max(0.5, IV[st.s] / 2) * DAY; }
  else if (g === 'good') { st.s = Math.min(6, st.s + 1); st.due = now + IV[st.s] * DAY; }
  else { st.s = Math.min(6, st.s + 2); st.due = now + IV[st.s] * DAY; }
  st.n++; st.at = now;
  S.cards[id] = st;
  store.set('srs', S);
  return st;
}
const nextLabel = (id, g) => {
  const st = stOf(id) || { s: 0 };
  if (g === 'again') return '1 min';
  const s = g === 'hard' ? Math.max(1, st.s) : g === 'good' ? Math.min(6, st.s + 1) : Math.min(6, st.s + 2);
  const d = g === 'hard' ? Math.max(0.5, IV[s] / 2) : IV[s];
  return d < 1 ? '12 h' : d === 1 ? '1 day' : `${d} days`;
};
function deckStats(deckId, now = Date.now()) {
  const cs = CARDS.filter((c) => c.deck === deckId);
  let m = 0, due = 0, seen = 0;
  for (const c of cs) { const st = stOf(c.id); if (st) { seen++; if (mastered(st)) m++; if (isDue(st, now)) due++; } }
  return { total: cs.length, mastered: m, due, seen };
}
const dueCards = (now = Date.now(), decks = null) => CARDS.filter((c) => (!decks || decks.includes(c.deck)) && isDue(stOf(c.id), now)).sort((a, b) => stOf(a.id).due - stOf(b.id).due);
const newCards = (decks = null) => CARDS.filter((c) => (!decks || decks.includes(c.deck)) && !stOf(c.id));
function sessionCards(decks) {
  const due = dueCards(Date.now(), decks);
  return [...due, ...shuffle(newCards(decks)).slice(0, Math.max(0, 20 - due.length))];
}

// ================================================================ shared bits
const GRADE_LABEL = { again: 'Missed', hard: 'Shaky', good: 'Got it', easy: 'Easy' };
const firstObj = (d) => (d.obj && d.obj.length ? d.obj.slice().sort(objCmp)[0] : '9.9');
const kindsOf = (d) => [d.tables?.length ? 'Tables' : null, d.orders?.length ? 'Order' : null, d.cards?.length ? 'Cards' : null].filter(Boolean);
const objChips = (ids) => h('span', { class: 'objs' }, (ids || []).filter((o) => OBJ[o]).map((o) => h('span', { class: 'obj', title: OBJ[o].t }, o)));
export function statusLight(st) {
  const svg = st === 'done' ? '<circle class="sl-done" cx="8" cy="8" r="7"/><path class="sl-tick" d="M4.6 8.2l2.3 2.3 4.5-4.6"/>'
    : st === 'wip' ? '<circle class="sl-ring" cx="8" cy="8" r="6.2"/><path class="sl-half" d="M8 1.8a6.2 6.2 0 0 1 0 12.4z"/>' : '<circle class="sl-ring" cx="8" cy="8" r="6.2"/>';
  return h('span', { class: 'slight', 'aria-hidden': 'true', html: `<svg width="16" height="16" viewBox="0 0 16 16">${svg}</svg>` });
}
const deckForObj = (o) => DECKS.find((d) => (d.obj || []).includes(o));
export function shell(...kids) { view.replaceChildren(...kids, footer()); window.scrollTo(0, 0); }

// ================================================================ deck list
export function renderDrills() {
  const due = dueCards(), fresh = newCards();
  const best = store.get('speedBest', 0);
  const m = CARDS.filter((c) => mastered(stOf(c.id))).length;
  const typed = h('label', { class: 'tog' }, h('input', { type: 'checkbox', checked: store.get('typed', false) ? true : null, onchange: (e) => store.set('typed', e.target.checked) }), h('span', {}, 'Type the answers in flashcards'));
  const hero = h('section', { class: 'field' }, h('div', { class: 'band hero' },
    h('div', { class: 'hero-text' }, h('h1', {}, 'Drills'),
      h('p', { class: 'lede' }, `${CARDS.length} flashcards in ${DECKS.length} decks, organised by the ${EXAM.code} ${EXAM.name} ${EXAM.ver} exam topics: tables to fill in, sequences to put in order and question cards. Spaced repetition brings back the cards you miss.`),
      h('div', { class: 'figs' },
        h('div', { class: 'fig-n' }, h('b', {}, String(m)), h('span', {}, `of ${CARDS.length} cards mastered`)),
        h('div', { class: 'fig-n' }, h('b', {}, String(due.length)), h('span', {}, due.length === 1 ? 'card due now' : 'cards due now'))),
      typed),
    h('div', { class: 'actions' },
      h('a', { class: 'action', href: '#/review' }, h('strong', {}, due.length ? `Review ${due.length} due ${due.length === 1 ? 'card' : 'cards'}` : fresh.length ? 'Learn new cards' : 'All caught up'), h('span', {}, 'Spaced repetition: cards you miss come back sooner.'), h('span', { class: 'btn on-field' }, due.length ? 'Review now' : 'Start')),
      h('a', { class: 'action', href: '#/speed' }, h('strong', {}, 'Speed round'), h('span', {}, best ? `60 seconds, four choices a question. Your best is ${best}.` : '60 seconds, four choices a question.'), h('span', { class: 'btn on-field' }, 'Start the clock')),
      FAULTS.length ? h('a', { class: 'action', href: '#/faults' }, h('strong', {}, 'What’s wrong here?'), h('span', {}, `Read command output and name the fault. ${faultCount().right} of ${FAULTS.length} solved.`), h('span', { class: 'btn on-field' }, 'Find the fault')) : null)));
  const find = h('input', { type: 'search', class: 'deck-find', placeholder: 'Filter decks: ' + EXAM.filterHint, 'aria-label': 'Filter decks' });
  const row = (x) => {
    const s = deckStats(x.id);
    const pct = s.total ? Math.round((100 * s.mastered) / s.total) : 0;
    const st = pct >= 80 ? 'done' : s.seen ? 'wip' : 'new';
    const li = h('li', {}, h('a', { class: 'unit st-' + st, href: '#/deck/' + x.id },
      statusLight(st),
      h('span', { class: 'u-main' }, h('strong', {}, x.title), h('span', { class: 'u-sum' }, x.blurb || '')),
      h('span', { class: 'u-topic' }, objChips(x.obj)),
      h('span', { class: 'u-level' }, `${s.total} cards`),
      h('span', { class: 'u-time' }, s.due ? `${s.due} due` : s.seen ? 'None due' : 'New'),
      h('span', { class: 'u-prog' }, h('span', { class: 'meter small' }, h('i', { style: { width: pct + '%' } })), h('span', { class: 'pct' }, `${pct}%`))));
    li.dataset.find = `${x.title} ${x.blurb || ''} ${(x.obj || []).join(' ')} ${kindsOf(x).join(' ')}`.toLowerCase();
    return li;
  };
  const groups = DOMS.map((d) => {
    const list = DECKS.filter((x) => x.domain === d).sort((a, b) => objCmp(firstObj(a), firstObj(b)));
    if (!list.length) return null;
    return h('section', { class: 'rack-group' }, h('h2', {}, `${d}.0 ${DOMAINS[d]} `, h('span', { class: 'weight' }, `${WEIGHTS[d]}% of the exam`)), h('ol', { class: 'rack decks' }, list.map(row)));
  });
  const none = h('p', { class: 'muted', hidden: true }, 'No deck matches that filter.');
  find.addEventListener('input', () => {
    const t = find.value.trim().toLowerCase();
    let shown = 0;
    for (const g of groups) {
      if (!g) continue;
      let n = 0;
      for (const li of g.querySelectorAll('li')) { const ok = !t || li.dataset.find.includes(t); li.hidden = !ok; if (ok) n++; }
      g.hidden = !n; shown += n;
    }
    none.hidden = shown > 0;
  });
  shell(hero, h('div', { class: 'band' }, h('div', { class: 'deck-tools' }, find), none, groups));
}

// ================================================================ one deck
export function renderDeck(deckId, modeIn) {
  const d = Object.hasOwn(DECKMAP, deckId) ? DECKMAP[deckId] : null;
  if (!d) { shell(h('div', { class: 'band' }, h('p', {}, 'That deck does not exist. '), h('a', { href: '#/drills' }, 'Back to drills'))); return; }
  const modes = [['cards', 'Flashcards']];
  if (d.tables?.length) modes.push(['table', d.tables.length > 1 ? 'Fill the tables' : 'Fill the table']);
  if (d.orders?.length) modes.push(['order', 'Put in order']);
  modes.push(['ref', 'Cheat sheet']);
  const body = h('div', { class: 'deck-body' });
  const seg = h('div', { class: 'seg', role: 'tablist' }, modes.map(([k, t]) => h('button', { type: 'button', role: 'tab', 'data-k': k, onclick: () => show(k) }, t)));
  const figs = h('div', { class: 'figs dark' });
  const drawFigs = () => { const s = deckStats(d.id); figs.replaceChildren(h('div', { class: 'fig-n' }, h('b', {}, String(s.mastered)), h('span', {}, `of ${s.total} cards mastered`)), h('div', { class: 'fig-n' }, h('b', {}, String(s.due)), h('span', {}, 'due now'))); };
  const show = (k) => {
    for (const b of seg.children) b.setAttribute('aria-selected', String(b.dataset.k === k));
    if (body._cleanup) body._cleanup();
    if (k === 'ref') body.replaceChildren(reference(d));
    else if (k === 'cards') flashSession(body, sessionCards([d.id]), { again: () => show('cards'), deckIds: [d.id], after: drawFigs });
    else if (k === 'table') body.replaceChildren(...d.tables.map((T) => tableDrill(d, T, d.tables.length > 1)));
    else body.replaceChildren(...d.orders.map((o) => orderDrill(d, o)));
  };
  const objs = (d.obj || []).filter((o) => OBJ[o]);
  drawFigs();
  shell(h('section', { class: 'band deck' },
    h('div', { class: 'page-head' }, backLink('#/drills', 'Drills'), h('h1', {}, d.title)),
    d.blurb ? h('p', { class: 'lede', html: md(d.blurb) }) : null,
    objs.length ? h('ul', { class: 'obj-list', 'aria-label': 'Exam topics' }, objs.map((o) => h('li', {}, h('b', {}, o), ' ', OBJ[o].t, ' ', h('a', { href: '#/study/' + o }, 'Read the chapter')))) : null,
    figs, seg, body));
  show(modes.find((m) => m[0] === modeIn) ? modeIn : 'cards');
}

// ================================================================ flashcards
function flashSession(root, cards, opt = {}) {
  if (root._cleanup) root._cleanup();
  const queue = cards.slice();
  let done = 0, right = 0;
  if (!queue.length) {
    const all = CARDS.filter((c) => !opt.deckIds || opt.deckIds.includes(c.deck));
    root.replaceChildren(h('div', { class: 'card-box empty' }, h('h3', {}, 'Nothing due right now'),
      h('p', {}, 'Every card here is scheduled for later. You can still practise them all; grading moves their next review date.'),
      h('button', { type: 'button', class: 'btn', onclick: () => flashSession(root, shuffle(all), opt) }, `Practise all ${all.length} cards`)));
    return;
  }
  let keys = null;
  const next = () => {
    if (keys) document.removeEventListener('keydown', keys);
    if (opt.after) opt.after();
    if (!queue.length) {
      root.replaceChildren(h('div', { class: 'card-box empty' }, h('h3', {}, 'Session complete'),
        h('p', {}, `${done} cards reviewed, ${right} right first time.`),
        h('div', { class: 'row' }, opt.again ? h('button', { type: 'button', class: 'btn', onclick: opt.again }, 'Another session') : null, h('a', { class: 'btn ghost', href: '#/drills' }, 'All decks'))));
      return;
    }
    const c = queue.shift();
    const st = stOf(c.id);
    const top = h('div', { class: 'card-top' },
      h('span', { class: 'card-dom' }, `${c.domain}.0`),
      h('span', { class: 'card-deck' }, DECKMAP[c.deck].title, st ? null : h('span', { class: 'tag' }, 'New')),
      h('span', { class: 'card-left' }, `${queue.length + 1} to go`));
    const track = h('div', { class: 'card-track', 'aria-hidden': 'true' }, h('i', { style: { width: (100 * done) / Math.max(1, done + queue.length + 1) + '%' } }));
    const q = h('p', { class: 'card-q', html: md(c.q) });
    const ans = h('div', { class: 'card-a', hidden: true });
    const gradeRow = h('div', { class: 'grades', hidden: true });
    const box = h('div', { class: 'card-box flash' }, track, top, q);
    let firstTry = true;
    const finish = (g) => {
      grade(c.id, g);
      done++;
      if (g !== 'again' && firstTry) right++;
      if (g === 'again') queue.splice(Math.min(3, queue.length), 0, c);
      next();
    };
    const showGrades = (sug) => {
      gradeRow.replaceChildren(...['again', 'hard', 'good', 'easy'].map((g, i) => h('button', { type: 'button', class: 'grade g-' + g + (g === sug ? ' sug' : ''), onclick: () => finish(g) },
        h('strong', {}, GRADE_LABEL[g]), h('span', {}, nextLabel(c.id, g)), h('kbd', { title: `Key ${i + 1}` }, String(i + 1)))));
      gradeRow.hidden = false;
      (gradeRow.querySelector('.sug') || gradeRow.children[2]).focus({ preventScroll: true });
    };
    const reveal = (ok) => {
      ans.replaceChildren(h('span', { class: 'k' }, ok === true ? 'Correct' : 'Answer'), h('strong', { html: md(c.a) }));
      ans.className = 'card-a' + (ok === true ? ' ok' : ok === false ? ' bad' : '');
      ans.hidden = false;
      showGrades(ok === false ? 'again' : 'good');
    };
    if (store.get('typed', false) && c.a.length <= 40 && c.kind !== 'o') {
      const inp = h('input', { type: 'text', class: 'card-in', 'aria-label': 'Your answer', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
      const f = h('form', { class: 'row' }, inp, h('button', { type: 'submit', class: 'btn' }, 'Check'), h('button', { type: 'button', class: 'btn ghost', onclick: () => { firstTry = false; f.hidden = true; reveal(null); } }, 'Show'));
      f.addEventListener('submit', (e) => { e.preventDefault(); const ok = answerOk(c, inp.value); if (!ok) firstTry = false; f.hidden = true; reveal(ok); });
      box.append(f, ans, gradeRow);
      root.replaceChildren(box);
      inp.focus({ preventScroll: true });
    } else {
      const b = h('button', { type: 'button', class: 'btn', onclick: () => { b.hidden = true; reveal(null); } }, 'Show answer');
      box.append(b, ans, gradeRow);
      root.replaceChildren(box);
      b.focus({ preventScroll: true });
    }
    keys = (e) => {
      if (!root.isConnected) { document.removeEventListener('keydown', keys); return; }
      if (gradeRow.hidden || e.target.tagName === 'INPUT') return;
      const g = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' }[e.key];
      if (g) { e.preventDefault(); finish(g); }
    };
    document.addEventListener('keydown', keys);
  };
  root._cleanup = () => { if (keys) document.removeEventListener('keydown', keys); };
  next();
}
export function renderReview() {
  const body = h('div', { class: 'deck-body' });
  shell(h('section', { class: 'band deck' },
    h('div', { class: 'page-head' }, backLink('#/drills', 'Drills'), h('h1', {}, 'Review')),
    h('p', { class: 'lede' }, 'Cards that are due, then up to 20 new ones. Grade honestly: Missed brings a card back in a minute, Easy pushes it furthest out.'), body));
  flashSession(body, sessionCards(null), { again: () => renderReview() });
}

// ================================================================ fill the table
const typedCol = (T, c) => T.rows.every((r) => !r[c] || r[c] === '—' || (r[c].length <= 14 && /\d/.test(r[c]) && !/`/.test(r[c])));
function tableDrill(d, T, captioned) {
  const wrap = h('div', { class: 'tdrill' });
  const asks = asksOf(T);
  let order = T.rows.map((_, i) => i);
  const build = () => {
    const inputs = [];
    const tbl = h('table', { class: 'grid' },
      captioned ? h('caption', {}, T.name) : null,
      h('thead', {}, h('tr', {}, T.cols.map((c) => h('th', {}, c)))),
      h('tbody', {}, order.map((ri) => h('tr', {}, T.rows[ri].map((v, ci) => {
        if (!asks.includes(ci) || v === '—') return h('td', { class: ci === 0 ? 'rowh' : '', html: md(v) });
        const label = `${T.rows[ri][0]}: ${T.cols[ci]}`;
        let inp;
        if (typedCol(T, ci)) inp = h('input', { type: 'text', class: 'cell-in', 'aria-label': label, autocomplete: 'off', spellcheck: 'false' });
        else {
          const vals = [...new Set(T.rows.map((r) => r[ci]).filter((x) => x && x !== '—'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          inp = h('select', { class: 'cell-sel', 'aria-label': label }, h('option', { value: '' }, 'Choose…'), vals.map((x) => h('option', { value: x }, plain(x))));
        }
        inp._card = BYID[cellId(d, T, ri, ci)];
        inp._want = v;
        inputs.push(inp);
        return h('td', {}, inp, h('span', { class: 'cell-fb' }));
      })))));
    const score = h('span', { class: 'score' });
    let graded = false;
    const checkBtn = h('button', { type: 'button', class: 'btn', onclick: () => {
      let ok = 0;
      for (const inp of inputs) {
        const c = inp._card;
        const good = inp.tagName === 'SELECT' ? inp.value === inp._want : !!(c && answerOk(c, inp.value));
        if (good) ok++;
        const td = inp.parentElement;
        td.classList.toggle('ok', good); td.classList.toggle('bad', !good);
        td.querySelector('.cell-fb').textContent = good ? '' : plain(inp._want);
        if (!graded && c && inp.value.trim()) grade(c.id, good ? 'good' : 'again');
      }
      graded = true;
      score.textContent = `${ok} of ${inputs.length} correct`;
    } }, 'Check answers');
    inputs.forEach((inp, k) => inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); (inputs[k + 1] || checkBtn).focus(); } }));
    wrap.replaceChildren(h('div', { class: 'scroll' }, tbl), h('div', { class: 'row' }, checkBtn, h('button', { type: 'button', class: 'btn ghost', onclick: () => { order = shuffle(order); build(); } }, 'Shuffle and retry'), score));
  };
  build();
  return wrap;
}
// ================================================================ ordering
function orderDrill(d, o) {
  const wrap = h('div', { class: 'odrill' });
  const build = () => {
    const pool = shuffle(o.items.map((t, i) => ({ t, i })));
    let pos = 0, miss = 0;
    const placed = h('ol', { class: 'placed' });
    const msg = h('p', { class: 'muted' }, 'Tap the items in order, first to last.');
    const chips = h('div', { class: 'pool' }, pool.map((x) => {
      const b = h('button', { type: 'button', class: 'chip-btn big', html: md(x.t), onclick: () => {
        if (x.i === pos) {
          b.disabled = true; b.classList.add('used');
          placed.append(h('li', { html: md(x.t) }));
          pos++;
          if (pos === o.items.length) { msg.textContent = miss ? `Done, with ${miss} wrong ${miss === 1 ? 'tap' : 'taps'}.` : 'Perfect order.'; grade(orderId(d, o), miss ? 'again' : 'good'); }
        } else { miss++; b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); }
      } });
      return b;
    }));
    wrap.replaceChildren(h('h3', { class: 'drill-name' }, o.name), msg, chips, placed, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: build }, 'Start over')));
  };
  build();
  return wrap;
}
// ================================================================ cheat sheet
function reference(d) {
  const parts = [];
  const part = (title, ...kids) => parts.push(h('div', { class: 'ref-part' }, title ? h('h3', {}, title) : null, ...kids));
  for (const T of d.tables || []) part(T.name, h('div', { class: 'scroll' }, h('table', { class: 'grid ref' }, h('thead', {}, h('tr', {}, T.cols.map((c) => h('th', {}, c)))), h('tbody', {}, T.rows.map((r) => h('tr', {}, r.map((v, i) => h('td', { class: i === 0 ? 'rowh' : '', html: md(v) }))))))));
  for (const o of d.orders || []) part(o.name, h('ol', { class: 'placed ref' }, o.items.map((t) => h('li', { html: md(t) }))));
  if (d.cards?.length) part(parts.length ? 'Questions' : null, h('table', { class: 'grid ref qa' }, h('thead', {}, h('tr', {}, h('th', {}, 'Question'), h('th', {}, 'Answer'))), h('tbody', {}, d.cards.map((c) => h('tr', {}, h('td', { html: md(c.q) }), h('td', { html: md(c.a) }))))));
  return h('div', { class: 'refs' }, parts);
}
// ================================================================ speed round
export function renderSpeed() {
  let doms = DOMS.slice();
  const pick = h('div', { class: 'chips' });
  const drawPick = () => pick.replaceChildren(...DOMS.map((d) => h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(doms.includes(d)), onclick: () => { doms = doms.includes(d) ? doms.filter((x) => x !== d) : [...doms, d]; if (!doms.length) doms = [d]; drawPick(); } }, DOMAINS[d])));
  drawPick();
  const stage = h('div', { class: 'speed' });
  const best = store.get('speedBest', 0);
  stage.replaceChildren(h('p', {}, 'Sixty seconds, four choices per question. A right answer scores a point; a wrong one costs nothing but time.'), pick,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => run() }, 'Start the round'), best ? h('span', { class: 'muted' }, `Best so far: ${best}`) : null));
  shell(h('section', { class: 'band deck' }, h('div', { class: 'page-head' }, backLink('#/drills', 'Drills'), h('h1', {}, 'Speed round')), stage));
  function run() {
    const pool = CARDS.filter((c) => doms.includes(c.domain) && c.a.length <= 80 && (c.kind === 't' || c.kind === 'c'));
    let score = 0, asked = 0;
    const misses = [];
    const end = Date.now() + 60000;
    const clock = h('span', { class: 'clock' }, '60 s');
    const scoreEl = h('span', { class: 'score' });
    const qa = h('div', { class: 'card-box flash' });
    stage.replaceChildren(h('div', { class: 'speed-bar' }, clock, scoreEl), qa);
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      clock.textContent = `${left} s`;
      clock.classList.toggle('low', left <= 10);
      if (!stage.isConnected) clearInterval(timer);
      if (left <= 0) { clearInterval(timer); finish(); }
    }, 200);
    const ask = () => {
      if (Date.now() >= end || !stage.isConnected) return;
      const c = pool[Math.floor(Math.random() * pool.length)];
      const alike = (x) => (c.kind === 't' ? x.kind === 't' && x.tab === c.tab && x.col === c.col : x.kind === 'c');
      const others = [];
      const add = (list) => { for (const x of shuffle(list)) { if (others.length >= 3) break; if (x.a !== c.a && !others.includes(x.a)) others.push(x.a); } };
      add(pool.filter((x) => x.deck === c.deck && alike(x)));
      if (others.length < 3) add(pool.filter((x) => x.deck === c.deck && x.kind === c.kind));
      if (others.length < 3) add(pool.filter((x) => x.domain === c.domain && x.kind === c.kind));
      const opts = shuffle([c.a, ...others]);
      scoreEl.textContent = `${score} right`;
      qa.replaceChildren(h('p', { class: 'card-q', html: md(c.q) }), h('div', { class: 'opts' }, opts.map((o) => h('button', { type: 'button', class: 'opt', 'data-right': o === c.a ? '1' : null, html: md(o), onclick: (e) => {
        asked++;
        const ok = o === c.a;
        if (ok) score++; else misses.push(c);
        e.currentTarget.classList.add(ok ? 'right' : 'wrong');
        if (!ok) qa.querySelector('.opt[data-right]').classList.add('right');
        for (const b of qa.querySelectorAll('.opt')) b.disabled = true;
        setTimeout(ask, ok ? 250 : 900);
      } }))));
    };
    const finish = () => {
      const prev = store.get('speedBest', 0);
      if (score > prev) store.set('speedBest', score);
      stage.replaceChildren(h('div', { class: 'card-box empty' }, h('h3', {}, `${score} right out of ${asked}`),
        h('p', {}, score > prev ? 'A new best.' : `Best: ${Math.max(prev, score)}.`),
        misses.length ? h('div', {}, h('h4', {}, 'Missed'), h('ul', { class: 'misses' }, misses.map((c) => h('li', {}, h('span', { html: md(c.q) }), ' ', h('strong', { html: md(c.a) }))))) : null,
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => run() }, 'Go again'), h('a', { class: 'btn ghost', href: '#/drills' }, 'All decks'))));
    };
    ask();
  }
}

// ================================================================ practice exams
export { BANK };
const QBY = Object.fromEntries(BANK.map((q) => [q.id, q]));
const LBY = Object.fromEntries(EXAM_LABS.map((l) => [l.id, l]));
const LIVE = 'exam-live';
const SIM_Q = EXAM.simQ, SIM_LABS = 2;
const MODE = { practice: 'Quick practice', domain: 'Domain quiz', topic: 'Topic quiz', sim: 'Exam simulation', retry: 'Missed questions' };
const fmtDur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);
let running = null;
export function leaveExam() { if (running) running.stop(); running = null; }
const exams = () => store.get('exams', { q: {}, list: [] });
function weighted(n, pool) {
  const by = {};
  for (const q of pool) (by[q.d] = by[q.d] || []).push(q);
  const want = {};
  let sum = 0;
  for (const d of Object.keys(by)) { want[d] = Math.min(by[d].length, Math.round((n * WEIGHTS[d]) / 100)); sum += want[d]; }
  const ds = Object.keys(by).sort((a, b) => WEIGHTS[b] - WEIGHTS[a]);
  for (let guard = 0; sum < n && guard < 500; guard++) { const d = ds[guard % ds.length]; if (want[d] < by[d].length) { want[d]++; sum++; } }
  const out = [];
  for (const d of ds) out.push(...shuffle(by[d]).slice(0, want[d]));
  return shuffle(out).slice(0, n);
}
function prep(q) {
  const x = { id: q.id };
  if (q.type === 'single' || q.type === 'multi') x.perm = shuffle(q.options.map((_, i) => i));
  if (q.type === 'order') { let p; do { p = shuffle(q.items.map((_, i) => i)); } while (q.items.length > 1 && p.every((v, i) => v === i)); x.perm = p; }
  if (q.type === 'match') x.perm = shuffle(q.right.map((_, i) => i));
  return x;
}
function isRight(q, a) {
  if (a == null) return false;
  if (q.type === 'single') return a === q.answer;
  if (q.type === 'multi') return Array.isArray(a) && a.length === q.answer.length && q.answer.every((v) => a.includes(v));
  if (q.type === 'order') return Array.isArray(a) && a.length === q.items.length && a.every((v, i) => v === i);
  if (q.type === 'match') return Array.isArray(a) && q.left.every((_, i) => a[i] === i);
  return false;
}
const answered = (q, a) => a != null && (q.type === 'single' || (Array.isArray(a) && (q.type !== 'match' ? a.length > 0 : a.every((v) => v != null))));
function withLabs(qs) {
  const labs = shuffle(EXAM_LABS).slice(0, SIM_LABS);
  const part = qs.length / labs.length;
  const items = qs.slice();
  for (let k = labs.length - 1; k >= 0; k--) items.splice(Math.floor(part * k + Math.random() * part), 0, { lab: labs[k].id });
  return items;
}
const newSet = (mode, qs, mins, extra) => ({ v: 1, mode, t0: Date.now(), mins: mins || 0, qs: qs.map((q) => (q.lab ? q : prep(q))), ans: {}, flag: {}, fb: {}, labState: {}, i: 0, done: false, ...(extra || {}) });
function startSet(...a) {
  const st = newSet(...a);
  store.set(LIVE, st);
  runExam(st);
}
const topicQs = (obj) => BANK.filter((q) => q.obj === obj);
const topicSet = (obj) => ['topic', shuffle(topicQs(obj)).slice(0, 15), 0, { obj }];
// for links from a study chapter: the exam page opens whatever set is live
export const topicCount = (obj) => topicQs(obj).length;
export function startTopic(obj) { if (!liveSet()) store.set(LIVE, newSet(...topicSet(obj))); }
export function liveSet() { const st = store.get(LIVE, null); return st && st.v === 1 && !st.done && st.qs.every((x) => x.lab ? LBY[x.lab] : QBY[x.id]) ? st : null; }

export function renderExam() {
  const live = liveSet();
  if (live) { runExam(live); return; }
  const E = exams();
  const missed = Object.entries(E.q || {}).filter(([id, s]) => QBY[id] && s.last === false).map(([id]) => id);
  const card = (title, text, btn, fn, extra) => h('div', { class: 'mode' }, h('h3', {}, title), h('p', {}, text), extra || null, h('button', { type: 'button', class: 'btn', onclick: fn }, btn));
  let dom = 1;
  const domSel = h('select', { 'aria-label': 'Domain', onchange: (e) => { dom = +e.target.value; } }, DOMS.map((d) => h('option', { value: d }, `${d}.0 ${DOMAINS[d]} (${BANK.filter((q) => q.d === d).length})`)));
  const withQs = OBJECTIVES.filter((o) => topicQs(o.id).length);
  let topic = withQs[0].id;
  const topicSel = h('select', { 'aria-label': 'Exam topic', onchange: (e) => { topic = e.target.value; } }, withQs.map((o) => h('option', { value: o.id }, `${o.id} ${o.t.length > 58 ? o.t.slice(0, 56) + '…' : o.t} (${topicQs(o.id).length})`)));
  const hist = (E.list || []).slice().reverse();
  const pct = (e) => Math.round((100 * e.ok) / e.n);
  const histEl = hist.length ? h('section', {}, h('h2', {}, 'Your results'),
    h('div', { class: 'scroll' }, h('table', { class: 'grid hist' },
      h('thead', {}, h('tr', {}, ['Date', 'Type', 'Score', 'Items', 'Time'].map((t) => h('th', {}, t)))),
      h('tbody', {}, hist.slice(0, 15).map((e) => h('tr', {},
        h('td', {}, new Date(e.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })),
        h('td', {}, MODE[e.mode] || e.mode),
        h('td', { class: 'num' }, h('span', { class: 'meter small' + (pct(e) >= 85 ? ' good' : '') }, h('i', { style: { width: pct(e) + '%' } })), ` ${pct(e)}%`),
        h('td', { class: 'num' }, `${e.ok}/${e.n}`),
        h('td', { class: 'num' }, fmtDur(e.secs)))))))) : null;
  const cards = [
    card('Quick practice', '20 questions across every domain, weighted like the exam. You see the answer and the reasoning after each one.', 'Start 20 questions', () => startSet('practice', weighted(20, BANK))),
    card('Domain quiz', 'Up to 15 questions from one domain, with feedback after each.', 'Start the quiz', () => startSet('domain', shuffle(BANK.filter((q) => q.d === dom)).slice(0, 15)), h('label', { class: 'fld' }, h('span', {}, 'Domain'), domSel)),
    card('Topic quiz', 'Every question on one exam topic, with feedback after each. Good after a lab or a deck on the same topic.', 'Start the quiz', () => startSet(...topicSet(topic)), h('label', { class: 'fld' }, h('span', {}, 'Exam topic'), topicSel)),
    card('Exam simulation', `${SIM_Q} questions and ${SIM_LABS} trouble-ticket labs in ${EXAM.minutes} minutes, scored at the end. Flag questions and come back to them before you submit.`, 'Start the simulation', () => startSet('sim', withLabs(weighted(SIM_Q, BANK)), EXAM.minutes)),
    missed.length ? card('Retry missed questions', `${missed.length} question${missed.length === 1 ? '' : 's'} you got wrong the last time you saw ${missed.length === 1 ? 'it' : 'them'}.`, 'Retry them', () => startSet('retry', shuffle(missed.map((id) => QBY[id])).slice(0, 30))) : null,
  ];
  const maxW = Math.max(...Object.values(WEIGHTS));
  const bp = h('div', { class: 'blueprint', 'aria-label': 'Exam weighting by domain' }, DOMS.map((d) => h('div', { class: 'bp' },
    h('span', {}, `${d}.0 ${DOMAINS[d]}`), h('span', {}, h('i', { style: { width: (WEIGHTS[d] / maxW) * 100 + '%' } })), h('span', { class: 'num' }, WEIGHTS[d] + '%'))));
  const last = (E.list || []).slice(-1)[0];
  const types = { single: 0, multi: 0, order: 0, match: 0 }; BANK.forEach((q) => types[q.type]++);
  const hero = h('section', { class: 'field' }, h('div', { class: 'band hero' }, h('div', { class: 'hero-text' }, h('h1', {}, 'Practice exams'),
    h('p', { class: 'lede' }, `${BANK.length} original questions written against the ${EXAM.code} ${EXAM.name} ${EXAM.ver} blueprint: single and multiple answer, ordering and matching, many with show-command exhibits, plus ${EXAM_LABS.length} trouble-ticket labs for the simulation. Every set follows the exam's weighting by domain.`),
    last ? h('div', { class: 'figs' }, h('div', { class: 'fig-n' }, h('b', {}, `${pct(last)}%`), h('span', {}, `on your last ${(MODE[last.mode] || 'set').toLowerCase()}`))) : null),
    h('div', { class: 'bp-box weights' }, h('h2', {}, 'How the exam is weighted'), bp)));
  shell(hero, h('div', { class: 'band' }, h('div', { class: 'modes' }, cards), histEl));
}

function runExam(st) {
  const sim = st.mode === 'sim';
  st.labState = st.labState || {};
  const save = () => store.set(LIVE, st);
  const qOf = (i) => QBY[st.qs[i].id];
  const isDone = (i) => (st.qs[i].lab ? !!st.labState[i] : answered(qOf(i), st.ans[i]));
  const labNumber = (i) => st.qs.slice(0, i + 1).filter((x) => x.lab).length;
  const nLabs = st.qs.filter((x) => x.lab).length;
  let timer = null, labView = null;
  const clock = h('span', { class: 'clock' });
  const tick = () => {
    if (st.done) { clearInterval(timer); return; }
    if (!sim) { clock.textContent = fmtDur(Math.floor((Date.now() - st.t0) / 1000)); return; }
    const left = Math.max(0, st.t0 + st.mins * 60000 - Date.now());
    clock.textContent = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')} left`;
    clock.classList.toggle('low', left < 5 * 60000);
    if (left <= 0) finish();
  };
  const nav = h('div', { class: 'qnav', 'aria-label': 'Questions' });
  const stage = h('div', { class: 'qstage' });
  const confirmEl = h('div', { class: 'confirm', hidden: true });
  const countEl = h('span', { class: 'count' });
  const navBox = sim ? h('details', { class: 'navbox', open: true }, h('summary', {}, 'All questions'), nav) : null;
  const section = h('section', { class: 'band exam-run' },
    h('div', { class: 'exam-bar' }, h('strong', {}, MODE[st.mode] + (st.obj ? ` ${st.obj}` : '')), countEl, clock, h('button', { type: 'button', class: 'btn ghost small', onclick: () => askQuit() }, 'Quit')), confirmEl, stage, navBox);
  view.replaceChildren(section);
  leaveExam();
  running = { stop: () => { clearInterval(timer); closeLab(); } };
  timer = setInterval(tick, 500);
  tick();
  function closeLab() {
    if (!labView) return;
    labView.destroy();
    labView = null;
    view.classList.remove('wide');
    document.body.classList.remove('app');
    section.classList.remove('on-lab');
  }
  function drawCount() {
    const i = st.i;
    countEl.textContent = st.qs[i].lab ? `Lab ${labNumber(i)} of ${nLabs}, item ${i + 1} of ${st.qs.length}` : `Question ${i + 1} of ${st.qs.length}`;
    if (sim) countEl.append(h('span', { class: 'answered' }, `${st.qs.filter((x, k) => isDone(k)).length} answered`));
  }
  function drawNav() {
    if (!sim) return;
    nav.replaceChildren(...st.qs.map((x, i) => h('button', { type: 'button', class: 'qn' + (x.lab ? ' lab' : '') + (i === st.i ? ' cur' : '') + (isDone(i) ? ' ans' : '') + (st.flag[i] ? ' flag' : ''), 'aria-label': `${x.lab ? 'Lab' : 'Question'} ${i + 1}`, onclick: () => go(i) }, x.lab ? 'Lab' : String(i + 1))));
  }
  function go(i) { st.i = Math.max(0, Math.min(st.qs.length - 1, i)); save(); draw(); window.scrollTo(0, 0); }
  function simButtons(i) {
    return [h('button', { type: 'button', class: 'btn ghost', disabled: i === 0 ? true : null, onclick: () => go(i - 1) }, 'Previous'),
      h('button', { type: 'button', class: 'btn ghost', 'aria-pressed': String(!!st.flag[i]), onclick: () => { st.flag[i] = !st.flag[i]; save(); draw(); } }, st.flag[i] ? 'Flagged' : 'Flag for review'),
      i < st.qs.length - 1 ? h('button', { type: 'button', class: 'btn', onclick: () => go(i + 1) }, 'Next') : null,
      h('button', { type: 'button', class: 'btn' + (i < st.qs.length - 1 ? ' ghost' : ''), onclick: () => review() }, 'Review and submit')].filter(Boolean);
  }
  function draw() {
    const i = st.i, x = st.qs[i];
    drawCount(); drawNav();
    if (x.lab) { drawLab(i); return; }
    closeLab();
    if (navBox) navBox.hidden = false;
    const q = qOf(i);
    if (q.type === 'order' && st.ans[i] == null) st.ans[i] = x.perm.slice(); // the order on screen is an answer too
    const fb = !sim && st.fb[i];
    const setA = (a) => { st.ans[i] = a; save(); if (sim) { drawNav(); drawCount(); } };
    const body = h('div', { class: 'q' }, h('p', { class: 'q-d' }, `${q.d}.0 ${DOMAINS[q.d]} · ${q.obj}`));
    if (q.exhibit) body.append(h('p', { class: 'q-ex' }, 'Exhibit'), h('pre', { class: 'exhibit', 'aria-label': 'Exhibit' }, q.exhibit));
    body.append(h('p', { class: 'q-text', html: md(q.q) }));
    body.append(answerUi(q, x, st.ans[i], setA, fb));
    if (fb) {
      const ok = isRight(q, st.ans[i]);
      body.append(h('div', { class: 'q-fb ' + (ok ? 'ok' : 'bad') }, h('strong', {}, ok ? 'Correct' : 'Not quite'), h('p', { html: md(q.why || '') }), topicLine(q)));
    }
    const note = h('p', { class: 'q-note', 'aria-live': 'polite' });
    const btns = h('div', { class: 'row q-btns' });
    if (sim) btns.append(...simButtons(i));
    else if (!fb) btns.append(h('button', { type: 'button', class: 'btn', onclick: () => { if (!answered(q, st.ans[i])) { note.textContent = 'Choose an answer first.'; return; } st.fb[i] = true; save(); draw(); stage.querySelector('.q-btns').scrollIntoView({ block: 'nearest' }); } }, 'Submit answer'));
    else btns.append(i < st.qs.length - 1 ? h('button', { type: 'button', class: 'btn', onclick: () => go(i + 1) }, 'Next question') : h('button', { type: 'button', class: 'btn', onclick: () => finish() }, 'See results'));
    body.append(btns, note);
    stage.replaceChildren(body);
  }
  function drawLab(i) {
    closeLab();
    const lab = LBY[st.qs[i].lab];
    const box = h('div', { class: 'exam-lab' });
    if (navBox) navBox.hidden = true;
    stage.replaceChildren(h('div', { class: 'lab-bar' },
      h('div', {}, h('h2', {}, lab.title), h('p', {}, `About ${lab.mins} minutes. Meet every requirement. Nothing is marked until you submit, and your work is saved as you go.`)),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => labView && labView.reset() }, 'Reset lab'), simButtons(i))), box);
    view.classList.add('wide');
    document.body.classList.add('app');
    section.classList.add('on-lab');
    labView = new LabView(lab, { host: box, exam: { state: st.labState[i] || null, save: (state) => { st.labState[i] = state; save(); drawNav(); drawCount(); } } });
  }
  function review() {
    closeLab();
    if (navBox) navBox.hidden = false;
    const open = st.qs.map((y, k) => (!isDone(k) ? k : -1)).filter((k) => k >= 0);
    const flagged = st.qs.map((y, k) => (st.flag[k] ? k : -1)).filter((k) => k >= 0);
    const list = (ks) => h('div', { class: 'qnav' }, ks.map((k) => h('button', { type: 'button', class: 'qn' + (st.qs[k].lab ? ' lab' : ''), onclick: () => go(k) }, st.qs[k].lab ? 'Lab' : String(k + 1))));
    stage.replaceChildren(h('div', { class: 'q' }, h('h3', {}, 'Ready to submit?'),
      h('p', {}, open.length ? `${open.length} item${open.length === 1 ? ' is' : 's are'} unanswered or not started and will be marked wrong.` : 'Every question has an answer and every lab has been worked on.'), open.length ? list(open) : null,
      flagged.length ? h('p', {}, `Flagged for review: ${flagged.length}`) : null, flagged.length ? list(flagged) : null,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => finish() }, 'Submit the exam'), h('button', { type: 'button', class: 'btn ghost', onclick: () => draw() }, 'Back to the questions'))));
  }
  function askQuit() {
    confirmEl.replaceChildren(h('p', {}, sim ? 'Quit this simulation? Your answers so far will not be scored.' : 'Quit this set? Questions you already submitted still count toward "Retry missed".'),
      h('button', { type: 'button', class: 'btn danger', onclick: () => { st.done = true; leaveExam(); recordSeen(st, false); store.del(LIVE); renderExam(); } }, 'Quit'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { confirmEl.hidden = true; } }, 'Keep going'));
    confirmEl.hidden = false;
  }
  function finish() {
    if (st.done) return;
    leaveExam();
    st.done = true;
    const res = recordSeen(st, true);
    store.del(LIVE);
    results(st, res);
  }
  draw();
  window.scrollTo(0, 0);
}
// Scores a set: per-question history (for Retry missed), lab tasks, totals by domain and topic, and the results list.
function recordSeen(st, scored) {
  const E = exams();
  E.q = E.q || {};
  const now = Date.now(), dom = {}, tops = {};
  let ok = 0, n = 0;
  const count = (d, obj, right) => {
    n++; if (right) ok++;
    dom[d] = dom[d] || [0, 0]; dom[d][1]++; if (right) dom[d][0]++;
    if (obj) { tops[obj] = tops[obj] || [0, 0]; tops[obj][1]++; if (right) tops[obj][0]++; }
  };
  st.labMarks = {};
  st.qs.forEach((x, i) => {
    if (x.lab) {
      const lab = LBY[x.lab];
      if (!scored || !lab) return;
      const done = (st.labState[i] && st.labState[i].done) || [];
      st.labMarks[i] = lab.tasks.map((_, k) => !!done[k]);
      for (const right of st.labMarks[i]) count(lab.domain, lab.obj[0], right);
      return;
    }
    const q = QBY[x.id];
    const seen = st.mode === 'sim' ? scored : !!st.fb[i];
    if (!seen) return;
    const r = isRight(q, st.ans[i]);
    const s = E.q[q.id] || { n: 0, ok: 0 };
    s.n++; if (r) s.ok++; s.last = r; s.at = now;
    E.q[q.id] = s;
    count(q.d, q.obj, r);
  });
  const res = { t: now, mode: st.mode, n, ok, secs: Math.round((now - st.t0) / 1000), dom, tops };
  if (scored && res.n) E.list = [...(E.list || []), res].slice(-40);
  store.set('exams', E);
  return res;
}
// ---------------------------------------------------------------- answering widgets
function answerUi(q, x, a, set, locked) {
  const name = 'q' + q.id.replace(/\W/g, '');
  if (q.type === 'single' || q.type === 'multi') {
    const multi = q.type === 'multi';
    const cur = multi ? (Array.isArray(a) ? a : []) : a;
    return h('div', { class: 'choices', role: multi ? 'group' : 'radiogroup' },
      multi ? h('p', { class: 'muted' }, `Choose ${q.answer.length}.`) : null,
      x.perm.map((oi) => {
        const on = multi ? cur.includes(oi) : cur === oi;
        const cls = ['choice'];
        if (locked) { const right = multi ? q.answer.includes(oi) : q.answer === oi; if (right) cls.push('right'); else if (on) cls.push('wrong'); }
        const inp = h('input', { type: multi ? 'checkbox' : 'radio', name, checked: on ? true : null, disabled: locked ? true : null, onchange: (e) => {
          if (multi) { let v = (Array.isArray(a) ? a : []).filter((k) => k !== oi); if (e.target.checked) v = [...v, oi]; a = v; set(v); } else { a = oi; set(oi); }
        } });
        return h('label', { class: cls.join(' ') }, inp, h('span', { html: md(q.options[oi]) }));
      }));
  }
  if (q.type === 'order') {
    const cur = Array.isArray(a) && a.length === q.items.length ? a.slice() : x.perm.slice();
    const box = h('ol', { class: 'orderq' });
    const draw = () => box.replaceChildren(...cur.map((it, k) => h('li', { class: locked ? (it === k ? 'right' : 'wrong') : '' }, h('span', { class: 'otext', html: md(q.items[it]) }),
      locked ? null : h('span', { class: 'obtns' },
        h('button', { type: 'button', class: 'ordb', 'aria-label': 'Move up', disabled: k === 0 ? true : null, onclick: () => { [cur[k - 1], cur[k]] = [cur[k], cur[k - 1]]; set(cur.slice()); draw(); } }, '↑'),
        h('button', { type: 'button', class: 'ordb', 'aria-label': 'Move down', disabled: k === cur.length - 1 ? true : null, onclick: () => { [cur[k + 1], cur[k]] = [cur[k], cur[k + 1]]; set(cur.slice()); draw(); } }, '↓')))));
    draw();
    return h('div', {}, h('p', { class: 'muted' }, 'Use the arrows to put the items in order, first at the top.'), box,
      locked && !isRight(q, cur) ? h('p', { class: 'muted', html: 'Correct order: ' + q.items.map(md).join(' → ') }) : null);
  }
  const cur = Array.isArray(a) ? a.slice() : q.left.map(() => null);
  return h('div', { class: 'matchq' }, q.left.map((l, i) => {
    const sel = h('select', { 'aria-label': plain(l), disabled: locked ? true : null, onchange: (e) => { cur[i] = e.target.value === '' ? null : +e.target.value; set(cur.slice()); } },
      h('option', { value: '' }, 'Choose…'), x.perm.map((ri) => h('option', { value: ri, selected: cur[i] === ri ? true : null }, plain(q.right[ri]))));
    const cls = locked ? (cur[i] === i ? ' right' : ' wrong') : '';
    return h('div', { class: 'mrow' + cls }, h('span', { class: 'ml', html: md(l) }), sel, locked && cur[i] !== i ? h('span', { class: 'mfix' }, plain(q.right[i])) : null);
  }));
}
// ---------------------------------------------------------------- results
function topicLine(q) {
  const o = q.obj && OBJ[q.obj];
  if (!o) return null;
  const d = deckForObj(o.id);
  return h('p', { class: 'q-topic' }, `Exam topic ${o.id} ${o.t}`, d ? [' · ', h('a', { href: '#/deck/' + d.id }, `Drill: ${d.title}`)] : null, ' · ', h('a', { href: '#/study/' + o.id }, 'Read the chapter'));
}
function weakTopics(res) {
  const rows = Object.entries(res.tops || {}).filter(([, [o, n]]) => o < n).sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).slice(0, 6);
  if (!rows.length) return null;
  return h('section', { class: 'weak-topics' }, h('h2', {}, 'Topics to study next'),
    h('ul', {}, rows.map(([id, [o, n]]) => { const d = deckForObj(id); return h('li', {}, h(d ? 'a' : 'span', d ? { href: '#/deck/' + d.id } : {}, h('b', {}, id), ` ${OBJ[id] ? OBJ[id].t : ''}`), h('span', { class: 'num' }, `${o} of ${n} right`)); })));
}
function labReview(lab, marks, i) {
  const got = marks.filter(Boolean).length;
  const steps = lab.tasks.flatMap((t) => t.sol).filter((l) => !/#(show|ping|traceroute)/.test(l));
  return h('details', { class: 'rq ' + (got === marks.length ? 'ok' : 'bad') },
    h('summary', {}, h('span', { class: 'mk' }, `${got} of ${marks.length}`), h('span', {}, `${i + 1}. Lab: ${lab.title}`)),
    h('ol', { class: 'lab-marks' }, lab.tasks.map((t, k) => h('li', { class: marks[k] ? 'right' : 'wrong' }, h('strong', {}, marks[k] ? 'Met' : 'Missed'), ' ', h('span', { html: t.t }), t.why ? h('span', { class: 'muted', html: ' ' + t.why }) : null))),
    h('h3', {}, 'One way to fix it'), h('pre', { class: 'code' }, steps.join('\n')));
}
function results(st, res) {
  const pct = res.n ? Math.round((100 * res.ok) / res.n) : 0;
  const marks = (i) => (st.labMarks && st.labMarks[i]) || [];
  const right = (x, i) => (x.lab ? marks(i).every(Boolean) : isRight(QBY[x.id], st.ans[i]));
  const labTasks = st.qs.flatMap((x, i) => (x.lab ? marks(i) : []));
  let filter = 'wrong';
  const list = h('div', { class: 'rev' });
  const draw = () => {
    const items = st.qs.map((x, i) => ({ x, i })).filter(({ x, i }) => filter === 'all' || (filter === 'wrong' ? !right(x, i) : st.flag[i]));
    list.replaceChildren(...(items.length ? items.map(({ x, i }) => {
      if (x.lab) return LBY[x.lab] ? labReview(LBY[x.lab], marks(i), i) : null;
      const q = QBY[x.id], ok = isRight(q, st.ans[i]);
      return h('details', { class: 'rq ' + (ok ? 'ok' : 'bad') }, h('summary', {}, h('span', { class: 'mk' }, ok ? 'Right' : 'Wrong'), h('span', { html: md(`${i + 1}. ${q.q}`) })),
        q.exhibit ? h('pre', { class: 'exhibit' }, q.exhibit) : null, answerUi(q, x, st.ans[i], () => {}, true), h('p', { class: 'why', html: md(q.why || '') }), topicLine(q));
    }).filter(Boolean) : [h('p', { class: 'muted' }, filter === 'wrong' ? 'No wrong answers. Excellent.' : 'Nothing here.')]));
  };
  const seg = h('div', { class: 'seg', role: 'tablist' }, [['wrong', 'Wrong answers'], ['flag', 'Flagged'], ['all', 'All items']].map(([k, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === filter), onclick: (e) => { filter = k; for (const b of seg.children) b.setAttribute('aria-selected', 'false'); e.currentTarget.setAttribute('aria-selected', 'true'); draw(); } }, t)));
  const back = backLink('#/exam', 'Practice exams');
  back.addEventListener('click', (e) => { e.preventDefault(); if (location.hash !== '#/exam') location.hash = '#/exam'; else renderExam(); });
  shell(h('section', { class: 'band' },
    h('div', { class: 'page-head' }, back),
    h('div', { class: 'result-head' }, h('div', { class: 'score-big' + (pct >= 85 ? ' good' : '') }, `${pct}%`),
      h('div', {}, h('h1', {}, `${res.ok} of ${res.n} correct`), h('p', { class: 'muted' }, `${MODE[st.mode]}, ${fmtDur(res.secs)}` + (labTasks.length ? `. Labs: ${labTasks.filter(Boolean).length} of ${labTasks.length} requirements met.` : '')),
        h('p', {}, pct >= 85 ? 'Strong result. Keep the score above 85% across a few full simulations before you book the exam.' : 'Review the misses below, then drill the weakest domain.'))),
    h('div', { class: 'dom-bars' }, Object.keys(res.dom).sort().map((d) => { const [o, n] = res.dom[d]; const p = Math.round((100 * o) / n); return h('div', { class: 'dbar' }, h('span', { class: 'dl' }, `${d}.0 ${DOMAINS[d]}`), h('span', { class: 'meter' + (p >= 85 ? ' good' : p < 60 ? ' weak' : '') }, h('i', { style: { width: p + '%' } })), h('span', { class: 'num' }, `${o}/${n}`)); })),
    weakTopics(res),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => { if (location.hash !== '#/exam') location.hash = '#/exam'; else renderExam(); } }, 'Practice exams home')),
    h('h2', {}, 'Review'), seg, list));
  draw();
}
