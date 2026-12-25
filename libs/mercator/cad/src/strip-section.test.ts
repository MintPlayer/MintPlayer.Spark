import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CadDocument } from './generated/document';
import { RasterImage } from './generated/entities/image';
import { Circle, Line, Point } from './generated/entities/line';
import { LwPolyline, LwPolylineVertex } from './generated/entities/lwpolyline';
import { XY, XYZ } from './generated/math/points';
import type { Layer } from './generated/tables/layer';
import { drawingScaleOf, setDrawingScale } from './drawing-scale';
import { writeDocumentDxf } from './export';
import { readCadFile, toRecords } from './index';
import { fillStrip, keptStripOf, shapeInSpace, stripInDrawing, stripInSpace, stripOfDrawing, type StripPlane } from './strip-section';

// The drawing of a strip through a point cloud (docs/mercator_3d_views_PRD.md D44, D45).

/** Along a line to the north, looked at from the east: the first point of the line is at the left. */
const WALL: StripPlane = { origin: [150_000.03, 170_000, 18], right: [0, 1, 0], up: [0, 0, 1], width: 10, height: 6, depth: 0.06, level: false, crs: 'EPSG:31370' };
const PLAN: StripPlane = { origin: [150_000, 170_000, 21], right: [1, 0, 0], up: [0, 1, 0], width: 10, height: 8, depth: 0.06, level: true, crs: null };
const LAYERS = { points: 'Cloud points', picture: 'Cloud picture' };

const template = (): CadDocument => readCadFile(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const again = (document: CadDocument): CadDocument => readCadFile(writeDocumentDxf(document).data as Uint8Array).document;
const pointsOf = (document: CadDocument): number[][] => document.modelSpace()!.entities.flatMap((entity) => (entity instanceof Point ? [[entity.location.x, entity.location.y, entity.location.z]] : []));

describe('the drawing of a strip', () => {
  it('has the distance along the line as x and the true height as y, and a place in it is one in space', () => {
    expect(stripInDrawing(WALL, 2.5, 1)).toEqual([2.5, 19]);
    const [x, y, z] = stripInSpace(WALL, 2.5, 19);
    expect([x, y, z].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([150_000, 170_002.5, 19]);
  });

  it('has the coordinates of the project when the strip is level', () => {
    expect(stripInDrawing(PLAN, 2.5, 1)).toEqual([150_002.5, 170_001]);
    expect(stripInSpace(PLAN, 150_002.5, 170_001)).toEqual([150_002.5, 170_001, 20.97]);
  });

  it('keeps the points on a locked layer that is not printed, and where the strip stood, in a DXF too', () => {
    const document = template();
    fillStrip(document, WALL, LAYERS, { x: [0, 1, 2], y: [0, 0.5, 1], depth: [0, 0.0304, 0.06] });
    const read = again(document);
    expect(pointsOf(read)).toEqual([[0, 18, 0], [1, 18.5, 0], [2, 19, 0]]);
    expect(read.modelSpace()!.entities.map((entity) => (entity as Point).thickness)).toEqual([0, 0.03, 0.06]);
    const layer = read.layers.get('Cloud points')!;
    expect([layer.flags & 4, layer.plot]).toEqual([4, false]);
    expect(stripOfDrawing(read)).toMatchObject({ plane: WALL, layers: LAYERS });
    // There is no layer for a picture without one.
    expect(read.layers.get('Cloud picture')).toBeNull();
  });

  it('starts at 1:50, and keeps the scale that the user gives it', () => {
    const document = template();
    const scaleNow = (of: CadDocument): number => {
      const { records } = toRecords(of);
      return drawingScaleOf(records.entries(), of.rootDictionary!.handle.toString(16).toUpperCase());
    };
    const sizes = (of: CadDocument): number[] => of.dimensionStyles.entries().map(({ scaleFactor }) => scaleFactor);
    const before = sizes(document);
    expect(before.length).toBeGreaterThan(0);
    fillStrip(document, WALL, LAYERS, { x: [0], y: [0] });
    expect(scaleNow(again(document))).toBe(50);
    // A dimension is as large on paper as in a drawing at 1:500.
    sizes(document).forEach((size, i) => expect(size).toBeCloseTo(before[i] / 10, 9));
    setDrawingScale(document, 20);
    fillStrip(document, WALL, LAYERS, { x: [0, 1], y: [0, 1] });
    expect(scaleNow(document)).toBe(20);
  });

  it('gives what is drawn on it as 3D polylines in the project', () => {
    const line = new Line();
    line.startPoint = new XYZ(1, 18, 0);
    line.endPoint = new XYZ(1, 20.5, 0);
    const near = (corners: readonly { readonly location: XYZ }[], expected: readonly (readonly number[])[]): void => {
      expect(corners).toHaveLength(expected.length);
      corners.forEach(({ location }, i) => [location.x, location.y, location.z].forEach((value, axis) => expect(value).toBeCloseTo(expected[i][axis], 6)));
    };
    near(shapeInSpace(WALL, line)!.vertices, [[150_000, 170_001, 18], [150_000, 170_001, 20.5]]);
    // An arch, one way round and the other: never more than a millimetre from its circle.
    for (const bulge of [1, -1]) {
      const arch = new LwPolyline();
      arch.vertices = [new LwPolylineVertex(new XY(1, 20)), new LwPolylineVertex(new XY(3, 20))];
      arch.vertices[0].bulge = bulge;
      const drawn = shapeInSpace(WALL, arch)!;
      const { vertices } = drawn;
      expect(drawn.isClosed()).toBe(false);
      for (const { location } of vertices) expect(Math.hypot(location.y - 170_002, location.z - 20)).toBeCloseTo(1, 6);
      expect(Math.sign(vertices[vertices.length >> 1].location.z - 20)).toBe(-bulge);
    }
    const circle = new Circle();
    circle.center = new XYZ(2, 20, 0);
    circle.radius = 0.4;
    expect(shapeInSpace(WALL, circle)!.isClosed()).toBe(true);
    expect(shapeInSpace(WALL, new Point())).toBeNull();
  });

  it('is drawn under everything else, also when it is made again: the points, the picture, and then what the user drew', () => {
    const document = template();
    const model = document.modelSpace()!;
    const picture = (layer: Layer): void => {
      // Stands for the picture: what matters is its handle.
      const image = Object.assign(new RasterImage(), { layer, handle: document.header.handleSeed++, owner: model });
      model.entities.push(image);
    };
    fillStrip(document, WALL, LAYERS, { x: [0, 1, 2], y: [0, 0.5, 1] }, picture);
    const line = Object.assign(new Line(), { layer: document.layers.get('0'), handle: document.header.handleSeed++, owner: model });
    model.entities.push(line);
    const seed = document.header.handleSeed;
    const order = (): string[] => [...model.entities].sort((a, b) => a.handle - b.handle).map((entity) => entity.objectName());
    expect(order()).toEqual(['POINT', 'POINT', 'POINT', 'IMAGE', 'LINE']);
    fillStrip(document, WALL, LAYERS, { x: [0, 1, 2, 3], y: [0, 0.5, 1, 2] }, picture);
    expect(order()).toEqual(['POINT', 'POINT', 'POINT', 'POINT', 'IMAGE', 'LINE']);
    expect(document.header.handleSeed).toBe(seed);
    // What the first picture needed can still be there, so the second one has other handles.
    expect(new Set(model.entities.map(({ handle }) => handle)).size).toBe(6);
  });

  it('changes the points and leaves what was drawn over them, on whatever layer', () => {
    const document = template();
    fillStrip(document, WALL, LAYERS, { x: [0, 1, 2], y: [0, 0.5, 1] });
    const model = document.modelSpace()!;
    const line = new Line();
    line.startPoint = new XYZ(0, 18, 0);
    line.endPoint = new XYZ(2, 19, 0);
    line.layer = document.layers.get('Cloud points');
    const own = new Point();
    own.location = new XYZ(5, 5, 0);
    own.layer = document.layers.get('0');
    for (const entity of [line, own]) {
      entity.handle = document.header.handleSeed++;
      entity.owner = model;
      model.entities.push(entity);
    }
    const moved = { ...WALL, depth: 0.1 };
    // The names are those that it was made with: the language can be another one now.
    fillStrip(document, moved, { points: 'Wolkpunten', picture: 'Wolkbeeld' }, { x: [4], y: [2] });
    const read = again(document);
    expect(pointsOf(read).sort((a, b) => a[0] - b[0])).toEqual([[4, 20, 0], [5, 5, 0]]);
    expect(read.modelSpace()!.entities.filter((entity) => entity instanceof Line)).toHaveLength(1);
    expect([read.layers.get('Wolkpunten'), stripOfDrawing(read)?.plane.depth]).toEqual([null, 0.1]);
  });

  it('is no strip when another program changed what is kept', () => {
    expect([null, undefined, 'x', {}, { plane: WALL }, { plane: { ...WALL, right: [0, 1] }, layers: LAYERS }, { plane: { ...WALL, crs: 3 }, layers: LAYERS }].map(keptStripOf)).toEqual(new Array(7).fill(null));
    expect(stripOfDrawing(template())).toBeNull();
  });
});
