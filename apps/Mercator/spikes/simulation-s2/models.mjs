// Spike S5: the makers' models, read and run by our own code; each in a circuit whose answer its datasheet gives. ngspice as the measuring stick.
import { readFileSync } from 'node:fs';
import { Circuit, linesOf, read } from './spice.mjs';
const F = process.argv[2]; const only = process.argv[3];
const { Simulation } = await import('eecircuit-engine');
const sim = new Simulation(); await sim.start();
const quiet = async (f) => { const keep = [console.log, console.warn, console.error]; console.log = console.warn = console.error = () => {}; try { return await f(); } finally { [console.log, console.warn, console.error] = keep; } };

// name, file, test bench, [what, probe, from the datasheet or the model's purpose], transient [end, largest step]
const T = [
  ['1N4148 onsemi', 'onsemi/1n4148.lib', 'i1 0 a 10m\nx1 a 0 1n4148wt', 'a', '0.62..1.0 V at 10 mA'],
  ['1N4148 Vishay', 'vishay/discrete/vishay_1n4148ws.txt', 'i1 0 a 10m\nx1 a 0 d1n4148ws', 'a', '0.62..1.0 V at 10 mA'],
  ['2N3904', 'onsemi/2n3904.lib', 'v1 c 0 1\ni1 0 b 60u\nr1 c d 10\nq1 d b 0 q2n3904', 'd', 'hFE 100..300 at 10 mA'],
  ['BSS138', 'onsemi/bss138.lib', 'v1 s 0 10\nr1 s d 40\nv2 g 0 10\nx1 d g 0 bss138/fai', 'd', 'RDS(on) 0.7 typ, 3.5 max ohm at 10 V'],
  ['2N7002', 'onsemi/2N7002E.LIB.TXT', 'v1 s 0 10\nr1 s d 40\nv2 g 0 10\nx1 d g 0 2n7002k', 'd', 'RDS(on) 0.86 typ, 2.5 max ohm at 10 V'],
  ['IRF540', 'vishay/discrete/sihf540.lib', 'v1 s 0 20\nr1 s d 1\nv2 g 0 10\nx1 d g 0 irf540', 'd', 'RDS(on) 0.077 max ohm at 10 V'],
  ['Si2302 a', 'vishay/discrete/si2302cd_a.txt', 'v1 s 0 3.6\nr1 s d 1\nv2 g 0 4.5\nx1 d g 0 si2302cds', 'd', 'RDS(on) 0.045 typ, 0.057 max ohm at 4.5 V'],
  ['FQD30N06', 'onsemi/fqd30n06.lib', 'v1 s 0 10\nr1 s d 1\nv2 g 0 10\nx1 d g 0 fqd30n06', 'd', 'RDS(on) 0.045 max ohm'],
  ['LM358', 'ti/lm358/lmx58_lm2904.lib', 'v1 vcc 0 12\nv2 in 0 pulse(1 3 20u 1u 1u 200u 1)\nx1 in out vcc 0 out lmx58_lm2904\nr1 out 0 10k', 'out', 'follows 1 V, then 3 V', [2e-4, 1e-6]],
  ['TL072', 'ti/tl072/TL072.301', 'v1 vcc 0 15\nv3 vee 0 -15\nv2 in 0 pulse(-5 5 2u 0.1u 0.1u 200u 1)\nx1 in out vcc vee out tl072\nr1 out 0 10k', 'out', 'follows -5 V, then 5 V', [1e-5, 1e-7]],
  ['OPA2134', 'ti/sbom264/OPAx134.LIB', 'v1 vcc 0 15\nv3 vee 0 -15\nv2 in 0 pulse(-5 5 2u 0.1u 0.1u 200u 1)\nx1 in out vcc vee out opax134\nr1 out 0 10k', 'out', 'follows -5 V, then 5 V', [1e-5, 1e-7]],
  ['LM393', 'ti/lm393/lm393.lib', 'v1 vcc 0 5\nv2 in 0 pulse(1 3 10u 0.1u 0.1u 200u 1)\nv3 ref 0 2\nx1 in ref vcc 0 out lm2903b\nr1 vcc out 5.1k', 'out', 'low (under 0.4 V), then 5 V', [3e-5, 2e-7]],
  ['LM317', 'ti/slvmc40/LM317_TRANS.LIB', 'v1 in 0 pulse(0 12 10u 100u 1u 1 2)\nx1 in adj out out lm317_trans\nr1 out adj 240\nr2 adj 0 720\nc1 out 0 1u\nr3 out 0 100', 'out', '5.0 V', [3e-3, 1e-5]],
  ['TL431 (1)', 'ti/sloj174/tl431.mod', 'v1 s 0 10\nr1 s k 1k\nx1 k 0 k tl431', 'k', '2.495 V'],
  ['TL431 (2)', 'ti/slvm071/TL431_PSPICE_AIO_30NOV2017/TL431_PSPICE/TL431.lib', 'v1 s 0 10\nr1 s k 1k\nx1 k 0 k tl431', 'k', '2.495 V'],
  ['LM2596-5', 'ti/snvma61/LM2596_5P0_TRANS.LIB', 'v1 in 0 pulse(0 12 1u 10u 1u 1 2)\nx1 in fb sw 0 0 lm2596_5p0_trans\nd1 0 sw ds\nl1 sw fb 33u\nc1 fb e 220u\nr3 e 0 0.05\nr1 fb 0 5\n', 'fb', '5.0 V', [3e-3, 1e-6]],
  ['UCC27517', 'ti/slum491/UCC27517_TRANS.LIB', 'v1 vdd 0 12\nv2 in 0 pulse(0 3.3 0.5u 5n 5n 0.5u 2u)\nx1 in 0 0 out vdd ucc27517_trans\nc1 out 0 1.8n\nr1 out 0 1meg', 'out', '0 V, then 12 V, then 0 V', [1.6e-6, 5e-9]],
  ['SN74HC00', 'ti/sclm235/SN74HC00.cir', 'v1 vcc 0 5\nv2 a 0 pulse(0 5 50n 5n 5n 100n 1)\nx1 y a vcc vcc 0 sn74hc00\nc1 y 0 50p\nr1 y 0 1meg', 'y', '5 V, then 0 V, then 5 V', [3e-7, 1e-9]],
  ['4N35', 'vishay/4n35/Spice Model_BJT_10mA/BJT_10mA.lib', 'i1 0 a 10m\nv1 c 0 10\nr1 c d 1\nx1 a 0 d 0 bjt_10ma', 'd', 'CTR 100 % min at 10 mA'],
  ['TPS54331', 'ti/slvm659/TPS54331_PSPICE_TRANS/TPS54331_TRANS.LIB', 'v1 in 0 pulse(0 12 1u 10u 1u 1 2)\nx1 boot comp en 0 ph ss in fb tps54331_trans\ncb boot ph 0.1u\nd1 0 ph ds\nl1 ph out 6.8u\nc1 out e 94u\nr3 e 0 0.01\nr1 out fb 10.2k\nr2 fb 0 3.24k\ncs ss 0 1n\nrc comp cc 29.4k\ncc cc 0 1n\ncf comp 0 47p\nrl out 0 3\nren in en 100k', 'out', '3.3 V', [1.2e-3, 2e-7]],
];
const say = (x) => (Number.isFinite(x) ? x.toPrecision(5) : String(x));
let ran = 0;
for (const [name, file, bench, probe, wanted, tran] of T) {
  if (only !== undefined && name !== only) continue;
  const bytes = readFileSync(`${F}/${file}`); let own = '', values = []; const points = tran ? [0.03, 0.3, 0.6, 1].map((x) => x * tran[0]) : [];
  const t0 = performance.now();
  try {
    const library = read(bytes); if (!library.models.has('ds')) library.models.set('ds', { name: 'ds', type: 'd', set: new Map([['is', '1u'], ['rs', '0.03'], ['cjo', '200p']]) }); if (!library.models.has('mbr340')) library.models.set('mbr340', library.models.get('ds'));
    const c = new Circuit(library).lines(bench); const e = c.start(tran?.[1] ?? 1e-6);
    const gaps = [...c.gaps]; if (gaps.length > 0) own = `NOT WHOLE: ${gaps.slice(0, 4).join('; ')}`;
    const how = c.rest(); let ok = how !== null; if (!ok) own += ` no operating point (stuck at ${say(e.t)} s);`; else if (how !== 'direct') own += ` (${how})`;
    if (ok && tran) { for (const p of points) { while (ok && e.t < p * (1 - 1e-9)) { ok = e.step(p); if (performance.now() - t0 > Number(process.env.LIMIT ?? 15) * 1000) { own += ` stopped at ${say(e.t)} s after the time limit;`; ok = false; } } if (e.failed) own += ` stuck at ${say(e.t)} s;`; if (!ok) break; values.push(c.v(probe)); } } else if (ok) values = [c.v(probe)];
    own += ` ${values.map(say).join(' ')}  [${e.size} unknowns, ${e.steps} steps, ${Math.round(performance.now() - t0)} ms]`; if (ok && gaps.length === 0) ran++;
  } catch (error) { own = `FAILED: ${error.message.slice(0, 160)}`; }
  console.log(`${name.padEnd(14)} wanted ${wanted}\n   ours    ${own.trim()}`);
  let stick;
  try {
    const net = `* t\n${bench}\n.model ds d(is=1u rs=0.03 cjo=200p)\n${linesOf(bytes).map((l) => (/^(subckt|model|ends)\b/.test(l) ? `.${l}` : l)).join('\n')}\n${tran ? `.tran ${tran[1]} ${tran[0]} 0 ${tran[1]}` : '.op'}\n.save v(${probe})\n.end\n`;
    const t1 = performance.now(); const r = await quiet(async () => { sim.setNetList(net); return Promise.race([sim.runSim(), new Promise((_, no) => { setTimeout(() => no(new Error('30 s')), 14000); })]); });
    const errors = sim.getError().filter((x) => /error|unknown|fatal|unable|no such/i.test(x)); const column = r?.data?.find((d) => d.name.toLowerCase().includes(`v(${probe})`) || d.name.toLowerCase() === probe); const time = r?.data?.[0]?.values;
    if (!column || column.values.length === 0) stick = `none: ${(errors[0] ?? 'no data').slice(0, 110)}`;
    else if (!tran) stick = say(column.values.at(-1)); else stick = points.map((p) => { const i = time.findIndex((t) => t >= p * (1 - 1e-6)); return i < 0 ? '-' : say(column.values[i]); }).join(' ');
    stick += `  [${Math.round(performance.now() - t1)} ms]`;
  } catch (error) { stick = `none: ${String(error.message).slice(0, 110)}`; }
  console.log(`   ngspice ${stick}`);
}
console.log(`Ran whole: ${ran} of ${T.length}`); process.exit(0);
