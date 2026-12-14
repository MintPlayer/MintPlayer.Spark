import { describe, expect, it } from 'vitest';
import { Hatch } from '../generated/entities/hatch';
import { Insert } from '../generated/entities/insert';
import { Arc, Line } from '../generated/entities/line';
import { LwPolyline } from '../generated/entities/lwpolyline';
import { MText } from '../generated/entities/text';
import { arc, circle, draw, ENDLESS, fill, move } from './lib-synthetic';
import { readPythagorasDrawing } from './pyt';
import type { PytPolyline, PytVertex } from './pyt-format';
import { isOldPythagorasDrawing, parseOldPythagorasDrawing } from './pyt-old-format';
import {
  OLD_VERSIONS,
  OldBytes,
  oldArc,
  oldCircle,
  oldContainer,
  oldDrawing,
  oldFilledPlane,
  oldGroup,
  oldLine,
  oldPicture,
  oldPath,
  oldPoint,
  oldPolyline,
  oldSurface,
  oldSystem,
  oldText,
  oldTextBox,
  type OldDrawing,
  type OldObject,
} from './pyt-old-synthetic';

// Synthetic drawings: invented names and coordinates, written by pyt-old-synthetic.ts in the format pyt-old-format.ts documents.

const RED = 0xff0000;
const BLUE = 0x0000ff;

const parse = (version: number, drawing: OldDrawing) => parseOldPythagorasDrawing(oldDrawing(version, drawing));
const objectsOf = (version: number, ...objects: OldObject[]) => parse(version, { objects }).objects;

describe.each(OLD_VERSIONS)('parseOldPythagorasDrawing, version %i', (version) => {
  it('reads the sheets, the current one, and the layers behind the kept ways of showing them', () => {
    const drawing = parse(version, {
      layers: { 0: 'Alpha', 1: 'Beta', 200: 'Odd' },
      sheets: { 0: { name: 'One', rotation: 0.25, corners: 5, printing: 11 }, 2: { name: 'Three', mac: true, windows: 3 }, 31: { name: 'Last', size: [0.42, 0.594], scale: 0.002 } },
      current: 2,
      views: 3,
      fitted: 4,
    });
    expect(drawing.problems).toEqual([]);
    const format = version < 130 ? '' : 'A4';
    expect(drawing.sheets).toEqual([
      { name: 'One', format, width: 0.21, height: 0.297, scale: 0.005, rotation: 0.25 },
      { name: 'Three', format, width: 0.21, height: 0.297, scale: 0.005, rotation: 0 },
      { name: 'Last', format, width: 0.42, height: 0.594, scale: 0.002, rotation: 0 },
    ]);
    expect([drawing.currentSheet, drawing.rotation]).toEqual([1, 0.25]);
    expect(drawing.layers).toEqual([{ index: 0, name: 'Alpha' }, { index: 1, name: 'Beta' }, { index: 200, name: 'Odd' }]);
  });

  it('reads every kind of object, and nothing of one into the next', () => {
    const { objects, unread, problems } = parse(version, {
      objects: [
        oldPoint({ seq: 1, at: [105, 100], z: 7.5, number: '12a', code: 'tp', layer: 2 }),
        oldPoint({ seq: 2, at: [100, 105], symbol: 40, color: 'red', scale: [2, 0.5], angle: 1.5, sheet: true }),
        oldLine({ seq: 3, from: [1, 2], to: [3, 4], points: [1, 2], code: 'odd', pen: { lineStyle: 33, color: 'blue', width: 20, scale: 0.5 } }),
        oldArc({ seq: 4, center: [100, 100], radius: 5, from: 1, to: 2 }),
        oldGroup({ seq: 5 }),
        oldCircle({ seq: 6, center: [10, 10], on: [13, 14], pen: { width: 0 } }),
        oldPolyline({ seq: 7, points: [[0, 0], [10, 0], [10, 10]], level: 3 }),
        oldPolyline({ seq: 8, points: [[0, 0], [10, 0]], heights: [1, 2] }),
        oldText({ seq: 9, at: [5, 6], text: 'caf\xe9', size: 16, angle: -0.5, color: 'red' }),
        oldText({ seq: 10, at: [5, 6], text: 'even' }),
        oldFilledPlane({ seq: 11, at: [1, 1], boundary: [7, 8, 3], color: 'blue', outlined: true }),
        oldPath({ seq: 12, at: [2, 2], members: [1, 2], length: 25 }),
        oldSystem({ seq: 13, from: 1, to: 2, origin: [0, 0], axis: [0, 5] }),
        oldPicture({ seq: 14 }),
        oldPicture({ seq: 15, file: 'a.bmp' }),
        oldPoint({ seq: 16, at: [1, 2] }),
      ],
    });
    expect(problems).toEqual([]);
    expect(unread).toEqual({ 10: 2, 14: 1 });
    const at = (seq: number, layer = 0, onSheet = false) => ({ seq, id: seq + 1000, layer, onSheet });
    const pen = { lineStyle: null, color: null, width: 10, scale: 1 };
    expect(objects).toEqual([
      { kind: 'point', ...at(1, 2), x: 105, y: 100, z: 7.5, number: '12a', code: 'tp', symbol: 1, angle: 0, scaleX: 1, scaleY: 1, color: null },
      { kind: 'point', ...at(2, 0, true), x: 100, y: 105, z: null, number: null, code: null, symbol: 40, angle: 1.5, scaleX: 2, scaleY: 0.5, color: RED },
      { kind: 'line', ...at(3), x1: 1, y1: 2, x2: 3, y2: 4, fromPoint: 1, toPoint: 2, pen: { lineStyle: 33, color: BLUE, width: 20, scale: 0.5 } },
      { kind: 'arc', ...at(4), x: 100, y: 100, radius: 5, from: 1, to: 2, startAngle: 0, endAngle: expect.closeTo(Math.PI / 2, 9), pen },
      { kind: 'circle', ...at(6), x: 10, y: 10, radius: 5, pen: { ...pen, width: 0 } },
      { kind: 'polyline', ...at(7), vertices: [{ x: 0, y: 0, z: 3, curve: false }, { x: 10, y: 0, z: 3, curve: false }, { x: 10, y: 10, z: 3, curve: false }], pen },
      { kind: 'polyline', ...at(8), vertices: [{ x: 0, y: 0, z: 1, curve: false }, { x: 10, y: 0, z: 2, curve: false }], pen },
      { kind: 'text', ...at(9), x: 5, y: 6, text: 'caf\xe9', size: 16, angle: -0.5, color: RED },
      { kind: 'text', ...at(10), x: 5, y: 6, text: 'even', size: 10, angle: 0, color: null },
      { kind: 'plane', ...at(11), x: 1, y: 1, area: 0, boundary: [7, 8, 3], pen: { ...pen, color: BLUE }, outline: { ...pen, color: BLUE, width: 5 } },
      { kind: 'path', ...at(12), x: 2, y: 2, length: 25, members: [1, 2], pen },
      { kind: 'system', ...at(13), x: 0, y: 0, angle: Math.PI / 2, from: 1, to: 2 },
      { kind: 'point', ...at(16), x: 1, y: 2, z: null, number: null, code: null, symbol: 1, angle: 0, scaleX: 1, scaleY: 1, color: null },
    ]);
  });

  it('reads a text box, its runs in their own style, and its cells by row', () => {
    const fonts = ['Arial', 'Courier', 'Pythagoras vector font'];
    const one = [{ text: 'bold', flags: 2, size: 23 }, { text: ' plain', font: 2 }];
    const rows = version < 120 ? [[one]] : [[one], [[{ text: 'a', flags: 5 }], [{ text: 'b', font: 1 }]]];
    const box = oldTextBox({ seq: 1, at: [5, 125], width: 0.12, height: 0.01, across: 2, down: 1, ascent: 0.007, fonts, rows, ...(version < 120 ? {} : { below: [{ text: 'under' }] }) });
    const [read, next] = objectsOf(version, box, oldPoint({ seq: 2, at: [1, 2] }));
    const plain = { size: 10, bold: false, italic: false, underlined: false };
    const first = [[{ ...plain, text: 'bold', font: 'Arial', size: 23, bold: true }, { ...plain, text: ' plain', font: null }]];
    const others = [[[{ ...plain, text: 'a', font: 'Arial', italic: true, underlined: true }], [{ ...plain, text: 'b', font: 'Courier' }]], [[{ ...plain, text: 'under', font: 'Arial' }]]];
    expect(read).toEqual({ kind: 'textBox', seq: 1, id: 1001, layer: 0, onSheet: false, x: 5, y: 125, width: 0.12, height: 0.01, across: 2, down: 1, ascent: 0.007, rows: version < 120 ? [first] : [first, ...others] });
    expect(next).toMatchObject({ kind: 'point', x: 1, y: 2 });
  });

  it('reads the symbols and the line styles the drawing holds', () => {
    const { symbols, lineStyles, problems } = parse(version, {
      symbols: [
        { id: 40, name: 'Mast', radius: 2.5, elements: [move(0, 0), draw(0, 1, { width: 10 }), circle(0.25), arc([1, 0], [0, 1])], texts: [{ text: 'N', at: [1, 2], line: 2.14, across: 1, down: 1, angle: 0.5, color: 'blue' }] },
        { id: 41, name: 'Own', elements: [move(0, 0), draw(1, 1, { width: 5, rgb: [255, 0, 0] }), fill([[0, 0], [1, 0], [1, 1], [0, 0]])] },
      ],
      lineStyles: [
        { id: 32, name: 'Dashes', scaled: true, lines: [{ period: 3, elements: [move(0, 0), draw(2, 0, { width: 10 })] }] },
        { id: 33, name: 'Double', lines: [{ period: ENDLESS, height: 0.1, elements: [draw(ENDLESS, 0)] }, { period: ENDLESS, height: -0.1, elements: [draw(ENDLESS, 0)] }] },
      ],
    });
    expect(problems).toEqual([]);
    expect(symbols).toEqual([
      {
        id: 40, group: 'Group', name: 'Mast', radius: 2.5, ownColors: false,
        shapes: [
          { kind: 'path', points: [[0, 0], [0, 1]], pen: { width: 10, color: null } },
          { kind: 'circle', center: [0, 1], radius: 0.25, pen: { width: 0, color: null } },
          { kind: 'arc', center: [0, 1], radius: expect.any(Number), start: expect.any(Number), end: expect.any(Number), pen: { width: 0, color: null } },
          { kind: 'text', text: 'N', at: [1, 2], height: expect.closeTo(1, 9), angle: 0.5, across: 1, down: 1, color: BLUE },
        ],
      },
      { id: 41, group: 'Group', name: 'Own', radius: 1, ownColors: true, shapes: [{ kind: 'path', points: [[0, 0], [1, 1]], pen: { width: 5, color: RED } }, { kind: 'fill', outline: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], pen: { width: 0, color: null } }] },
    ]);
    expect(lineStyles.map(({ id, name, sizeFlag }) => ({ id, name, sizeFlag }))).toEqual([{ id: 32, name: 'Dashes', sizeFlag: true }, { id: 33, name: 'Double', sizeFlag: false }]);
    expect(lineStyles[0].period).toBe(3);
    expect(lineStyles[1].shapes).toHaveLength(2);
  });

  it('finds the next objects behind a surface model and behind damaged bytes', () => {
    // From version 11 an object can start at an odd place, so the surface model is tried at two lengths.
    for (const length of [600, version < 110 ? 602 : 601]) {
      const { objects, unread, problems } = parse(version, { objects: [oldPoint({ seq: 1, at: [1, 1] }), oldSurface({ seq: 2 }, length), oldPoint({ seq: 3, at: [3, 3] }), oldLine({ seq: 4, from: [1, 1], to: [3, 3] }), oldPoint({ seq: 5, at: [5, 5] })] });
      expect(objects.map((o) => o.seq)).toEqual([1, 3, 4, 5]);
      expect([unread, problems]).toEqual([{ 13: 1 }, []]);
    }
    const damaged: OldObject = (w) => void w.u32(2).u16(1).u16(99).junk(30);
    const { objects, problems } = parse(version, { objects: [oldPoint({ seq: 1, at: [1, 1] }), damaged, oldPoint({ seq: 3, at: [3, 3] })] });
    expect(objects.map((o) => o.seq)).toEqual([1, 3]);
    expect(problems).toEqual([{ offset: -1, message: expect.stringContaining('an object of kind 99') }]);
  });

  it('reads objects across many pages', () => {
    const many = Array.from({ length: 1000 }, (_, i) => oldPoint({ seq: i + 1, at: [i, -i], number: `${i}` }));
    const objects = objectsOf(version, ...many);
    expect(objects).toHaveLength(1000);
    expect(objects[999]).toMatchObject({ seq: 1000, x: 999, y: -999, number: '999' });
  });
});

describe('parseOldPythagorasDrawing', () => {
  it('knows an older drawing by its first bytes', () => {
    expect(isOldPythagorasDrawing(oldDrawing(120, {}))).toBe(true);
    for (const other of ['SFS_ADW1', 'SFS_', '']) expect(isOldPythagorasDrawing(new TextEncoder().encode(other))).toBe(false);
  });

  it('reports a file it cannot read, and never throws on damaged bytes', () => {
    expect(parseOldPythagorasDrawing(new Uint8Array(3)).problems[0].message).toContain('SFS_ADW0');
    const bytes = oldDrawing(120, { layers: { 0: 'Alpha' }, objects: Array.from({ length: 300 }, (_, i) => oldPoint({ seq: i, at: [i, i] })) });
    for (const length of [8, 0x1a, 8192, 3 * 8192, bytes.length - 8192]) expect(parseOldPythagorasDrawing(bytes.slice(0, length)).problems.length).toBeGreaterThan(0);
    const random = bytes.slice();
    for (let i = 3 * 8192; i < random.length; i += 7) random[i] = (random[i] * 31 + i) & 255;
    expect(() => parseOldPythagorasDrawing(random)).not.toThrow();
    // A directory that claims more streams than it has bytes for.
    const claims = oldContainer(120, []);
    new DataView(claims.buffer).setUint16(5 * 8192 + 2, 500);
    expect(parseOldPythagorasDrawing(claims).problems[0].message).toContain('claims 500 streams');
  });

  it('reads on when one stream is damaged', () => {
    const settings = new OldBytes(120).u16(1);
    const objects = new OldBytes(120);
    oldPoint({ seq: 1, at: [1, 2] })(objects);
    const drawing = parseOldPythagorasDrawing(oldContainer(120, [{ type: 0, id: 0, bytes: settings }, { type: 2, id: 1, bytes: objects }]));
    expect(drawing.problems).toEqual([{ offset: -1, message: 'stream 0/0: past the end' }]);
    expect(drawing.objects).toHaveLength(1);
  });
});

describe('a polyline that is a curve through its points', () => {
  const curve = (points: readonly (readonly [number, number])[], ends: { before?: readonly [number, number]; after?: readonly [number, number] } = {}): readonly PytVertex[] =>
    (objectsOf(120, oldPolyline({ seq: 1, points, curved: true, ...ends }))[0] as PytPolyline).vertices;
  const sampled = (vertices: readonly PytVertex[]): PytVertex[][] => {
    const steps: PytVertex[][] = [];
    for (const vertex of vertices) if (!vertex.curve) steps.push([]);
    let step = -1;
    for (const vertex of vertices) if (vertex.curve) steps[step].push(vertex);
    else step++;
    return steps.slice(0, -1);
  };

  it('turns halfway in each point, and goes round in a closed one', () => {
    // A square: 45 degrees on both sides of each step, so the controls lie at a quarter of the side, as far outside it.
    const vertices = curve([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
    expect(vertices.filter((v) => !v.curve).map((v) => [v.x, v.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
    const middles = sampled(vertices).map((step) => [step[3].x, step[3].y]);
    const out = 2.5 * 0.75;
    expect(middles).toEqual([[5, -out], [10 + out, 5], [5, 10 + out], [-out, 5]].map((p) => p.map((value) => expect.closeTo(value, 9))));
  });

  it('follows two steps in line, and bends only after them', () => {
    const steps = sampled(curve([[0, 0], [10, 0], [20, 0], [30, 10]]));
    expect(steps.map((step) => step.length > 0)).toEqual([false, false, true]);
    // It leaves the last point in line along the straight part; with half the turn made there, it would rise faster than this.
    const [first] = steps[2];
    expect(first.y / (first.x - 20)).toBeLessThan(Math.tan(Math.PI / 8));
  });

  it('leaves an open end as it comes in at the other side, 0.3 radians at most', () => {
    const [first] = sampled(curve([[0, 0], [10, 0], [10, 10]]));
    const last = sampled(curve([[0, 0], [10, 0], [10, 10]]))[1];
    // The same curve from both ends: a mirror image in the diagonal through the corner.
    expect(first.map((v) => [10 - v.x, -v.y].map((n) => +n.toFixed(9)))).toEqual([...last].reverse().map((v) => [v.y, v.x - 10].map((n) => +n.toFixed(9))));
    const start = Math.atan2(-first[0].y, first[0].x);
    expect(start).toBeGreaterThan(0.2);
    expect(start).toBeLessThan(0.3);
  });

  it('runs on from the points beyond the ends of a curve that was cut', () => {
    const [step] = sampled(curve([[0, 0], [10, 0]], { before: [-10, 10], after: [20, 10] }));
    // It comes in going down and leaves going up, so it lies below its step, the same at both ends.
    expect(step.every((v) => v.y < 0)).toBe(true);
    expect(step[0].y).toBeCloseTo(step[6].y, 9);
    expect(sampled(curve([[0, 0], [10, 0]]))).toEqual([[]]);
  });

  it('crosses its step where the bend changes sides', () => {
    const middle = sampled(curve([[0, 0], [10, 0], [20, 10], [30, 10]]))[1];
    const beside = middle.map((v) => v.y - (v.x - 10));
    expect(beside[0] * beside[6]).toBeLessThan(0);
    expect(beside[3]).toBeCloseTo(0, 9);
  });

  it('passes over a point that is there twice', () => {
    expect(curve([[0, 0], [10, 0], [10, 0], [10, 10]])).toEqual(curve([[0, 0], [10, 0], [10, 10]]));
  });
});

describe('readPythagorasDrawing on an older drawing', () => {
  it('makes a document of it, as of a newer one', () => {
    const bytes = oldDrawing(120, {
      layers: { 0: 'Alpha', 1: 'Be\u001fta' },
      sheets: { 0: { name: 'Sheet', scale: 0.002 } },
      symbols: [{ id: 40, name: 'Mast', elements: [move(0, 0), draw(0, 1, { width: 10 })] }],
      objects: [
        oldPoint({ seq: 1, at: [105, 100], symbol: 40, number: '1' }),
        oldPoint({ seq: 2, at: [100, 105] }),
        oldLine({ seq: 3, from: [105, 100], to: [100, 105], layer: 1, pen: { lineStyle: 1 } }),
        oldArc({ seq: 4, center: [100, 100], radius: 5, from: 1, to: 2 }),
        oldPolyline({ seq: 5, points: [[0, 0], [10, 0], [10, 10], [0, 0]] }),
        oldText({ seq: 6, at: [1, 1], text: 'a text' }),
        oldFilledPlane({ seq: 7, at: [5, 5], boundary: [5], color: 'red' }),
        oldSurface({ seq: 8 }),
      ],
    });
    const { document, notes } = readPythagorasDrawing(bytes);
    const entities = document.modelSpace()!.entities;
    const counts = [Insert, Line, Arc, LwPolyline, MText, Hatch].map((type) => entities.filter((e) => e instanceof type).length);
    expect(counts).toEqual([2, 1, 1, 1, 1, 1]);
    expect(notes).toEqual(['1 surface model is not carried over']);    expect(document.layers.entries().map((l) => l.name)).toEqual(['0', 'Alpha', 'Be_ta']);
    // Line style 1 is the program's own dashes: 4 mm and a gap of half a millimetre, at the sheet's 1:500.
    const line = entities.find((e): e is Line => e instanceof Line)!;
    expect(line.lineType!.name).toBe('DASHED');
    expect(line.lineType!.segments.map((s) => +s.length.toFixed(9))).toEqual([2, -0.25]);
  });
});
