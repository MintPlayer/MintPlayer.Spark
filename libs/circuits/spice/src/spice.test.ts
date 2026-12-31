import { SmallSignal } from '@mintplayer/circuit-solver/sweeps';
import { Circuit } from '@mintplayer/circuit-spice/circuit';
import { Library } from '@mintplayer/circuit-spice/library';
import { placeOffer, problemsOf } from '@mintplayer/circuit-spice/offers';
import { Trouble } from '@mintplayer/circuit-spice/problems';
import { partValue, spiceNumber } from '@mintplayer/circuit-spice/values';
import { at, circuitOf, crossing, fixture, run } from '../../testing/course';

interface Case {
  readonly name: string;
  readonly from: string;
  readonly netlist: string;
  readonly rest?: [string, number][];
  readonly until?: number;
  readonly step?: number;
  readonly at?: [number, string, number][];
  readonly cross?: [string, number, number, boolean, number][];
  readonly ac?: [number, string, number, number][];
  readonly within?: number;
  readonly late?: number;
}
interface Texts {
  readonly values: [string, number | null, string, string][];
  readonly numbers: [string, number | null][];
  readonly formulas: [string, number, string][];
  readonly refused: [string, string, string, keyof typeof Trouble, string][];
  readonly offers: [string, string[]][];
}
const texts = fixture<Texts>('texts.json');
/** Within a tolerance, with both numbers in the message. */
const near = (got: number, wanted: number, within: number, what: string): void => expect(Math.abs(got - wanted), `${what}: ${got}, wanted ${wanted}`).toBeLessThanOrEqual(within);

it.each(fixture<Case[]>('circuits.json').map((c) => [c.name, c.from, c] as const))('%s, beside %s', (_name, _from, c) => {
  const within = c.within ?? 0;
  if (c.rest) {
    const { circuit, engine } = circuitOf(c.netlist);
    expect(engine.operatingPoint()).toBe(true);
    for (const [node, volt] of c.rest) near(circuit.voltage(node), volt, within, node);
  }
  if (c.until && c.step) {
    const course = run(c.netlist, c.until, c.step);
    for (const [when, node, volt] of c.at ?? []) near(at(course.t, course.volt(node), when), volt, within, `${node} at ${when}`);
    for (const [node, level, after, up, when] of c.cross ?? []) near(crossing(course.t, course.volt(node), level, after, up), when, c.late ?? 0, `${node} through ${level}`);
  }
  if (c.ac) {
    const { circuit, engine } = circuitOf(c.netlist);
    expect(engine.operatingPoint()).toBe(true);
    const sweep = new SmallSignal(engine);
    for (const [hertz, node, size, phase] of c.ac) {
      expect(sweep.at(hertz)).toBe(true);
      near(sweep.size(circuit.node(node), 0), size, within * size, `${node} at ${hertz} Hz`);
      near(sweep.phase(circuit.node(node), 0), phase, 0.3, `the phase of ${node} at ${hertz} Hz`);
    }
  }
});

it.each(texts.values)('reads "%s" as it stands on a schematic', (text, value, unit, rest) => {
  const got = partValue(text);
  if (value === null) {
    expect(got).toBeNull();
    return;
  }
  expect(got?.value).toBeCloseTo(value, 12);
  expect(got && got.value / value).toBeCloseTo(1, 9);
  expect([got?.unit, got?.rest]).toEqual([unit, rest]);
});

it.each(texts.numbers)('reads "%s" as SPICE does', (text, value) => {
  const got = spiceNumber(text);
  if (value === null) expect(got).toBeNull();
  else expect((got ?? NaN) / value).toBeCloseTo(1, 9);
});

it.each(texts.formulas)('works out %s', (formula, value, around) => {
  const { circuit, engine } = circuitOf(`${around}\nv1 b 0 2\nr1 b 0 1k\ne1 a 0 value={${formula}}\nr2 a 0 1k`);
  engine.operatingPoint();
  near(circuit.voltage('a'), value, 1e-6, formula);
});

it.each(texts.offers)('offers what a text has for a part, and tries it: %j', (text, wanted) => {
  const library = Library.read(text);
  const trouble = (kind: Trouble): string => Object.entries(Trouble).find(([, value]) => value === kind)![0];
  expect(
    library.offers.map((offer) => `${offer.name} ${offer.kind} ${offer.nodes.join(' ')}: ${problemsOf(library, offer).map((p) => `${trouble(p.kind)} ${p.subject}`).join(', ')}`),
  ).toEqual(wanted);
});

it('keeps the names of two texts apart: each part has the model of its own', () => {
  const [first, second] = ['1k', '3k'].map((ohm) => Library.read(`.param size=${ohm}\n.subckt load a b\nx1 a b inner\n.ends\n.subckt inner a b\nr1 a b {size}\n.ends`));
  const circuit = new Circuit(new Library());
  circuit.elements('v1 top 0 4');
  const [top, middle] = ['top', 'middle'].map((name) => circuit.node(name));
  placeOffer(circuit, 'U1', first, first.offers[0], [top, middle]);
  placeOffer(circuit, 'U2', second, second.offers[0], [middle, 0]);
  expect(circuit.finish().operatingPoint()).toBe(true);
  expect(circuit.problems).toEqual([]);
  near(circuit.voltage('middle'), 3, 1e-6, 'middle');
  const lacking = Library.read('.subckt part a b\nd1 a b gone\n.ends');
  placeOffer(circuit, 'U3', lacking, lacking.offers[0], [top, 0]);
  expect(circuit.problems.map(({ subject, path }) => [subject, path])).toEqual([['gone', 'u3.x.d1']]);
});

it.each(texts.refused)('names %s', (_what, library, netlist, trouble, subject) => {
  const circuit = new Circuit(Library.read(library));
  circuit.elements(netlist);
  circuit.finish();
  expect(circuit.problems.map((p) => [p.kind, p.subject])).toContainEqual([Trouble[trouble], subject]);
});

it.each([
  ['brackets in brackets', '', `e1 a 0 value={${'('.repeat(100_000)}1${')'.repeat(100_000)}}`],
  ['functions that double', `.func f0(x) {x}\n${Array.from({ length: 40 }, (_, i) => `.func f${i + 1}(x) {f${i}(x)+f${i}(x)}`).join('\n')}`, 'e1 a 0 value={f40(v(b))}'],
  ['sub-circuits that double', `.subckt s0 a\nr1 a 0 1\n.ends\n${Array.from({ length: 35 }, (_, i) => `.subckt s${i + 1} a\nx1 a s${i}\nx2 a s${i}\n.ends`).join('\n')}`, 'x1 a s35'],
])('stops at a limit: %s', (_what, library, netlist) => {
  const circuit = new Circuit(Library.read(library));
  circuit.elements(netlist);
  expect(circuit.problems.map((p) => p.kind)).toContain(Trouble.TooLarge);
});
