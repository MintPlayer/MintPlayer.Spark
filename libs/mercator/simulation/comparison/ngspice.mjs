// Writes ngspice.json: what ngspice answers to the circuits of circuits.ts that have no formula, read off as our instruments do. ngspice is run here and
// is no part of the repository. It is run by hand, like libs/circuits/fixtures/record.mjs.
//
// Usage: node libs/mercator/simulation/comparison/ngspice.mjs <path to eecircuit-engine.mjs>
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { Simulation } = await import(pathToFileURL(process.argv[2]).href);

async function ngspice(netlist, analysis) {
  const sim = new Simulation();
  const log = [console.log, console.warn, console.error];
  console.log = console.warn = console.error = () => {};
  try {
    await sim.start();
    sim.setNetList(`test\n.options temp=27 tnom=27 gmin=1e-12 reltol=1e-5\n${netlist}\n${analysis}\n.end\n`);
    const result = await sim.runSim();
    return (name) => {
      const i = result.variableNames.findIndex((x) => x.toLowerCase() === name);
      if (i < 0) throw new Error(`${name} is not in ${result.variableNames}`);
      return result.data[i].values;
    };
  } finally {
    [console.log, console.warn, console.error] = log;
  }
}
const round = (x) => Number(x.toPrecision(6));

/** Mean, AC, lowest, highest and frequency between two moments, over whole periods of `period`. */
function measure(t, v, from, to) {
  let [area, squares, low, high] = [0, 0, Infinity, -Infinity];
  const ups = [];
  const inside = [];
  for (let i = 1; i < t.length; i++) if (t[i - 1] >= from && t[i] <= to) inside.push(i);
  for (const i of inside) {
    const dt = t[i] - t[i - 1];
    area += (dt * (v[i] + v[i - 1])) / 2;
    squares += (dt * (v[i] ** 2 + v[i] * v[i - 1] + v[i - 1] ** 2)) / 3;
    low = Math.min(low, v[i]);
    high = Math.max(high, v[i]);
  }
  const middle = (low + high) / 2;
  for (const i of inside) if (v[i - 1] < middle && v[i] >= middle) ups.push(t[i - 1] + ((t[i] - t[i - 1]) * (middle - v[i - 1])) / (v[i] - v[i - 1]));
  const span = t[inside.at(-1)] - t[inside[0] - 1];
  const mean = area / span;
  return { mean, ac: Math.sqrt(Math.max(0, squares / span - mean * mean)), low, high, hertz: (ups.length - 1) / (ups.at(-1) - ups[0]) };
}

const D = '.model dcmp d(is=1e-14 n=1 rs=0.1 cjo=10p tt=5n)';
const Q = '.model qcmp npn(is=1e-14 bf=200 vaf=100 cje=10p cjc=4p tf=0.4n)';
const M = '.model mcmp nmos(level=1 vto=2 kp=0.5 lambda=0.01)';
const out = {};

{
  const read = await ngspice(`v1 in 0 sin(0 10 50)\nd1 in out dcmp\nc1 out 0 100u\nr1 out 0 1k\n${D}`, '.tran 10u 0.7 0 10u');
  const { mean, ac, high, low } = measure(read('time'), read('v(out)'), 0.5, 0.7);
  out.rectifier = [mean, ac, high, low].map(round);
}
{
  const amplifier = `v1 vcc 0 12\nvin in 0 0 ac 1\nc1 in b 10u\nr1 vcc b 47k\nr2 b 0 10k\nrc vcc c 4.7k\nre e 0 1k\nce e 0 100u\nq1 c b e qcmp\n${Q}`;
  const rest = await ngspice(amplifier, '.op');
  const swept = await ngspice(amplifier, '.ac dec 200 1 100meg');
  const hertz = swept('frequency').map((x) => x.real ?? x);
  const gain = swept('v(c)').map(({ real, img }) => 20 * Math.log10(Math.hypot(real, img)));
  const best = Math.max(...gain);
  const past = (up) => {
    const i = gain.findIndex((g, k) => k > 0 && (up ? gain[k - 1] < best - 3.0103 && g >= best - 3.0103 : gain[k - 1] > best - 3.0103 && g <= best - 3.0103));
    return hertz[i - 1] * (hertz[i] / hertz[i - 1]) ** ((best - 3.0103 - gain[i - 1]) / (gain[i] - gain[i - 1]));
  };
  out.amplifier = [rest('v(c)')[0], rest('v(b)')[0], rest('v(e)')[0], best, past(true), past(false)].map(round);
}
{
  const read = await ngspice(`v1 vdd 0 12\nvg g 0 pulse(0 10 0 0.1u 0.1u 49.9u 100u)\nr1 vdd x 10\nl1 x d 1m\nd1 d vdd dcmp\nm1 d g 0 0 mcmp\n${D}\n${M}`, '.tran 0.05u 12m 0 0.05u');
  const drain = measure(read('time'), read('v(d)'), 0.01, 0.012);
  const x = measure(read('time'), read('v(x)'), 0.01, 0.012);
  out.mosfet = [drain.high, x.low, x.high, x.mean].map(round);
}
{
  const read = await ngspice(
    `v1 vcc 0 pulse(0 5 0 1u 1u 1 2)\nr1 vcc c1 1k\nr2 vcc b2 47k\nr3 vcc b1 47k\nr4 vcc c2 1k\nca c1 b2 10n\ncb c2 b1 15n\nq1 c1 b1 0 qcmp\nq2 c2 b2 0 qcmp\n${Q}`, '.tran 0.2u 0.1 0 0.2u');
  const c1 = measure(read('time'), read('v(c1)'), 0.05, 0.1);
  const b1 = measure(read('time'), read('v(b1)'), 0.05, 0.1);
  out.oscillator = [c1.hertz, c1.high, b1.low].map(round);
}

writeFileSync(new URL('ngspice.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(out);
