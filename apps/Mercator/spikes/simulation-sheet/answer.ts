// Spike S1: from two sheets to the right voltages, through Mercator's own netlist and the engine of S2.
import * as Cad from '@mintplayer/mercator-cad';
import { netlist } from '@mintplayer/mercator-pcb';
import { writeFileSync } from 'node:fs';
import * as E from '../engine/out/solver';
import { EAGLE_HEAD, EAGLE_TAIL, OpenDesign } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-design-test-kit';
import { designSchematic } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-board';
import { sheetItems } from '../sheet/apps/Mercator/Mercator/ClientApp/src/app/viewer/worker/pcb-sheet';

const { PcbInstrument, PcbInstrumentKind, Line, XYZ, newEntitiesCommand, instrumentEnds } = Cad as any;

// ---- The values (D21) ----
const PREFIX: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, '': 1, R: 1, r: 1, 'Ω': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
export function value(text: string): number | null {
  const t = text.trim().replace(',', '.').replace(/\s*(?:ohms?|Ω)/i, '').replace(/^(\d+(?:\.\d+)?)\s*meg/i, '$1M');
  const m = /^(\d+(?:\.\d+)?)\s*([fpnuµμmRrkKMG]?)(\d*)\s*[FHVA]?(?=$|[\s/,;])/.exec(t);
  if (m === null || (m[3] !== '' && (m[1].includes('.') || m[2] === ''))) return null;
  return (m[3] === '' ? Number(m[1]) : Number(`${m[1]}.${m[3]}`)) * PREFIX[m[2]];
}
const table: [string, number | null][] = [['10k', 1e4], ['4k7', 4700], ['2R2', 2.2], ['100n', 1e-7], ['0.1uF', 1e-7], ['10µF 50V', 1e-5], ['1M', 1e6], ['1Meg', 1e6], ['1m', 1e-3], ['470', 470], ['470R', 470], ['100nF/50V', 1e-7], ['22 pF', 2.2e-11], ['4,7k', 4700], ['1K5', 1500], ['100 ohm', 100], ['10uH', 1e-5], ['BC547', null], ['', null], ['DNP', null], ['1N4148', null]];
const wrong = table.filter(([t, v]) => { const got = value(t); return v === null ? got !== null : got === null || Math.abs(got / v - 1) > 1e-9; });
console.log(`Values: ${table.length - wrong.length} of ${table.length} right${wrong.map(([t, v]) => `; "${t}" gives ${value(t)}, not ${v}`).join('')}`);

// ---- Two sheets, as an EAGLE file ----
const pkg = (n: number): string => `<package name="P${n}">${Array.from({ length: n }, (_, i) => `<smd name="${i + 1}" x="${i * 1.27}" y="0" dx="0.6" dy="1.5" layer="1"/>`).join('')}</package>`;
const two = (name: string, prefix: string, a = '1', b = '2'): string => `<deviceset name="${name}" prefix="${prefix}" uservalue="yes"><gates><gate name="G$1" symbol="TWO${a}${b}" x="0" y="0"/></gates><devices><device name="" package="P2"><connects><connect gate="G$1" pin="${a}" pad="1"/><connect gate="G$1" pin="${b}" pad="2"/></connects><technologies><technology name=""/></technologies></device></devices></deviceset>`;
const twoPins = (a: string, b: string): string => `<symbol name="TWO${a}${b}"><pin name="${a}" x="-5.08" y="0" length="short" direction="pas"/><pin name="${b}" x="5.08" y="0" length="short" direction="pas" rot="R180"/></symbol>`;
const supply = (name: string): string => `<deviceset name="${name}"><gates><gate name="1" symbol="${name}" x="0" y="0"/></gates><devices><device name=""><technologies><technology name=""/></technologies></device></devices></deviceset>`;
const LIB = `<libraries><library name="x"><packages>${pkg(2)}${pkg(8)}</packages><symbols>${twoPins('1', '2')}${twoPins('A', 'C')}
<symbol name="OP"><pin name="+IN" x="-5.08" y="2.54" length="short" direction="in"/><pin name="-IN" x="-5.08" y="-2.54" length="short" direction="in"/><pin name="OUT" x="5.08" y="0" length="short" direction="out" rot="R180"/></symbol>
<symbol name="PWR"><pin name="V+" x="0" y="5.08" length="short" direction="pwr" rot="R270"/><pin name="V-" x="0" y="-5.08" length="short" direction="pwr" rot="R90"/></symbol>
<symbol name="GND"><pin name="GND" x="0" y="2.54" length="short" direction="sup" rot="R270"/></symbol><symbol name="+9V"><pin name="+9V" x="0" y="-2.54" length="short" direction="sup" rot="R90"/></symbol></symbols>
<devicesets>${two('R', 'R')}${two('C', 'C')}${two('LED', 'LED', 'A', 'C')}${supply('GND')}${supply('+9V')}
<deviceset name="LM358" prefix="IC"><gates><gate name="A" symbol="OP" x="0" y="0"/><gate name="B" symbol="OP" x="0" y="20"/><gate name="P" symbol="PWR" x="30" y="0"/></gates><devices><device name="" package="P8"><connects><connect gate="A" pin="+IN" pad="3"/><connect gate="A" pin="-IN" pad="2"/><connect gate="A" pin="OUT" pad="1"/><connect gate="B" pin="+IN" pad="5"/><connect gate="B" pin="-IN" pad="6"/><connect gate="B" pin="OUT" pad="7"/><connect gate="P" pin="V+" pad="8"/><connect gate="P" pin="V-" pad="4"/></connects><technologies><technology name=""/></technologies></device></devices></deviceset></devicesets></library></libraries>`;
type Placed = [name: string, set: string, value: string, sheet: number, gates: Record<string, [number, number]>];
const PARTS: Placed[] = [
  ['R1', 'R', '10k', 1, { 'G$1': [20, 100] }], ['R2', 'R', '10k', 1, { 'G$1': [20, 60] }], ['C1', 'C', '100n', 1, { 'G$1': [20, 40] }],
  ['R3', 'R', '30k', 2, { 'G$1': [20, 100] }], ['R4', 'R', '10k', 2, { 'G$1': [20, 60] }], ['R5', 'R', '20k', 2, { 'G$1': [100, 60] }], ['R6', 'R', '10k', 2, { 'G$1': [60, 60] }], ['R7', 'R', '1k', 2, { 'G$1': [140, 100] }], ['LED1', 'LED', 'red', 2, { 'G$1': [180, 100] }],
  ['G1', 'GND', '', 1, { 1: [60, 20] }], ['G2', 'GND', '', 2, { 1: [60, 20] }], ['P1', '+9V', '', 1, { 1: [60, 140] }],
];
const at: Record<string, [number, number]> = {}; for (const [n, , , , g] of PARTS) for (const [gate, p] of Object.entries(g)) at[`${n}/${gate}`] = p;
const PIN: Record<string, [number, number]> = { 1: [-5.08, 0], 2: [5.08, 0], A: [-5.08, 0], C: [5.08, 0], GND: [0, 2.54], '+9V': [0, -2.54], '+IN': [-5.08, 2.54], '-IN': [-5.08, -2.54], OUT: [5.08, 0], 'V+': [0, 5.08], 'V-': [0, -5.08] };
at['IC1/A'] = [80, 100]; at['IC1/P'] = [120, 100]; at['IC1/B'] = [100, 100];
const place = (ref: string): [number, number] => { const [part, gate, pin] = ref.split('/'); const [x, y] = at[`${part}/${gate}`]; return [x + PIN[pin][0], y + PIN[pin][1]]; };
// Each net per sheet: its pins; a label of its name on each (no wires cross that way), and one real wire where there are two.
const NETS: [string, number, string[]][] = [
  ['+9V', 1, ['P1/1/+9V', 'R1/G$1/1', 'IC1/P/V+']], ['GND', 1, ['G1/1/GND', 'R2/G$1/2', 'C1/G$1/2', 'IC1/P/V-']], ['MID', 1, ['R1/G$1/2', 'R2/G$1/1', 'C1/G$1/1', 'IC1/A/+IN']], ['REF', 1, ['IC1/A/OUT', 'IC1/A/-IN']],
  ['REF', 2, ['R3/G$1/1']], ['DIV', 2, ['R3/G$1/2', 'R4/G$1/1', 'IC1/B/+IN']], ['GND', 2, ['G2/1/GND', 'R4/G$1/2', 'R6/G$1/1', 'LED1/G$1/C']], ['FB', 2, ['R6/G$1/2', 'R5/G$1/1', 'IC1/B/-IN']], ['OUT', 2, ['R5/G$1/2', 'IC1/B/OUT', 'R7/G$1/1']], ['LEDA', 2, ['R7/G$1/2', 'LED1/G$1/A']],
];
const sheetXml = (n: number): string => `<sheet><plain></plain><instances>${PARTS.filter((p) => p[3] === n).flatMap(([name, , , , g]) => Object.entries(g).map(([gate, [x, y]]) => `<instance part="${name}" gate="${gate}" x="${x}" y="${y}"/>`)).join('')}${(n === 1 ? ['A', 'P'] : ['B']).map((g) => `<instance part="IC1" gate="${g}" x="${at[`IC1/${g}`][0]}" y="${at[`IC1/${g}`][1]}"/>`).join('')}</instances><busses></busses><nets>${NETS.filter((x) => x[1] === n).map(([name, , pins]) => `<net name="${name}" class="0">${pins.map((ref) => { const [part, gate, pin] = ref.split('/'); const [x, y] = place(ref); const s = pin === "+IN" || pin === "V+" ? -7 : 7; return `<segment><pinref part="${part}" gate="${gate}" pin="${pin}"/><wire x1="${x}" y1="${y}" x2="${x}" y2="${y - s}" width="0.15" layer="91"/><label x="${x}" y="${y - s}" size="1.778" layer="95" xref="${name === 'REF' ? 'yes' : 'no'}"/></segment>`; }).join('')}</net>`).join('')}</nets></sheet>`;
const xml = `${EAGLE_HEAD}<schematic>${LIB}<parts>${PARTS.map(([name, set, v]) => `<part name="${name}" library="x" deviceset="${set}" device="" value="${v}"/>`).join('')}<part name="IC1" library="x" deviceset="LM358" device=""/></parts><sheets>${sheetXml(1)}${sheetXml(2)}</sheets></schematic>${EAGLE_TAIL}`;

const o = new OpenDesign(xml);
// ---- The supply and a voltmeter, placed as instruments on the first sheet and the second ----
let next = 0x900000;
async function put(sheet: number, ...entities: any[]): Promise<void> {
  const owner = [...o.host.view.sheetOwners][sheet]; const [first] = [...(await sheetItems(o.host, owner)).values()];
  for (const e of entities) { e.handle = next++; e.owner = (first.entity as any).owner; e.layer = (first.entity as any).layer; }
  await (o as any).run(owner, newEntitiesCommand('Place', entities));
}
const wire = (a: readonly [number, number], b: readonly [number, number]): any => { const l = new Line(); l.startPoint = new XYZ(a[0], a[1], 0); l.endPoint = new XYZ(b[0], b[1], 0); l.pcb = Object.assign(new (Cad as any).PcbShape(), { wire: true }); return l; };
const instrument = (kind: number, name: string, x: number, y: number, level = 0): any => Object.assign(new PcbInstrument(), { kind, name, level, location: new XYZ(x, y, 0) });
const down = ([x, y]: [number, number]): [number, number] => [x, y - 7];
const sup = instrument(PcbInstrumentKind.Supply, 'XV1', 60, 200, 9); const [s1, s2] = instrumentEnds(sup);
await put(0, sup, wire(s1, down(place('R1/G$1/1'))), wire(s2, down(place('R2/G$1/2'))));
const meter = instrument(PcbInstrumentKind.Voltmeter, 'XMM1', 60, 200); const [m1, m2] = instrumentEnds(meter);
await put(1, meter, wire(m1, down(place('IC1/B/OUT'))), wire(m2, down(place('R4/G$1/2'))));

// ---- The circuit builder: nets to nodes, parts to elements ----
const { schematic, index, parts } = await designSchematic(o.host, o.document, new Map(), true);
const nets = netlist(schematic).nets; const node = new Map<number, number>(); const names: string[] = [];
const grounds = nets.filter((n) => n.labels.some((l) => index.grounds.has(l))); console.log(`Nets ${nets.length}, grounds: ${grounds.map((n) => n.name).join(', ') || 'none'}`);
let count = 0; for (const net of nets) { const k = net === grounds[0] ? 0 : ++count; names[k] = net.name; for (const pin of net.pins) node.set(pin, k); }
const engine = new E.Engine(count); const left: string[] = [];
const pins = new Map<string, number>(); for (const pin of schematic.pins) pins.set(`${pin.part}/${pin.gate}/${pin.name}`, node.get(pin.id)!);
for (const part of parts.values()) {
  const component = o.design.components.find((c) => c.id === part.component)!;
  const text = part.parameters.find((p) => p.name === 'Value')?.value ?? component.parameters.find((p) => p.name === 'Value')?.value ?? '';
  const n = (gate: string, pin: string): number => { const k = pins.get(`${part.id}/${gate}/${pin}`); if (k === undefined) throw new Error(`${part.designator} ${gate}.${pin} is on no net`); return k; };
  const v = value(text);
  if (/^R\d/.test(part.designator) && v !== null) engine.add(new E.Resistor(n('G$1', '1'), n('G$1', '2'), v));
  else if (/^C\d/.test(part.designator) && v !== null) engine.add(new E.Capacitor(n('G$1', '1'), n('G$1', '2'), v, 0));
  else if (/^LED/.test(part.designator)) engine.add(new E.Diode(n('G$1', 'A'), n('G$1', 'C'), 1e-18, 1.9, 0));
  else if (/LM358/.test(component.name)) for (const g of ['A', 'B']) engine.add(new E.Amplifier(n(g, 'OUT'), n(g, '+IN'), n(g, '-IN'), 1e5, 7.5));
  else left.push(`${part.designator} (${component.name}, "${text}")`);
}
for (const { entity, pins: [a, b] } of index.instruments.values()) if ((entity as any).kind === PcbInstrumentKind.Supply) engine.add(new E.Source(node.get(a)!, node.get(b)!, (entity as any).level)); else if ((entity as any).kind === PcbInstrumentKind.Voltmeter) engine.add(new E.Resistor(node.get(a)!, node.get(b)!, 1e7));
engine.setup(); console.log(`Operating point ${engine.operatingPoint()}, not simulated: ${left.join(', ') || 'none'}`);
const expected: Record<string, number> = { '+9V': 9, MID: 4.5, REF: 4.5, DIV: 1.125, FB: 1.125, OUT: 3.375 };
names.forEach((name, k) => { const net = nets.find((x) => x.name === name)!; console.log(`  ${name.padEnd(8)} ${engine.x[k].toFixed(4)} V${name in expected ? ` (worked out by hand: ${expected[name]})` : ''}, on ${new Set(net.wires.map((w) => index.handles.get(w))).size} wires of the sheets`); });
for (const { entity, pins: [a, b] } of index.instruments.values()) if ((entity as any).kind === PcbInstrumentKind.Voltmeter) console.log(`  ${(entity as any).name} reads ${(engine.x[node.get(a)!] - engine.x[node.get(b)!]).toFixed(4)} V`);

// ---- Saved, for an older page to open ----
const records: any = await o.records();
writeFileSync('../sheet-scripts/records.json', JSON.stringify({ ...records, records: [...records.records] }, (_, x) => (typeof x === 'bigint' ? { $big: x.toString() } : x instanceof Map ? { $map: [...x] } : x)));
console.log(`Records kept: ${[...records.records].length}, keys ${Object.keys(records).join(' ')}`);
process.exit(0);
