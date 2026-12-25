// One console session on a device: modes, prompts, parsing, ? help, Tab completion, "no" forms and output filters.
import { tokenize, matchSpecs, nextTokens } from './grammar.js';
import { CMDS, EXEC, MODES } from './cmds.js';
import { Node } from './config.js';

export class Session {
  constructor(dev, net) {
    this.dev = dev; this.net = net;
    this.stack = [{ m: 'user', sec: dev.cfg }];
    this.termLen = 24;
    this.Node = Node;
    this.dirty = false;
  }
  get top() { return this.stack[this.stack.length - 1]; }
  get mode() { return this.top.m; }
  get sec() { return this.top.sec; }
  get prompt() { return this.dev.hostname + (this.top.range && this.mode === 'if' ? '(config-if-range)#' : MODES[this.mode].pr); }
  push(m, sec) { this.stack.push({ m, sec }); }
  pop() { if (this.stack.length > 2) this.stack.pop(); else if (this.mode === 'config') { this.stack.pop(); this.configEnded(); } }
  end() { this.stack = [{ m: 'priv', sec: this.dev.cfg }]; this.configEnded(); }
  configEnded() { this.net.log(this.dev, '%SYS-5-CONFIG_I: Configured from console by console'); }
  logout() { this.stack = [{ m: 'user', sec: this.dev.cfg }]; return ['', `${this.dev.hostname} con0 is now available`, '', '', '', '', 'Press RETURN to get started.', '']; }
  changed() { this.dirty = true; }
  // specs valid in a mode (config sub-modes also accept do/exit/end)
  specs(m) { return m === 'user' || m === 'priv' ? EXEC[m] : CMDS[m]; }
  isConfig() { return !(this.mode === 'user' || this.mode === 'priv'); }

  // runs one command line; returns output lines
  run(raw) {
    const line = raw.replace(/\t/g, ' ');
    if (!line.trim() || /^\s*!/.test(line)) return [];
    this.dirty = false;
    const out = this.isConfig() ? this.runConfig(line) : this.runExec(line);
    if (this.dirty) this.net.changed(this.dev);
    return out || [];
  }
  err(r, line, toks, pos) {
    if (r.err === 'amb') return [`% Ambiguous command:  "${line.trim()}"`];
    if (r.err === 'inc') return ['% Incomplete command.', ''];
    const at = pos[r.at] !== undefined ? pos[r.at] : line.length;
    return [' '.repeat(this.prompt.length + at) + '^', "% Invalid input detected at '^' marker.", ''];
  }
  runExec(line) {
    // output filters: | include, exclude, begin, section
    let filt = null, body = line;
    const pipe = line.indexOf('|');
    if (pipe >= 0) {
      body = line.slice(0, pipe);
      const m = /^\s*\|\s*(\S+)\s+(.*)$/.exec(line.slice(pipe));
      if (!m) return ['% Incomplete command.', ''];
      const kind = ['include', 'exclude', 'begin', 'section', 'count'].filter((k) => k.startsWith(m[1].toLowerCase()));
      if (kind.length !== 1) return [' '.repeat(this.prompt.length + pipe + 2) + '^', "% Invalid input detected at '^' marker.", ''];
      filt = { k: kind[0], re: m[2].trim() };
    }
    const { toks, pos } = tokenize(body);
    if (!toks.length) return [];
    const r = matchSpecs(this.specs(this.mode), toks);
    if (!r.ok) {
      if (r.err === 'inv' && r.at === 0 && toks.length === 1) return ['% Unknown command or computer name, or unable to find computer address'];
      return this.err(r, body, toks, pos);
    }
    const s = r.spec;
    this.dev.histCanon.push(r.vals.join(' '));
    let out;
    if (s.x) out = s.x(this, r.vals, r.out);
    else if (s.show) out = this.net.show(this.dev, r.vals, this);
    else if (s.ping) out = this.net.pingCmd(this.dev, r.vals);
    else if (s.trace) out = this.net.traceCmd(this.dev, r.vals);
    out = out || [];
    if (filt) out = applyFilter(out, filt);
    return out;
  }
  doExec(cmd) {
    const save = this.stack; this.stack = [{ m: 'priv', sec: this.dev.cfg }];
    let out;
    try { out = this.runExec(cmd); } finally { this.stack = save; }
    return out;
  }
  runConfig(line) {
    let { toks, pos } = tokenize(line);
    let neg = false;
    if (toks[0].toLowerCase() === 'no') {
      neg = true; toks = toks.slice(1); pos = pos.slice(1);
      if (!toks.length) return ['% Incomplete command.', ''];
    }
    // try the current mode, then each parent mode (IOS drops back to a parent mode for its commands)
    let m = this.mode, depth = this.stack.length - 1, firstErr = null;
    while (m && m !== 'priv') {
      const specs = this.specs(m).filter((s) => !(neg && s.nono) && !(!neg && s.negOnly));
      const r = matchSpecs(specs, toks, { partial: neg });
      if (r.ok) {
        if (depth !== this.stack.length - 1) this.stack.length = depth + 1;
        return this.apply(r, neg, line);
      }
      if (!firstErr || (r.err !== 'inv' && firstErr.err === 'inv') || (r.err === 'inv' && firstErr.err === 'inv' && r.at > firstErr.at)) firstErr = r;
      // exit/end/do belong to every sub-mode; only climb for real commands
      if (--depth < 0) break;
      m = this.stack[depth].m;
    }
    return this.err(firstErr, line, toks, pos);
  }
  apply(r, neg, raw) {
    const T = this.top;
    if (T.range && T.m === 'if' && !['exit', 'end'].includes(r.spec.p.split(' ')[0]) && !/^do /.test(r.spec.p)) {
      const out = [];
      for (const sec of T.range) { T.sec = sec; const o = this.apply1(r, neg, raw) || []; if (o.err) return o; for (const l of o) if (!out.includes(l)) out.push(l); if (this.top !== T) break; }
      return out;
    }
    return this.apply1(r, neg, raw);
  }
  apply1(r, neg, raw) {
    const s = r.spec, v = r.vals;
    if (s.f) {
      const out = s.f(this, v, neg, !!r.partial, raw);
      if (out && out.err) return this.err({ err: 'inv', at: 1 }, raw, ...Object.values(tokenize(raw)));
      return out;
    }
    const line = s.c ? s.c(v) : v.join(' ');
    const sec = this.sec;
    if (neg) {
      if (s.neg === 'store') { sec.set('no ' + line, 'no ' + line); }
      else if (r.partial) sec.del(line);
      else if (!sec.delExact(line) && s.k) sec.del(typeof s.k === 'function' ? s.k(v) : line);
    } else {
      if (s.neg === 'store') sec.delExact('no ' + line);
      else {
        const key = s.kf ? s.kf(v) : (s.k ? (typeof s.k === 'function' ? s.k(v) : s.k) : null);
        sec.set(line, key);
      }
    }
    this.changed();
    return [];
  }

  // ? help for the current input
  help(input) {
    const trailing = /\s$/.test(input) || input === '';
    let { toks } = tokenize(input);
    let specsList;
    if (this.isConfig()) {
      let neg = false;
      if (toks[0] && toks[0].toLowerCase() === 'no' && (toks.length > 1 || trailing)) { neg = true; toks = toks.slice(1); }
      specsList = this.specs(this.mode).filter((s) => !(neg && s.nono) && !(!neg && s.negOnly));
      if (!neg && !toks.length) specsList = specsList.concat([{ p: 'no <LINE>' }]);
      if (/^do$/i.test(toks[0] || '') && (toks.length > 1 || trailing)) { specsList = EXEC.priv; toks = toks.slice(1); }
    } else specsList = this.specs(this.mode);
    if (!trailing) {
      const part = toks[toks.length - 1].toLowerCase();
      const { kws } = nextTokens(specsList, toks.slice(0, -1));
      const hits = [...kws.keys()].filter((k) => k.startsWith(part)).sort();
      if (!hits.length) return ['% Unrecognized command'];
      return wrapWords(hits);
    }
    const { kws, args, complete } = nextTokens(specsList, toks);
    if (!kws.size && !args.size && !complete) {
      const r = matchSpecs(specsList, toks);
      if (!r.ok && r.err === 'inv') return ['% Invalid input detected at \'^\' marker.'];
      return ['% Unrecognized command'];
    }
    const rows = [...[...kws.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)), ...args.entries()];
    if (complete) rows.push(['<cr>', '<cr>']);
    const w = Math.max(...rows.map((r) => r[0].length)) + 2;
    return rows.map(([k, h]) => '  ' + k.padEnd(w) + (k === '<cr>' ? '' : h));
  }
  // Tab completion of the last word
  complete(input) {
    if (/\s$/.test(input) || !input.trim()) return null;
    let { toks } = tokenize(input);
    let specsList = this.specs(this.mode);
    let lead = '';
    if (this.isConfig() && toks[0].toLowerCase() === 'no' && toks.length > 1) { toks = toks.slice(1); }
    if (this.isConfig() && /^do$/i.test(toks[0]) && toks.length > 1) { specsList = EXEC.priv; toks = toks.slice(1); }
    void lead;
    const part = toks[toks.length - 1].toLowerCase();
    let { kws } = nextTokens(specsList, toks.slice(0, -1));
    if (this.isConfig() && toks.length === 1) kws = new Map([...kws, ['no', '']]);
    const hits = [...kws.keys()].filter((k) => k.startsWith(part));
    if (hits.length !== 1) return null;
    return input.replace(/\S+$/, hits[0]) + ' ';
  }
}
function wrapWords(words) {
  const out = []; let cur = '';
  for (const w of words) { if ((cur + w).length > 76) { out.push(cur.trimEnd()); cur = ''; } cur += w + '  '; }
  if (cur) out.push(cur.trimEnd());
  return out;
}
export function applyFilter(lines, f) {
  let re;
  try { re = new RegExp(f.re); } catch (e) { re = { test: (s) => s.includes(f.re) }; }
  if (f.k === 'include') return lines.filter((l) => re.test(l));
  if (f.k === 'exclude') return lines.filter((l) => !re.test(l));
  if (f.k === 'count') return [`Number of lines which match regexp = ${lines.filter((l) => re.test(l)).length}`];
  if (f.k === 'begin') { const i = lines.findIndex((l) => re.test(l)); return i < 0 ? [] : lines.slice(i); }
  // section: a matching top-level line with its indented children
  const out = []; let on = false;
  for (const l of lines) {
    if (!/^\s/.test(l)) on = re.test(l);
    else if (!on && re.test(l)) { out.push(l); continue; }
    if (on && l !== '!') out.push(l);
  }
  return out;
}
