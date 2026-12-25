// node build.mjs [enarsi] [--nocsp]  ->  dist/PontisNetworks-Advanced-<EDITION>.html, one self-contained file per
// edition (fonts embedded, no network access needed). --nocsp also writes a copy without the CSP meta tag, for hosts
// that set their own policy.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { createHash } from 'crypto';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const EDITIONS = { enarsi: { name: 'ENARSI', fill: '#4b2391' } };
const want = process.argv.slice(2).filter((a) => EDITIONS[a]);
const fontFile = (pkg, w) => require.resolve(`@fontsource/${pkg}/files/${pkg}-latin-${w}-normal.woff2`);
const FONTS = [['IBM Plex Sans', 400, 'ibm-plex-sans'], ['IBM Plex Sans', 500, 'ibm-plex-sans'], ['IBM Plex Sans', 600, 'ibm-plex-sans'], ['IBM Plex Sans Condensed', 600, 'ibm-plex-sans-condensed'], ['IBM Plex Mono', 400, 'ibm-plex-mono'], ['IBM Plex Mono', 600, 'ibm-plex-mono']];
const faces = FONTS.map(([fam, w, pkg]) => `@font-face{font-family:'${fam}';font-style:normal;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(fontFile(pkg, w)).toString('base64')}) format('woff2')}`).join('\n');
const lic = readFileSync(require.resolve('@fontsource/ibm-plex-sans/LICENSE'), 'utf8');
const ofl = lic.slice(lic.indexOf('-'.repeat(59))).trim();
mkdirSync('dist', { recursive: true });

for (const ed of want.length ? want : Object.keys(EDITIONS)) {
  const E = EDITIONS[ed];
  const { EXAM } = await import(`./src/editions/${ed}/blueprint.js`);
  const js = (await build({ entryPoints: ['src/engine/ui.js'], bundle: true, format: 'iife', minify: true, target: 'es2020', write: false, legalComments: 'none', logLevel: 'error', loader: { '.md': 'text' }, alias: { '@edition': `./src/editions/${ed}/index.js`, '@study': `./src/editions/${ed}/study.js` } })).outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = (await build({ stdin: { contents: `@import "./src/engine/app.css";\n@import "./src/editions/${ed}/theme.css";`, resolveDir: '.', loader: 'css' }, bundle: true, minify: true, write: false, logLevel: 'error' })).outputFiles[0].text;
  const notice = [`Pontis Networks: Advanced (${E.name} edition) by Muhammad Khan. Code: MIT. Study content: CC BY-SA 4.0.`,
    'An independent study tool. Not affiliated with, sponsored by or endorsed by Cisco. Contains no Cisco software.', '',
    'The fonts embedded in this file are the work of IBM, used unchanged under the SIL Open Font Licence 1.1:',
    '  IBM Plex Sans: Copyright 2019 IBM Corp. All rights reserved.', '  IBM Plex Sans Condensed: Copyright 2019 IBM Corp. All rights reserved.', '  IBM Plex Mono: Copyright 2017 IBM Corp. All rights reserved.',
    'Font source: https://github.com/IBM/plex', '', ofl].join('\n');
  if (notice.includes('--' + '>') || /<!--/.test(js)) throw new Error('comment terminator inside the file');
  const script = `\n${js}\n`;
  const hash = createHash('sha256').update(script).digest('base64');
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  const fill = { '{{EXAM}}': E.name, '{{CODE}}': EXAM.code, '{{VER}}': EXAM.ver, '{{FILL}}': E.fill };
  const html = readFileSync('web/index.html', 'utf8')
    .replace(/\{\{[A-Z]+\}\}/g, (m) => fill[m])
    .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`)
    .replace('<link rel="stylesheet" href="app.css">', () => `<style>\n${faces}\n${css}</style>`)
    .replace('<script src="app.js"></script>', () => `<script>${script}</script>`)
    .replace('<!DOCTYPE html>', `<!DOCTYPE html>\n<!--\n${notice}\n-->`);
  const out = `dist/PontisNetworks-Advanced-${E.name}.html`;
  writeFileSync(out, html);
  if (process.argv.includes('--nocsp')) writeFileSync(out.replace('.html', '-nocsp.html'), html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, ''));
  console.log(`${out} ${Math.round(html.length / 1024)} KB`);
}
