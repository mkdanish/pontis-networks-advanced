// Deck helpers shared by every edition. A deck can hold any mix of:
//   tables  [{ name, cols, ask, rows, q?, qr? }]  fill-in tables (ask = quizzed columns; q = question per column)
//   orders  [{ name, q?, items }]                  put a sequence in order
//   cards   [{ q, a, alt? }]                       question and answer
// Card ids hash the card's content, so reordering or adding cards never moves progress onto the wrong card.
const fnv = (s) => { let h = 0x811c9dc5; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const key = (s) => String(s).replace(/\s+/g, ' ').trim();
export const asksOf = (T) => (Array.isArray(T.ask) ? T.ask : [T.ask]);
export const cellId = (d, T, ri, ci) => `${d.id}:t${fnv(key(T.name) + '|' + key(T.rows[ri][0]) + '|' + key(T.cols[ci]))}`;
export const orderId = (d, o) => `${d.id}:o${fnv(key(o.name))}`;
const cardId = (d, c) => `${d.id}:c${fnv(key(c.q))}`;
const lc1 = (s) => String(s).replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());
const fill = (t, o) => t.replace(/\{(\w+)\}/g, (m, k) => (o[k] != null ? o[k] : m));
export function tableQ(T, i, c) {
  const r = T.rows[i];
  if (T.rq && T.rq[i]) return T.rq[i];
  const t = T.q && T.q[c];
  if (!t) return `${T.name}: ${r[0]}, ${T.cols[c]}?`;
  const name = (T.qr && T.qr[i]) || r[0];
  return fill(t, { r: name, rl: lc1(name), v: r[c], x: T.cols[c] });
}
export function allCards(decks) {
  const out = [];
  for (const d of decks) {
    const base = { deck: d.id, domain: d.domain };
    for (const T of d.tables || []) T.rows.forEach((r, i) => {
      for (const c of asksOf(T)) {
        if (!r[c] || r[c] === '—') continue;
        out.push({ id: cellId(d, T, i, c), ...base, kind: 't', tab: T.name, col: c, q: tableQ(T, i, c), a: r[c] });
      }
    });
    for (const o of d.orders || []) out.push({ id: orderId(d, o), ...base, kind: 'o', q: o.q || `${o.name}: in order?`, a: o.items.join(' → ') });
    for (const c of d.cards || []) out.push({ id: cardId(d, c), ...base, kind: 'c', q: c.q, a: c.a, alt: c.alt });
  }
  return out;
}
const norm = (s) => String(s || '').toLowerCase().replace(/[`’']/g, '').replace(/[–—−]/g, '-').replace(/[^a-z0-9.:/+*^$_-]+/g, ' ').trim();
// whether a typed answer is right: case, a leading article, the trailing full stop and brackets do not matter
export function answerOk(card, typed) {
  const art = (x) => x.replace(/^(the|a|an) /, '').replace(/\.$/, '');
  const t = art(norm(typed));
  if (!t) return false;
  const opts = [card.a, ...(card.alt || [])].map((x) => art(norm(x)));
  const bare = art(norm(String(card.a).replace(/\s*\([^)]*\)/g, '')));
  if (opts.includes(t) || t === bare) return true;
  const first = norm(card.a).split(' ')[0].replace(/\.$/, '');
  return /^[0-9.]+$/.test(first) && t === first;
}
