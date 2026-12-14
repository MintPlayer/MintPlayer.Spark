import { describe, expect, it } from 'vitest';
import { parsePythagorasDrawing, readPytDirectory, type PytArc, type PytLine, type PytPlane, type PytPoint, type PytPolyline, type PytText } from './pyt-format';
import { arc, circle, definitionsStream, drawingBytes, d, g, header, label, line, lineStyleDefinition, objectStream, path, plane3, point, polyline, s, settingsStream, symbolDefinition, system, text, textBox, v } from './pyt-synthetic';

// Synthetic drawings: invented names and coordinates, written by pyt-synthetic.ts in the format pyt-format.ts documents.

const sample = (): Uint8Array =>
  drawingBytes([
    settingsStream(['Alpha', 'Beta', 'Gamma'], 0.5),
    definitionsStream([symbolDefinition(900, 'Mast', [{ move: true, y: 0, x: 0 }, { y: 1, x: 0 }, { y: 1, x: 1 }]), lineStyleDefinition(61, 'Dashes', 3, [{ to: 1, draw: true }, { to: 2, draw: false }])]),
    objectStream(1, [
      point(1, 1000.5, 2000.25, 7.5, 0, { number: '12', code: 'tp' }),
      point(2, 1001, 2001, null, 900, { layer: 1, angle: 1 }),
      line(3, [1000, 2000], [1010, 2020], { layer: 2, lineStyle: 61 }),
      polyline(4, [{ from: [1000, 2000], to: [1010, 2000] }, { to: [1010, 2010] }]),
      arc(5, [1005, 2005], 5, 1, 2),
      text(6, [1002, 2002], 'a label', { size: 16, angle: -0.6, rgb: [255, 0, 127] }),
      text(7, [0.3, 0.2], 'on the sheet', { sheet: true }),
    ]),
  ]);

describe('readPytDirectory', () => {
  it('lists the streams of a container', () => {
    const { entries, problems } = readPytDirectory(sample());
    expect(problems).toEqual([]);
    expect(entries.map((e) => `${e.type}/${e.id}`)).toEqual(['1/1', '2/1', '3/1']);
  });

  it('reports a file that is not a Pythagoras drawing', () => {
    const { entries, problems } = readPytDirectory(new Uint8Array(400));
    expect(entries).toEqual([]);
    expect(problems[0].message).toContain('SFS_ADW1');
  });

  it('reports a directory that claims too many streams, and a stream outside the file', () => {
    const bytes = sample();
    new DataView(bytes.buffer).setUint32(0x11e, 5_000_000, true);
    expect(readPytDirectory(bytes).problems[0].message).toContain('claims');
    const cut = sample().slice(0, 0x142 + 3 * 20 + 40);
    expect(readPytDirectory(cut).problems.some((p) => p.message.includes('outside the file'))).toBe(true);
  });
});

describe('parsePythagorasDrawing', () => {
  it('reads the layers, the sheet and the rotation', () => {
    const drawing = parsePythagorasDrawing(sample());
    expect(drawing.problems).toEqual([]);
    expect(drawing.layers).toEqual([
      { index: 0, name: 'Alpha' },
      { index: 1, name: 'Beta' },
      { index: 2, name: 'Gamma' },
    ]);
    expect(drawing.sheets[0]).toMatchObject({ name: 'Sheet_1', format: 'A4', scale: 0.005, rotation: 0.5 });
    expect(drawing.rotation).toBe(0.5);
  });

  it('reads the symbols and the line styles of the definitions', () => {
    const drawing = parsePythagorasDrawing(sample());
    expect(drawing.symbols).toHaveLength(1);
    expect(drawing.symbols[0]).toMatchObject({ id: 900, name: 'Mast', group: 'DXF', ownColors: false });
    expect(drawing.symbols[0].shapes).toEqual([{ kind: 'path', points: [[0, 0], [0, 1], [1, 1]], pen: { width: 10, color: null } }]);
    expect(drawing.lineStyles[0]).toEqual({
      id: 61,
      group: 'DXF',
      name: 'Dashes',
      period: 3,
      height: 0,
      sizeFlag: true,
      // A width that is left out is 0, as in the library (#802, F19).
      shapes: [{ kind: 'path', points: [[0, 0], [1, 0]], pen: { width: 0, color: null } }],
    });
  });

  it('reads the circles, arcs and fills of a symbol, their colours, and its colour flag', () => {
    const bytes = drawingBytes([
      settingsStream(['Alpha'], 0),
      definitionsStream([
        symbolDefinition(
          901,
          'Arrow',
          [
            { move: true, x: 0, y: 0 },
            { circle: 0.25 },
            { arc: { from: [1, 0], to: [0, 1] } },
            { fill: [[0, 0], [1, 0], [1, 1]], red: true },
            { fill: [[0, 0], [2, 0], { arc: [[0, 0], [2, 0], [0, 2]] }] },
            { disc: [3, 1], radius: 0.5 },
            { move: true, x: 0, y: 0 },
            { x: 2, y: 2, red: true },
          ],
          { ownColors: true },
        ),
      ]),
      objectStream(1, []),
    ]);
    const [symbol] = parsePythagorasDrawing(bytes).symbols;
    expect(symbol.ownColors).toBe(true);
    const none = { width: 0, color: null };
    expect(symbol.shapes).toEqual([
      { kind: 'circle', center: [0, 0], radius: 0.25, pen: { width: 15, color: null } },
      { kind: 'arc', center: [0, 0], radius: 1, start: 0, end: Math.PI / 2, pen: { width: 10, color: null } },
      { kind: 'fill', outline: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], pen: { width: 0, color: 0xff0000 } },
      // An arc among the corners is a bulge; one entry alone, its count left out, is a whole circle (#802, F19).
      { kind: 'fill', outline: [[0, 0, 0], [2, 0, expect.closeTo(Math.tan(Math.PI / 8), 9)], [0, 2, 0]], pen: none },
      { kind: 'fill', outline: [[2.5, 1, 1], [3.5, 1, 1]], pen: none },
      { kind: 'path', points: [[0, 0], [2, 2]], pen: { width: 10, color: 0xff0000 } },
    ]);
  });

  it('reads points, lines, polylines, arcs and texts', () => {
    const { objects } = parsePythagorasDrawing(sample());
    expect(objects.map((o) => o.kind)).toEqual(['point', 'point', 'line', 'polyline', 'arc', 'text', 'text']);
    const [p1, p2] = objects as PytPoint[];
    expect(p1).toMatchObject({ seq: 1, x: 1000.5, y: 2000.25, z: 7.5, symbol: 0, number: '12', code: 'tp', layer: 0 });
    expect(p2).toMatchObject({ z: null, symbol: 900, layer: 1, angle: 1, number: null });
    const l = objects[2] as PytLine;
    expect(l).toMatchObject({ x1: 1000, y1: 2000, x2: 1010, y2: 2020, layer: 2, onSheet: false });
    expect(l.pen).toEqual({ lineStyle: 61, color: (165 << 16) | (42 << 8) | 42, width: 10, scale: 1 });
    const pl = objects[3] as PytPolyline;
    expect(pl.vertices.map((vx) => [vx.x, vx.y])).toEqual([[1000, 2000], [1010, 2000], [1010, 2010]]);
    expect(pl.pen).toMatchObject({ lineStyle: 1, color: null, width: 20 });
    // A component left out is 0, as Pythagoras writes them: {v1=165} is (165, 0, 0).
    expect(parsePythagorasDrawing(drawingBytes([settingsStream(['Alpha'], 0), objectStream(1, [polyline(1, [{ from: [0, 0], to: [1, 0] }], { rgb: [165, 0, 0] })])])).objects[0]).toMatchObject({ pen: { color: 165 << 16 } });
    const t = objects[5] as PytText;
    expect(t).toMatchObject({ text: 'a label', size: 16, angle: -0.6, color: (255 << 16) | 127, onSheet: false });
    expect(objects[6]).toMatchObject({ size: 10, angle: 0, color: null, onSheet: true });
  });

  it('reads a label: what it shows, its text, its size and colour from its text style, and its angle when it has one', () => {
    const { objects } = parsePythagorasDrawing(
      drawingBytes([
        objectStream(1, [
          point(1, 1000, 2000, 7.5, 0),
          label(2, 1, [1000.5, 2000.5], '^Z', '7.50', { layer: 1, size: 6, rgb: [255, 0, 255] }),
          label(3, 1, [1001, 2001], '^LineLength', '12.34', { angle: 0.25 }),
        ]),
      ]),
    );
    expect(objects[1]).toEqual({ kind: 'label', seq: 2, id: 1002, layer: 1, onSheet: false, x: 1000.5, y: 2000.5, name: '^Z', text: '7.50', size: 6, angle: null, color: (255 << 16) | 255, parent: 1 });
    // The size is 10 and the colour none when the text style leaves them out.
    expect(objects[2]).toMatchObject({ name: '^LineLength', size: 10, angle: 0.25, color: null });
  });

  it('reads strings as UTF-8, and a string that is not UTF-8 as Windows-1252', () => {
    const utf8 = String.fromCharCode(...new TextEncoder().encode('klep Ø 160, België'));
    const { objects } = parsePythagorasDrawing(drawingBytes([objectStream(1, [text(1, [0, 0], utf8), text(2, [0, 0], 'caf\xe9')])]));
    expect(objects.map((o) => (o as PytText).text)).toEqual(['klep Ø 160, België', 'café']);
  });

  it('puts on the sheet what its header marks (v6), whatever its coordinates: a local grid has small ones too', () => {
    const { objects } = parsePythagorasDrawing(drawingBytes([objectStream(1, [point(1, 12, 34, null, 0), point(2, 0.02, 0.1, null, 0, { sheet: true }), point(3, 1500, 2500, null, 0, { sheet: true })])]));
    expect(objects.map((o) => o.onSheet)).toEqual([false, true, true]);
  });

  it('turns the end points of an arc into angles, counter-clockwise from the first', () => {
    const bytes = drawingBytes([
      objectStream(1, [point(1, 105, 100, null, 0), point(2, 100, 105, null, 0), arc(3, [100, 100], 5, 1, 2)]),
    ]);
    const arcs = parsePythagorasDrawing(bytes).objects.filter((o): o is PytArc => o.kind === 'arc');
    expect(arcs[0].startAngle).toBeCloseTo(0, 9);
    expect(arcs[0].endAngle).toBeCloseTo(Math.PI / 2, 9);
  });

  it('reports an arc whose end points are missing', () => {
    const bytes = drawingBytes([objectStream(1, [arc(3, [100, 100], 5, 1, 2)])]);
    const drawing = parsePythagorasDrawing(bytes);
    expect(drawing.problems.some((p) => p.message.includes('end points'))).toBe(true);
    expect((drawing.objects[0] as PytArc).startAngle).toBeNull();
  });

  it('samples a curve segment (v3 = 3 with two control points) between its ends', () => {
    const bytes = drawingBytes([
      objectStream(1, [polyline(1, [{ from: [0, 0], to: [10, 0], controls: [[0, 5], [10, 5]] }])]),
    ]);
    const pl = parsePythagorasDrawing(bytes).objects[0] as PytPolyline;
    expect(pl.vertices.length).toBeGreaterThan(3);
    expect(pl.vertices[0]).toMatchObject({ x: 0, y: 0, curve: false });
    expect(pl.vertices[pl.vertices.length - 1]).toMatchObject({ x: 10, y: 0, curve: false });
    expect(pl.vertices.filter((vx) => vx.curve).every((vx) => vx.y > 0)).toBe(true);
  });

  it('reads a path: the numbers of its members, and its length, of which the file holds half (#831, F10)', () => {
    const bytes = drawingBytes([objectStream(1, [path(1, [5, 258, 70000], 12.5)])]);
    expect(parsePythagorasDrawing(bytes).objects).toEqual([expect.objectContaining({ kind: 'path', members: [5, 258, 70000], length: 12.5 })]);
  });

  it('counts the objects it does not decode', () => {
    const odd = g(10, header(1, 99));
    const bytes = drawingBytes([objectStream(1, [odd, odd, point(2, 1, 2, 0, 0)])]);
    const drawing = parsePythagorasDrawing(bytes);
    expect(drawing.unread[10]).toBe(2);
    expect(drawing.objects).toHaveLength(1);
  });

  it('gives a plane its colour g7, not the white g16 beside it (#802, F8)', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        plane3(1, [5, 6, 7], { outlined: true, color: [0, 0, 255], second: [255, 255, 255] }),
        plane3(2, [5, 6, 7], { outlined: false, color: [188, 188, 188], second: [255, 255, 255] }),
      ]),
    ]);
    const [first, second] = parsePythagorasDrawing(bytes).objects as PytPlane[];
    expect([first.pen.color, first.outline]).toEqual([0x0000ff, { lineStyle: null, color: 0x0000ff, width: 5, scale: 1 }]);
    expect([second.pen.color, second.outline]).toEqual([0xbcbcbc, null]);
  });

  it('reads a circle from its centre and a point on it (#802, F11)', () => {
    const { objects, unread } = parsePythagorasDrawing(drawingBytes([objectStream(1, [circle(1, [30, 45], [33, 49], { layer: 2, lineStyle: 61 }), circle(2, [1, 1], [1, 1])])]));
    expect(objects).toEqual([{ kind: 'circle', seq: 1, id: 1001, layer: 2, onSheet: false, x: 30, y: 45, radius: 5, pen: { lineStyle: 61, color: null, width: 10, scale: 1 } }]);
    expect(unread).toEqual({});
  });

  it('reads a user coordinate system from its two points (#802, F12)', () => {
    const { objects } = parsePythagorasDrawing(drawingBytes([objectStream(1, [system(1, 3, 4, [10, 50], [10, 90])])]));
    expect(objects).toEqual([{ kind: 'system', seq: 1, id: 1001, layer: 4094, onSheet: false, x: 10, y: 50, angle: Math.PI / 2, from: 3, to: 4 }]);
  });

  it('reads a text box: its place, size, anchor, and its cells by row and column, each run in its own style (#802, F13)', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        textBox(1, [5, 125], [[[{ text: 'bold', flags: 2, size: 23 }, { text: ' plain', font: 2 }]], [[{ text: 'a', flags: 5 }], [{ text: 'b', font: 0 }]]], { across: 2, down: 1, width: 0.12, ascent: 0.007 }),
      ]),
    ]);
    const plain = { size: 10, bold: false, italic: false, underlined: false };
    expect(parsePythagorasDrawing(bytes).objects).toEqual([
      {
        kind: 'textBox', seq: 1, id: 1001, layer: 0, onSheet: false, x: 5, y: 125, width: 0.12, height: 0.01, across: 2, down: 1, ascent: 0.007,
        rows: [
          [[{ ...plain, text: 'bold', font: 'Arial', size: 23, bold: true }, { ...plain, text: ' plain', font: null }]],
          [[{ ...plain, text: 'a', font: 'Arial', italic: true, underlined: true }], [{ ...plain, text: 'b', font: 'Courier' }]],
        ],
      },
    ]);
  });

  it('counts a group (kind 14): a header the other objects name as their parent, with nothing to draw', () => {
    const group = g(14, header(1, 99, 4095));
    const bytes = drawingBytes([objectStream(1, [group, point(2, 1, 2, 0, 0)])]);
    const drawing = parsePythagorasDrawing(bytes);
    expect(drawing.unread).toEqual({ 14: 1 });
    expect(drawing.objects.map((o) => o.kind)).toEqual(['point']);
  });

  it('skips bytes that are not an object and reads on', () => {
    const garbage = [0x05, 0xff, 0xff, 0xff, 0xff, 0xff];
    const bytes = drawingBytes([objectStream(1, [point(1, 1, 2, 3, 0), garbage, point(2, 4, 5, 6, 0), point(3, 7, 8, 9, 0)])]);
    const drawing = parsePythagorasDrawing(bytes);
    expect(drawing.problems.length).toBeGreaterThan(0);
    const xs = drawing.objects.filter((o): o is PytPoint => o.kind === 'point').map((o) => o.x);
    expect(xs).toContain(1);
    expect(xs).toContain(7);
  });

  it('never throws on random bytes behind a valid header', () => {
    const bytes = sample();
    for (let i = 0x142 + 3 * 20 + 40; i < bytes.length; i += 3) bytes[i] = (bytes[i] * 31 + i) & 255;
    expect(() => parsePythagorasDrawing(bytes)).not.toThrow();
    expect(() => parsePythagorasDrawing(new Uint8Array(3))).not.toThrow();
  });

  it('reads what is left out as Pythagoras means it: symbol 1, a pen of width 1, a straight step of a curve (#831, F7, F8)', () => {
    const bytes = drawingBytes([
      objectStream(1, [
        point(1, 1, 2, null, null),
        polyline(2, [{ from: [0, 0], to: [10, 0], controls: 'straight' }, { to: [20, 10], controls: [[12, 0], [20, 8]] }], { width: null }),
        polyline(3, [{ from: [0, 0], to: [10, 0] }], { width: 10 }),
      ]),
    ]);
    const [p, curve, plain] = parsePythagorasDrawing(bytes).objects as [PytPoint, PytPolyline, PytPolyline];
    expect(p.symbol).toBe(1);
    expect([curve.pen.width, plain.pen.width]).toEqual([1, 10]);
    expect(curve.vertices.slice(0, 2)).toEqual([{ x: 0, y: 0, z: 0, curve: false }, { x: 10, y: 0, z: 0, curve: false }]);
    expect(curve.vertices.slice(2, -1).every((vertex) => vertex.curve)).toBe(true);
  });

  it("reads a symbol's texts, held at their centre or standing on their place (#831, F8)", () => {
    const texts = [{ text: 'N', at: [1, 2], line: 2.14, across: 1, down: 1, angle: 0.5, rgb: [0, 0, 255] }, { text: 'low', at: [0, 0], line: 2.14 }] as const;
    const { symbols } = parsePythagorasDrawing(drawingBytes([definitionsStream([symbolDefinition(900, 'North', [{ y: 1, x: 0 }], { texts })])]));
    expect(symbols[0].shapes.slice(1)).toEqual([
      { kind: 'text', text: 'N', at: [1, 2], height: expect.closeTo(1, 9), angle: 0.5, across: 1, down: 1, color: 0x0000ff },
      // Its baseline is a little above the bottom of its line.
      { kind: 'text', text: 'low', at: [0, expect.closeTo(0.445, 9)], height: expect.closeTo(1, 9), angle: 0, across: 0, down: 0, color: null },
    ]);
  });

  it('keeps a point with a symbol scale and colour', () => {
    const bytes = drawingBytes([
      objectStream(1, [g(1, header(1, 2), g(5, d(1, 3), d(2, 4)), g(7, v(1, 8), d(3, 2), d(4, 3), g(2, v(1, 1), v(2, 2), v(3, 3))))]),
    ]);
    const p = parsePythagorasDrawing(bytes).objects[0] as PytPoint;
    expect(p).toMatchObject({ scaleX: 2, scaleY: 3, color: 0x010203, symbol: 8 });
    expect(s(1, 'x')).toHaveLength(3);
  });
});
