// Reads the study chapters (src/editions/*/study/N.md, one file per exam domain) into plain data.
// Only the Markdown those files use: # domain, ## objective chapters, ### sections, paragraphs, lists, tables,
// ``` code, > callouts, and **Q:** / **A:** pairs. Text is escaped before any markup is added.
import { esc } from './util.js';

// a bold or italic run may contain code, so the code parts are set aside while the markup is matched
export function rich(s) {
  const kept = [];
  const t = String(s).replace(/`([^`]+)`/g, (m, c) => { kept.push(c); return `\u0001${kept.length - 1}\u0001`; });
  return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^\s*][^*]*?)\*(?=[\s.,;:)!?<]|$)/g, '$1<i>$2</i>').replace(/\u0001(\d+)\u0001/g, (m, i) => `<code>${esc(kept[+i])}</code>`);
}
const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

function blocks(lines) {
  const out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('```')) { let j = i + 1; while (j < lines.length && !lines[j].startsWith('```')) j++; if (j === lines.length) throw new Error('code block never closed: ' + lines[i + 1]); out.push({ k: 'code', t: lines.slice(i + 1, j).join('\n') }); i = j + 1; continue; }
    if (l.startsWith('### ')) { out.push({ k: 'h', t: l.slice(4) }); i++; continue; }
    if (l.startsWith('|')) { const rows = []; while (i < lines.length && lines[i].startsWith('|')) rows.push(cells(lines[i++])); out.push({ k: 'table', head: rows[0], rows: rows.slice(2) }); continue; }
    if (l.startsWith('> ')) { const m = /^> \*\*(.+?)\*\* (.*)$/.exec(l); out.push({ k: 'note', head: m ? m[1] : '', t: m ? m[2] : l.slice(2) }); i++; continue; }
    if (l.startsWith('**Q:** ')) { if (!(lines[i + 1] || '').startsWith('**A:** ')) throw new Error('question without an answer: ' + l); out.push({ k: 'qa', q: l.slice(7), a: lines[i + 1].slice(7) }); i += 2; continue; }
    if (/^- \[/.test(l)) { const links = []; while (/^- \[/.test(lines[i] || '')) { const m = /^- \[(.+)\]\((https:\/\/[^\s]+)\)$/.exec(lines[i]); if (!m) throw new Error('bad source link: ' + lines[i]); links.push([m[1], m[2]]); i++; } out.push({ k: 'links', links }); continue; }
    if (/^- /.test(l)) { const it = []; while (/^- /.test(lines[i] || '')) it.push(lines[i++].slice(2)); out.push({ k: 'ul', it }); continue; }
    if (/^\d+\. /.test(l)) { const it = []; while (/^\d+\. /.test(lines[i] || '')) it.push(lines[i++].replace(/^\d+\. /, '')); out.push({ k: 'ol', it }); continue; }
    out.push({ k: 'p', t: l }); i++;
  }
  return out;
}
// one domain file -> { intro: [text], chapters: [{ id, title, blocks, mins, text }] }
export function parseDomain(src) {
  const [head, ...parts] = src.replace(/\r/g, '').split(/^## (?=\d)/m);
  const intro = head.split('\n').filter((l) => l.trim() && !l.startsWith('# '));
  const chapters = parts.map((p) => {
    const [first, ...rest] = p.split('\n');
    const m = /^(\d+\.\d+) (.+)$/.exec(first);
    const text = rest.join('\n');
    return { id: m[1], title: m[2], blocks: blocks(rest), mins: Math.max(3, Math.round(text.split(/\s+/).length / 160)), text: `${m[1]} ${m[2]} ${text}`.toLowerCase() };
  });
  return { intro, chapters };
}
