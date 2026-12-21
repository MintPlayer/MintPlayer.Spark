import { describe, expect, it } from 'vitest';
import { topologyOf, type Body, type Vec3 } from './body';
import { viewLines, type Facing, type ViewLine } from './lines';
import { judged, seeded } from './test-judge';
import { FRONT, ISO, TOP, bodyOf, boxBody, depthOf, facing, placedAt, tubeBody } from './test-scenes';

/** Lines as text, each from its lower left, sorted: a way to write down what a drawing has to be. */
const drawn = (lines: readonly ViewLine[], hidden: boolean): string[] =>
  lines
    .filter((line) => line.hidden === hidden)
    .map(({ ax, ay, bx, by }) => {
      const ends = [[ax, ay], [bx, by]].map((p) => p.map((v) => +v.toFixed(3) + 0));
      return ends.sort((p, q) => p[0] - q[0] || p[1] - q[1]).map((p) => p.join(',')).join(' ');
    })
    .sort()
    // Two faces in one place draw the same line twice.
    .filter((line, i, all) => line !== all[i - 1]);

const agrees = (bodies: readonly Body[], view: Facing, samples = 1000) => {
  const verdict = judged(bodies, view, viewLines(bodies, view), depthOf(bodies, view), samples);
  expect(verdict.wrongPieces).toEqual([]);
  expect(verdict.missing).toEqual([]);
  return verdict;
};

describe('six scenes made by hand', () => {
  it('draws a box from above as its four sides', () => {
    const lines = viewLines([boxBody('box', [0, 0, 0], [4, 3, 2])], TOP);
    expect(drawn(lines, false)).toEqual(['0,0 0,3', '0,0 4,0', '0,3 4,3', '4,0 4,3']);
    expect(lines.every((line) => line.kind === 'sharp')).toBe(true);
  });

  it('draws nine lines of a box from its corner, and hides three', () => {
    const lines = viewLines([boxBody('box', [0, 0, 0], [1, 1, 1])], ISO);
    expect(lines.filter((line) => !line.hidden)).toHaveLength(9);
    expect(lines.filter((line) => line.hidden)).toHaveLength(3);
  });

  it('cuts a line exactly where it goes behind something', () => {
    const [behind, before] = [boxBody('behind', [0, 10, 0], [10, 11, 4]), boxBody('before', [3, 0, -1], [6, 1, 2])];
    const lines = viewLines([behind, before], FRONT);
    expect(drawn(lines, false)).toEqual(['0,0 0,4', '0,0 3,0', '0,4 10,4', '10,0 10,4', '3,-1 3,2', '3,-1 6,-1', '3,2 6,2', '6,-1 6,2', '6,0 10,0']);
    expect(drawn(lines.filter((line) => line.body === 0), true)).toContain('3,0 6,0');
  });

  it('draws a part that stands on a board where it touches it', () => {
    const lines = viewLines([boxBody('board', [0, 0, 0], [10, 10, 1]), boxBody('part', [2, 2, 1], [4, 5, 3])], facing([0, 1, -1]));
    // Its near bottom edge lies on the board, and is seen; the far one is behind the part.
    const [s] = [Math.SQRT1_2];
    const on = (y: number, z: number) => +((y + z) * s).toFixed(3);
    expect(drawn(lines, false)).toContain(`2,${on(2, 1)} 4,${on(2, 1)}`);
    expect(drawn(lines, true)).toContain(`2,${on(5, 1)} 4,${on(5, 1)}`);
  });

  it('ends a slanted beam exactly where it passes through a plate', () => {
    const plate = boxBody('plate', [-5, -5, 0], [5, 5, 1]);
    // From above, over x from -4 to 4 it rises from -2 to 4: it comes out of the plate's top, z = 1, at x = 0.
    const beam = bodyOf('beam', [
      [[-4, 0, -2], [4, 0, 4], [4, 1, 4]],
      [[-4, 0, -2], [4, 1, 4], [-4, 1, -2]],
    ]);
    const lines = viewLines([plate, beam], TOP).filter((line) => line.body === 1);
    expect(drawn(lines, false)).toEqual(['0,0 4,0', '0,1 4,1', '4,0 4,1']);
    expect(drawn(lines, true)).toEqual(['-4,0 -4,1', '-4,0 0,0', '-4,1 0,1']);
  });

  it('draws a cylinder as two outlines and its rims, and nothing of its facets', () => {
    const lines = viewLines([tubeBody('rod', 0, 0, 2, 0, 0, 5)], FRONT);
    const outlines = lines.filter((line) => line.kind === 'outline');
    expect(drawn(outlines, false)).toEqual(['-2,0 -2,5', '2,0 2,5']);
    expect(lines.filter((line) => line.kind === 'open')).toEqual([]);
    // Slanted, half of the lower rim is behind.
    const slanted = viewLines([tubeBody('rod', 0, 0, 2, 0, 0, 5)], facing([0, 1, -1]));
    expect(slanted.filter((line) => line.hidden)).toHaveLength(24);
  });
});

describe('the lines of a view, held against rays', () => {
  const views: [string, Facing][] = [
    ['from the front', FRONT],
    ['from above', TOP],
    ['isometric', ISO],
    ['at an angle', facing([0.3, 0.8, -0.45])],
    ['nearly from above', facing([0.1, 0.1, -1])],
  ];

  it.each(views)('agrees on a board with holes, parts and pins, %s', (_name, view) => {
    const random = seeded(3);
    const bodies: Body[] = [boxBody('board', [0, 0, 0], [40, 30, 1.6])];
    for (let i = 0; i < 12; i++) bodies.push(boxBody(`U${i}`, [0, 0, 0], [3, 2, 1 + random() * 4], placedAt(3 + (i % 4) * 9, 3 + Math.floor(i / 4) * 9, 1.6, random() * 3)));
    for (let i = 0; i < 8; i++) bodies.push(tubeBody(`P${i}`, 6 + i * 3, 27, 0.8, 0.4, -2, 6, 32));
    const { pieces, places } = agrees(bodies, view);
    expect(pieces).toBe(1000);
    expect(places).toBeGreaterThan(900);
  });

  it.each(views)('agrees on twenty boxes thrown through each other, %s', (_name, view) => {
    const random = seeded(11);
    const bodies = Array.from({ length: 20 }, (_, i) => {
      const size: Vec3 = [1 + random() * 8, 1 + random() * 8, 1 + random() * 8];
      return boxBody(`box ${i}`, [0, 0, 0], size, placedAt(random() * 12, random() * 12, random() * 12, random() * 6));
    });
    agrees(bodies, view);
  });

  it('is the same far from the origin, turned over by a mirror, and wound inside out', () => {
    const near = [boxBody('a', [0, 0, 0], [4, 3, 2]), tubeBody('b', 2, 1.5, 1, 0.5, 2, 4)];
    const wanted = drawn(viewLines(near, ISO), false);
    const far = near.map((body) => ({ ...body, place: placedAt(150_000_000, 170_000_000, 20_000) }));
    expect(drawn(viewLines(far, { ...ISO, origin: [150_000_000, 170_000_000, 20_000] }), false)).toEqual(wanted);
    const insideOut = near.map((body) => ({ ...body, indices: Uint32Array.from(body.indices).reverse() }));
    expect(drawn(viewLines(insideOut, ISO), false)).toEqual(wanted);
    const mirror = placedAt(0, 0, 0);
    mirror[0] = -1;
    agrees(near.map((body) => ({ ...body, place: mirror })), ISO);
  });

  it('leaves out what is hidden when nobody wants it, and is empty for nothing', () => {
    const box = boxBody('box', [0, 0, 0], [1, 1, 1]);
    expect(viewLines([box], ISO, { visibleOnly: true })).toEqual(viewLines([box], ISO).filter((line) => !line.hidden));
    expect(viewLines([], ISO)).toEqual([]);
  });
});

describe('a body', () => {
  it('has twelve sharp edges and a diagonal a side when it is a box, and an inside', () => {
    const { edges, closed, outward } = topologyOf(boxBody('box', [0, 0, 0], [1, 2, 3]));
    expect({ edges, closed, outward }).toEqual({ edges: 18, closed: true, outward: 1 });
  });

  it('is open where a side is missing, and is drawn there', () => {
    const box = boxBody('box', [0, 0, 0], [1, 1, 1]);
    const open = { ...box, indices: box.indices.slice(6) };
    expect(topologyOf(open).closed).toBe(false);
    expect(viewLines([open], TOP).filter((line) => line.kind === 'open').length).toBeGreaterThanOrEqual(4);
    agrees([open], ISO);
  });

  it('joins corners that differ by a rounding, wherever they lie', () => {
    const random = seeded(5);
    const box = boxBody('box', [0, 0, 0], [1, 1, 1]);
    for (let i = 0; i < 50; i++) {
      const shift = random() * 100;
      const positions = Float64Array.from(box.positions, (v) => v + shift + (random() - 0.5) * 4e-7);
      expect(topologyOf({ positions, indices: box.indices }).closed).toBe(true);
    }
  });

  it('is looked at once, however often it stands in the scene', () => {
    const chip = boxBody('chip', [0, 0, 0], [1, 1, 1]);
    expect(topologyOf({ ...chip, name: 'other', place: placedAt(5, 5, 5) } as Body)).toBe(topologyOf(chip));
  });
});
