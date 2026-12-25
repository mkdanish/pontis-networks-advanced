// Builders for exam questions. Each question gets a stable id from its topic and text.
const fnv = (s) => { let h = 0x811c9dc5; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const base = (obj, type, q, why, exhibit) => ({ id: obj + ':' + fnv(q + (exhibit || '')), d: +obj.split('.')[0], obj, type, q, why, exhibit: exhibit || null });
export const S = (obj, q, options, answer, why, exhibit) => ({ ...base(obj, 'single', q, why, exhibit), options, answer });
export const M = (obj, q, options, answer, why, exhibit) => ({ ...base(obj, 'multi', q, why, exhibit), options, answer });
export const O = (obj, q, items, why) => ({ ...base(obj, 'order', q, why), items });
export const X = (obj, q, left, right, why) => ({ ...base(obj, 'match', q, why), left, right });
