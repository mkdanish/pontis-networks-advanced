// Solve each trouble ticket at the consoles inside a simulation and check it scores full marks.
import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { PAGE, edition } from './ed.mjs';
const { EXAM_LABS, EXAM } = await edition();
const b = await chromium.launch();
const errs = [];
for (const lab of EXAM_LABS) {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(PAGE + '#/labs');
  // a simulation whose first lab is this ticket
  await p.evaluate(([id, K]) => { const m = JSON.parse(localStorage.getItem(K) || '{}'); m['exam-live'] = { v: 1, mode: 'sim', t0: Date.now(), mins: 90, qs: [{ lab: id }], ans: {}, flag: {}, fb: {}, labState: {}, i: 0, done: false }; localStorage.setItem(K, JSON.stringify(m)); }, [lab.id, EXAM.store]);
  await p.goto(PAGE + '#/exam'); await p.reload(); await p.waitForTimeout(500);
  let cur = null;
  const host = (d) => lab.devices.find((x) => x.name === d).kind !== 'router';
  for (const line of lab.tasks.flatMap((t) => t.sol)) {
    const [, dev, mode, , cmd] = /^(\S+?)(\([^)]*\))?([#>])\s?(.*)$/.exec(line);
    if (dev !== cur) { await p.click(`.dev-tabs button:has-text("${dev}")`); cur = dev; if (!host(dev)) { await p.fill('.term-in', ''); await p.press('.term-in', 'Enter'); await p.fill('.term-in', 'end'); await p.press('.term-in', 'Enter'); await p.fill('.term-in', 'enable'); await p.press('.term-in', 'Enter'); } }
    if (host(dev)) { /* a PC has no modes */ } else if (mode) { const prompt = await p.locator('.term-prompt, .prompt').last().innerText().catch(() => ''); if (!/config/.test(prompt)) { await p.fill('.term-in', 'configure terminal'); await p.press('.term-in', 'Enter'); } }
    else { await p.fill('.term-in', 'end'); await p.press('.term-in', 'Enter'); }
    await p.fill('.term-in', cmd); await p.press('.term-in', 'Enter'); await p.waitForFunction(() => !document.querySelector('.term-in').readOnly || !document.querySelector('.term-more').hidden, null, { timeout: 15000 }); await p.waitForTimeout(60);
    for (let i = 0; i < 20 && await p.$eval('.term-more', (e) => !e.hidden); i++) await p.press('.term-in', 'q');
  }
  await p.waitForTimeout(600);
  await p.click('button:has-text("Review and submit")'); await p.click('button:has-text("Submit the exam")'); await p.waitForTimeout(300);
  const t = await p.locator('.result-head').innerText();
  console.log(lab.id, t.includes(`${lab.tasks.length} of ${lab.tasks.length} requirements met`) ? 'ok' : (process.exitCode = 1, 'FAIL ' + t.replace(/\n/g, ' ')));
  await p.close();
}
console.log(errs.join('\n') || 'no page errors');
await b.close();
