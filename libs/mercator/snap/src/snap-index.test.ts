import { appendFileSync } from 'node:fs';
import {
  Arc, BlockRecord, blockModelSpaceName, CadDocument, Circle, Ellipse, Entity, Insert, Layer, Line, LwPolyline, LwPolylineVertex,
  Point, syntheticSurvey, XY, XYZ,
} from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { benchSnap, benchStations } from './bench';
import { CellSnaps, packSnaps, snapCells } from './cell-snaps';
import { EntityGeometry } from './primitives';
import { SnapIndex, type SnapKind } from './snap-index';

const X = 150_000;
const Y = 170_000;
const only = (...kinds: SnapKind[]) => ({ kinds: new Set(kinds) });

function line(x0: number, y0: number, x1: number, y1: number): Line {
  const line = new Line();
  line.startPoint = new XYZ(x0, y0, 0);
  line.endPoint = new XYZ(x1, y1, 0);
  return line;
}

function point(x: number, y: number, z = 0): Point {
  const point = new Point();
  point.location = new XYZ(x, y, z);
  return point;
}

interface Drawing {
  document: CadDocument;
  layer0: Layer;
  index: SnapIndex;
}

function drawing(): Drawing {
  const document = new CadDocument();
  const layer0 = new Layer('0');
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const circle = new Circle();
  circle.center = new XYZ(X + 20, Y, 0);
  circle.radius = 2;
  const arc = new Arc();
  arc.center = new XYZ(X + 30, Y, 0);
  arc.radius = 3;
  arc.startAngle = 0;
  arc.endAngle = Math.PI / 2;
  const polyline = new LwPolyline();
  for (let i = 0; i < 100; i++) polyline.vertices.push(new LwPolylineVertex(new XY(X + i, Y + 50 + (i % 2))));
  const entities: [string, Entity][] = [
    // Two lines crossing at (X+5, Y), away from both their midpoints (X+6, Y) and (X+5, Y-1).
    ['1', line(X, Y, X + 12, Y)],
    ['2', line(X + 5, Y - 5, X + 5, Y + 3)],
    ['3', circle],
    ['4', arc],
    ['5', point(X + 40, Y, 12.3)],
    ['6', polyline],
  ];
  for (const [, entity] of entities) {
    entity.layer = layer0;
    entity.owner = model;
    model.entities.push(entity);
  }
  return { document, layer0, index: new SnapIndex(new EntityGeometry(new DrawContext(document)), entities) };
}

describe('object snaps', () => {
  const { index } = drawing();

  it('snaps to ends, middles and intersections of lines at Lambert magnitudes', () => {
    expect(index.snap([X + 0.03, Y + 0.02], 0.1)).toMatchObject({ kind: 'endpoint', point: [X, Y], ids: ['1'] });
    expect(index.snap([X + 6.03, Y + 0.02], 0.1)).toMatchObject({ kind: 'midpoint', point: [X + 6, Y] });
    expect(index.snap([X + 5.04, Y + 0.03], 0.1)).toMatchObject({ kind: 'intersection', point: [X + 5, Y] });
    expect(index.snap([X + 5.04, Y + 0.03], 0.1, only('midpoint', 'endpoint'))).toBeNull();
  });

  it('snaps to centres from the curve and to quadrants on the arc only', () => {
    expect(index.snap([X + 22.05, Y + 0.3], 0.1, only('center'))).toMatchObject({ kind: 'center', point: [X + 20, Y] });
    const quadrant = index.snap([X + 30.02, Y + 3.01], 0.1, only('quadrant'))!;
    expect(quadrant.point[0]).toBeCloseTo(X + 30, 9);
    expect(quadrant.point[1]).toBeCloseTo(Y + 3, 9);
    // (X+27, Y) is the 180° quadrant, which the quarter arc doesn't reach.
    expect(index.snap([X + 27.01, Y], 0.1, only('quadrant'))).toBeNull();
  });

  it('snaps perpendicular and tangent from the previous point', () => {
    const perpendicular = index.snap([X + 7.02, Y + 0.05], 0.1, { kinds: new Set(['perpendicular']), from: [X + 7, Y + 3] })!;
    expect(perpendicular.point[0]).toBeCloseTo(X + 7, 9);
    expect(perpendicular.point[1]).toBeCloseTo(Y, 9);
    // From (X+20, Y+4) the tangents touch the circle of radius 2 at 30° above the horizontal.
    const tangent = index.snap([X + 21.75, Y + 1.05], 0.1, { kinds: new Set(['tangent']), from: [X + 20, Y + 4] })!;
    expect(tangent.point[0]).toBeCloseTo(X + 20 + Math.sqrt(3), 9);
    expect(tangent.point[1]).toBeCloseTo(Y + 1, 9);
  });

  it('snaps to survey points and falls back to the nearest point on a curve', () => {
    expect(index.snap([X + 40.05, Y], 0.1)).toMatchObject({ kind: 'node', point: [X + 40, Y] });
    const nearest = index.snap([X + 22.05, Y], 0.1, only('nearest'))!;
    expect(nearest.point[0]).toBeCloseTo(X + 22, 9);
  });

  it('finds the vertices of a long polyline through its runs', () => {
    expect(index.snap([X + 77.02, Y + 51.01], 0.1, only('endpoint'))?.point).toEqual([X + 77, Y + 51]);
  });

  it('picks the closest entity within the tolerance', () => {
    expect(index.pick([X + 5.05, Y + 3], 0.1)).toBe('2');
    expect(index.pick([X + 18.05, Y], 0.1)).toBe('3');
    expect(index.pick([X + 100, Y + 100], 0.1)).toBeNull();
  });
});

describe('a crowded place (PRD §5.24)', () => {
  it('ranks entities by their geometry, not their boxes: an end among many boxes that hold the cursor still snaps', () => {
    const document = new CadDocument();
    const layer0 = new Layer('0');
    document.layers.add(layer0);
    const model = new BlockRecord(blockModelSpaceName);
    document.blockRecords.add(model);
    // 80 long diagonals whose boxes all hold the cursor at (X, Y), each at least 0.7 from it; and a short line whose end is
    // 0.05 from it. A real survey drawing had 59 such boxes around a point (§5.24, Defects).
    const entities: [string, Entity][] = [];
    for (let i = 1; i <= 80; i++) entities.push([`L${i}`, line(X - 100, Y - 100 - i, X + 100, Y + 100 - i)]);
    entities.push(['S', line(X + 0.05, Y, X + 3, Y + 2)]);
    for (const [, entity] of entities) {
      entity.layer = layer0;
      entity.owner = model;
      model.entities.push(entity);
    }
    const context = new DrawContext(document);
    const index = new SnapIndex(new EntityGeometry(context), entities);
    expect(index.snap([X, Y], 0.1)).toMatchObject({ kind: 'endpoint', point: [X + 0.05, Y], ids: ['S'] });
    const cell = new CellSnaps(packSnaps(new EntityGeometry(context, 'all'), entities));
    expect(snapCells([cell], [X, Y], 0.1)).toMatchObject({ kind: 'endpoint', point: [X + 0.05, Y], ids: ['S'] });
  });
});

describe('what the drawing code adds', () => {
  it('snaps into an INSERT’s block, and to its insertion point', () => {
    const d = drawing();
    const block = new BlockRecord('B');
    d.document.blockRecords.add(block);
    const inner = line(0, 0, 2, 0);
    inner.layer = d.layer0;
    inner.owner = block;
    block.entities.push(inner);
    const insert = new Insert();
    insert.layer = d.layer0;
    insert.block = block;
    insert.insertPoint = new XYZ(X + 100, Y, 0);
    insert.rotation = Math.PI / 2;
    d.index.upsert('7', insert);
    expect(d.index.snap([X + 100.01, Y + 2.02], 0.1, only('endpoint'))?.point).toEqual([X + 100, Y + 2]);
    expect(d.index.snap([X + 100.01, Y + 0.01], 0.1, only('insertion'))?.ids).toEqual(['7']);
  });

  it('snaps to an elliptical arc’s two ends but not to its chords’ vertices', () => {
    const d = drawing();
    const ellipse = new Ellipse();
    ellipse.layer = d.layer0;
    ellipse.center = new XYZ(X + 200, Y, 0);
    ellipse.majorAxisEndPoint = new XYZ(4, 0, 0);
    ellipse.radiusRatio = 0.5;
    ellipse.startParameter = 0;
    ellipse.endParameter = Math.PI;
    d.index.upsert('8', ellipse);
    expect(d.index.snap([X + 204.01, Y + 0.01], 0.1, only('endpoint'))?.point).toEqual([X + 204, Y]);
    // A point on the curve, a chord's end: only nearest.
    const t = Math.PI / 3;
    const onCurve: [number, number] = [X + 200 + 4 * Math.cos(t), Y + 2 * Math.sin(t)];
    expect(d.index.snap(onCurve, 0.05, only('endpoint', 'midpoint'))).toBeNull();
    expect(d.index.snap(onCurve, 0.05, only('nearest'))).not.toBeNull();
  });

  it('leaves out what is on a layer that is off', () => {
    const d = drawing();
    const off = new Layer('UIT');
    off.isOn = false;
    d.document.layers.add(off);
    const hidden = line(X + 300, Y, X + 301, Y);
    hidden.layer = off;
    d.index.upsert('9', hidden);
    expect(d.index.snap([X + 300.01, Y], 0.1)).toBeNull();
  });
});

describe('edits', () => {
  it('moves, adds and deletes through the overlay, and compacts to the same answers', () => {
    const { index, layer0 } = drawing();
    const moved = line(X, Y + 1, X + 10, Y + 1);
    moved.layer = layer0;
    index.upsert('1', moved);
    const added = point(X + 60, Y);
    added.layer = layer0;
    index.upsert('aa', added);
    index.delete('5');
    const check = () => {
      expect(index.snap([X + 0.03, Y + 0.02], 0.1, only('endpoint'))).toBeNull();
      expect(index.snap([X + 0.03, Y + 1.02], 0.1, only('endpoint'))?.ids).toEqual(['1']);
      expect(index.snap([X + 60.01, Y], 0.1)?.ids).toEqual(['aa']);
      expect(index.snap([X + 40.01, Y], 0.1)).toBeNull();
    };
    check();
    expect(index.overlaySize).toBeGreaterThan(0);
    index.compact();
    expect(index.overlaySize).toBe(0);
    check();
  });
});

describe('S2 benchmark', () => {
  it('runs on a small drawing', () => {
    const result = benchSnap(syntheticSurvey(5_000), 500);
    expect(result.hits).toBeGreaterThan(result.queries * 0.9);
  });

  it('S2 stations: the crossings of a circle in a dense drawing, found once and kept', () => {
    const result = benchStations(Number(process.env['MERCATOR_BENCH_COUNT'] ?? 5_000));
    if (process.env['MERCATOR_BENCH'] === '1') appendFileSync('C:/Users/piete/AppData/Local/Temp/claude/s/840750897090/scratchpad/bench-stations.json', JSON.stringify(result) + '\n');
    expect(result.circleKept.p50).toBeLessThan(result.circleFirst.p50 + 0.01);
  });

  // MERCATOR_BENCH=1 runs S2 at 1M entities and prints the numbers for PRD §5.1.
  it.runIf(process.env['MERCATOR_BENCH'] === '1')('measures a 1M-entity drawing', () => {
    for (const count of [100_000, 1_000_000]) {
      const result = benchSnap(syntheticSurvey(count));
      console.log(`S2 ${count}: ${JSON.stringify(result)}`);
    }
  }, 600_000);
});
