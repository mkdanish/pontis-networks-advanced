import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { PAGE, edition } from './ed.mjs';
const E = await edition();
// labs, and the tickets and challenges that can be practised outside the exam
const LABS = [...E.LABS, ...E.EXAM_LABS.filter((l) => l.tasks[0].hint), ...(E.CHALLENGES || [])];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1500, height: 900 } });
const errs = [];
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await p.goto(PAGE);
await p.evaluate(() => localStorage.clear());
let total = 0, ok = 0;
for (const lab of LABS) {
  await p.goto(PAGE + '#/lab/' + lab.id);
  await p.waitForSelector('.term-in');
  const sel = async (dev) => { await p.click(`.dev-tabs button:has-text("${dev}")`); await p.waitForTimeout(30); };
  const type = async (cmd) => { await p.fill('.term-in', cmd); await p.press('.term-in', 'Enter'); await p.waitForFunction(() => !document.querySelector('.term-in').readOnly || !document.querySelector('.term-more').hidden, null, { timeout: 15000 }); };
  const prompt = async () => p.$eval('.term-prompt', (e) => e.textContent);
  for (const t of lab.tasks) for (const line of t.sol) {
    const m = /^(\S+?)(\([^)]*\))?([#>])\s?(.*)$/.exec(line);
    const [, dev, mode, ch, cmd] = m;
    await sel(dev);
    const host = lab.devices.find((d) => d.name === dev).kind !== 'router';
    if (!host) {
      let pr = await prompt();
      if (pr.endsWith('>')) { await type('enable'); pr = await prompt(); }
      if (mode && !pr.includes('(')) await type('configure terminal');
      if (!mode && ch === '#' && pr.includes('(')) await type('end');
    }
    await type(cmd);
    // dismiss paging
    for (let i = 0; i < 20 && await p.$eval('.term-more', (e) => !e.hidden); i++) await p.press('.term-in', 'q');
  }
  await p.waitForTimeout(700);
  const done = await p.$$eval('.task.ok', (x) => x.length);
  total += lab.tasks.length; ok += done;
  console.log(`${lab.id}: ${done}/${lab.tasks.length}`);
  await p.screenshot({ path: `shots/done-${lab.id}.png` });
}
console.log(`UI total ${ok}/${total}`);
if (ok !== total || errs.length) process.exitCode = 1;
// persistence: reload the last lab and check progress kept
await p.reload(); await p.waitForSelector('.term-in'); await p.waitForTimeout(300);
console.log('after reload:', await p.$eval('.prog > span:nth-of-type(2)', (e) => e.textContent));
console.log(errs.join('\n') || 'no console errors');
await b.close();
