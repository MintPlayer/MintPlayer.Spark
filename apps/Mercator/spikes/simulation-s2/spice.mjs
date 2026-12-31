// Spike S5: a small reader for makers' SPICE models (PSpice's dialect), on the engine of S2 as it is. Written from the published
// description of the language and of the models' equations; no simulator's code was used.
import * as S from './out/solver.ts';

const VT = 0.025864925786328;
const SUFFIX = { t: 1e12, g: 1e9, meg: 1e6, k: 1e3, mil: 25.4e-6, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(meg|mil|[tgkmunpf])?[a-z]*$/i;
export const number = (text) => { const m = NUMBER.exec(text); return m === null ? null : Number(m[0].startsWith('-') ? `-${m[1]}${m[2] ?? ''}` : `${m[1]}${m[2] ?? ''}`) * (SUFFIX[m[3]?.toLowerCase()] ?? 1); };

// ---- Lines ----
export function linesOf(bytes) {
  let text = bytes[0] === 0xff && bytes[1] === 0xfe ? Buffer.from(bytes).toString('utf16le') : Buffer.from(bytes).toString('latin1');
  if (!text.includes('\n') || text.slice(0, 400).split('\0').length > 20) text = Buffer.from(bytes).toString('utf16le');
  const out = [];
  for (let line of text.replace(/^\ufeff/, '').split(/\r\n|\n|\r/)) {
    line = line.replace(/;.*$/, '').replace(/\t/g, ' ').trim();
    if (line === '' || line.startsWith('*')) continue;
    if (line.startsWith('+') && out.length > 0) out[out.length - 1] += ` ${line.slice(1)}`;
    else out.push(line);
  }
  return out.map((line) => line.toLowerCase());
}
/** The words of a line: {..} and '..' stay whole, brackets and commas part, and `a = b` is one word. */
export function words(line) {
  const out = []; let word = '', depth = 0, quoted = false;
  const end = () => { if (word !== '') out.push(word); word = ''; };
  for (const c of line.replace(/\s*=\s*/g, '=')) {
    if (c === "'" && depth === 0) { quoted = !quoted; if (quoted) word += '{'; else { word += '}'; end(); } continue; }
    if (c === '{') { if (depth === 0 && word !== '' && !word.endsWith('=')) end(); depth++; } 
    if (depth > 0 || quoted) { word += c; if (c === '}' && --depth === 0) end(); continue; }
    if (/[\s(),]/.test(c)) end(); else word += c;
  }
  end();
  return out;
}

// ---- Circuits in a file ----
export class Scope { subs = new Map(); models = new Map(); params = []; lines = []; constructor(name, up) { this.name = name; this.up = up; }
  find(kind, name) { return this[kind].get(name) ?? this.up?.find(kind, name); } }
export function read(bytes) {
  const top = new Scope('', null); let at = top;
  for (let line of linesOf(bytes)) {
    if (/^(subckt|model|ends)\b/.test(line)) line = `.${line}`;
    const w = words(line);
    if (w[0] === '.subckt') {
      const sub = new Scope(w[1], at); const rest = w.slice(2).filter((x) => x !== 'params:' && x !== 'optional:');
      sub.ports = rest.filter((x) => !x.includes('=')); sub.defaults = rest.filter((x) => x.includes('=')).map(pair);
      at.subs.set(w[1], sub); at = sub;
    } else if (w[0] === '.ends') at = at.up ?? top;
    else if (w[0] === '.model') { const m = { name: w[1], type: w[2], set: new Map(w.slice(3).filter((x) => x.includes('=')).map(pair)), scope: at }; at.models.set(w[1], m); }
    else if (w[0] === '.param') at.params.push(...w.slice(1).filter((x) => x.includes('=')).map(pair));
    else if (!w[0].startsWith('.')) { w.whole = line; at.lines.push(w); }
  }
  return top;
}
const pair = (x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; };

// ---- Expressions: a tree of functions that give the value and add their derivatives ----
// A compiled expression is f(g, k): its value now; its derivative times k is added to g, one place for each controlling value.
const TOKEN = /\s*(\d+\.?\d*(?:e[+-]?\d+)?(?:meg|mil|[tgkmunpf])?[a-z]*|\.\d+(?:e[+-]?\d+)?[a-z]*|[a-z_][\w.$]*|\*\*|&&|\|\||[<>=!]=|[-+*/^<>&|~!?:(),{}])/iy;
class Expression {
  constructor(text, scope) { this.scope = scope; this.text = text; this.tokens = []; this.at = 0; this.controls = scope.controls; this.lex(text); this.f = this.choice(); if (this.at < this.tokens.length) throw new Error(`expression: ${this.tokens[this.at]} in ${text.slice(0, 60)}`); }
  lex(t) {
    let i = 0;
    while (i < t.length) {
      const probe = /^\s*([vi])\s*\(/.exec(t.slice(i));
      const before = /[\w.$]$/.test(t.slice(0, i));
      if (probe && !before) { const from = i + probe[0].length; const to = t.indexOf(')', from); if (to < 0) throw new Error(`expression: no ) in ${t.slice(0, 60)}`); this.tokens.push({ probe: probe[1], names: t.slice(from, to).split(',').map((x) => x.trim()) }); i = to + 1; continue; }
      if (/^\s*$/.test(t.slice(i))) break;
      TOKEN.lastIndex = i; const m = TOKEN.exec(t); if (m === null) throw new Error(`expression: "${t.slice(i, i + 12)}"`);
      this.tokens.push(m[1]); i = TOKEN.lastIndex;
    }
  }
  peek(...x) { return x.includes(this.tokens[this.at]) ? this.tokens[this.at++] : null; }
  need(x) { if (this.tokens[this.at++] !== x) throw new Error(`expression: ${x} expected in ${this.text.slice(0, 60)}`); }
  choice() { const c = this.level(0); if (!this.peek('?')) return c; const a = this.choice(); this.need(':'); const b = this.choice(); return (g, k) => (c(null, 0) > 0.5 ? a(g, k) : b(g, k)); }
  level(n) {
    const OPS = [['||', '|'], ['&&', '&'], ['==', '!=', '<', '>', '<=', '>='], ['+', '-'], ['*', '/']];
    if (n === OPS.length) return this.sign();
    let a = this.level(n + 1);
    for (let op; (op = this.peek(...OPS[n])) !== null;) { const x = a, y = this.level(n + 1); a = BINARY[op](x, y); }
    return a;
  }
  sign() { if (this.peek('-')) { const a = this.sign(); return (g, k) => -a(g, -k); } if (this.peek('+')) return this.sign(); if (this.peek('~', '!')) { const a = this.sign(); return () => (a(null, 0) > 0.5 ? 0 : 1); } return this.power(); }
  power() { const a = this.atom(); if (!this.peek('**', '^')) return a; return CALLS.pow([a, this.sign()]); }
  atom() {
    const t = this.tokens[this.at++];
    if (t === undefined) throw new Error('expression: ends early');
    if (typeof t === 'object') { const i = this.scope.control(t); const x = this.controls.now; return (g, k) => { if (g !== null) g[i] += k; return this.controls.now[i]; }; }
    if (t === '(') { const a = this.choice(); this.need(')'); return a; }
    if (t === '{') { const a = this.choice(); this.need('}'); return a; }
    if (/^[\d.]/.test(t)) { const v = number(t); if (v === null) throw new Error(`expression: number ${t}`); return () => v; }
    if (this.peek('(')) { const args = []; if (!this.peek(')')) { do args.push(this.choice()); while (this.peek(',')); this.need(')'); } const f = CALLS[t]; if (f === undefined) throw new Error(`function ${t}()`); return f(args); }
    if (t === 'time') { this.scope.timed(); return () => this.scope.engine.t; }
    if (t === 'temp') return () => 27; if (t === 'vt') return () => VT; if (t === 'pi') return () => Math.PI;
    const v = this.scope.param(t); return () => v;
  }
}
const step1 = (test) => (a, b) => () => (test(a(null, 0), b(null, 0)) ? 1 : 0);
const BINARY = {
  '+': (a, b) => (g, k) => a(g, k) + b(g, k), '-': (a, b) => (g, k) => a(g, k) - b(g, -k),
  '*': (a, b) => (g, k) => { const x = a(null, 0), y = b(null, 0); if (g !== null) { a(g, k * y); b(g, k * x); } return x * y; },
  '/': (a, b) => (g, k) => { const x = a(null, 0); let y = b(null, 0); if (Math.abs(y) < 1e-30) y = y < 0 ? -1e-30 : 1e-30; if (g !== null) { a(g, k / y); b(g, (-k * x) / y / y); } return x / y; },
  '&': step1((a, b) => a > 0.5 && b > 0.5), '&&': step1((a, b) => a > 0.5 && b > 0.5), '|': step1((a, b) => a > 0.5 || b > 0.5), '||': step1((a, b) => a > 0.5 || b > 0.5),
  '<': step1((a, b) => a < b), '>': step1((a, b) => a > b), '<=': step1((a, b) => a <= b), '>=': step1((a, b) => a >= b), '==': step1((a, b) => a === b), '!=': step1((a, b) => a !== b),
};
const one = (f, d) => ([a]) => (g, k) => { const x = a(null, 0); if (g !== null) { const s = d(x); if (s !== 0) a(g, k * s); } return f(x); };
const pick = (which) => (args) => (g, k) => { const v = args.map((a) => a(null, 0)); const i = which(v); return args[i](g, k); };
const table = ([a, ...rest]) => { const p = rest.map((r) => r(null, 0)); const n = p.length / 2; return (g, k) => { const x = a(null, 0); if (x <= p[0]) return p[1]; if (x >= p[2 * n - 2]) return p[2 * n - 1]; let i = 1; while (p[2 * i] < x) i++; const s = (p[2 * i + 1] - p[2 * i - 1]) / (p[2 * i] - p[2 * i - 2]); if (g !== null) a(g, k * s); return p[2 * i - 1] + s * (x - p[2 * i - 2]); }; };
const power = (f, d) => ([a, b]) => (g, k) => { const x = a(null, 0), y = b(null, 0); if (g !== null) { const s = d(x, y); if (Number.isFinite(s) && s !== 0) a(g, k * s); } return f(x, y); };
const CALLS = {
  if: ([c, a, b]) => (g, k) => (c(null, 0) > 0.5 ? a(g, k) : b(g, k)),
  limit: ([a, lo, hi]) => (g, k) => { const x = a(null, 0), l = lo(null, 0), h = hi(null, 0); return x < Math.min(l, h) ? Math.min(l, h) : x > Math.max(l, h) ? Math.max(l, h) : a(g, k); },
  min: pick((v) => v.indexOf(Math.min(...v))), max: pick((v) => v.indexOf(Math.max(...v))), table,
  abs: one(Math.abs, Math.sign), exp: one((x) => Math.exp(Math.min(x, 200)), (x) => (x > 200 ? 0 : Math.exp(x))), sqrt: one((x) => Math.sqrt(Math.max(x, 0)), (x) => (x > 0 ? 0.5 / Math.sqrt(x) : 0)),
  log: one((x) => Math.log(Math.max(x, 1e-300)), (x) => 1 / Math.max(x, 1e-30)), ln: one((x) => Math.log(Math.max(x, 1e-300)), (x) => 1 / Math.max(x, 1e-30)), log10: one((x) => Math.log10(Math.max(x, 1e-300)), (x) => 1 / Math.max(x, 1e-30) / Math.LN10),
  sin: one(Math.sin, Math.cos), cos: one(Math.cos, (x) => -Math.sin(x)), tan: one(Math.tan, (x) => 1 / Math.cos(x) ** 2), atan: one(Math.atan, (x) => 1 / (1 + x * x)), arctan: one(Math.atan, (x) => 1 / (1 + x * x)), tanh: one(Math.tanh, (x) => 1 - Math.tanh(x) ** 2),
  sgn: one(Math.sign, () => 0), stp: one((x) => (x > 0 ? 1 : 0), () => 0), u: one((x) => (x > 0 ? 1 : 0), () => 0), uramp: one((x) => Math.max(x, 0), (x) => (x > 0 ? 1 : 0)), int: one(Math.trunc, () => 0),
  pow: power((x, y) => x ** y, (x, y) => y * x ** (y - 1)), pwr: power((x, y) => Math.abs(x) ** y, (x, y) => y * Math.abs(x) ** (y - 1) * Math.sign(x)), pwrs: power((x, y) => Math.sign(x) * Math.abs(x) ** y, (x, y) => y * Math.abs(x) ** (y - 1)),
};

// ---- Parts on the engine ----
const cell = (e, a, b) => e.matrix.cell(a, b);
/** A current (a to b) or a voltage (a over b) that a function of other voltages and currents gives. */
class Given extends S.Device {
  constructor(a, b, volt, controls, f) { super(); Object.assign(this, { a, b, volt, controls, f, now: controls.now, g: null }); }
  branches() { return this.volt ? 1 : 0; }
  setup(e, branch) {
    this.branch = branch; this.vars = this.controls.list.map((c) => (c.device ? [c.device.br, 0] : [c.a, c.b])); this.g = new Float64Array(this.vars.length); this.controls.now = new Float64Array(this.vars.length);
    if (this.volt) this.own = [cell(e, this.a, branch), cell(e, this.b, branch), cell(e, branch, this.a), cell(e, branch, this.b)];
    this.cells = this.vars.map(([p, n]) => (this.volt ? [cell(e, branch, p), cell(e, branch, n)] : [cell(e, this.a, p), cell(e, this.a, n), cell(e, this.b, p), cell(e, this.b, n)]));
  }
  load(e) {
    const now = this.controls.now, v = e.matrix.values, r = e.matrix.rhs; this.vars.forEach(([p, n], i) => { now[i] = e.x[p] - e.x[n]; }); this.g.fill(0);
    let i = this.f(this.g, 1); if (!(Math.abs(i) < 1e10)) { i = i > 0 ? 1e10 : i < 0 ? -1e10 : 0; this.g.fill(0); }
    for (let j = 0; j < now.length; j++) { let g = this.g[j]; if (!(Math.abs(g) < 1e12)) g = 0; i -= g * now[j]; const c = this.cells[j]; if (this.volt) { v[c[0]] -= g; v[c[1]] += g; } else { v[c[0]] += g; v[c[1]] -= g; v[c[2]] -= g; v[c[3]] += g; } }
    if (this.volt) { const o = this.own; v[o[0]] += 1; v[o[1]] -= 1; v[o[2]] += 1; v[o[3]] -= 1; r[this.branch] += i * (this.source ? e.sources : 1); }
    else { if (this.source) i *= e.sources; r[this.a] -= i; r[this.b] += i; }
  }
  corner(after) { return this.corners === undefined ? 1e9 : this.corners(after); }
}
/** A control that must pass through the band where it acts: no more than a part of it a round, as SPICE's limiting does for a junction. */
function within(last, wanted, a, b) { const lo = Math.min(a, b), hi = Math.max(a, b), part = 0.3 * (hi - lo); if (wanted > last) return last >= hi || wanted <= lo ? wanted : Math.min(wanted, Math.max(last, lo) + part); return last <= lo || wanted >= hi ? wanted : Math.max(wanted, Math.min(last, hi) - part); }
/** A part with currents and charges between its pins, all worked out from the voltages `controls`; the slopes by small differences. */
class Semi extends S.Device {
  constructor(controls, outputs, f) { super(); const n = outputs.length; Object.assign(this, { controls, outputs, f, last: controls.map(() => 0), i: new Float64Array(n), q: new Float64Array(n), i1: new Float64Array(n), q1: new Float64Array(n), store: outputs.map(() => new S.Storage()) }); }
  setup(e) { this.cells = this.outputs.map(([a, b]) => this.controls.map(({ p, n }) => [cell(e, a, p), cell(e, a, n), cell(e, b, p), cell(e, b, n)])); }
  load(e) {
    const u = this.controls.map((c, j) => { const wanted = c.sign * (e.x[c.p] - e.x[c.n]); let got = wanted; if (c.vt) { const crit = S.criticalVoltage(c.is, c.vt); got = c.bv && wanted < -c.bv + 10 * c.vt ? -c.bv - S.limitJunction(-wanted - c.bv, -this.last[j] - c.bv, crit, c.vt) : S.limitJunction(wanted, this.last[j], crit, c.vt); } else if (c.band) got = within(this.last[j], wanted, ...c.band); else if (c.most) got = Math.max(this.last[j] - c.most, Math.min(this.last[j] + c.most, wanted)); if (Math.abs(got - wanted) > 1e-6) e.limited = true; this.last[j] = got; return got; });
    const v = e.matrix.values, r = e.matrix.rhs, n = this.outputs.length; this.f(u, this.i, this.q);
    // Settled only when the currents are what the last round's slopes said they would be: a voltage that creeps is not yet an answer.
    if (this.slopes === undefined) { this.slopes = new Float64Array(n * u.length); this.before = null; }
    if (this.before !== null) for (let k = 0; k < n; k++) { let told = this.before.i[k]; for (let j = 0; j < u.length; j++) told += this.slopes[k * u.length + j] * (u[j] - this.before.u[j]); if (Math.abs(told - this.i[k]) > 1e-3 * Math.max(Math.abs(told), Math.abs(this.i[k])) + 1e-9) e.limited = true; }
    this.before = { u, i: Float64Array.from(this.i) };
    const right = new Float64Array(n); for (let k = 0; k < n; k++) { right[k] = -this.i[k]; if (!e.still) { this.store[k].put(e, this.q[k]); right[k] -= this.store[k].rate; } }
    for (let j = 0; j < u.length; j++) {
      const c = this.controls[j], d = 1e-6 * Math.max(1, Math.abs(u[j]) * 0.1); const w = u.slice(); w[j] += d; this.f(w, this.i1, this.q1);
      for (let k = 0; k < n; k++) { this.slopes[k * u.length + j] = (this.i1[k] - this.i[k]) / d; const g = (this.i1[k] - this.i[k]) / d + (e.still ? 0 : (e.slope * (this.q1[k] - this.q[k])) / d); if (g === 0) continue; right[k] += g * u[j]; const [aa, ab, ba, bb] = this.cells[k][j]; const o = this.outputs[k][2] * c.sign; v[aa] += g * o; v[ab] -= g * o; v[ba] -= g * o; v[bb] += g * o; }
    }
    this.outputs.forEach(([a, b, o], k) => { r[a] += o * right[k]; r[b] -= o * right[k]; });
  }
  rest(e) { this.f(this.controls.map((c) => c.sign * (e.x[c.p] - e.x[c.n])), this.i, this.q); this.store.forEach((s, k) => s.rest(this.q[k])); }
  accept() { this.store.forEach((s) => s.accept()); }
  allowed(e) { let h = 1e9; this.store.forEach((s, k) => { if (this.q[k] !== 0) h = Math.min(h, s.allowed(e, 1e-12)); }); return h; }
}
/** A line without loss: what went in at one end comes out at the other, `delay` later. */
class Line extends S.Device {
  constructor(a, b, c, d, z, delay) { super(); Object.assign(this, { n: [a, b, c, d], z, delay, past: [] }); }
  branches() { return 2; }
  setup(e, branch) { const [a, b, c, d] = this.n; this.k = branch; this.c = [[a, branch, 1], [b, branch, -1], [c, branch + 1, 1], [d, branch + 1, -1], [branch, a, 1], [branch, b, -1], [branch, branch, -this.z], [branch + 1, c, 1], [branch + 1, d, -1], [branch + 1, branch + 1, -this.z]].map(([r, q, x]) => [cell(e, r, q), x]); this.s = [[branch, c, -1], [branch, d, 1], [branch, branch + 1, -this.z], [branch + 1, a, -1], [branch + 1, b, 1], [branch + 1, branch, -this.z]].map(([r, q, x]) => [cell(e, r, q), x]); }
  load(e) { const v = e.matrix.values; for (const [c, x] of this.c) v[c] += x; if (e.still) { for (const [c, x] of this.s) v[c] += x; return; } const [w1, w2] = this.then(e.t - this.delay); e.matrix.rhs[this.k] += w2; e.matrix.rhs[this.k + 1] += w1; }
  waves(e) { const [a, b, c, d] = this.n, x = e.x; return [x[a] - x[b] + this.z * x[this.k], x[c] - x[d] + this.z * x[this.k + 1]]; }
  then(t) { const p = this.past; while (p.length > 2 && p[1][0] <= t) p.shift(); if (p.length < 2 || t <= p[0][0]) return [p[0][1], p[0][2]]; const f = Math.min(1, (t - p[0][0]) / (p[1][0] - p[0][0])); return [p[0][1] + f * (p[1][1] - p[0][1]), p[0][2] + f * (p[1][2] - p[0][2])]; }
  rest(e) { this.past = [[e.t, ...this.waves(e)]]; }
  accept(e) { this.past.push([e.t, ...this.waves(e)]); }
  allowed() { return this.delay; }
}

// ---- The models' equations (as published: Berkeley's SPICE description of the diode, Gummel-Poon, Shichman-Hodges, level 3, JFET) ----
const exp = (x) => (x > 80 ? Math.exp(80) * (1 + x - 80) : Math.exp(x));
function depletion(u, c, vj, m, fc) { if (c === 0) return 0; if (u < fc * vj) return ((c * vj) / (1 - m)) * (1 - (1 - u / vj) ** (1 - m)); const f1 = (vj / (1 - m)) * (1 - (1 - fc) ** (1 - m)), f2 = (1 - fc) ** (1 + m), f3 = 1 - fc * (1 + m); return c * (f1 + (f3 * (u - fc * vj) + (m / (2 * vj)) * (u * u - fc * fc * vj * vj)) / f2); }

export class Circuit {
  nodes = new Map([['0', 0]]); names = ['0']; devices = []; sources = new Map(); gaps = new Set(); count = {}; engine = new S.Engine(1);
  constructor(library) { this.library = library; }
  node(name) { if (name === 'gnd!') name = '0'; if (!this.nodes.has(name)) { this.nodes.set(name, this.names.length); this.names.push(name); } return this.nodes.get(name); }
  add(kind, d, name) { this.count[kind] = (this.count[kind] ?? 0) + 1; this.devices.push(d); if (name !== undefined) this.sources.set(name, d); return d; }
  /** Lines of a test bench, at the top. */
  lines(text) { this.expand({ lines: text.trim().split('\n').map((l) => words(l.trim().toLowerCase())), scope: this.library, path: '', ports: new Map(), params: new Map() }); return this; }
  context(frame) {
    const circuit = this, controls = { list: [], now: new Float64Array(64) };
    return { controls, engine: this.engine, timed() {}, param: (name) => { for (let f = frame; f; f = f.up) if (f.params.has(name)) return f.params.get(name); throw new Error(`parameter ${name}`); },
      control(t) { const c = t.probe === 'v' ? { a: circuit.at(frame, t.names[0]), b: t.names[1] === undefined ? 0 : circuit.at(frame, t.names[1]) } : { late: frame.path + t.names[0] }; const same = controls.list.findIndex((x) => x.a === c.a && x.b === c.b && x.late === c.late); if (same >= 0) return same; controls.list.push(c); return controls.list.length - 1; } };
  }
  at(frame, name) { return frame.ports.get(name) ?? (name === '0' ? 0 : this.node(frame.path + name)); }
  value(frame, text) { const plain = number(text); if (plain !== null) return plain; const t = text.startsWith('{') ? text.slice(1, -1) : text; return new Expression(t, this.context(frame)).f(null, 0); }
  given(frame, a, b, volt, text) { const c = this.context(frame); const x = new Expression(text.startsWith('{') ? text.slice(1, -1) : text, c); return new Given(a, b, volt, c.controls, x.f); }
  expand(frame) {
    for (const w of frame.lines) { try { this.element(frame, w); } catch (error) { this.gaps.add(`${w[0][0].toUpperCase()}: ${error.message}`); } }
  }
  model(frame, name) { const m = frame.scope.find('models', name); if (m === undefined) throw new Error(`model ${name}`); const holder = frame; return { type: m.type, get: (k, d) => (m.set.has(k) ? this.value(holder, m.set.get(k)) : d) }; }
  element(frame, w) {
    const [name] = w, n = (i) => this.at(frame, w[i]), id = frame.path + name, set = new Map(w.filter((x) => /^[a-z]\w*=/.test(x)).map(pair)), v = (t) => this.value(frame, t);
    const values = w.slice(3).filter((x) => !x.includes('=') || x.startsWith('{'));
    switch (name[0]) {
      case 'r': { const own = values.find((x) => x.startsWith('{') || number(x) !== null); const m = values.find((x) => x !== own && frame.scope.find('models', x)); const ohm = (own === undefined ? 1 : v(own)) * (m ? this.model(frame, m).get('r', 1) : 1); this.add('R', new S.Resistor(n(1), n(2), Math.abs(ohm) < 1e-6 ? 1e-6 : ohm)); return; }
      case 'c': { const own = values.find((x) => x.startsWith('{') || number(x) !== null); this.add('C', new S.Capacitor(n(1), n(2), v(own ?? set.get('c')), 0)); return; }
      case 'l': this.add('L', new S.Inductor(n(1), n(2), v(values[0])), id); return;
      case 'v': case 'i': { const c = this.context(frame); let f = null, dc = 0; const wave = w.findIndex((x) => ['pulse', 'sin', 'pwl'].includes(x));
        const dcAt = w.indexOf('dc'); const first = dcAt >= 0 ? w[dcAt + 1] : values.find((x) => x.startsWith('{') || number(x) !== null); if (first !== undefined && (wave < 0 || w.indexOf(first) < wave)) dc = v(first);
        const d = new Given(n(1), n(2), name[0] === 'v', c.controls, () => dc);
        if (wave >= 0) { const p = w.slice(wave + 1).map(v); const e = this.engine; if (w[wave] === 'pulse') { const s = new S.Source(0, 0, p[0]).pulse(p[1], p[2], p[3], p[5], p[6]); d.f = () => s.at(e.t); d.corners = (t) => s.corner(t); } else if (w[wave] === 'sin') d.f = () => p[0] + p[1] * Math.sin(2 * Math.PI * p[2] * e.t); else throw new Error('PWL source'); }
        else if (first?.startsWith('{')) d.f = () => dc;
        d.source = true; d.set = (x) => { dc = x; }; this.add(name[0].toUpperCase(), d, id); return; }
      case 'e': case 'g': case 'f': case 'h': case 'b': return this.controlled(frame, w, id);
      case 'd': return this.diode(n(1), n(2), this.model(frame, w[3]), w[4] !== undefined && number(w[4]) !== null ? v(w[4]) : 1, id);
      case 'q': { const at = w.findIndex((x, i) => i > 3 && frame.scope.find('models', x.replace(/[[\]]/g, ''))); return this.bipolar(n(1), n(2), n(3), this.model(frame, w[at]), id); }
      case 'j': return this.jfet(n(1), n(2), n(3), this.model(frame, w[4]));
      case 'm': return this.mosfet(n(1), n(2), n(3), n(4), this.model(frame, w[5]), set.has('w') ? v(set.get('w')) : undefined, set.has('l') ? v(set.get('l')) : undefined, set.has('m') ? v(set.get('m')) : 1, id);
      case 's': { const m = this.model(frame, w[5]); const [on, off] = [m.get('ron', 1), m.get('roff', 1e6)]; const [von, voff] = m.type === 'sw' ? [m.get('vt', 0) + m.get('vh', 0), m.get('vt', 0) - m.get('vh', 0) - 1e-3] : [m.get('von', 1), m.get('voff', 0)]; const lm = Math.log(Math.sqrt(on * off)), lr = Math.log(on / off), mid = (von + voff) / 2, wide = von - voff;
        const g = (c) => { const s = (c - mid) / wide; return s >= 0.5 ? 1 / on : s <= -0.5 ? 1 / off : Math.exp(-(lm + 1.5 * lr * s - 2 * lr * s ** 3)); };
        this.add('S', new Semi([{ p: n(1), n: n(2), sign: 1 }, { p: n(3), n: n(4), sign: 1, band: [voff, von] }], [[n(1), n(2), 1]], ([a, c], i) => { i[0] = a * g(c); })); return; }
      case 't': this.add('T', new Line(n(1), n(2), n(3), n(4), v(set.get('z0')), v(set.get('td')))); return;
      case 'k': { const [a, b] = [this.sources.get(frame.path + w[1]), this.sources.get(frame.path + w[2])]; a.with(b, v(w[3])); return; }
      case 'x': {
        const rest = w.slice(1).filter((x) => x !== 'params:'); const plain = rest.filter((x) => !x.includes('=')); const sub = frame.scope.find('subs', plain.at(-1)); if (sub === undefined) throw new Error(`subcircuit ${plain.at(-1)}`);
        const inner = { lines: sub.lines, scope: sub, path: `${id}.`, ports: new Map(sub.ports.map((p, i) => [p, this.at(frame, plain[i])])), params: new Map(), up: null };
        const given = new Map(rest.filter((x) => x.includes('=')).map(pair)); for (const [k, d] of sub.defaults) inner.params.set(k, given.has(k) ? this.value(frame, given.get(k)) : this.value(inner, d)); for (const [k, t] of given) if (!inner.params.has(k)) inner.params.set(k, this.value(frame, t));
        for (let s = sub.up; s; s = s.up) for (const [k, t] of s.params) if (!inner.params.has(k)) inner.params.set(k, this.value(inner, t));
        for (const [k, t] of sub.params) inner.params.set(k, this.value(inner, t));
        this.count.X = (this.count.X ?? 0) + 1; this.expand(inner); return; }
      default: throw new Error(`element ${name[0].toUpperCase()}`);
    }
  }
  controlled(frame, w, id) {
    const kind = w[0][0], volt = kind === 'e' || kind === 'h', a = this.at(frame, w[1]), b = this.at(frame, w[2]); let at = 3;
    if (kind === 'b') { const m = /\s([vi])\s*=\s*(.*)$/.exec(w.whole ?? w.join(' ')); if (m === null) throw new Error('B source'); this.add('B', this.given(frame, a, b, m[1] === 'v', m[2]), id); return; }
    const joined = w.slice(3); const val = joined.findIndex((x) => x === 'value' || x.startsWith('value='));
    if (val >= 0) { const t = joined[val] === 'value' ? joined[val + 1] : joined[val].slice(6); this.add(`${kind.toUpperCase()} VALUE`, this.given(frame, a, b, volt, t.replace(/^=/, '')), id); return; }
    if (joined[0]?.startsWith('table')) { let r = joined.slice(1); let e = joined[0].length > 5 ? joined[0].slice(6) : r.shift(); if (r[0]?.startsWith('=')) r[0] = r[0].slice(1); const c = this.context(frame); const x = new Expression(e.slice(1, -1), c); const p = r.filter((t) => t !== '').map((t) => this.value(frame, t)); this.add(`${kind.toUpperCase()} TABLE`, new Given(a, b, volt, c.controls, table([x.f, ...p.map((q) => () => q)])), id); return; }
    let order = 1; const poly = joined[0] === 'poly'; if (poly) { order = Number(joined[1]); at = 5; }
    const c = this.context(frame); const probes = [];
    for (let i = 0; i < order; i++) { if (kind === 'e' || kind === 'g') { probes.push(c.control({ probe: 'v', names: [w[at], w[at + 1]] })); at += 2; } else { probes.push(c.control({ probe: 'i', names: [w[at]] })); at += 1; } }
    const k = w.slice(at).filter((t) => !/^[a-z]\w*=/.test(t)).map((t) => this.value(frame, t)); const terms = [];
    if (!poly) terms.push([[0], k[0]]); else if (order === 1 && k.length === 1) terms.push([[0], k[0]]);
    else { const list = [[]]; for (let from = 0; list.length < k.length;) { const end = list.length; for (let i = from; i < end; i++) for (let j = list[i].at(-1) ?? 0; j < order; j++) list.push([...list[i], j]); from = end; } k.forEach((x, i) => { if (x !== 0) terms.push([list[i], x]); }); }
    const cs = c.controls; this.add(kind.toUpperCase(), new Given(a, b, volt, cs, (g, s) => { let sum = 0; for (const [f, x] of terms) { let p = x; for (const i of f) p *= cs.now[probes[i]]; sum += p; for (let q = 0; q < f.length; q++) { let d = x; f.forEach((i, r) => { if (r !== q) d *= cs.now[probes[i]]; }); g[probes[f[q]]] += s * d; } } return sum; }), id);
  }
  inner(id, what) { return this.node(`${id}#${what}`); }
  diode(a, k, m, area, id) {
    const is = m.get('is', 1e-14) * area, vt = m.get('n', 1) * VT, rs = m.get('rs', 0) / area, bv = m.get('bv', 0), ibv = m.get('ibv', 1e-3) * area, nbv = m.get('nbv', m.get('n', 1)) * VT, tt = m.get('tt', 0), c = m.get('cjo', m.get('cj0', 0)) * area, vj = m.get('vj', 1), mj = m.get('m', 0.5), fc = m.get('fc', 0.5), isr = m.get('isr', 0) * area, nr = m.get('nr', 2) * VT, ikf = m.get('ikf', 0) * area;
    let p = a; if (rs > 0) { p = this.inner(id, 'a'); this.add('-', new S.Resistor(a, p, rs)); }
    const back = bv > 0 ? Math.max(ibv, is) : 0;
    this.add('D', new Semi([{ p, n: k, sign: 1, vt, is: Math.max(is, 1e-30), bv }], [[p, k, 1]], ([u], i, q) => { let f = is * (exp(u / vt) - 1); if (ikf > 0 && f > 0) f *= Math.sqrt(ikf / (ikf + f)); if (isr > 0) f += isr * (exp(u / nr) - 1); i[0] = f + 1e-12 * u - (bv > 0 ? back * exp((-u - bv) / nbv) : 0); q[0] = tt * f + depletion(u, c, vj, mj, fc); }));
  }
  bipolar(c0, b0, e0, m, id) {
    const s = m.type === 'pnp' ? -1 : 1, is = m.get('is', 1e-16), bf = m.get('bf', 100), br = m.get('br', 1), nf = m.get('nf', 1) * VT, nr = m.get('nr', 1) * VT, vaf = m.get('vaf', m.get('va', 0)), vr = m.get('var', m.get('vb', 0)), ikf = m.get('ikf', m.get('ik', 0)), ikr = m.get('ikr', 0), ise = m.get('ise', 0), ne = m.get('ne', 1.5) * VT, isc = m.get('isc', 0), nc = m.get('nc', 2) * VT;
    const q3 = [m.get('cje', 0), m.get('vje', 0.75), m.get('mje', 0.33)], q4 = [m.get('cjc', 0), m.get('vjc', 0.75), m.get('mjc', 0.33)], tf = m.get('tf', 0), tr = m.get('tr', 0), fc = m.get('fc', 0.5);
    const [c, b, e] = [['rc', c0], ['rb', b0], ['re', e0]].map(([r, n]) => { const ohm = m.get(r, 0); if (!(ohm > 0)) return n; const x = this.inner(id, r); this.add('-', new S.Resistor(n, x, ohm)); return x; });
    this.add('Q', new Semi([{ p: b, n: e, sign: s, vt: nf, is }, { p: b, n: c, sign: s, vt: nr, is }], [[b, e, s], [b, c, s], [c, e, s]], ([be, bc], i, q) => {
      const f = is * (exp(be / nf) - 1), r = is * (exp(bc / nr) - 1), q1 = 1 / Math.max(1e-4, 1 - (vaf ? bc / vaf : 0) - (vr ? be / vr : 0)), q2 = (ikf ? f / ikf : 0) + (ikr ? r / ikr : 0), qb = (q1 * (1 + Math.sqrt(Math.max(1 + 4 * q2, 0)))) / 2;
      i[0] = f / bf + ise * (exp(be / ne) - 1) + 1e-12 * be; i[1] = r / br + isc * (exp(bc / nc) - 1) + 1e-12 * bc; i[2] = (f - r) / qb;
      q[0] = (tf * f) / qb + depletion(be, ...q3, fc); q[1] = tr * r + depletion(bc, ...q4, fc); }));
  }
  jfet(d, g, s, m) {
    const o = m.type === 'pjf' ? -1 : 1, vto = m.get('vto', -2), beta = m.get('beta', 1e-4), lam = m.get('lambda', 0), is = m.get('is', 1e-14);
    this.add('J', new Semi([{ p: g, n: s, sign: o, vt: VT, is }, { p: g, n: d, sign: o, vt: VT, is }], [[g, s, o], [g, d, o], [d, s, o]], ([gs, gd], i) => { const ds = gs - gd, back = ds < 0, x = Math.abs(ds), over = (back ? gd : gs) - vto; i[0] = is * (exp(gs / VT) - 1) + 1e-12 * gs; i[1] = is * (exp(gd / VT) - 1) + 1e-12 * gd; const f = over <= 0 ? 0 : x < over ? beta * x * (2 * over - x) * (1 + lam * x) : beta * over * over * (1 + lam * x); i[2] = back ? -f : f; }));
  }
  mosfet(d0, g, s0, b, m, w = 1e-4, l = 1e-4, many, id) {
    const level = m.get('level', 1); if (level > 3) throw new Error(`MOSFET level ${level}`);
    const o = m.type === 'pmos' ? -1 : 1, tox = m.get('tox', 1e-7), cox = 3.453e-11 / tox, uo = m.get('uo', m.get('u0', 600)) * 1e-4, kp = m.get('kp', m.get('tox', 0) > 0 ? uo * cox : 2e-5), long = l - 2 * m.get('ld', 0), beta = (kp * w * many) / long, lam = m.get('lambda', 0), phi = m.get('phi', 0.6), gamma = m.get('gamma', 0), vto = o * m.get('vto', m.get('vt0', 0)), theta = m.get('theta', 0), vmax = m.get('vmax', 0), eta = m.get('eta', 0), kappa = m.get('kappa', 0.2), nsub = m.get('nsub', 0);
    const etaBy = (eta * 8.15e-22) / (cox * long ** 3), gso = m.get('cgso', 0) * w * many, gdo = m.get('cgdo', 0) * w * many, is = m.get('is', 1e-14), body = b !== s0, cbd = m.get('cbd', 0), xd = nsub > 0 ? Math.sqrt((2 * 1.0359e-10) / (1.602e-19 * nsub * 1e6)) : 0;
    const [d, s] = [['rd', d0], ['rs', s0]].map(([r, n]) => { const ohm = m.get(r, 0); if (!(ohm > 0)) return n; const x = this.inner(id, r); this.add('-', new S.Resistor(n, x, ohm / many)); return x; });
    const channel = (gs, ds, sb) => {
      const vth = vto + gamma * (Math.sqrt(Math.max(phi + sb, 0)) - Math.sqrt(phi)) - (level === 3 ? etaBy * ds : 0), over = gs - vth; if (over <= 0) return 0;
      if (level < 3) return (ds < over ? beta * (over - ds / 2) * ds : (beta / 2) * over * over) * (1 + lam * ds);
      const fg = 1 / (1 + theta * over), fb = gamma / (4 * Math.sqrt(Math.max(phi + sb, 1e-3))); const sat = over / (1 + fb), vc = vmax > 0 ? (vmax * long) / (uo * fg) : 0; const vsat = vc > 0 ? sat + vc - Math.sqrt(sat * sat + vc * vc) : sat; const x = Math.min(ds, vsat); let f = beta * fg * (over - ((1 + fb) / 2) * x) * x; if (vc > 0) f /= 1 + x / vc;
      if (ds > vsat && kappa > 0) { const dl = xd > 0 ? Math.min(xd * Math.sqrt(kappa * (ds - vsat)), long / 2) : 0; f /= 1 - dl / long; }
      return f; };
    const same = b === s0 && s !== s0 ? s0 : b; const diodes = is > 1e-30 && body;
    this.add(`M${level}`, new Semi([{ p: g, n: s, sign: o, most: 2 }, { p: d, n: s, sign: o, most: 4 }, { p: s, n: same, sign: o }], [[d, s, o], [g, s, o], [g, d, o]], ([gs, ds, sb], i, q) => { i[0] = (ds >= 0 ? channel(gs, ds, sb) : -channel(gs - ds, -ds, sb + ds)) + 1e-12 * ds; q[1] = gso * gs; q[2] = gdo * (gs - ds); const c = (2 / 3) * (m.get('tox', 0) > 0 ? cox * w * long * many : 0); if (c > 0) q[1] += c * gs; }));
    if (diodes) for (const n of [d, s]) this.add('-', new Semi([{ p: b, n, sign: o, vt: VT, is }], [[b, n, o]], ([u], i, q) => { i[0] = is * (exp(u / VT) - 1) + 1e-12 * u; q[0] = n === d ? depletion(u, cbd, m.get('pb', 0.8), m.get('mj', 0.5), 0.5) : 0; }));
  }
  /** Ready to run. */
  start(largest) {
    const e = this.engine; e.nodes = this.names.length - 1; let branch = e.nodes + 1;
    for (const d of this.devices) { d.br = branch; branch += d.branches(); e.add(d); }
    for (const d of this.devices) if (d instanceof Given) for (const c of d.controls.list) if (c.late !== undefined) { c.device = this.sources.get(c.late); if (c.device === undefined) { this.gaps.add(`I(${c.late.split('.').at(-1)})`); c.a = c.b = 0; } }
    e.largestStep = largest; e.setup(); return e;
  }
  /** What does not settle. */
  why() { const e = this.engine; e.zero(); e.still = true; let was; for (let i = 0; i < 60; i++) { was = Float64Array.from(e.x); if (e.newton(1)) break; } const all = [...e.x].map((x, i) => [i, was[i], x]).filter(([, a, b]) => Math.abs(a - b) > 1e-3 * Math.max(1, Math.abs(b))).sort((p, q) => Math.abs(q[2] - q[1]) - Math.abs(p[2] - p[1])).slice(0, 12); console.log(`   why: ${all.map(([i, a, b]) => `${this.names[i] ?? `branch ${i}`} ${a.toPrecision(3)}>${b.toPrecision(3)}`).join(', ')}`); e.still = false; }
  /** The operating point; when Newton finds none, the supplies rise from nothing in time, as when the circuit is switched on. */
  rest() {
    const e = this.engine; if (e.operatingPoint()) return 'direct';
    if (process.env.WHY) this.why(); e.zero(); e.shunt = 0; e.t = 0; e.sources = 0; for (const d of this.devices) { if (d.last) d.last.fill?.(0); d.rest(e); } e.begin();
    const largest = e.largestStep; e.largestStep = 1e-5; const end = 2e-2; let n = 0;
    while (e.t < end && n++ < 20000) { e.sources = Math.min(1, (e.t + e.wantedStep) / 1e-3); if (!e.step(end)) return null; }
    e.largestStep = largest; e.t = 0; e.sources = 1; for (const d of this.devices) d.rest(e); e.begin(); return e.failed ? null : `switched on, ${n} steps`;
  }
  v(name) { return this.engine.x[this.nodes.get(name)]; }
}
