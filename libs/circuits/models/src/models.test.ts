import { find, parts } from '@mintplayer/circuit-models/catalog';
import { circuitOf, crossing, fixture, run } from '../../testing/course';

/** A figure of a datasheet, or for a generic part one of theory. `held`: the model was not made from it. */
interface Figure {
  readonly part: string;
  readonly what: string;
  readonly held: boolean;
  readonly netlist: string;
  readonly rest?: [string, number, number];
  readonly until?: number;
  readonly step?: number;
  readonly cross?: [string, number, number, boolean, number, number];
  /** The highest voltage of the last tenth. */
  readonly end?: [string, number, number];
}
const figures = fixture<Figure[]>('parts.json');

const inside = (got: number, low: number, high: number): void => {
  expect(got).toBeGreaterThanOrEqual(low);
  expect(got).toBeLessThanOrEqual(high);
};

it.each(figures.map((f) => [f.part, f.what, f] as const))('%s: %s', (name, _what, f) => {
  const part = find(name);
  if (!part) throw new Error(`no ${name}`);
  const text = `${part.sheet.text('t')}${f.netlist}`;
  if (f.rest) {
    const { circuit, engine } = circuitOf(text);
    engine.start();
    inside(circuit.voltage(f.rest[0]), f.rest[1], f.rest[2]);
  }
  if (f.until && f.step) {
    const course = run(text, f.until, f.step);
    if (f.cross) {
      const [node, level, after, up, from, to] = f.cross;
      inside(crossing(course.t, course.volt(node), level, after, up), from, to);
    }
    if (f.end) {
      const until = f.until;
      inside(Math.max(...course.volt(f.end[0]).filter((_, i) => course.t[i] > until * 0.9)), f.end[1], f.end[2]);
    }
  }
});

it('has a figure for every part, and says where a part comes from', () => {
  const checked = new Set(figures.map((f) => f.part));
  for (const part of parts()) {
    expect(checked).toContain(part.name);
    expect(part.link.startsWith('https://')).toBe(!part.name.startsWith('generic'));
    expect(part.maker === '').toBe(part.link === '');
  }
});
