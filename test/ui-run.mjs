// Runs every browser test against every edition (needs Playwright with Chromium; run `npm run build` first).
import { spawnSync } from 'child_process';
import { EDITIONS } from './ed.mjs';
let failed = 0;
for (const ed of EDITIONS) for (const t of ['ui-all', 'ui-kit', 'ui-study', 'ui-ticket', 'ui-extras']) {
  console.log(`== ${ed} ${t}`);
  const r = spawnSync(process.execPath, [`test/${t}.mjs`], { stdio: 'inherit', env: { ...process.env, EDITION: ed } });
  if (r.status) failed++;
}
process.exitCode = failed ? 1 : 0;
