// Spike S2: hard circuits in our Polyglot engine and in ngspice. Node runs the generated TypeScript as it is (type stripping).
import * as S from './out/solver.ts';

const { Simulation } = await import('eecircuit-engine');
const sim = new Simulation(); await sim.start();
const quiet = async (f) => { const keep = [console.log, console.warn, console.error]; console.log = console.warn = console.error = () => {}; try { return await f(); } finally { [console.log, console.warn, console.error] = keep; } };

// Builds a circuit once, for both engines.
class Both {
  names = new Map([['0', 0]]); parts = []; lines = []; models = new Set(); n = 0;
  node(x) { if (!this.names.has(x)) this.names.set(x, this.names.size); return this.names.get(x); }
  put(line, part) { this.lines.push(line); this.parts.push(part); return part; }
  id() { return ++this.n; }
  R(a, b, r) { return this.put(`R${this.id()} ${a} ${b} ${r}`, new S.Resistor(this.node(a), this.node(b), r)); }
  C(a, b, c, ic = 0) { return this.put(`C${this.id()} ${a} ${b} ${c} ic=${ic}`, new S.Capacitor(this.node(a), this.node(b), c, ic)); }
  L(a, b, l) { const i = this.id(); const p = this.put(`L${i} ${a} ${b} ${l}`, new S.Inductor(this.node(a), this.node(b), l)); p.spice = `L${i}`; return p; }
  K(p, q, k) { this.lines.push(`K${this.id()} ${p.spice} ${q.spice} ${k}`); p.with(q, k); }
  V(a, b, v) { return this.put(`V${this.id()} ${a} ${b} ${v}`, new S.Source(this.node(a), this.node(b), v)); }
  sine(a, b, amp, f) { return this.put(`V${this.id()} ${a} ${b} SIN(0 ${amp} ${f})`, new S.Source(this.node(a), this.node(b), 0).sine(amp, f)); }
  pulse(a, b, lo, hi, td, tr, pw, per) { return this.put(`V${this.id()} ${a} ${b} PULSE(${lo} ${hi} ${td} ${tr} ${tr} ${pw} ${per})`, new S.Source(this.node(a), this.node(b), lo).pulse(hi, td, tr, pw, per)); }
  D(a, k, is = 1e-14, n = 1, bv = 0) { const m = `D${is}_${n}_${bv}`.replace(/[^\w]/g, 'x'); this.models.add(`.model ${m} D(IS=${is} N=${n}${bv ? ` BV=${bv} IBV=${is}` : ''})`); return this.put(`D${this.id()} ${a} ${k} ${m}`, new S.Diode(this.node(a), this.node(k), is, n, bv)); }
  Q(c, b, e, pol = 1, bf = 200, is = 1e-14, vaf = 100) { const m = pol > 0 ? 'QN' : 'QP'; this.models.add(`.model ${m} ${pol > 0 ? 'NPN' : 'PNP'}(IS=${is} BF=${bf} BR=1 VAF=${vaf})`); return this.put(`Q${this.id()} ${c} ${b} ${e} ${m}`, new S.Bipolar(this.node(c), this.node(b), this.node(e), pol, is, bf, 1, vaf)); }
  M(d, g, s, pol, vt, beta, lam = 0.02) { const m = `M${pol > 0 ? 'N' : 'P'}${beta}`.replace(/[^\w]/g, 'x'); this.models.add(`.model ${m} ${pol > 0 ? 'NMOS' : 'PMOS'}(LEVEL=1 VTO=${pol * vt} KP=${beta} LAMBDA=${lam} IS=1e-30)`); return this.put(`M${this.id()} ${d} ${g} ${s} ${s} ${m} W=1u L=1u`, new S.Mosfet(this.node(d), this.node(g), this.node(s), pol, vt, beta, lam)); }
  A(out, p, m, gain, lim) { return this.put(`B${this.id()} ${out} 0 V=${lim}*tanh(${gain}*(v(${p})-v(${m}))/${lim})`, new S.Amplifier(this.node(out), this.node(p), this.node(m), gain, lim)); }
}

function measure(t, v, from) {
  let lo = Infinity, hi = -Infinity, area = 0, span = 0;
  for (let i = 1; i < t.length; i++) if (t[i] >= from) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); area += (v[i] + v[i - 1]) / 2 * (t[i] - t[i - 1]); span += t[i] - t[i - 1]; }
  const mid = (lo + hi) / 2, ups = [];
  for (let i = 1; i < t.length; i++) if (t[i] >= from && v[i - 1] < mid && v[i] >= mid) ups.push(t[i - 1] + (t[i] - t[i - 1]) * (mid - v[i - 1]) / (v[i] - v[i - 1]));
  return { lo, hi, mean: area / span, f: hi - lo > 1e-3 && ups.length > 2 ? (ups.length - 1) / (ups.at(-1) - ups[0]) : 0 };
}
const say = (m) => `${m.lo.toPrecision(4)} .. ${m.hi.toPrecision(4)}, mean ${m.mean.toPrecision(4)}${m.f ? `, ${m.f.toPrecision(4)} Hz` : ''}`;

function own(c, probe, end, max, uic) {
  const e = new S.Engine(c.names.size - 1); for (const p of c.parts) e.add(p);
  e.largestStep = max; const t0 = performance.now(); e.setup();
  if (uic) e.begin(); else if (!e.operatingPoint()) return { error: 'no operating point' };
  const at = c.node(probe), t = [e.t], v = [e.x[at]];
  while (e.t < end * (1 - 1e-9)) {
    if (!e.step(end)) return { error: `stuck at ${e.t}`, ms: performance.now() - t0 };
    t.push(e.t); v.push(e.x[at]);
    if (performance.now() - t0 > 20000) return { error: `too slow, at ${e.t} of ${end}` };
  }
  return { ms: performance.now() - t0, m: measure(t, v, end * 0.6), steps: e.steps, refused: e.refused, rounds: e.rounds, size: e.size - 1, analyses: e.matrix.analyses };
}
async function ng(c, probe, end, max, uic) {
  const net = ['x', ...c.lines, ...c.models, `.tran ${max} ${end} 0 ${max}${uic ? ' uic' : ''}`, '.end'].join('\n');
  try {
    return await quiet(async () => { sim.setNetList(net); const t0 = performance.now(); const r = await sim.runSim(); const ms = performance.now() - t0;
      const d = Object.fromEntries(r.data.map((x) => [x.name, x.values])); return { ms, m: measure(d.time, d[`v(${probe.toLowerCase()})`], end * 0.6), steps: r.numPoints, end: d.time.at(-1) }; });
  } catch (e) { return { error: String(e.message).slice(0, 160) }; }
}

const circuits = {
  'Schmitt trigger, two transistors': [() => { const c = new Both(); c.V('vcc', '0', 5); c.sine('in', '0', 4, 1e3); c.R('in', 'b1', 1e4); c.R('vcc', 'c1', 4700); c.Q('c1', 'b1', 'e'); c.R('c1', 'b2', 1e4); c.R('b2', '0', 33e3); c.R('vcc', 'out', 1000); c.Q('out', 'b2', 'e'); c.R('e', '0', 220); c.C('out', '0', 1e-10); c.C('c1', '0', 1e-10); return c; }, 'out', 5e-3, 5e-6],
  'Astable multivibrator': [() => { const c = new Both(); c.V('vcc', '0', 5); c.R('vcc', 'c1', 1e3); c.R('vcc', 'c2', 1e3); c.R('vcc', 'b1', 47e3); c.R('vcc', 'b2', 47e3); c.C('c1', 'b2', 1e-8, 0.1); c.C('c2', 'b1', 1e-8); c.Q('c1', 'b1', '0'); c.Q('c2', 'b2', '0'); c.C('c1', '0', 1e-10); c.C('c2', '0', 1e-10); return c; }, 'c1', 1e-2, 5e-6, true],
  'Buck converter, MOSFET and diode': [() => { const c = new Both(); c.V('vin', '0', 12); c.pulse('g', '0', 12, 0, 1e-6, 5e-8, 4e-6, 1e-5); c.M('sw', 'g', 'vin', -1, 2, 5); c.D('0', 'sw', 1e-8, 1.05); c.C('sw', '0', 2e-10); c.L('sw', 'o', 1e-4); c.C('o', 'esr', 1e-4); c.R('esr', '0', 0.05); c.R('o', '0', 5); return c; }, 'o', 8e-3, 5e-7, true],
  'Crystal oscillator, 1 MHz, Q 10,000': [() => { const c = new Both(); c.V('vcc', '0', 5); const f = 1e6, C1 = 1e-14, L1 = 1 / ((2 * Math.PI * f) ** 2 * C1), r = 2 * Math.PI * f * L1 / 1e4; c.R('vcc', 'c', 2200); c.R('c', 'b', 330e3); c.Q('c', 'b', '0'); c.L('b', 'x1', L1); c.C('x1', 'x2', C1, 2); c.R('x2', 'c', r); c.C('b', 'c', 5e-12); c.C('b', '0', 4.7e-11); c.C('c', '0', 4.7e-11); return c; }, 'c', 2e-4, 2e-8, true],
  'CMOS ring oscillator, 11 stages': [() => { const c = new Both(); c.V('vdd', '0', 5); for (let i = 0; i < 11; i++) { const a = `n${i}`, o = `n${(i + 1) % 11}`; c.M(o, a, '0', 1, 1, 1e-3); c.M(o, a, 'vdd', -1, 1, 1e-3); c.C(o, '0', 1e-12, i % 2 ? 5 : 0); } return c; }, 'n0', 3e-7, 2e-10, true],
  'Mains supply: transformer, bridge, Zener': [() => { const c = new Both(); c.sine('m', '0', 325, 50); c.R('m', 'p', 10); const p = c.L('p', '0', 10), s = c.L('s1', 's2', 0.028); c.K(p, s, 0.999); c.D('s1', 'v'); c.D('s2', 'v'); c.D('0', 's1'); c.D('0', 's2'); c.C('v', '0', 1e-3); c.R('v', 'z', 470); c.D('0', 'z', 1e-14, 1, 5.1); c.R('z', '0', 1000); c.R('s2', '0', 1e7); return c; }, 'v', 0.3, 1e-4],
  'Voltage multiplier, 6 stages': [() => { const c = new Both(); c.sine('i', '0', 10, 1e4); let a = 'i', g = '0'; for (let k = 0; k < 6; k++) { const x = `a${k}`, y = `g${k}`; c.C(a, x, 1e-7); c.D(g, x); c.D(x, y); c.C(g, y, 1e-7); a = x; g = y; } c.R(g, '0', 1e6); return c; }, 'g5', 1.5e-2, 1e-6],
  'Audio amplifier, push-pull with feedback': [() => { const c = new Both(); c.V('vp', '0', 15); c.V('vn', '0', -15); c.sine('in', '0', 0.5, 1e3); c.A('x', 'in', 'fb', 1e5, 14); c.R('x', 'dr', 1000); c.C('dr', '0', 1e-9); c.Q('vp', 'dr', 'o', 1); c.Q('vn', 'dr', 'o', -1); c.R('o', '0', 100); c.R('o', 'fb', 9000); c.R('fb', '0', 1000); return c; }, 'o', 5e-3, 5e-6],
  'Op-amp square wave generator': [() => { const c = new Both(); c.A('x', 'p', 'n', 1e4, 5); c.R('x', 'o', 10); c.C('o', '0', 1e-9); c.R('o', 'p', 1e4); c.R('p', '0', 1e4); c.R('o', 'n', 1e4); c.C('n', '0', 1e-7, 0.1); return c; }, 'o', 2e-2, 1e-5, true],
  'Flyback: switch, coupled coils, clamp': [() => { const c = new Both(); c.V('vin', '0', 24); c.pulse('g', '0', 0, 10, 1e-6, 5e-8, 6e-6, 2e-5); const p = c.L('vin', 'd', 1e-4), s = c.L('0', 's', 2.5e-5); c.K(p, s, 0.98); c.M('d', 'g', '0', 1, 3, 2); c.C('d', '0', 2e-10); c.R('d', 'sn', 100); c.C('sn', '0', 1e-9); c.D('d', 'cl', 1e-9); c.C('cl', 'vin', 1e-7); c.R('cl', 'vin', 2200); c.D('s', 'o', 1e-8, 1.05); c.C('o', '0', 1e-4); c.R('o', '0', 10); return c; }, 'o', 6e-3, 5e-7, true],
};

const only = process.argv[2];
for (const [name, [build, probe, end, max, uic]] of Object.entries(circuits)) {
  if (only && !name.toLowerCase().includes(only)) continue;
  const c = build(); const r = await ng(c, probe, end, max, uic); let o;
  try { o = own(c, probe, end, max, uic); } catch (e) { o = { error: e.message }; }
  console.log(`\n## ${name}`);
  console.log(`  own     ${o.error ?? say(o.m)}  | ${o.ms?.toFixed(0)} ms, ${o.steps} steps, ${o.refused} refused, ${o.rounds} rounds, ${o.size} unknowns, ${o.analyses} analyses`);
  console.log(`  ngspice ${r.error ?? say(r.m)}  | ${r.ms?.toFixed(0)} ms, ${r.steps} steps`);
}
process.exit(0);
