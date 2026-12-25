// Exam trouble tickets: not done at the start, done after the solution.
import { Net } from '../src/engine/net.js';
import { makeL } from '../src/engine/checks.js';
import { EDITIONS } from './ed.mjs';
import { runSol } from './run-labs.mjs';
let fails = 0;
for (const ed of EDITIONS) { const E = await import(`../src/editions/${ed}/index.js`); for (const lab of [...E.EXAM_LABS, ...(E.CHALLENGES || [])]) {
  const net = new Net(lab);
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(m);
  net.boot(lab.init); console.warn = ow;
  if (warns.length) console.log('BOOT WARNINGS', lab.id, warns);
  const L = makeL(net);
  lab.tasks.forEach((t, i) => { if (t.ok(L, {})) { fails++; console.log(`  PRE-DONE ${lab.id} #${i + 1}`); } });
  for (const t of lab.tasks) for (const line of t.sol) runSol(net, line);
  lab.tasks.forEach((t, i) => { if (!t.ok(L, {})) { fails++; console.log(`FAIL ${lab.id} #${i + 1}`); } });
  console.log(lab.id, 'done');
} }
console.log(fails ? fails + ' failures' : 'ALL PASS');
