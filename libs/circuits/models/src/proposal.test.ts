import { ModelKind, ModelSetting, PartPin, PinKind, propose, settingByValue, sheetFor, type Proposal } from '@mintplayer/circuit-models/proposal';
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
const ask = (c: Case): Proposal => propose(c.name, c.prefix, c.description, c.pins.map(([gate, number, name, kind]) => new PartPin(gate, number, name, KINDS[kind] ?? PinKind.Other)));

const cases = fixture<Case[]>('proposals.json');

it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
  expect(said(ask(c))).toBe(c.want);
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

it('gives no sheet without the setting it needs, and says which one the value beside the part is', () => {
  expect(sheetFor('generic Zener diode', [])).toBeNull();
  expect(sheetFor('generic Zener diode', [new ModelSetting('volt', 0)])).toBeNull();
  expect(sheetFor('no such part', [])).toBeNull();
  expect([settingByValue('generic Zener diode'), settingByValue('generic potentiometer'), settingByValue('1N4148')]).toEqual(['volt', 'ohm', '']);
});
