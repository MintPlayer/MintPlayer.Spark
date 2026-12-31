import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { stripTypeScriptTypes } from 'node:module';
import * as S from './out/solver.ts';

const { Simulation } = await import('eecircuit-engine');
const sim = new Simulation(); await sim.start();
const quiet = async (f) => { const keep = [console.log, console.warn, console.error]; console.log = console.warn = console.error = () => {}; try { return await f(); } finally { [console.log, console.warn, console.error] = keep; } };
const ng = (net) => quiet(async () => { sim.setNetList(net); const t0 = performance.now(); const r = await sim.runSim(); return { ms: performance.now() - t0, d: Object.fromEntries(r.data.map((x) => [x.name, x.values])) }; });
// The frequency by a rise through 1 V and then 4 V, so a spike does not count twice.
const frequency = (t, v, from) => { let armed = false; const ups = []; for (let i = 1; i < t.length; i++) { if (v[i] < 1) armed = true; if (armed && v[i] > 4) { armed = false; if (t[i] > from) ups.push(t[i]); } } return (ups.length - 1) / (ups.at(-1) - ups[0]); };
const build = (parts, nodes, max) => { const e = new S.Engine(nodes); for (const p of parts) e.add(p); e.largestStep = max; e.setup(); return e; };
const run = (e, end, at) => { const t = [], v = []; while (e.t < end * (1 - 1e-9)) { if (!e.step(end)) throw new Error(`stuck at ${e.t}`); t.push(e.t); v.push(e.x[at]); } return { t, v }; };

console.log('## Astable, frequency through 1 V then 4 V. Theory about 1420 Hz (ln((2*5-0.7-0.1)/(5-0.7)) * 47k * 10n, twice)');
for (const max of [5e-6, 1e-6]) {
  const astable = [new S.Source(1, 0, 5), new S.Resistor(1, 2, 1e3), new S.Resistor(1, 3, 1e3), new S.Resistor(1, 4, 47e3), new S.Resistor(1, 5, 47e3), new S.Capacitor(2, 5, 1e-8, 0.1), new S.Capacitor(3, 4, 1e-8, 0), new S.Bipolar(2, 4, 0, 1, 1e-14, 200, 1, 100), new S.Bipolar(3, 5, 0, 1, 1e-14, 200, 1, 100), new S.Capacitor(2, 0, 1e-10, 0), new S.Capacitor(3, 0, 1e-10, 0)];
  const e = build(astable, 5, max); e.begin(); const o = run(e, 1e-2, 2);
  const r = await ng(`x\nV1 vcc 0 5\nR1 vcc c1 1k\nR2 vcc c2 1k\nR3 vcc b1 47k\nR4 vcc b2 47k\nC1 c1 b2 10n ic=0.1\nC2 c2 b1 10n ic=0\nQ1 c1 b1 0 QN\nQ2 c2 b2 0 QN\nC3 c1 0 100p ic=0\nC4 c2 0 100p ic=0\n.model QN NPN(IS=1e-14 BF=200 BR=1 VAF=100)\n.tran ${max} 10m 0 ${max} uic\n.end`);
  console.log(`  step at most ${max}: own ${frequency(o.t, o.v, 2e-3).toFixed(1)} Hz, ngspice ${frequency(r.d.time, r.d['v(c1)'], 2e-3).toFixed(1)} Hz`);
}

console.log('## Op-amp square wave: where does it pass its limit of 5 V?');
{
  const parts = [new S.Amplifier(1, 2, 3, 1e4, 5), new S.Resistor(1, 4, 10), new S.Capacitor(4, 0, 1e-9, 0), new S.Resistor(4, 2, 1e4), new S.Resistor(2, 0, 1e4), new S.Resistor(4, 3, 1e4), new S.Capacitor(3, 0, 1e-7, 0.1)];
  const e = build(parts, 4, 1e-5); e.begin(); let shown = 0, was = [0, 0];
  while (e.t < 2e-2 && shown < 2) { const g = e.gear; e.step(2e-2); const v = e.x[4]; if (Math.abs(v) > 5.05) { shown++; console.log(`  t ${e.t.toExponential(6)} step ${e.h.toExponential(2)} euler ${g} v ${v.toFixed(3)}; before: v ${was[0].toFixed(3)}, step ${was[1].toExponential(2)}, amplifier ${e.x[1].toFixed(3)}`); } was = [v, e.h]; }
}

console.log('## Large circuits: amplifier stages behind a rectifier, 100 ms, steps of at most 10 us');
for (const count of [1, 20, 65, 130]) {
  const parts = [new S.Source(1, 0, 0).sine(10, 1e3), new S.Resistor(1, 2, 1), new S.Diode(2, 3, 1e-14, 1, 0), new S.Resistor(3, 4, 100), new S.Capacitor(4, 0, 1e-4, 0), new S.Resistor(4, 0, 1e3)];
  let net = 'x\nV1 1 0 SIN(0 10 1k)\nR1 1 2 1\nD1 2 3 DX\nR2 3 4 100\nC1 4 0 100u\nR3 4 0 1k\n.model DX D(IS=1e-14)\n.model QN NPN(IS=1e-16 BF=200 BR=1)\n', n = 4;
  for (let i = 0; i < count; i++) { const [b, c, x] = [++n, ++n, ++n];
    parts.push(new S.Resistor(4, b, 1e6), new S.Resistor(4, c, 47e3), new S.Bipolar(c, b, 0, 1, 1e-16, 200, 1, 0), new S.Capacitor(c, x, 1e-6, 0), new S.Resistor(x, 0, 1e5));
    net += `RB${i} 4 ${b} 1meg\nRC${i} 4 ${c} 47k\nQ${i} ${c} ${b} 0 QN\nCC${i} ${c} ${x} 1u\nRX${i} ${x} 0 100k\n`; }
  const e = build(parts, n, 1e-5); const t0 = performance.now(); if (!e.operatingPoint()) throw new Error('no op'); const first = performance.now() - t0; const o = run(e, 0.1, 4); const ms = performance.now() - t0;
  const r = await ng(`${net}.tran 10u 100m 0 10u\n.end`);
  console.log(`  ${e.size - 1} unknowns: own ${ms.toFixed(0)} ms (operating point ${first.toFixed(0)}), ${e.steps} steps, ${(e.rounds / e.steps).toFixed(1)} rounds a step, v ${o.v.at(-1).toFixed(4)}; ngspice ${r.ms.toFixed(0)} ms, v ${r.d['v(4)'].at(-1).toFixed(4)}`);
}

console.log('## A change while running (E15): source to 0 at 2 ms, resistor to 100 at 3 ms');
{ const source = new S.Source(1, 0, 5), r = new S.Resistor(1, 2, 1e3); const e = build([source, r, new S.Capacitor(2, 0, 1e-6, 0)], 2, 1e-5); e.begin(); run(e, 2e-3, 2); const a = e.x[2]; source.base = 0; e.jump(); run(e, 3e-3, 2); const b = e.x[2]; source.base = 5; r.ohm = 100; e.jump(); run(e, 4e-3, 2);
  const x = 5 * (1 - Math.exp(-2)), y = x * Math.exp(-1); console.log(`  own ${a.toFixed(5)} ${b.toFixed(5)} ${e.x[2].toFixed(5)}, theory ${x.toFixed(5)} ${y.toFixed(5)} ${(5 + (y - 5) * Math.exp(-10)).toFixed(5)}`); }

const ts = readFileSync('out/solver.ts', 'utf8'); const js = stripTypeScriptTypes(ts, { mode: 'transform' });
console.log(`## Size: ${(js.length / 1024).toFixed(0)} kB of JavaScript, not minified, ${(gzipSync(js).length / 1024).toFixed(1)} kB with gzip`);
process.exit(0);
