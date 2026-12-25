// Study Along: the reading side of the app. A list of chapters, one per exam topic, and the chapter page with its
// contents list, self-check questions, sources, and links to the labs, decks and questions on the same topic.
import * as ED from '@edition';
import STUDY from '@study';
import { h, store, backLink } from './dom.js';
import { parseDomain, rich } from './studydoc.js';
import { guideLinks, WALKS } from './extras.js';
import { shell, statusLight, startTopic, topicCount, liveSet } from './kit.js';

const { DOMAINS, WEIGHTS, OBJ, EXAM, LABS, DECKS } = ED;
const TICKETS = [...ED.EXAM_LABS.filter((l) => l.tasks[0].hint), ...(ED.CHALLENGES || [])];
const DOCS = STUDY.map(parseDomain);
const ALL = DOCS.flatMap((d) => d.chapters);
const readMap = () => store.get('study', {});
const setRead = (id, on) => { const m = { ...readMap() }; if (on) m[id] = Date.now(); else delete m[id]; store.set('study', m); };
const forTopic = (bp, id) => String(bp).split(' · ').some((x) => x === id || x.startsWith(id + '.'));

export function renderStudy() {
  const read = readMap(), n = ALL.filter((c) => read[c.id]).length;
  const left = ALL.filter((c) => !read[c.id]), mins = left.reduce((t, c) => t + c.mins, 0);
  const next = left[0];
  const find = h('input', { type: 'search', class: 'deck-find', placeholder: 'Search the chapters', 'aria-label': 'Search the chapters' });
  const hero = h('section', { class: 'field' }, h('div', { class: 'band hero' },
    h('div', { class: 'hero-text' }, h('h1', {}, 'Study Along'),
      h('p', { class: 'lede' }, `A chapter for every ${EXAM.code} ${EXAM.name} ${EXAM.ver} exam topic, grouped by domain. Read one, answer its questions, then practise the same topic in a lab, a deck or a quiz.`),
      h('div', { class: 'figs' },
        h('div', { class: 'fig-n' }, h('b', {}, String(n)), h('span', {}, `of ${ALL.length} chapters read`)),
        h('div', { class: 'fig-n' }, h('b', {}, mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`), h('span', {}, 'of reading left')))),
    h('div', { class: 'actions' }, h('a', { class: 'action', href: '#/study/' + (next || ALL[0]).id },
      h('strong', {}, next ? `${n ? 'Next' : 'Start here'}: ${next.id} ${next.title}` : 'Every chapter read'),
      h('span', {}, next ? `About ${next.mins} minutes.` : 'Come back to any chapter before the exam.'), h('span', { class: 'btn on-field' }, next ? 'Read it' : 'Start again')))));
  const groups = DOCS.map((d) => {
    const dom = +d.chapters[0].id.split('.')[0];
    const items = d.chapters.map((c) => {
      const li = h('li', {}, h('a', { class: 'unit study-row', href: '#/study/' + c.id }, statusLight(read[c.id] ? 'done' : 'new'),
        h('span', { class: 'u-main' }, h('strong', {}, `${c.id} ${c.title}`), h('span', { class: 'u-sum' }, OBJ[c.id].t)),
        h('span', { class: 'u-time' }, `${c.mins} min`), h('span', { class: 'u-state' }, read[c.id] ? 'Read' : 'Not read')));
      li.words = c.text;
      return li;
    });
    return h('section', { class: 'rack-group' }, h('h2', {}, `${dom}.0 ${DOMAINS[dom]} `, h('span', { class: 'weight' }, `${WEIGHTS[dom]}% of the exam`)),
      d.intro.map((p) => h('p', { class: 'study-intro', html: rich(p) })), h('ol', { class: 'rack' }, items));
  });
  const none = h('p', { class: 'muted', hidden: true }, 'No chapter contains all of those words.');
  find.addEventListener('input', () => {
    const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const g of groups) {
      let k = 0;
      for (const li of g.querySelectorAll('li')) { const ok = words.every((w) => li.words.includes(w)); li.hidden = !ok; if (ok) k++; }
      g.hidden = !k; shown += k;
      for (const p of g.querySelectorAll('.study-intro')) p.hidden = words.length > 0;
    }
    none.hidden = shown > 0;
  });
  shell(hero, h('div', { class: 'band' }, h('div', { class: 'deck-tools' }, find), none,
    guideLinks().length ? h('section', { class: 'guides' }, h('h2', {}, 'Troubleshooting guides'), h('div', { class: 'guide-list' }, guideLinks().map(([u, t, n]) => h('a', { href: u }, h('strong', {}, t), h('span', {}, n))))) : null, groups,
    h('p', { class: 'muted' }, `The chapters are written in our own words from public documentation, which each one lists. Check them against Cisco's current ${EXAM.name} exam topics before you book, because topics change.`)));
}

const draw = {
  p: (b) => h('p', { html: rich(b.t) }),
  code: (b) => h('pre', { class: 'exhibit', tabindex: 0 }, b.t),
  ul: (b) => h('ul', {}, b.it.map((t) => h('li', { html: rich(t) }))),
  ol: (b) => h('ol', {}, b.it.map((t) => h('li', { html: rich(t) }))),
  note: (b) => h('p', { class: 'note' }, b.head ? h('strong', {}, b.head + ' ') : null, h('span', { html: rich(b.t) })),
  table: (b) => h('div', { class: 'scroll', tabindex: 0 }, h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, b.head.map((c) => h('th', { html: rich(c) })))), h('tbody', {}, b.rows.map((r) => h('tr', {}, r.map((c) => h('td', { html: rich(c) }))))))),
  qa: (b) => h('details', { class: 'self' }, h('summary', { html: rich(b.q) }), h('p', { html: rich(b.a) })),
  links: (b) => h('ul', { class: 'src' }, b.links.map(([t, u]) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, t)))),
};

export function renderChapter(id) {
  const at = ALL.findIndex((c) => c.id === id), c = ALL[at];
  if (!c) { location.replace('#/study'); return; }
  const dom = +id.split('.')[0], toc = [];
  const body = c.blocks.map((b) => {
    if (b.k !== 'h') return draw[b.k](b);
    const el = h('h2', { tabindex: -1, html: rich(b.t) });
    toc.push(h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => { el.scrollIntoView({ block: 'start' }); el.focus({ preventScroll: true }); } }, el.textContent)));
    return el;
  });
  const labs = LABS.filter((l) => forTopic(l.bp, id)), tickets = TICKETS.filter((l) => forTopic(l.bp, id)), walks = WALKS.filter((w) => w.bp === id), decks = DECKS.filter((d) => (d.obj || []).includes(id)), qs = topicCount(id);
  const go = (href, kind, title) => h('li', {}, h('a', { href }, h('span', { class: 'kind' }, kind), title));
  const practise = labs.length || walks.length || decks.length || qs ? h('section', { class: 'practise' }, h('h2', {}, 'Practise this topic'), h('ul', {},
    walks.map((w) => go('#/walk/' + w.id, 'Walk', w.title)), labs.map((l) => go('#/lab/' + l.id, 'Lab', l.title)), tickets.map((l) => go('#/lab/' + l.id, 'Ticket', l.title.replace(/^Ticket: (.)/, (m, c) => c.toUpperCase()))), decks.map((d) => go('#/deck/' + d.id, 'Deck', d.title)),
    qs ? h('li', {}, h('a', { href: '#/exam', onclick: () => startTopic(id) }, h('span', { class: 'kind' }, 'Quiz'), liveSet() ? 'Finish the exam set you have open' : `${Math.min(15, qs)} question${qs === 1 ? '' : 's'} on ${id}`)) : null)) : null;
  const mark = h('button', { type: 'button', class: 'btn' });
  const paint = () => { const on = !!readMap()[id]; mark.textContent = on ? 'Read. Mark as unread' : 'Mark as read'; mark.setAttribute('aria-pressed', String(on)); };
  mark.onclick = () => { setRead(id, !readMap()[id]); paint(); };
  paint();
  const step = (x, cls, label) => (x ? h('a', { class: cls, href: '#/study/' + x.id }, h('span', {}, label), h('strong', {}, `${x.id} ${x.title}`)) : h('span', {}));
  shell(h('div', { class: 'band chapter' },
    h('header', {}, backLink('#/study', 'Study Along'), h('p', { class: 'kicker' }, `${dom}.0 ${DOMAINS[dom]} · about ${c.mins} minutes`), h('h1', {}, `${c.id} ${c.title}`), h('p', { class: 'lede' }, `Exam topic: ${OBJ[id].t}.`)),
    h('nav', { class: 'toc', 'aria-label': 'In this chapter' }, h('h2', {}, 'In this chapter'), h('ol', {}, toc)),
    h('article', { class: 'doc' }, body, practise, h('div', { class: 'doc-end' }, mark), h('nav', { class: 'steps', 'aria-label': 'Chapters' }, step(ALL[at - 1], 'prev', 'Previous'), step(ALL[at + 1], 'next', 'Next')))));
}
