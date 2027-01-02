import { fitNodes, ModelKind, ModelSetting, PartPin, PinKind, propose, settingByValue, sheetFor, type Proposal } from '@mintplayer/circuit-models/proposal';
import { fixture } from '../../testing/course';

/** What the rule says of a part. The names, prefixes and pins are those of KiCad's symbols; `want` was checked by hand with the parts' own pinouts. */
interface Case {
  readonly name: string;
  readonly prefix: string;
  readonly description: string;
  readonly pins: [gate: string, number: string, name: string, kind: string][];
  readonly want: string;
}
const KINDS: Record<string, PinKind> = { output: PinKind.Output, open: PinKind.OpenOutput, none: PinKind.Unconnected };
const kindName = (kind: ModelKind): string => Object.entries(ModelKind).find(([, value]) => value === kind)![0];

const said = (p: Proposal): string => {
  const units = [...new Set(p.nodes.map(({ unit }) => unit))].map((unit) => p.nodes.filter((n) => n.unit === unit).map((n) => `${n.node}=${n.number}`).join(' '));
  const head = [kindName(p.kind), p.part, ...p.settings.map((s) => `${s.name}=${s.value}`)].filter((word) => word !== '').join(' ');
  return `${head}${units.length === 0 ? '' : `: ${units.join(' | ')}`}${p.idle.length === 0 ? '' : ` idle ${p.idle.map(({ number }) => number).join(' ')}`}`;
};
const partPins = (c: Case): PartPin[] => c.pins.map(([gate, number, name, kind]) => new PartPin(gate, number, name, KINDS[kind] ?? PinKind.Other));
const ask = (c: Case): Proposal => propose(c.name, c.prefix, c.description, partPins(c));

const cases = fixture<Case[]>('proposals.json');

it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
  expect(said(ask(c))).toBe(c.want);
});

it.each(fixture<(Case & { nodes: string })[]>('fits.json').map((c) => [c.name, c.nodes, c] as const))('%s with a model of the nodes %s', (_name, nodes, c) => {
  const fitted = fitNodes(c.name, c.prefix, c.description, partPins(c), nodes.split(' '), true);
  expect([...new Set(fitted.map(({ unit }) => unit))].map((unit) => fitted.filter((n) => n.unit === unit).map((n) => `${n.node}=${n.number}`).join(' ')).join(' | ')).toBe(c.want);
});

it('leaves the pins open for names that say nothing, unless they may follow the usual order', () => {
  const c = fixture<(Case & { nodes: string })[]>('fits.json').find(({ nodes }) => nodes === '10 20 30')!;
  expect(fitNodes(c.name, c.prefix, c.description, partPins(c), ['10', '20', '30'], false)).toEqual([]);
});

it('proposes only parts there is a sheet for, on nodes that it has', () => {
  for (const c of cases) {
    const p = ask(c);
    if (p.kind !== ModelKind.Part) continue;
    const needed = p.settings.length > 0 ? p.settings : [new ModelSetting('volt', 5), new ModelSetting('ohm', 10000)];
    const nodes = sheetFor(p.part, needed)!.pins();
    for (const { node } of p.nodes) expect(nodes, `${c.name}: ${node}`).toContain(node);
  }
});

it('names each pin with its own gate, also where the numbers told which is which', () => {
  for (const c of cases) {
    const own = c.pins.map(([gate, number]) => `${gate}:${number}`);
    for (const { gate, number } of ask(c).nodes) expect(own, c.name).toContain(`${gate}:${number}`);
  }
  // KiCad's potentiometer has its pins' numbers for names.
  const pot = propose('R_Potentiometer', 'RV', 'Potentiometer', ['1', '2', '3'].map((n) => new PartPin('A', n, n, PinKind.Other)));
  expect(pot.nodes.map(({ node, gate, number }) => [node, gate, number])).toEqual([['a', 'A', '1'], ['w', 'A', '2'], ['b', 'A', '3']]);
  // A coil and its contact in two gates are one relay.
  const relay = propose('Relay', 'K', 'Relay', [['A', 'A1'], ['A', 'A2'], ['B', '11'], ['B', '14']].map(([gate, n]) => new PartPin(gate, n, n, PinKind.Other)));
  expect(relay.nodes.map(({ unit, gate, number }) => [unit, gate, number])).toEqual([[0, 'A', 'A1'], [0, 'A', 'A2'], [0, 'B', '11'], [0, 'B', '14']]);
});

it('gives no sheet without the setting it needs, and says which one the value beside the part is', () => {
  expect(sheetFor('generic Zener diode', [])).toBeNull();
  expect(sheetFor('generic Zener diode', [new ModelSetting('volt', 0)])).toBeNull();
  expect(sheetFor('no such part', [])).toBeNull();
  expect([settingByValue('generic Zener diode'), settingByValue('generic potentiometer'), settingByValue('1N4148')]).toEqual(['volt', 'ohm', '']);
});
