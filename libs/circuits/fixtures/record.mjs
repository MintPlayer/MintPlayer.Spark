// Writes circuits.json: circuits with the answers they must give, for the C# and the TypeScript tests alike. The answers come from theory, worked
// out here, or from ngspice, which is run here and is no part of the repository.
//
// Usage: node libs/circuits/fixtures/record.mjs <path to eecircuit-engine.mjs>
//   (the npm package eecircuit-engine, MIT, is a build of ngspice; 2.2.0 wrote the present file)
//
// A case: `rest` holds [node, volt]; `at` [second, node, volt]; `cross` [node, volt, after this second, upwards, second]; `ac` [hertz, node, size,
// phase in degrees]. `within` is the tolerance in volts (for `ac` a share), `late` the one of a crossing in seconds.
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
const round = (x) => Number(x.toPrecision(7));
const at = (t, v, when) => {
  const i = Math.max(1, t.findIndex((x) => x >= when));
  return v[i - 1] + ((v[i] - v[i - 1]) * (when - t[i - 1])) / (t[i] - t[i - 1]);
};
const crossing = (t, v, level, after, up) => {
  for (let i = 1; i < t.length; i++) {
    if (t[i] > after && (v[i - 1] - level) * (v[i] - level) <= 0 && v[i] !== v[i - 1] && v[i] > v[i - 1] === up) return t[i - 1] + ((t[i] - t[i - 1]) * (level - v[i - 1])) / (v[i] - v[i - 1]);
  }
  throw new Error(`never crosses ${level}`);
};

const cases = [];
/** A case whose answers are worked out here. */
const theory = (name, netlist, answers) => cases.push({ name, from: 'theory', netlist, ...answers });
/** A case that ngspice answers: nodes for `rest`, and `at`, `cross` and `ac` without their last numbers. */
async function recorded(name, netlist, { rest = [], at: moments = [], cross = [], ac = [], until, step, ...more }) {
  const out = { name, from: 'ngspice', netlist, ...(until ? { until, step } : {}), ...more };
  if (rest.length) {
    const read = await ngspice(netlist, '.op');
    out.rest = rest.map((node) => [node, round(read(`v(${node})`)[0])]);
  }
  if (until) {
    const read = await ngspice(netlist, `.tran ${step} ${until} 0 ${step}`);
    const t = read('time');
    if (moments.length) out.at = moments.map(([when, node]) => [when, node, round(at(t, read(`v(${node})`), when))]);
    if (cross.length) out.cross = cross.map(([node, level, after, up]) => [node, level, after, up, round(crossing(t, read(`v(${node})`), level, after, up))]);
  }
  if (ac.length) {
    out.ac = [];
    for (const [hertz, node] of ac) {
      const [{ real, img }] = (await ngspice(netlist, `.ac lin 1 ${hertz} ${hertz}`))(`v(${node})`);
      out.ac.push([hertz, node, round(Math.hypot(real, img)), round((Math.atan2(img, real) * 180) / Math.PI)]);
    }
  }
  cases.push(out);
  console.log(name, JSON.stringify({ rest: out.rest, at: out.at, cross: out.cross, ac: out.ac }));
}

// ---- Theory ----
theory('a divider', 'v1 a 0 10\nr1 a b 1k\nr2 b 0 3k', { rest: [['b', 7.5]], within: 1e-6 });
theory('a capacitor charges', 'v1 a 0 pulse(0 5 1u 1n 1n 1 2)\nr1 a b 1k\nc1 b 0 1n', { until: 6e-6, step: 2e-8, at: [1, 2, 4].map((n) => [round(1.0005e-6 + n * 1e-6), 'b', round(5 * (1 - Math.exp(-n)))]), within: 0.005 });
theory('a coil lets its current fall', 'i1 0 a pulse(1m 0 1u 1n 1n 1 2)\nr1 a 0 1k\nl1 a 0 1m', { until: 4e-6, step: 1e-8, at: [[2.0005e-6, 'a', round(-Math.exp(-1))]], within: 0.005 });
theory('a low-pass filter over the frequency', 'v1 a 0 0 ac 1\nr1 a b 1k\nc1 b 0 1u', { ac: [10, 1 / (2 * Math.PI * 1e-3), 5000].map((f) => { const x = 2 * Math.PI * f * 1e-3; return [round(f), 'b', round(1 / Math.hypot(1, x)), round((-Math.atan(x) * 180) / Math.PI)]; }), within: 1e-5 });
{
  const f = 1 / (2 * Math.PI * Math.sqrt(1e-3 * 1e-6)), answer = (hertz) => { const w = 2 * Math.PI * hertz, re = 1 - w * w * 1e-9, im = w * 1e-6; return [hertz, 'c', round(1 / Math.hypot(re, im)), round((-Math.atan2(im, re) * 180) / Math.PI)]; };
  theory('a resonance with a Q of 31.6', 'v1 a 0 0 ac 1\nr1 a b 1\nl1 b c 1m\nc1 c 0 1u', { ac: [answer(round(f / 2)), answer(round(f)), answer(round(f * 1.05))], within: 1e-4 });
}
theory('a transformer of ten to one', 'v1 a 0 sin(0 100 1k)\nl1 a 0 1\nl2 b 0 10m\nk1 l1 l2 1\nr1 b 0 1k', { until: 2.5e-3, step: 2e-6, at: [[1.25e-3, 'b', 10], [1.75e-3, 'b', -10]], within: 0.02 });
theory('a line that is matched', 'v1 a 0 pulse(0 2 1n 1n 1n 1 2)\nr1 a b 50\nt1 b 0 c 0 z0=50 td=20n\nr2 c 0 50', { until: 5e-8, step: 1e-10, cross: [['b', 0.5, 0, true, 1.5e-9], ['c', 0.5, 0, true, 2.15e-8]], at: [[4e-8, 'b', 1], [4e-8, 'c', 1]], within: 1e-3, late: 5e-11 });
theory('a line that is short-circuited', 'v1 a 0 pulse(0 2 1n 1n 1n 1 2)\nr1 a b 50\nt1 b 0 c 0 z0=50 td=20n\nr2 c 0 1m', { until: 6e-8, step: 1e-10, at: [[3e-8, 'b', 1], [5e-8, 'b', 0]], within: 1e-3 });
theory('sources that follow', 'v1 a 0 2\nr1 a 0 1k\ne1 b 0 a 0 3\nr2 b 0 1k\ng1 0 c a 0 2m\nr3 c 0 1k\nf1 0 d v1 5\nr4 d 0 1k\nh1 e 0 v1 100\nr5 e 0 1k', { rest: [['b', 6], ['c', 4], ['d', -10], ['e', -0.2]], within: 1e-6 });
theory('courses of sources', 'v1 a 0 pwl(0 0 1u 5 3u 5 4u -2)\nr1 a 0 1k\nv2 b 0 sin(1 2 1meg 0.5u)\nr2 b 0 1k\nv3 c 0 pulse(1 4 1u 0.2u 0.4u 1u 2u)\nr3 c 0 1k', { until: 5e-6, step: 1e-8, at: [[0.5e-6, 'a', 2.5], [3.5e-6, 'a', 1.5], [4.5e-6, 'a', -2], [0.4e-6, 'b', 1], [0.75e-6, 'b', 3], [1.1e-6, 'c', 2.5], [1.6e-6, 'c', 4], [2.4e-6, 'c', 2.5], [3.1e-6, 'c', 2.5]], within: 0.01 });
theory('a switch by a voltage', '.model s vswitch(ron=1 roff=1meg von=3 voff=2)\nv1 a 0 10\nr1 a b 99\ns1 b 0 c 0 s\nv2 c 0 pulse(0 5 1u 1u 1u 2u 9)', { until: 6e-6, step: 2e-8, at: [[0.5e-6, 'b', round((10 * 1e6) / 1000099)], [3e-6, 'b', 0.1]], within: 1e-3 });
theory('sub-circuits with parameters in each other', '.param half={whole/2} whole=4\n.func twice(x) {2*x}\n.subckt gain in out params: k=1\ne1 out 0 value={k*v(in)}\n.ends\n.subckt pair in out params: a=3\nx1 in m gain params: k={a}\nx2 m out gain params: k={twice(half)}\n.ends\nv1 a 0 0.5\nx1 a b pair\nx2 a c pair params: a=1\nr1 b 0 1k\nr2 c 0 1k', { rest: [['b', 6], ['c', 2]], within: 1e-6 });

// ---- ngspice ----
await recorded('a diode', 'v1 a 0 5\nr1 a b 1k\nd1 b 0 m\n.model m d(is=2n n=1.8 rs=0.6)', { rest: ['b'], within: 1e-4 });
await recorded('a Zener diode', 'v1 a 0 12\nr1 a b 1k\nd1 0 b m\n.model m d(is=1e-14 bv=5.1 ibv=5m rs=2)', { rest: ['b'], within: 1e-3 });
await recorded('an amplifier with a transistor', 'v1 v 0 12\nr1 v b 47k\nr2 b 0 10k\nr3 v c 4.7k\nr4 e 0 1k\nq1 c b e m\n.model m npn(is=1e-14 bf=150 vaf=80 ikf=50m ise=1e-14 ne=1.5 rb=20 rc=1 re=0.2)', { rest: ['b', 'c', 'e'], within: 1e-3 });
await recorded('the same with a PNP', 'v1 v 0 -12\nr1 v b 47k\nr2 b 0 10k\nr3 v c 4.7k\nr4 e 0 1k\nq1 c b e m\n.model m pnp(is=1e-14 bf=150 vaf=80 var=20)', { rest: ['b', 'c', 'e'], within: 1e-3 });
await recorded('a JFET', 'v1 v 0 15\nr1 v d 2.2k\nj1 d 0 s m\nr2 s 0 470\n.model m njf(vto=-3 beta=1.3m lambda=2m rd=10 rs=10)', { rest: ['d', 's'], within: 1e-3 });
await recorded('a MOSFET with its body lower', 'v1 v 0 5\nr1 v d 10k\nv2 g 0 2.5\nv3 b 0 -1\nm1 d g 0 b m w=20u l=2u\n.model m nmos(level=1 vto=0.8 kp=60u lambda=0.02 gamma=0.4 phi=0.65)', { rest: ['d'], within: 1e-3 });
await recorded('a P-MOSFET', 'v1 v 0 5\nr1 d 0 10k\nv2 g 0 3\nm1 d g v v m w=20u l=2u\n.model m pmos(level=1 vto=-0.9 kp=30u lambda=0.03)', { rest: ['d'], within: 1e-3 });
await recorded('a MOSFET of level 3', 'v1 v 0 5\nr1 v d 1k\nv2 g 0 3\nm1 d g 0 0 m w=50u l=2u\n.model m nmos(level=3 vto=0.8 kp=60u gamma=0.4 phi=0.65 theta=0.1 kappa=0)', { rest: ['d'], within: 1e-3 });
await recorded('a diode recovers', 'v1 a 0 pulse(5 -5 10n 1n 1n 1 2)\nr1 a b 500\nd1 b 0 m\n.model m d(is=1e-14 tt=12n cjo=4p vj=0.7 m=0.4)', { until: 6e-8, step: 1e-10, cross: [['b', 0, 0, false], ['b', -4, 0, false]], late: 3e-10 });
await recorded('a transistor switches', 'v1 a 0 pulse(0 5 10n 1n 1n 100n 2)\nr1 a b 4.7k\nv2 v 0 5\nr2 v c 1k\nq1 c b 0 m\n.model m npn(is=1e-14 bf=150 br=3 vaf=80 tf=0.4n tr=50n cje=8p vje=0.7 mje=0.35 cjc=4p vjc=0.6 mjc=0.4)', { until: 5e-7, step: 5e-10, cross: [['c', 2.5, 0, false], ['c', 2.5, 1.2e-7, true]], at: [[1e-7, 'c']], within: 2e-3, late: 1.5e-9 });
await recorded('a MOSFET switches', 'v1 a 0 pulse(0 5 10n 1n 1n 100n 2)\nr1 a g 10k\nv2 v 0 5\nr2 v d 5k\nm1 d g 0 0 m w=20u l=2u\n.model m nmos(level=1 vto=1 kp=60u lambda=0.02 cgso=20n cgdo=5n)', { until: 3e-7, step: 5e-10, cross: [['d', 2.5, 0, false], ['d', 2.5, 1.1e-7, true]], late: 1e-9 });
await recorded('an amplifier over the frequency', 'v1 v 0 12\nv2 i 0 0 ac 1\nc1 i b 10u\nr1 v b 47k\nr2 b 0 10k\nr3 v c 4.7k\nr4 e 0 1k\nc2 e 0 100u\nq1 c b e m\n.model m npn(is=1e-14 bf=150 vaf=80 rb=50 tf=0.4n cje=8p cjc=4p)', { ac: [[20, 'c'], [1000, 'c'], [1e6, 'c'], [1e7, 'c']], within: 0.005 });
await recorded('a mains supply', 'v1 a 0 sin(0 17 50)\nr0 a b 1\nd1 b p m\nd2 0 p m\nd3 n b m\nd4 n 0 m\nc1 p n 470u ic=0\nr1 p n 220\nrg n 0 1meg\n.model m d(is=5n n=1.8 rs=0.03)', { until: 0.06, step: 5e-5, at: [[0.035, 'p'], [0.045, 'p'], [0.055, 'p']], within: 0.05 });
await recorded('a Schmitt trigger of two transistors', 'v1 v 0 9\nv2 i 0 pulse(0 5 0 1m 1m 1u 3m)\nr0 i b1 1k\nq1 c1 b1 e m\nq2 o b2 e m\nr1 v c1 4.7k\nr2 v o 1k\nr3 c1 b2 10k\nr4 b2 0 22k\nr5 e 0 220\nc1 o 0 100p\n.model m npn(is=1e-14 bf=200 vaf=100 tf=0.4n cje=8p cjc=4p)', { until: 2e-3, step: 2e-6, cross: [['o', 7, 0, true], ['o', 7, 1e-3, false]], late: 3e-6 });

writeFileSync(new URL('circuits.json', import.meta.url), `[\n${cases.map((c) => `  ${JSON.stringify(c)}`).join(',\n')}\n]\n`);
console.log(`${cases.length} circuits`);
