import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Arranger, setOut, turnedBox, type ArrangeInput, type Arrangement, type ArrangePart } from './auto-place';
import { boxesOf, DesignMaker, inputOf, makeDesign, overlaps, routeArrangement } from './auto-place.testing';
import { header, soic, twoPad } from './autoroute.testing';

function arrange(input: ArrangeInput): Arrangement {
  const arranger = new Arranger(input);
  while (arranger.step());
  return arranger.result();
}

const chip = twoPad('R0603', 1.6, 0.9, 0.95);
const square = (id: number, size: number, pads: ArrangePart['pads'] = [], stands?: ArrangePart['stands']): ArrangePart => ({ id, box: [-size / 2, -size / 2, size / 2, size / 2], pads, stands });
const board = (w: number, h: number): number[] => [0, 0, w, 0, w, h, 0, h];
const input = (parts: readonly ArrangePart[], more: Partial<ArrangeInput> = {}): ArrangeInput => ({ parts, fixed: [], outline: board(40, 30), holes: [], edgeClearance: 0.5, grid: 0.5, ...more });

// A design is arranged once for every test that looks at the outcome: it takes thousands of rounds, and under CI's coverage each is ten times slower.
const arranged = new Map<number, { design: ReturnType<typeof makeDesign>; result: Arrangement }>();
function arrangedDesign(count: number) {
  let known = arranged.get(count);
  if (known === undefined) {
    const design = makeDesign(count);
    arranged.set(count, (known = { design, result: arrange(inputOf(design)) }));
  }
  return known;
}

describe('Place all (docs/mercator_command_ui_PRD.md D45)', { timeout: 60_000 }, () => {
  it('places every part inside the edge, on the grid, and none on another', () => {
    const { design, result } = arrangedDesign(30);
    expect(result.left).toEqual([]);
    expect(result.placed).toHaveLength(design.parts.length);
    const boxes = boxesOf(design.parts, result);
    expect(overlaps(boxes)).toBe(0);
    const [, , w, , , h] = design.outline;
    for (const [x0, y0, x1, y1] of boxes) {
      expect(x0).toBeGreaterThanOrEqual(0.5 - 1e-6);
      expect(y0).toBeGreaterThanOrEqual(0.5 - 1e-6);
      expect(x1).toBeLessThanOrEqual(w - 0.5 + 1e-6);
      expect(y1).toBeLessThanOrEqual(h - 0.5 + 1e-6);
    }
    for (const { x, y } of result.placed) {
      expect(Math.abs(x * 2 - Math.round(x * 2))).toBeLessThan(1e-6);
      expect(Math.abs(y * 2 - Math.round(y * 2))).toBeLessThan(1e-6);
    }
  });

  it('makes the same arrangement again, and another one for another seed', () => {
    const { design, result } = arrangedDesign(10);
    expect(arrange(inputOf(design))).toEqual(result);
    expect(arrange(inputOf(design, { seed: 1 })).placed).not.toEqual(result.placed);
  });

  it('puts parts that share a connection beside each other', () => {
    const pads = (net: number) => [{ x: 0, y: 0, net }];
    const result = arrange(input([square(1, 2, pads(1)), square(2, 2, pads(2)), square(3, 2, pads(1)), square(4, 2, pads(2))]));
    const at = new Map(result.placed.map((place) => [place.id, place]));
    const apart = (a: number, b: number) => Math.abs(at.get(a)!.x - at.get(b)!.x) + Math.abs(at.get(a)!.y - at.get(b)!.y);
    expect(apart(1, 3)).toBeLessThanOrEqual(3);
    expect(apart(2, 4)).toBeLessThanOrEqual(3);
  });

  it('stands a connector at the edge its opening looks over', () => {
    // A USB socket: its body reaches 5 mm past its pads, downwards.
    const socket: ArrangePart = { id: 1, box: [-5, -6, 5, 2], pads: [{ x: -2, y: 1, net: 1 }, { x: 2, y: 1, net: 2 }], stands: 'edge' };
    const other = square(2, 6, [{ x: -2, y: 0, net: 1 }, { x: 2, y: 0, net: 2 }]);
    const { placed } = arrange(input([socket, other]));
    const { x, y, turns } = placed.find(({ id }) => id === 1)!;
    const [x0, y0, x1, y1] = turnedBox(socket.box, turns);
    // Down, right, up, left: the side it looks over once turned.
    const gap = [y + y0, 40 - (x + x1), 30 - (y + y1), x + x0][turns];
    expect(gap).toBeLessThan(1.6);
  });

  it('lays a pin header along the edge, and puts a mounting hole in a corner', () => {
    const maker = new DesignMaker();
    maker.part('J1', header(1, 6), [1, 3, 4, 5, 6, 2], 'edge');
    maker.part('U1', soic(8), [1, 3, 4, 5, 6, 2]);
    const { placed } = arrange(input([...maker.parts, square(9, 4, [], 'corner')]));
    const boxes = boxesOf([...maker.parts, square(9, 4)], { placed });
    const toEdge = ([x0, y0, x1, y1]: readonly number[]) => ({ x: Math.min(x0, 40 - x1), y: Math.min(y0, 30 - y1) });
    const [pins] = boxes;
    const upright = pins[3] - pins[1] > pins[2] - pins[0];
    expect(upright ? toEdge(pins).x : toEdge(pins).y).toBeLessThan(1.6);
    const hole = boxes[placed.findIndex(({ id }) => id === 9)];
    expect(toEdge(hole).x).toBeLessThan(1.6);
    expect(toEdge(hole).y).toBeLessThan(1.6);
  });

  it('gives each chip the capacitors drawn beside it', () => {
    const maker = new DesignMaker();
    const signals = [10, 11, 12, 13];
    const drawn = (x: number) => ({ sheet: 's', x, y: 0 });
    maker.part('U1', soic(8), [2, 10, 11, 12, 13, 0, 0, 1], undefined, drawn(0));
    maker.part('U2', soic(8), [2, 20, 21, 22, 23, 0, 0, 1], undefined, drawn(100));
    maker.part('C1', chip, [2, 1], undefined, drawn(105));
    maker.part('C2', chip, [2, 1], undefined, drawn(5));
    signals.forEach((net, i) => maker.part(`R${i}`, chip, [net, net + 20]));
    const result = arrange(input(maker.parts));
    const at = new Map(result.placed.map((place) => [place.id, place]));
    const apart = (a: number, b: number) => Math.hypot(at.get(a)!.x - at.get(b)!.x, at.get(a)!.y - at.get(b)!.y);
    expect(apart(3, 2)).toBeLessThan(apart(3, 1));
    expect(apart(4, 1)).toBeLessThan(apart(4, 2));
  });

  // The size of the board is what matters, so the design is small: with 30 parts, twice, it took more than its minute beside the other suites.
  it.each([0, 1])('lies the headers of a large board along its edge too, not with an end at it (seed %i)', (seed) => {
    const design = makeDesign(20);
    const { placed } = arrange(inputOf(design, { outline: board(60, 45), seed }));
    const boxes = boxesOf(design.parts, { placed });
    const away = placed.flatMap(({ id }, at) => {
      if (design.parts.find((part) => part.id === id)!.stands !== 'edge') return [];
      const [x0, y0, x1, y1] = boxes[at];
      return [x1 - x0 > y1 - y0 ? Math.min(y0, 45 - y1) : Math.min(x0, 60 - x1)];
    });
    expect(away).toHaveLength(2);
    expect(Math.max(...away)).toBeLessThan(1.6);
  });

  it('keeps clear of what stays, of cut-outs, and of the corner a round edge takes away', () => {
    const result = arrange(
      input([square(1, 4), square(2, 4), square(3, 4)], {
        outline: [0, 0, 30, 0, 30, 10, 10, 30, 0, 30],
        holes: [[8, 8, 16, 8, 16, 14, 8, 14]],
        fixed: [{ box: [0, 0, 6, 6], pads: [] }],
      }),
    );
    expect(result.left).toEqual([]);
    for (const [x0, y0, x1, y1] of boxesOf([square(1, 4), square(2, 4), square(3, 4)], result)) {
      expect(x1 + y1).toBeLessThanOrEqual(40);
      expect(x0 < 16 && x1 > 8 && y0 < 14 && y1 > 8).toBe(false);
      expect(x0 < 6 && y0 < 6).toBe(false);
    }
  });

  it('says which parts a board has no room for, and places the others', () => {
    const { placed, left } = arrange(input([square(1, 8), square(2, 8), square(3, 8)], { outline: board(20, 10) }));
    expect(placed).toHaveLength(2);
    expect(left).toHaveLength(1);
  });

  it('takes the room it needs when the board has no edge yet', () => {
    const design = makeDesign(30);
    const result = arrange(inputOf(design, { outline: null }));
    expect(result.left).toEqual([]);
    expect(overlaps(boxesOf(design.parts, result))).toBe(0);
  });

  it('leaves out the connections between parts that stay, which may be routed', () => {
    const pads = [{ x: 0, y: 0, net: 1 }];
    const fixed = [{ box: [2, 2, 4, 4] as const, pads: [{ x: 3, y: 3, net: 1 }] }, { box: [6, 2, 8, 4] as const, pads: [{ x: 7, y: 3, net: 1 }] }];
    expect(arrange(input([square(1, 2, pads)], { fixed })).lines).toHaveLength(4);
  });

  it('answers with nothing for nothing', () => {
    expect(arrange(input([]))).toEqual({ placed: [], left: [], lines: [], length: 0 });
  });

  it('sets the parts out in rows beside the board (D49)', () => {
    const design = makeDesign(30);
    const result = setOut(inputOf(design), [0, 0, 50, 40]);
    const boxes = boxesOf(design.parts, result);
    expect(boxes).toHaveLength(design.parts.length);
    expect(overlaps(boxes)).toBe(0);
    for (const [x0, , , y1] of boxes) {
      expect(x0).toBeGreaterThan(50);
      expect(y1).toBeLessThanOrEqual(40 + 1e-6);
    }
  });

  it('gives boards our own router finishes (S7)', () => {
    for (const count of [10, 30]) {
      const { design, result } = arrangedDesign(count);
      const { total, routed, errors } = routeArrangement(design, result);
      expect(routed).toBe(total);
      expect(errors).toBe(0);
    }
  });

  // S7's table: MERCATOR_BENCH=1, as the router's.
  it.runIf(process.env['MERCATOR_BENCH'] === '1')('S7: the three designs, against rows', { timeout: 300_000 }, () => {
    const rows = [10, 30, 80].flatMap((count) => {
      const design = makeDesign(count);
      const t0 = performance.now();
      const arranger = new Arranger(inputOf(design));
      const first = arranger.result().length;
      while (arranger.step());
      const ms = Math.round(performance.now() - t0);
      const result = arranger.result();
      const others = setOut(inputOf(design), null);
      const t1 = performance.now();
      const route = routeArrangement(design, result);
      return [{ parts: design.parts.length, size: `${design.outline[2]}x${design.outline[5]}`, left: result.left.length, first: Math.round(first), length: Math.round(result.length), rows: Math.round(others.length), ms, ...route, routeMs: Math.round(performance.now() - t1) }];
    });
    const out = process.env['MERCATOR_BENCH_OUT'];
    if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
    for (const { errors, left } of rows) expect([errors, left]).toEqual([0, 0]);
  });
});
