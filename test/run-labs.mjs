// Plays every lab's worked solution, task by task, and checks that each task is done after its own steps.
import { Net } from '../src/engine/net.js';
import { makeL } from '../src/engine/checks.js';
import { EDITIONS } from './ed.mjs';
const only = process.argv[2];
let fails = 0;
export function runSol(net, line, log) {
  const m = /^(\S+?)(\([^)]*\))?([#>])\s?(.*)$/.exec(line);
  if (!m) { console.log('BAD SOL LINE', line); return []; }
  const [, dev, mode, ch, cmd] = m;
  const s = net.session(dev);
  const host = net.devs[dev].kind !== 'router';
  if (!host) {
    if (mode && !s.isConfig()) { if (s.mode === 'user') s.run('enable'); s.run('configure terminal'); }
    if (!mode && ch === '#' && s.isConfig()) s.run('end');
    if (!mode && s.mode === 'user') s.run('enable');
  }
  const out = s.run(cmd);
  const bad = out.filter((l) => typeof l === 'string' && /% (Invalid|Incomplete|Ambiguous|Unknown)|Bad mask|overlaps|not configured|Specify remote-as/.test(l));
  if (bad.length) console.log(`  !! ${line}\n     ${out.filter((l) => typeof l === 'string').join('\n     ')}`);
  if (log) console.log(out.map((l) => (typeof l === 'string' ? l : (l.marks || ''))).join('\n'));
  return out;
}
if (process.argv[1].endsWith("run-labs.mjs")) for (const ed of EDITIONS) { const { LABS } = await import(`../src/editions/${ed}/index.js`); console.log(`== ${ed}`); for (const lab of LABS) {
  if (only && lab.id !== only) continue;
  const net = new Net(lab);
  const warns = [];
  const ow = console.warn; console.warn = (m) => warns.push(m);
  net.boot(lab.init);
  console.warn = ow;
  if (warns.length) console.log('BOOT WARNINGS', lab.id, warns);
  const L = makeL(net);
  const st = { done: [] };
  lab.tasks.forEach((t, i) => { try { if (t.ok(L, st)) console.log(`  pre-done ${lab.id} #${i + 1}`); } catch (e) { console.log('  check error pre', lab.id, i + 1, e.message); } });
  for (const [i, t] of lab.tasks.entries()) {
    for (const line of t.sol) runSol(net, line);
    lab.tasks.forEach((tt, j) => { try { if (!st.done[j] && tt.ok(L, st)) st.done[j] = true; } catch (e) { console.log('  check error', lab.id, j + 1, e.message); } });
    if (!st.done[i]) { fails++; console.log(`FAIL ${lab.id} #${i + 1}: ${t.t.replace(/<[^>]+>/g, '')}`); }
  }
  console.log(`${lab.id}: ${st.done.filter(Boolean).length}/${lab.tasks.length}`);
} }
if (process.argv[1].endsWith("run-labs.mjs")) console.log(fails ? `${fails} failures` : "ALL PASS");
