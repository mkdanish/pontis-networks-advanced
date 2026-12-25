// Drills and exams in the browser: deck list, flashcards with grades, table and order drills, speed round,
import { PAGE, edition } from './ed.mjs';
import { mkdirSync } from 'fs';
mkdirSync('shots', { recursive: true });
const E = await edition(); const OSPF = E.DECKS.find((d) => /ospf$/.test(d.id)).id;
// a quick practice set with feedback, and a simulation with a trouble ticket solved at the consoles.
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errs = [];
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.type() + ': ' + m.text()); });
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
await p.goto(PAGE + '#/drills');
await p.waitForTimeout(300);
ok(await p.locator('.rack .unit').count() === E.DECKS.length, 'deck list shows every deck');
await p.screenshot({ path: 'shots/drills.png' });
await p.fill('.deck-find', 'ospf'); await p.waitForTimeout(100);
ok(await p.locator('.rack li:not([hidden])').count() >= 1 && await p.locator('.rack li:not([hidden])').count() < 5, 'filter narrows the decks');
await p.fill('.deck-find', '');
await p.goto(PAGE + '#/deck/' + OSPF);
await p.waitForTimeout(200);
ok(p.url().endsWith('/deck/' + OSPF), 'opened OSPF deck');
await p.click('.card-box button:has-text("Show answer")');
await p.screenshot({ path: 'shots/card.png' });
ok(await p.locator('.grade').count() === 4, 'four grade buttons');
await p.keyboard.press('3'); await p.waitForTimeout(100);
await p.click('.card-box button:has-text("Show answer")'); await p.keyboard.press('1'); await p.waitForTimeout(100);
console.log('     figs:', (await p.locator('.figs.dark').innerText()).replace(/\n/g,' '));
await p.click('.seg button:has-text("Fill the tables")');
const sels = p.locator('.tdrill').first().locator('select');
ok(await sels.count() > 0, 'table drill has dropdowns');
await p.locator('.tdrill').first().locator('button:has-text("Check answers")').click();
ok(/0 of \d+ correct/.test(await p.locator('.tdrill .score').first().innerText()), 'table check scores');
await p.click('.seg button:has-text("Put in order")');
const items = await p.$$eval('.odrill >> nth=0', () => 0).catch(() => 0);
const first = p.locator('.odrill').first();
const want = ['Down', 'Init', '2-Way', 'ExStart', 'Exchange', 'Loading', 'Full'];
for (const w of want) await first.locator(`.pool button:text-is("${w}")`).click();
ok(/Perfect order/.test(await first.innerText()), 'order drill accepts the right order');
await p.click('.seg button:has-text("Cheat sheet")');
ok(await p.locator('.refs table').count() >= 3, 'cheat sheet tables');
await p.screenshot({ path: 'shots/cheat.png', fullPage: false });
await p.goto(PAGE + '#/speed'); await p.waitForTimeout(200);
await p.click('text=Start the round'); await p.waitForTimeout(200);
await p.locator('.opt').first().click(); await p.waitForTimeout(1000);
ok(/right/.test(await p.locator('.speed-bar').innerText()), 'speed round runs');
await p.screenshot({ path: 'shots/speed.png' });
// exam
await p.goto(PAGE + '#/exam'); await p.waitForTimeout(200);
await p.screenshot({ path: 'shots/exam-home.png' });
await p.click('text=Start 20 questions'); await p.waitForTimeout(200);
for (let i = 0; i < 20; i++) {
  const q = p.locator('.q');
  if (await q.locator('.choice').count()) { const multi = await q.locator('input[type=checkbox]').count(); await q.locator('.choice').first().click(); if (multi) await q.locator('.choice').nth(1).click(); }
  else if (await q.locator('.matchq select').count()) { const s = q.locator('.matchq select'); for (let k = 0; k < await s.count(); k++) await s.nth(k).selectOption({ index: 1 }); }
  await p.click('button:has-text("Submit answer")');
  if (i === 0) await p.screenshot({ path: 'shots/exam-fb.png' });
  ok(await p.locator('.q-fb').count() === 1, 'feedback shown ' + (i + 1));
  await p.click(i < 19 ? 'button:has-text("Next question")' : 'button:has-text("See results")');
}
ok(await p.locator('.score-big').count() === 1, 'results page');
await p.screenshot({ path: 'shots/exam-results.png' });
// simulation with a ticket
await p.goto(PAGE + '#/drills'); await p.waitForTimeout(100);
await p.goto(PAGE + '#/exam'); await p.waitForTimeout(200);
await p.click('text=Start the simulation'); await p.waitForTimeout(200);
ok(await p.locator('.qn').count() === E.EXAM.simQ + 2, 'simulation has all its questions and 2 labs');
if (!(await p.locator('.exam-lab').count())) await p.locator('.qn.lab').first().click(); // a lab can also come first
await p.waitForTimeout(600);
await p.screenshot({ path: 'shots/exam-lab.png' });
ok(await p.locator('.exam-lab .term-in').count() === 1, 'lab console inside the exam');
const title = await p.locator('.lab-bar h2').innerText();
console.log('     ticket:', title);
// reload keeps the set
await p.reload(); await p.waitForTimeout(400);
ok(await p.locator('.exam-bar').count() === 1, 'live set resumes after reload');
await p.click('button:has-text("Review and submit")'); await p.click('button:has-text("Submit the exam")'); await p.waitForTimeout(200);
ok(/Labs: \d+ of \d+ requirements met/.test(await p.locator('.result-head').innerText()), 'lab requirements scored');
await p.goto(PAGE + '#/drills'); await p.goto(PAGE + '#/exam'); await p.waitForTimeout(200);
ok(await p.locator('.hist tbody tr').count() === 2, 'history lists both sets');
console.log(errs.join('\n') || 'no console errors');
await b.close();
