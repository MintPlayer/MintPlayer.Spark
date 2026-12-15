import { describe, expect, it } from 'vitest';
import type { CellNode, RasterCell, Tile, ViewRect } from '@mintplayer/mercator-render';
import type { OpenedLayout, ViewRequest } from '../view.protocol';
import { LightModel, type TileSets } from './light-model';

// Annotation PRD D22 (M5): two views of the same part of the model, with the correction factors 1 and 2, hold two sets of cells, and a
// change in the model renews both. Four cells of the fixture of render's tiled-view.test.ts, and no rasters.
const at = (level: number, i: number, j: number): CellNode => ({ level, ix: 2 ** (39 - level) + i, iy: 2 ** (39 - level) + j });

const cells: RasterCell[] = [];
for (let j = 0; j < 2; j++) {
  for (let i = 0; i < 2; i++) cells.push({ node: at(10, i, j), primitives: 2000, box: [i * 1024 + 1, j * 1024 + 1, (i + 1) * 1024 - 1, (j + 1) * 1024 - 1] });
}

const model = { owner: 'model', cells, rasters: [] } as unknown as OpenedLayout;
const rect: ViewRect = { x: 1024, y: 1024, pixel: 4, width: 400, height: 400 };

const tile = (): Tile =>
  ({
    key: '0,0', ox: 0, oy: 0, bounds: [0, 0, 1, 1],
    segments: new Float32Array(0), segmentBytes: new Uint8Array(0), arcs: new Float32Array(0), arcBytes: new Uint8Array(0),
    points: new Float32Array(0), pointBytes: new Uint8Array(0), glyphs: new Float32Array(0), glyphBytes: new Uint8Array(0),
    hatchVertices: new Float32Array(0), hatchBytes: new Uint8Array(0), hatchSpacing: new Float32Array(0), hatchIndices: new Uint32Array(0),
    maxTextHeight: 0, arcClasses: [],
  }) as Tile;

function setUp() {
  const uploads: string[] = [];
  const sent: ViewRequest[] = [];
  const renderer: TileSets = {
    setTileSet: (key) => void uploads.push(key),
    tileSetBytes: () => 100,
    deleteTileSet: () => undefined,
    deleteRaster: () => undefined,
    setRaster: () => undefined,
    rasterBytesOf: () => 0,
  };
  return { light: new LightModel(() => renderer, (request) => sent.push(request)), uploads, sent };
}

describe('the light copies of model space for a sheet (annotation PRD D9, D22)', () => {
  it('holds two sets of cells for the factors 1 and 2, and renews both when a cell changes', () => {
    const { light, uploads, sent } = setUp();
    const frames = light.frames(model, [{ rect, correction: 1 }, { rect, correction: 2 }], 0);
    // The cells of the factor 1 come by the page's own list; those of the factor 2 are asked of the worker by a request of their own.
    expect(frames[0].missingCells.length).toBeGreaterThan(0);
    expect(frames[1].missingCells).toEqual([]);
    const asked = sent.find((request) => request.type === 'correctedCells');
    expect(asked).toMatchObject({ type: 'correctedCells', correction: 2 });
    if (asked?.type !== 'correctedCells') return;
    expect([...asked.cells].sort()).toEqual([...frames[0].missingCells].sort());

    // The model's cells arrive (factor 1), and the worker's cells with the factor 2.
    for (const local of frames[0].missingCells) light.modelCell(local, [tile()]);
    light.correctedCells(2, asked.cells.map((cell) => ({ cell, tiles: [tile()] })));
    const first = frames[0].missingCells[0];
    expect(uploads).toContain(`light/model/c${first}`);
    expect(uploads).toContain(`light/model/x2/c${first}`);
    expect(new Set(uploads).size).toBe(2 * frames[0].missingCells.length);

    // A change in the model: the cell arrives again, and both copies are made again.
    uploads.length = 0;
    sent.length = 0;
    light.modelCell(first, [tile()]);
    expect(uploads).toEqual([`light/model/c${first}`]);
    expect(sent).toEqual([{ type: 'correctedCells', correction: 2, cells: [first] }]);
    light.correctedCells(2, [{ cell: first, tiles: [tile()] }]);
    expect(uploads).toEqual([`light/model/c${first}`, `light/model/x2/c${first}`]);
  });

  it('does not ask for a cell of the factor 2 twice while it is on its way', () => {
    const { light, sent } = setUp();
    light.frames(model, [{ rect, correction: 2 }], 0);
    light.frames(model, [{ rect, correction: 2 }], 0);
    expect(sent.filter((request) => request.type === 'correctedCells')).toHaveLength(1);
  });
});
