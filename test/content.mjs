// Content checks for every edition: unique card and question ids, answers in range, objectives that exist.
import { EDITIONS, edition } from './ed.mjs';
import { readFileSync } from 'fs';
import { allCards } from '../src/engine/decks.js';
import { parseDomain, rich } from '../src/engine/studydoc.js';
let bad = 0;
const fail = (m) => { bad++; console.log('  !! ' + m); };
for (const ed of EDITIONS) {
  const E = await edition(ed);
  const cards = allCards(E.DECKS);
  if (new Set(cards.map((c) => c.id)).size !== cards.length) fail(`${ed}: duplicate card ids`);
  if (new Set(E.BANK.map((q) => q.id)).size !== E.BANK.length) fail(`${ed}: duplicate question ids`);
  if (new Set(E.DECKS.map((d) => d.id)).size !== E.DECKS.length) fail(`${ed}: duplicate deck ids`);
  for (const q of E.BANK) {
    if (!E.OBJ[q.obj]) fail(`${ed}: unknown objective ${q.obj}: ${q.q}`);
    if (q.type === 'single' && !(q.answer >= 0 && q.answer < q.options.length)) fail(`${ed}: answer out of range: ${q.q}`);
    if (q.type === 'multi' && !q.answer.every((a) => a >= 0 && a < q.options.length)) fail(`${ed}: answer out of range: ${q.q}`);
    if (q.type === 'match' && q.left.length !== q.right.length) fail(`${ed}: match lengths differ: ${q.q}`);
  }
  for (const d of E.DECKS) for (const o of d.obj || []) if (!E.OBJ[o]) fail(`${ed}: deck ${d.id} has unknown objective ${o}`);
  for (const lab of E.LABS) for (const t of lab.tasks) if (!t.sol.length || typeof t.ok !== 'function') fail(`${ed}: ${lab.id} has a task without a solution or check`);
  for (const lab of [...E.EXAM_LABS, ...(E.CHALLENGES || [])]) { const n = lab.tasks.filter((t) => t.hint).length; if (n && n !== lab.tasks.length) fail(`${ed}: ${lab.id} has hints on only some requirements`); for (const o of lab.obj) if (!E.OBJ[o]) fail(`${ed}: ${lab.id} has unknown objective ${o}`); }
  for (const w of E.WALKS || []) {
    const names = w.nodes.map((n) => n[0]);
    if (!E.OBJ[w.bp]) fail(`${ed}: walkthrough ${w.id} has unknown objective`);
    for (const s of w.steps) { if ([].concat(s.at).some((n) => !names.includes(n))) fail(`${ed}: ${w.id}, "${s.title}" is at an unknown device`); if (s.ask && (s.ask.answer !== 0 || new Set(s.ask.options).size !== s.ask.options.length)) fail(`${ed}: ${w.id}, "${s.title}" has a bad question`); }
  }
  if (new Set((E.FAULTS || []).map((f) => f.id)).size !== (E.FAULTS || []).length) fail(`${ed}: duplicate fault ids`);
  for (const f of E.FAULTS || []) { if (!E.OBJ[f.obj]) fail(`${ed}: fault ${f.id} has unknown objective`); if (new Set(f.options).size !== 4) fail(`${ed}: fault ${f.id} needs four different options`); for (const m of f.marks) if (!f.out.includes(m)) fail(`${ed}: fault ${f.id} marks text that is not in its output: ${m}`); }
  for (const f of E.FLOWS || []) for (const o of f.obj) if (!E.OBJ[o]) fail(`${ed}: guide ${f.id} has unknown objective`);
  // Study Along: one chapter per exam topic, in order, each with sections, a self-check and sources
  const chapters = Object.keys(E.DOMAINS).flatMap((d) => parseDomain(readFileSync(new URL(`../src/editions/${ed}/study/${d}.md`, import.meta.url), 'utf8')).chapters);
  if (chapters.map((c) => c.id).join() !== E.OBJECTIVES.map((o) => o.id).join()) fail(`${ed}: chapters do not match the exam topics`);
  for (const c of chapters) {
    const n = (k) => c.blocks.filter((b) => b.k === k).length;
    if (n('h') < 3 || !n('qa') || n('links') !== 1) fail(`${ed}: chapter ${c.id} needs sections, a self-check and one source list`);
    for (const b of c.blocks) {
      if (b.k === 'table' && b.rows.some((r) => r.length !== b.head.length)) fail(`${ed}: chapter ${c.id} has an uneven table: ${b.head.join(' | ')}`);
      const left = [b.t, b.q, b.a, ...(b.it || []), ...(b.rows || []).flat()].filter(Boolean).map((t) => rich(t).replace(/<code>.*?<\/code>/g, ''));
      if (b.k !== 'code' && left.some((t) => /\*\*|`/.test(t))) fail(`${ed}: chapter ${c.id} has unmatched markup: ${left.find((t) => /\*\*|`/.test(t)).slice(0, 80)}`);
    }
  }
  console.log(`${ed}: ${chapters.length} chapters, about ${chapters.reduce((t, c) => t + c.mins, 0)} minutes of reading`);
  console.log(`${ed}: ${E.LABS.length} labs, ${E.LABS.reduce((s, l) => s + l.tasks.length, 0)} tasks, ${E.DECKS.length} decks, ${cards.length} cards, ${E.BANK.length} questions, ${E.EXAM_LABS.length} tickets`);
}
console.log(bad ? `${bad} problems` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
