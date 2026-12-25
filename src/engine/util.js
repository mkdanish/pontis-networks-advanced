// IPv4 helpers and small shared utilities.
export const ip2n = (s) => { const p = String(s).split('.'); if (p.length !== 4) return NaN; let n = 0; for (const x of p) { if (!/^\d{1,3}$/.test(x) || +x > 255) return NaN; n = n * 256 + +x; } return n; };
export const n2ip = (n) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255].join('.');
export const isIp = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && !Number.isNaN(ip2n(s));
export const len2n = (l) => (l <= 0 ? 0 : (0xffffffff << (32 - l)) >>> 0);
export const len2mask = (l) => n2ip(len2n(l));
export function mask2len(m) { const n = typeof m === 'number' ? m : ip2n(m); if (Number.isNaN(n)) return -1; let l = 0; while (l < 32 && (n >>> (31 - l)) & 1) l++; return len2n(l) === n >>> 0 ? l : -1; }
export function wild2len(w) { const n = ip2n(w); return Number.isNaN(n) ? -1 : mask2len((~n) >>> 0); }
export const netOf = (ip, len) => n2ip((ip2n(ip) & len2n(len)) >>> 0);
export const classfulLen = (ip) => { const a = ip2n(ip) >>> 24; return a < 128 ? 8 : a < 192 ? 16 : a < 224 ? 24 : 32; };
export const pad = (s, n) => { s = String(s); return s.length >= n ? s + ' ' : s + ' '.repeat(n - s.length); };
export const padL = (s, n) => { s = String(s); return s.length >= n ? s : ' '.repeat(n - s.length) + s; };
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// hh:mm:ss uptime since a time in ms
export function upt(since) {
  let s = Math.max(1, Math.floor((Date.now() - since) / 1000));
  if (s >= 86400) { const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600); return `${d}d${String(h).padStart(2, '0')}h`; }
  const h = Math.floor(s / 3600); s %= 3600; const m = Math.floor(s / 60); s %= 60;
  return [h, m, s].map((x) => String(x).padStart(2, '0')).join(':');
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function stamp(d = new Date()) {
  const p = (x, n = 2) => String(x).padStart(n, '0');
  return `*${MON[d.getMonth()]} ${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}
export function clock(d = new Date()) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const p = (x, n = 2) => String(x).padStart(n, '0');
  return `*${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)} UTC ${days[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()} ${d.getFullYear()}`;
}
// interface names: canonical form, short form and sort order
export const IFTYPES = [
  ['GigabitEthernet', 'Gi', 1], ['FastEthernet', 'Fa', 1], ['Loopback', 'Lo', 1], ['Tunnel', 'Tu', 1], ['Null', 'Nu', 1],
  ['Serial', 'Se', 1], ['Vlan', 'Vl', 1], ['Port-channel', 'Po', 2], ['Ethernet', 'Et', 1],
];
const IFORDER = { Loopback: 0, Tunnel: 1, 'Port-channel': 2, Serial: 3, FastEthernet: 4, GigabitEthernet: 5, Ethernet: 5, Null: 8, Vlan: 9 };
// returns {type, num} when s is an interface type prefix (with or without its number)
export function ifType(word) {
  const w = word.toLowerCase();
  for (const [full, , min] of IFTYPES) if (w.length >= min && full.toLowerCase().startsWith(w)) return full;
  return null;
}
export function canonIf(s) {
  const m = /^([a-zA-Z-]+)\s*(\d+(?:\/\d+)*(?:\.\d+)?)$/.exec(String(s).trim());
  if (!m) return null;
  const t = ifType(m[1]);
  return t ? t + m[2] : null;
}
export function shortIf(n) { for (const [full, sh] of IFTYPES) if (n.startsWith(full)) return sh + n.slice(full.length); return n; }
export function ifSortKey(n) {
  const m = /^([A-Za-z-]+)([\d/.]+)$/.exec(n) || [null, n, '0'];
  const nums = m[2].split(/[/.]/).map((x) => String(+x).padStart(4, '0')).join('.');
  return String(IFORDER[m[1]] ?? 7) + ':' + nums;
}
export const sortIfs = (a, b) => (ifSortKey(a) < ifSortKey(b) ? -1 : ifSortKey(a) > ifSortKey(b) ? 1 : 0);

// stand-in for type 9 (scrypt) hashes: deterministic, so a typed password can be checked against the stored line
export const fakeHash = (s, n = 32) => { let h = 2166136261; let out = ''; for (let i = 0; i < n; i++) { h ^= s.charCodeAt(i % s.length) + i; h = Math.imul(h, 16777619) >>> 0; out += './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[h % 64]; } return out; };
export const type9 = (pw, salt) => `$9$${fakeHash(pw, 14)}$${fakeHash(pw + salt, 43)}`;
