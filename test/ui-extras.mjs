// Walkthroughs, "What's wrong here?", the troubleshooting guides, ticket practice and the timed challenge in the browser.
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { PAGE, edition } from './ed.mjs';
const E = await edition();
if (!E.WALKS) { console.log('no extras in this edition'); process.exit(0); }
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
await p.goto(PAGE + '#/labs');
const practice = E.EXAM_LABS.length + E.CHALLENGES.length;
ok(await p.locator('.lab-card').count() === E.LABS.length + practice + E.WALKS.length, 'the Labs page lists labs, tickets, the challenge and walkthroughs');
for (const w of E.WALKS) {
  await p.goto(PAGE + '#/walk/' + w.id);
  for (const [i, s] of w.steps.entries()) {
    if (await p.locator('.walk-step h2').innerText() !== s.title) ok(false, `${w.id} step ${i + 1} shows ${s.title}`);
    const next = p.locator('.walk-step .row .btn:not(.ghost)');
    if (s.ask) { if (!(await next.isDisabled())) ok(false, `${w.id} step ${i + 1} waits for an answer`); await p.click(`.opts button:has-text("${s.ask.options[0].slice(0, 30).replace(/`.*/, '')}")`); if (!(await p.locator('.q-fb.ok').count())) ok(false, `${w.id} step ${i + 1} accepts the right answer`); }
    await next.click();
  }
  await p.waitForSelector('.lab-card');
  ok(p.url().endsWith('#/labs') && await p.locator(`a[href="#/walk/${w.id}"] .meter.done`).count() === 1, `${w.id} runs to the end and is marked finished`);
}
await p.goto(PAGE + '#/faults');
await p.click('button:has-text("New ones")');
for (let i = 0; i < E.FAULTS.length; i++) {
  const scene = await p.locator('.faults h2').innerText(), f = E.FAULTS.find((x) => x.scene === scene), pick = i === 0 ? 1 : 0;
  if (!f) { ok(false, 'unknown situation ' + scene); break; }
  await p.locator('.opts button').nth((await p.locator('.opts button').allInnerTexts()).indexOf(f.options[pick])).click();
  if (await p.locator('.exhibit mark').count() < 1) ok(false, f.id + ' marks its evidence');
  await p.locator('.faults .row .btn').click();
}
ok(await p.locator('.done-box h3').innerText() === `${E.FAULTS.length - 1} of ${E.FAULTS.length} right`, 'every fault drill can be answered and is scored');
await p.click('button:has-text("Back to the start")');
ok(await p.locator('button:has-text("Retry the ones you missed (1)")').count() === 1, 'a missed one is offered again');
for (const f of E.FLOWS) { await p.goto(PAGE + '#/guide/' + f.id); if (await p.locator('.flow > li').count() !== f.steps.length) ok(false, 'guide ' + f.id); }
await p.goto(PAGE + '#/guide/commands'); await p.fill('.deck-find', 'virtual'); ok(await p.locator('tbody tr:visible').count() === 1, 'the command sheet filters');
await p.goto(PAGE + '#/lab/final'); await p.click('button:has-text("Start the 40-minute clock")'); await p.waitForTimeout(2400);
ok(/^39:5\d left$/.test(await p.locator('.prog .clock').innerText()), 'the challenge clock runs');
await p.goto(PAGE + '#/labs'); await p.goto(PAGE + '#/lab/final'); ok(/left$/.test(await p.locator('.prog .clock').innerText()), 'and keeps running when you come back');
await p.click('button:has-text("Reset lab")'); await p.click('.confirm .btn:not(.ghost)'); ok(await p.locator('.prog .clock').innerText() === 'Clock not started', 'a reset stops it');
await p.setViewportSize({ width: 390, height: 844 });
const wide = [];
for (const u of ['#/labs', ...E.WALKS.map((w) => '#/walk/' + w.id), '#/faults', ...E.FLOWS.map((f) => '#/guide/' + f.id), '#/guide/commands', '#/lab/final']) { await p.goto(PAGE + u); await p.waitForTimeout(40); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wide.push(u); }
ok(!wide.length, 'no sideways scrolling at phone width ' + wide.join());
ok(!errs.length, 'no page errors ' + errs.join(' | '));
await b.close();
