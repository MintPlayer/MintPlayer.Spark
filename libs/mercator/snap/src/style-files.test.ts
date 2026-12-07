import { parseLin, parsePat } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { exportLin, exportPat, importStyleFile, type StyleItemSeed } from './style-files';
import { styleItems, type StyleDrawingData, type StyleShapeData } from './styles-library';

// `.lin` and `.pat` files and a style drawing (styles PRD D3, M14), on files of our own.

const BY_LAYER = { color: true, lineType: true, lineWeight: true };

/** A style drawing from seeds: one layer each, shapes numbered. */
function drawingOf(seeds: readonly StyleItemSeed[]): StyleDrawingData {
  const layers = seeds.map((seed, i) => ({
    handle: String(100 + i),
    name: seed.name,
    settings: new Map<string, string | number | boolean>([
      ['kind', seed.kind],
      ['size', seed.size],
      ['display', seed.display],
      ['rotatable', seed.rotatable],
      ['north', seed.north],
    ]),
  }));
  const shapes: StyleShapeData[] = seeds.flatMap((seed, i) =>
    seed.shapes.map((shape, n): StyleShapeData => ({ handle: `${i}-${n}`, layer: String(100 + i), draft: shape.draft, role: shape.role, byLayer: BY_LAYER })),
  );
  return { id: 'styles/1', name: 'Imported', version: 'v1', layers, shapes };
}

const LIN = `*FENCE,Fence
A,4,-2,0,-2
*WALL,Wall
A,1,-0.5
*SYMBOLS,Symbols
A,1,-1,["X",STANDARD,S=0.5,R=0,X=0,Y=0],-1
*BAD
`;

const PAT = `*DIAG,Diagonal
45,0,0,0,2
*GRID,Grid
0,0,0,0,1
90,0,0,0,1
*DOTS,Dashed
0,0,0,0,2,1,-1
`;

describe('a .lin file becomes line-style items (M14)', () => {
  const imported = importStyleFile(LIN, 'lin');

  it('makes an item per readable line type, with two hotspots a period apart and its dashes as lines', () => {
    expect(imported.seeds.map((s) => s.name)).toEqual(['FENCE', 'WALL', 'SYMBOLS']);
    const fence = imported.seeds[0];
    expect(fence).toMatchObject({ kind: 'lineStyle', size: 'world', display: 'printed' });
    const hotspots = fence.shapes.filter((s) => s.role === 'hotspot').map((s) => (s.draft.kind === 'point' ? s.draft.at : null));
    expect(hotspots).toEqual([[0, 0], [8, 0]]);
    expect(fence.shapes.filter((s) => s.draft.kind === 'line').map((s) => s.draft)).toEqual([{ kind: 'line', from: [0, 0], to: [4, 0] }]);
    expect(fence.shapes.filter((s) => s.role === null && s.draft.kind === 'point').map((s) => s.draft)).toEqual([{ kind: 'point', at: [6, 0] }]);
  });

  it('drops text and shape elements, counted, and reports the line type it could not read', () => {
    expect(imported.dropped).toBe(1);
    expect(imported.errors.map((e) => e.code)).toEqual(['noPattern']);
  });

  it('is valid for the Styles panel', () => {
    const items = styleItems(drawingOf(imported.seeds));
    expect(items.map((i) => i.invalid)).toEqual([null, null, null]);
  });

  it('writes the same dashes back', () => {
    const { text, count } = exportLin(drawingOf(imported.seeds.slice(0, 1)));
    expect(count).toBe(1);
    expect(parseLin(text).types[0].elements).toEqual([
      { kind: 'dash', length: 4 },
      { kind: 'dash', length: -2 },
      { kind: 'dash', length: 0 },
      { kind: 'dash', length: -2 },
    ]);
  });
});

describe('a .pat file becomes pattern items (M14)', () => {
  const imported = importStyleFile(PAT, 'pat');

  it('makes a tile of the smallest rectangle the families repeat at, with hotspots on opposite corners', () => {
    const grid = imported.seeds.find((s) => s.name === 'GRID')!;
    const hotspots = grid.shapes.filter((s) => s.role === 'hotspot').map((s) => (s.draft.kind === 'point' ? s.draft.at : null));
    expect(hotspots).toEqual([[0, 0], [1, 1]]);
  });

  it('draws a 45 degree family as lines through the tile', () => {
    const diag = imported.seeds.find((s) => s.name === 'DIAG')!;
    const lines = diag.shapes.filter((s) => s.draft.kind === 'line');
    expect(lines.length).toBeGreaterThan(0);
    const hotspots = diag.shapes.filter((s) => s.role === 'hotspot').map((s) => (s.draft.kind === 'point' ? s.draft.at : null));
    const [w, h] = hotspots[1] ?? [0, 0];
    for (const line of lines) {
      if (line.draft.kind !== 'line') continue;
      for (const p of [line.draft.from, line.draft.to]) {
        expect(p[0]).toBeGreaterThanOrEqual(-1e-9);
        expect(p[0]).toBeLessThanOrEqual(w + 1e-9);
        expect(p[1]).toBeGreaterThanOrEqual(-1e-9);
        expect(p[1]).toBeLessThanOrEqual(h + 1e-9);
      }
    }
  });

  it('is valid for the Styles panel', () => {
    expect(styleItems(drawingOf(imported.seeds)).map((i) => i.invalid)).toEqual([null, null, null]);
  });

  it('writes patterns a reader reads back', () => {
    const { text, count } = exportPat(drawingOf(imported.seeds));
    expect(count).toBe(3);
    const read = parsePat(text);
    expect(read.errors).toEqual([]);
    expect(read.patterns.map((p) => p.name)).toEqual(['DIAG', 'GRID', 'DOTS']);
  });
});
