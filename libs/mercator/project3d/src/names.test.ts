import { describe, expect, it } from 'vitest';
import type { Body, Vec3 } from './body';
import { viewLines, type Facing, type ViewLine } from './lines';
import { NamedBody, measured, type Anchor, type NamedPrism } from './names';
import { FRONT, TOP, bodyOf, boxBody, facing, placedAt, tubeBody } from './test-scenes';

const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const circle = (x: number, y: number, r: number, steps = 48): number[] =>
  Array.from({ length: steps }, (_, i) => [x + r * Math.cos((2 * Math.PI * i) / steps), y + r * Math.sin((2 * Math.PI * i) / steps)]).flat();

/** The walls of a prism over any ring that runs counter-clockwise: enough for its sides, without a floor or a top. */
function walls(ring: readonly number[], high: number): Body {
  const n = ring.length / 2;
  const at = (i: number, z: number): Vec3 => [ring[(i % n) * 2], ring[(i % n) * 2 + 1], z];
  return bodyOf('walls', Array.from({ length: n }, (_, i) => [[at(i, 0), at(i + 1, 0), at(i + 1, high)], [at(i, 0), at(i + 1, high), at(i, high)]]).flat());
}

const lineAt = (body: Body, view: Facing, x: number, y: number): ViewLine => {
  const near = viewLines([body], view).filter(({ ax, ay, bx, by }) => {
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(ax + t * dx - x, ay + t * dy - y) < 0.02;
  });
  return near.sort((p, q) => Number(p.hidden) - Number(q.hidden))[0];
};
const across = (from: Anchor, to: Anchor, ...bodies: NamedBody[]) => measured({ how: 'across', from, to }, new Map(bodies.map((body) => [body.key, body])), FRONT);

describe('what a dimension holds on to', () => {
  const rod = (x: number, r: number, sides = 48) =>
    new NamedBody('rod', { ...tubeBody('rod', x, 0, r, 0, 0, 5, sides) }, [{ name: 'rod', ring: circle(x, 0, r, sides), z0: 0, z1: 5 }]);

  it('is the limb of a rod at its outline, at its true radius', () => {
    // Turned by half a step, so that no corner of the 24 sides is at the limb itself.
    const [body, turned] = [rod(3, 2, 24), facing([Math.sin(Math.PI / 24), Math.cos(Math.PI / 24), 0])];
    const outlines = viewLines([body.body], turned).filter(({ kind, hidden }) => kind === 'outline' && !hidden);
    const [left, right] = outlines.sort((p, q) => p.ax - q.ax).map((line) => body.line(line, turned)!);
    expect([left, right].map(({ kind, limb }) => [kind, limb])).toEqual([['limb', -1], ['limb', 1]]);
    const width = (now: NamedBody) => measured({ how: 'across', from: left, to: right }, new Map([['rod', now]]), turned);
    expect(width(body)).toBeCloseTo(4, 6);
    expect(width(rod(9, 2.5, 48))).toBeCloseTo(5, 6);
  });

  it('is the circle of a rim, wherever it goes and however large it gets', () => {
    const line = lineAt(rod(3, 2).body, TOP, 5, 0);
    const rim = rod(3, 2).line(line, TOP)!;
    expect(rim.kind).toBe('edge');
    const now = rod(40, 7).find(rim)!;
    expect([now.kind, ...now.at.map((v) => +v.toFixed(6) + 0), now.kind === 'circle' && +now.radius.toFixed(6)]).toEqual(['circle', 40, 0, 5, 7]);
  });

  it('is a corner by its three sides', () => {
    const box = (x: number) => new NamedBody('box', boxBody('box', [x, 0, 0], [x + 4, 3, 2], placedAt(10, 0, 0)), [{ name: 'box', ring: rect(x, 0, x + 4, 3), z0: 0, z1: 2 }]);
    const { positions } = box(0).body;
    const at = Array.from({ length: positions.length / 3 }, (_, i) => i).find((i) => positions[i * 3] === 4 && positions[i * 3 + 1] === 3 && positions[i * 3 + 2] === 2)!;
    const corner = box(0).corner(at)!;
    expect(corner.sides).toHaveLength(3);
    expect(box(5).find(corner)).toEqual({ kind: 'point', at: [19, 3, 2] });
  });

  it('is nothing where a surface has no name, or a name that something else has too', () => {
    const body = boxBody('box', [0, 0, 0], [4, 3, 2]);
    const prism: NamedPrism = { ring: rect(0, 0, 4, 3), z0: 0, z1: 2 };
    const line = lineAt(body, FRONT, 0, 1);
    expect(new NamedBody('box', body, [prism]).line(line, FRONT)).toBeNull();
    const named = new NamedBody('box', body, [{ ...prism, name: 'box' }]);
    const side = named.line(line, FRONT)!;
    expect(named.find(side)).toMatchObject({ kind: 'plane' });
    const two = new NamedBody('box', body, [{ ...prism, name: 'box' }, { name: 'box', ring: rect(9, 9, 12, 12), z0: 0, z1: 2 }]);
    expect(two.find(side)).toBeNull();
    expect(two.line(line, FRONT)).toBeNull();
  });

  it('has no distance to a line that runs the way of the distance', () => {
    const box = new NamedBody('box', boxBody('box', [0, 0, 0], [4, 3, 2]), [{ name: 'box', ring: rect(0, 0, 4, 3), z0: 0, z1: 2 }]);
    const [left, bottom] = [box.line(lineAt(box.body, FRONT, 0, 1), FRONT)!, box.line(lineAt(box.body, FRONT, 2, 0), FRONT)!];
    expect(across(left, bottom, box)).toBeNull();
    expect(across(left, left, box)).toBe(0);
    expect(measured({ how: 'diameter', from: left }, new Map([['box', box]]), FRONT)).toBeNull();
  });
});

describe('the sides of an outline', () => {
  // Three teeth alike: every side of one looks as the same side of the next.
  const comb: [number, number][] = [[0, 0], [50, 0], [50, 20], [45, 20], [45, 10], [35, 10], [35, 20], [28, 20], [28, 10], [18, 10], [18, 20], [8, 20], [8, 10], [0, 10]];
  const named = (corners: readonly (readonly [number, number])[]) => new NamedBody('comb', walls(corners.flat(), 3), [{ name: 'comb', ring: corners.flat(), z0: 0, z1: 3 }]);
  const from = (n: number): [number, number][] => [...comb.slice(n), ...comb.slice(0, n)];
  const at = (x: number) => named(comb).line(lineAt(walls(comb.flat(), 3), TOP, x, 15), TOP)!;

  it('are the same ones wherever the outline begins', () => {
    const [left, right] = [at(28), at(35)];
    for (let n = 0; n < comb.length; n++) expect(across(left, right, named(from(n)))).toBeCloseTo(7, 6);
  });

  it('are the same ones after a corner was moved', () => {
    const [left, right] = [at(28), at(35)];
    for (let n = 0; n < comb.length; n++) {
      // Not the ends of the two sides themselves: a slanted side has no distance.
      if (comb[n][0] === 28 || comb[n][0] === 35) continue;
      const changed = from(3).map((c): [number, number] => (c === comb[n] ? [c[0] + 1.3, c[1] - 1.1] : c));
      expect(across(left, right, named(changed))).toBeCloseTo(7, 6);
    }
  });

  it('are lost when a tooth goes or comes: which is which can no longer be told', () => {
    const [left, right] = [at(28), at(35)];
    expect(across(left, right, named([...comb.slice(0, 7), ...comb.slice(11)]))).toBeNull();
    expect(across(left, right, named([[0, 0], [60, 0], [60, 20], [55, 20], [55, 10], ...comb.slice(1).map(([x, y]): [number, number] => [x, y])].slice(0, 18) as [number, number][]))).toBeNull();
  });
});
