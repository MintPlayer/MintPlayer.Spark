// Spike S9: an RC clock with a Schmitt inverter, a counter, and analogue loads on its outputs.
import * as S from './out/solver.ts';
import * as D from './out/digital.ts';

function counter(bits, step) {
  // Nodes: 1 the clock's output pin, 2 its capacitor, then one per bit.
  const R = 1e4, C = 6.4e-8, low = 1.6, high = 2.7, supply = 5;
  const e = new S.Engine(2 + bits); const m = new D.Mixed(e, supply);
  const cap = new D.Signal(), clock = new D.Signal(), reset = new D.Signal(); reset.high = true;
  m.reads(2, low, high, cap);
  m.gate(D.GateKind.Not, [cap], clock, 1e-8);
  const drive = (signal, node) => { const pin = new D.OutputPin(node, 50, 6e-9); signal.pins.push(pin); e.add(pin); };
  drive(clock, 1); e.add(new S.Resistor(1, 2, R)); e.add(new S.Capacitor(2, 0, C, 0));
  // A ripple counter: each flip-flop takes its own inverse, clocked by the inverse of the one before.
  const q = []; let from = clock;
  for (let i = 0; i < bits; i++) { const out = new D.Signal(), not = new D.Signal(); m.gate(D.GateKind.FlipFlop, [not, from, reset], out, 1.5e-8); m.gate(D.GateKind.Not, [out], not, 8e-9); q.push(out); from = not;
    if (i < 4) { drive(out, 3 + i); e.add(new S.Resistor(3 + i, 0, 330)); e.add(new S.Capacitor(3 + i, 0, 1e-9, 0)); } else e.add(new S.Resistor(3 + i, 0, 1e6)); }
  e.largestStep = step; e.setup(); e.begin(); m.begin();
  const half = R * C, period = half * (Math.log((supply - low) / (supply - high)) + Math.log(high / low));
  return { e, m, q, clock, f: 1 / period, value: () => q.reduce((sum, s, i) => sum + (s.high ? 2 ** i : 0), 0) };
}
for (const [bits, step] of [[4, 1e-5], [4, 1e-4], [16, 1e-5]]) {
  const c = counter(bits, step); const end = 0.5; let rises = 0, was = false, first = 0, last = 0, skipped = 0, seen = 0;
  const t0 = performance.now();
  while (c.e.t < end * (1 - 1e-9)) {
    if (!c.m.step(end)) throw new Error(`stuck at ${c.e.t}`);
    if (c.clock.high && !was) { rises++; last = c.e.t; if (rises === 1) first = last; }
    was = c.clock.high;
    if (bits === 4 && c.m.heap.length === 0) { const v = c.value(); if (v !== seen && v !== (seen + 1) % 16) skipped++; seen = v; }
  }
  const ms = performance.now() - t0;
  console.log(`${bits} bits, steps of at most ${step}: ${((rises - 1) / (last - first)).toFixed(2)} Hz (theory ${c.f.toFixed(2)}), ${rises} rises, counter at ${c.value()} (${rises % 2 ** bits} expected), ${skipped} values skipped, bit 0 pin ${c.e.x[3].toFixed(3)} V; ${ms.toFixed(0)} ms for 500 ms, ${c.e.steps} steps, ${c.m.events} events`);
}
// Logic only: a chain of 1,000 inverters, its first one clocked.
{
  const e = new S.Engine(1); const m = new D.Mixed(e, 5); const pulse = new D.Signal(); e.add(new S.Source(1, 0, 0).pulse(5, 1e-6, 1e-8, 5e-6, 1e-5)); m.reads(1, 1.5, 3.5, pulse);
  let from = pulse; for (let i = 0; i < 1000; i++) { const out = new D.Signal(); m.gate(D.GateKind.Not, [from], out, 5e-9); from = out; }
  e.largestStep = 1e-6; e.setup(); e.begin(); m.begin(); const t0 = performance.now(); while (e.t < 1e-2 * (1 - 1e-9)) m.step(1e-2); const ms = performance.now() - t0;
  console.log(`1,000 inverters: ${m.events} events in ${ms.toFixed(0)} ms, ${(m.events / ms / 1000).toFixed(2)} million a second, ${e.steps} analogue steps`);
}
