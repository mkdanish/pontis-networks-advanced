// Shared page helpers: element builder, tiny markdown, shuffle and the browser store.
import { EXAM } from '@edition';
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
// `code`, **bold** and line breaks; everything else is shown as text
export function md(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ESC[c])
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');
}
export function shuffle(a) { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; }
export const store = (() => {
  const K = EXAM.store; let m = {};
  try { m = JSON.parse(localStorage.getItem(K) || '{}'); } catch (e) { m = {}; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) m = {};
  let t = null;
  const flush = () => { t = null; try { localStorage.setItem(K, JSON.stringify(m)); } catch (e) { /* storage full or blocked */ } };
  const later = () => { if (!t) t = setTimeout(flush, 200); };
  addEventListener('pagehide', () => { if (t) { clearTimeout(t); flush(); } });
  return { get: (k, d) => (Object.hasOwn(m, k) ? m[k] : d), set: (k, v) => { m[k] = v; later(); }, del: (k) => { delete m[k]; later(); }, flush: () => { if (t) { clearTimeout(t); flush(); } } };
})();
export const backLink = (href, label) => h('a', { class: 'back', href }, h('span', { 'aria-hidden': 'true', html: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' }), label);
