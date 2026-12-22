import {
  Arc, AttributeEntity, BlockRecord, blockModelSpaceName, CadDocument, Circle, Color, Ellipse, type Entity, Face3D, Hatch, HatchBoundaryPath, HatchPolylineEdge, Insert,
  InvisibleEdgeFlags, Layer, LayerFlags, Line, LwPolyline, LwPolylineFlags, LwPolylineVertex, Mesh, MText, Point, PolyfaceMesh, PolygonMesh, PolygonMeshVertex, Polyline3D,
  PolylineFlags, Ray, Solid, Solid3D, Spline, TextEntity, TextStyle, Vertex3D, VertexFaceMesh, VertexFaceRecord, XY, XYZ,
} from '@mintplayer/mercator-cad';
import { DrawContext, drawEntity, type DrawSink, type GlyphSource, type Matrix, type Vec2 } from '@mintplayer/mercator-render';
import { createFontSet, createTextEngine } from '@mintplayer/mercator-text';
import type { Vec3 } from '@mintplayer/mercator-view3d';
import { loadedFonts } from '../../text/src/test-support';
import type { SpaceContent } from './content';
import { drawInSpace } from './walk';

const X = 152_345.678;
const Y = 171_234.567;
const ORIGIN: Vec3 = [152_000, 171_000, 0];

/** Glyphs aren't looked at by their atlas here. */
const glyphs: GlyphSource = { glyph: () => ({ index: 0, advance: 0.6 }) };

function drawing(): { document: CadDocument; layer: Layer; model: BlockRecord } {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  return { document, layer, model };
}

const contextOf = (document: CadDocument): DrawContext => new DrawContext(document, { glyphs });

function space(entities: Entity[], document = drawing().document, tolerance = 0.001, most?: number): SpaceContent {
  return drawInSpace(entities, contextOf(document), { origin: ORIGIN, tolerance, most });
}

const places = (content: SpaceContent, positions: Float32Array | undefined): Vec3[] => {
  const out: Vec3[] = [];
  if (positions) for (let i = 0; i < positions.length; i += 3) out.push([positions[i] + content.origin[0], positions[i + 1] + content.origin[1], positions[i + 2] + content.origin[2]]);
  return out;
};
const linesOf = (content: SpaceContent): Vec3[] => content.layers.flatMap((l) => places(content, l.lines?.positions));
const heightsOf = (content: SpaceContent): number[] => [...new Set(linesOf(content).map((p) => Math.round(p[2] * 1000) / 1000))].sort((a, b) => a - b);

/** The plan of the same entities, as places the drawing goes through. */
class Plan implements DrawSink {
  readonly lines: Vec2[] = [];
  readonly points: Vec2[] = [];
  readonly fills: number[][][] = [];
  segment(a: Vec2, b: Vec2): void {
    this.lines.push(a, b);
  }
  arc(c: Vec2, r: number, start: number, sweep: number): void {
    for (const t of [start, start + sweep]) this.lines.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
  }
  point(at: Vec2): void {
    this.points.push(at);
  }
  glyph(_matrix: Matrix): void {
    // Compared by its own test.
  }
  fill(loops: number[][]): void {
    this.fills.push(loops);
  }
}

function plan(entities: Entity[], document: CadDocument): Plan {
  const sink = new Plan();
  const context = contextOf(document);
  for (const entity of entities) drawEntity(entity, sink, context, 'all');
  return sink;
}

/** How far the farthest of these places is from the lines (pairs of ends), seen from above. */
function farthest(from: readonly (readonly number[])[], lines: readonly (readonly number[])[]): number {
  const toLine = (p: readonly number[], a: readonly number[], b: readonly number[]): number => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  return Math.max(0, ...from.map((p) => Math.min(...lines.flatMap((a, i) => (i % 2 === 0 ? [toLine(p, a, lines[i + 1])] : [])))));
}

const line = (a: XYZ, b: XYZ): Line => {
  const l = new Line();
  l.startPoint = a;
  l.endPoint = b;
  return l;
};
const polyline = (points: [number, number, number?][], closed = false): LwPolyline => {
  const p = new LwPolyline();
  p.vertices = points.map(([x, y, bulge]) => {
    const v = new LwPolylineVertex(new XY(x, y));
    v.bulge = bulge ?? 0;
    return v;
  });
  if (closed) p.flags = LwPolylineFlags.Closed;
  return p;
};
const circle = (x: number, y: number, z: number, radius: number): Circle => {
  const c = new Circle();
  c.center = new XYZ(x, y, z);
  c.radius = radius;
  return c;
};

describe('a drawing in space', () => {
  it('keeps the height of each end of a line and of a 3D polyline', () => {
    const path = new Polyline3D();
    path.vertices = [[X, Y, 10], [X + 5, Y, 12.5], [X + 5, Y + 5, 11]].map(([x, y, z]) => {
      const v = new Vertex3D();
      v.location = new XYZ(x, y, z);
      return v;
    });
    const content = space([line(new XYZ(X, Y, 3), new XYZ(X + 1, Y + 1, 4)), path]);
    expect(linesOf(content).map((p) => p.map((v) => Math.round(v * 100) / 100))).toEqual([
      [152345.68, 171234.57, 3], [152346.68, 171235.57, 4],
      [152345.68, 171234.57, 10], [152350.68, 171234.57, 12.5],
      [152350.68, 171234.57, 12.5], [152350.68, 171239.57, 11],
    ]);
    expect(content.bounds!.min[2]).toBe(3);
    expect(content.bounds!.max[2]).toBe(12.5);
  });

  it('stands where the plan has it when seen from above, blocks turned, scaled, mirrored and in rows included', () => {
    const { document, layer } = drawing();
    const inner = new BlockRecord('Inner');
    inner.entities.push(line(new XYZ(0, 0, 0), new XYZ(1, 0.5, 0)), circle(0.3, 0.2, 0, 0.1));
    const outer = new BlockRecord('Outer');
    outer.begin.basePoint = new XYZ(2, 1, 0);
    const nested = new Insert();
    nested.block = inner;
    nested.insertPoint = new XYZ(1, 1, 0.5);
    nested.rotation = 0.7;
    nested.xScale = -2;
    outer.entities.push(nested, polyline([[0, 0, 0.4], [3, 0], [3, 2, -0.2]], true));
    document.blockRecords.add(inner);
    document.blockRecords.add(outer);
    const insert = new Insert();
    insert.block = outer;
    insert.insertPoint = new XYZ(X, Y, 25);
    insert.rotation = 1.1;
    insert.xScale = 1.5;
    insert.yScale = 1.5;
    insert.columnCount = 2;
    insert.rowCount = 2;
    insert.columnSpacing = 8;
    insert.rowSpacing = 6;
    const mirrored = new Insert();
    mirrored.block = outer;
    mirrored.insertPoint = new XYZ(-X, Y, 4);
    mirrored.normal = new XYZ(0, 0, -1);
    const arc = new Arc();
    arc.center = new XYZ(X + 4, Y - 3, 7);
    arc.radius = 5;
    arc.startAngle = 0.3;
    arc.endAngle = 2;
    const ellipse = new Ellipse();
    ellipse.center = new XYZ(X, Y, 1);
    ellipse.majorAxisEndPoint = new XYZ(3, 1, 0);
    ellipse.radiusRatio = 0.4;
    ellipse.startParameter = 0.2;
    ellipse.endParameter = 3;
    const spline = new Spline();
    spline.degree = 2;
    spline.controlPoints = [new XYZ(X, Y, 0), new XYZ(X + 2, Y + 3, 4), new XYZ(X + 5, Y, 8)];
    spline.knots = [0, 0, 0, 1, 1, 1];
    const all = [insert, mirrored, arc, ellipse, spline, line(new XYZ(X, Y, 2), new XYZ(X + 9, Y, 5))];
    for (const e of all) e.layer = layer;

    const above = plan(all, document);
    const content = space(all, document);
    const lines = linesOf(content);
    // The ends of what the plan draws are on the lines in space, which is as far as an arc's own points tell.
    expect(farthest(above.lines, lines)).toBeLessThan(0.02);
    // Two rows and two columns at 25, with the nested block half a unit (times 1) higher.
    expect(heightsOf(content)).toEqual(expect.arrayContaining([25, 25.5]));
    // On its back: up is down.
    expect(heightsOf(content)).toEqual(expect.arrayContaining([-4, -4.5]));
  });

  it('turns a block of a tilted normal upright', () => {
    const { document } = drawing();
    const block = new BlockRecord('Facade');
    block.entities.push(polyline([[0, 0], [4, 0], [4, 3], [0, 3]], true));
    document.blockRecords.add(block);
    const insert = new Insert();
    insert.block = block;
    // Facing south: its X runs east, its Y straight up.
    insert.normal = new XYZ(0, -1, 0);
    insert.insertPoint = new XYZ(X, 20, -Y);
    const content = space([insert], document);
    const { min, max } = content.bounds!;
    expect([min[0], min[1], min[2], max[0], max[1], max[2]].map((v) => Math.round(v * 100) / 100)).toEqual([152345.68, 171234.57, 20, 152349.68, 171234.57, 23]);
  });

  it('takes a height that a survey program writes for "not measured" as none', () => {
    const content = space([line(new XYZ(X, Y, 1e100), new XYZ(X + 1, Y, 12)), circle(X, Y, -1e100, 2)]);
    expect(content.bounds!.min[2]).toBe(0);
    expect(content.bounds!.max[2]).toBe(12);
    expect([...content.heights]).toEqual([12]);
  });

  it('makes a body of a closed shape with a thickness, with walls, a bottom and a lid', () => {
    const plate = polyline([[X, Y], [X + 4, Y], [X + 4, Y + 2], [X, Y + 2]], true);
    plate.elevation = 10;
    plate.thickness = 3;
    const content = space([plate]);
    const { faces } = content.layers[0];
    // Four walls of two triangles, and two of two for the bottom and the lid.
    expect(faces!.indices.length / 3).toBe(12);
    expect(content.bounds!.min[2]).toBe(10);
    expect(content.bounds!.max[2]).toBe(13);
    // Twelve edges, none of them twice.
    expect(linesOf(content).length / 2).toBe(12);
    const area = triangleArea(content, faces!);
    expect(area).toBeCloseTo(2 * 8 + 2 * (4 + 2) * 3, 2);
  });

  it('makes a tube of a circle with a thickness, without an edge at every chord', () => {
    const tube = circle(X, Y, 0, 1);
    tube.thickness = -2;
    const content = space([tube]);
    const lines = linesOf(content);
    expect(lines.filter((_, i) => i % 2 === 0).every((p, i) => Math.abs(p[2] - lines[i * 2 + 1][2]) < 1e-6)).toBe(true);
    expect(triangleArea(content, content.layers[0].faces!)).toBeCloseTo(2 * Math.PI + 2 * Math.PI * 2, 1);
    expect(content.bounds!.min[2]).toBe(-2);
  });

  it('stands a line with a thickness up as a wall, and an open polyline as a row of them', () => {
    const wall = line(new XYZ(X, Y, 1), new XYZ(X + 5, Y, 1));
    wall.thickness = 2.5;
    const fence = polyline([[X, Y], [X + 5, Y], [X + 5, Y + 5]]);
    fence.thickness = 1;
    const content = space([wall, fence]);
    expect(triangleArea(content, content.layers[0].faces!)).toBeCloseTo(12.5 + 10, 3);
    // The wall's four edges; the fence's two bottoms, two tops and three posts.
    expect(linesOf(content).length / 2).toBe(4 + 7);
  });

  it('draws faces and meshes with light on them, and leaves out the edges they hide', () => {
    const face = new Face3D();
    face.firstCorner = new XYZ(X, Y, 0);
    face.secondCorner = new XYZ(X + 2, Y, 0);
    face.thirdCorner = new XYZ(X + 2, Y + 2, 2);
    face.fourthCorner = new XYZ(X, Y + 2, 2);
    face.flags = InvisibleEdgeFlags.Second | InvisibleEdgeFlags.Fourth;
    const triangle = new Face3D();
    triangle.firstCorner = new XYZ(X, Y, 5);
    triangle.secondCorner = new XYZ(X + 1, Y, 5);
    triangle.thirdCorner = triangle.fourthCorner = new XYZ(X, Y + 1, 5);
    const cube = new Mesh();
    cube.vertices = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map(([x, y, z]) => new XYZ(X + x, Y + y, z));
    cube.faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

    const one = space([face]);
    expect(one.layers[0].faces!.indices.length / 3).toBe(2);
    expect(linesOf(one).length / 2).toBe(2);
    const [nx, ny, nz] = one.layers[0].faces!.normals;
    expect(nx).toBeCloseTo(0, 6);
    expect(ny).toBeCloseTo(-Math.SQRT1_2, 3);
    expect(nz).toBeCloseTo(Math.SQRT1_2, 3);
    expect(space([triangle]).layers[0].faces!.indices.length / 3).toBe(1);

    const box = space([cube]);
    expect(triangleArea(box, box.layers[0].faces!)).toBeCloseTo(6, 3);
    expect(linesOf(box).length / 2).toBe(12);
  });

  it('draws the faces of a polyface and the surface of a polygon mesh', () => {
    const polyface = new PolyfaceMesh();
    polyface.vertices = [[0, 0, 0], [2, 0, 0], [2, 2, 1], [0, 2, 1]].map(([x, y, z]) => {
      const v = new VertexFaceMesh();
      v.location = new XYZ(X + x, Y + y, z);
      return v;
    });
    const record = new VertexFaceRecord();
    [record.index1, record.index2, record.index3, record.index4] = [1, 2, -3, 4];
    polyface.faces = [record];
    const content = space([polyface]);
    expect(content.layers[0].faces!.indices.length / 3).toBe(2);
    expect(linesOf(content).length / 2).toBe(3);

    const mesh = new PolygonMesh();
    mesh.mVertexCount = 3;
    mesh.nVertexCount = 2;
    mesh.vertices = [0, 1, 2].flatMap((m) => [0, 1].map((n) => {
      const v = new PolygonMeshVertex();
      v.location = new XYZ(X + m, Y + n, m === 1 ? 1 : 0);
      return v;
    }));
    const surface = space([mesh]);
    expect(triangleArea(surface, surface.layers[0].faces!)).toBeCloseTo(2 * Math.SQRT2, 3);
    mesh.flags |= PolylineFlags.ClosedPolylineOrClosedPolygonMeshInM;
    expect(space([mesh]).layers[0].faces!.indices.length / 3).toBe(6);
  });

  it('lays a text and a hatch at their height, in their own colour and without light', () => {
    const { document, layer } = drawing();
    layer.color = Color.fromIndex(1);
    // No file is loaded: every font stands in as the stroke font.
    const fonts = createFontSet(() => Promise.reject(new Error('no files in a test')));
    const context = new DrawContext(document, { glyphs, text: createTextEngine(fonts) });
    const text = new TextEntity();
    text.value = '12';
    text.height = 2;
    text.insertPoint = new XYZ(X, Y, 31);
    const hatch = new Hatch();
    hatch.isSolid = true;
    hatch.elevation = 7;
    const edge = new HatchPolylineEdge();
    edge.vertices = [new XYZ(X, Y, 0), new XYZ(X + 3, Y, 0), new XYZ(X + 3, Y + 1, 0), new XYZ(X, Y + 1, 0)];
    const path = new HatchBoundaryPath();
    path.edges.push(edge);
    hatch.paths.push(path);
    for (const e of [text, hatch]) e.layer = layer;
    const content = drawInSpace([text, hatch], context, { origin: ORIGIN, tolerance: 0.001 });
    expect(heightsOf(content)).toEqual([31]);
    const [wash] = content.layers[0].washes!;
    expect(wash.alpha).toBe(0.35);
    expect([...new Set(places(content, wash.positions).map((p) => p[2]))]).toEqual([7]);
    expect(triangleArea(content, wash)).toBeCloseTo(3, 3);
    expect([...wash.colors.slice(0, 3)]).toEqual([255, 0, 0]);
    expect(content.layers[0].faces).toBeUndefined();
  });

  it('fills the letters of an outline font, and leaves their holes open', async () => {
    const { document } = drawing();
    const { engine } = await loadedFonts(['Arial']);
    const arial = new TextStyle('arial');
    arial.filename = 'arial.ttf';
    const areaOf = (value: string): number => {
      const text = new TextEntity();
      text.value = value;
      text.style = arial;
      text.height = 10;
      text.insertPoint = new XYZ(X, Y, 5);
      const content = drawInSpace([text], new DrawContext(document, { glyphs, text: engine }), { origin: ORIGIN, tolerance: 0.001 });
      expect(content.layers[0].lines).toBeUndefined();
      expect(content.bounds!.min[2]).toBe(5);
      return triangleArea(content, content.layers[0].flats!);
    };
    // A capital I is a bar; an O of the same height would be 80 without its hole.
    expect(areaOf('I')).toBeGreaterThan(8);
    expect(areaOf('O')).toBeGreaterThan(25);
    expect(areaOf('O')).toBeLessThan(55);
    expect(areaOf('II')).toBeCloseTo(2 * areaOf('I'), 1);
  });

  it('draws an attribute at its own height, and what is on a layer that is off as well, with its layers', () => {
    const { document, layer } = drawing();
    const off = new Layer('off');
    off.isOn = false;
    const frozen = new Layer('frozen');
    frozen.layerFlags = LayerFlags.Frozen;
    document.layers.add(off);
    document.layers.add(frozen);
    const block = new BlockRecord('Mark');
    const inside = line(new XYZ(0, 0, 0), new XYZ(1, 0, 0));
    inside.layer = off;
    block.entities.push(inside);
    document.blockRecords.add(block);
    const insert = new Insert();
    insert.block = block;
    insert.layer = frozen;
    insert.insertPoint = new XYZ(X, Y, 3);
    const attribute = new AttributeEntity();
    attribute.value = 'I';
    attribute.height = 1;
    attribute.layer = layer;
    attribute.insertPoint = new XYZ(X, Y, 3);
    insert.attributes.push(attribute);
    const context = contextOf(document);
    const content = drawInSpace([insert], context, { origin: ORIGIN, tolerance: 0.001 });
    const [mark] = content.layers;
    expect([context.layers[mark.layer].name, context.layers[mark.top].name]).toEqual(['off', 'frozen']);
    expect(context.hides(mark)).toBe(true);
  });

  it('marks a solid that only a modeller can read, and counts it', () => {
    const solid = new Solid3D();
    solid.point = new XYZ(X, Y, 9);
    const content = space([solid]);
    expect(content.solids).toBe(1);
    expect(places(content, content.layers[0].points!.positions).map((p) => p[2])).toEqual([9]);
  });

  it('leaves out a line without an end, a point that marks a place in a block, and what is over the limit', () => {
    const { document } = drawing();
    const ray = new Ray();
    ray.startPoint = new XYZ(X, Y, 0);
    ray.direction = new XYZ(1, 0, 0);
    expect(space([ray]).bounds).toBeNull();
    const point = new Point();
    point.location = new XYZ(X, Y, 14);
    const content = space([point], document);
    expect(places(content, content.layers[0].points!.positions)[0][2]).toBe(14);

    const many = Array.from({ length: 100 }, (_, i) => line(new XYZ(X + i, Y, 0), new XYZ(X + i, Y + 1, 0)));
    const limited = space(many, document, 0.001, 20);
    expect(limited.trimmed).toBe(true);
    expect(linesOf(limited).length).toBe(20);
    expect(space(many, document).trimmed).toBe(false);
  });

  it('keeps an evenly taken share of many heights', () => {
    const many = Array.from({ length: 5000 }, (_, i) => line(new XYZ(X, Y, i / 10 + 1), new XYZ(X + 1, Y, i / 10 + 1)));
    const { heights } = space(many);
    expect(heights.length).toBeLessThanOrEqual(512);
    const sorted = [...heights].sort((a, b) => a - b);
    expect(sorted[Math.floor(sorted.length / 2)]).toBeGreaterThan(200);
    expect(sorted[Math.floor(sorted.length / 2)]).toBeLessThan(300);
  });

  it('draws a round within the tolerance, a small one with fewer chords', () => {
    const count = (radius: number): number => linesOf(space([circle(X, Y, 0, radius)], undefined, 0.01)).length / 2;
    expect(count(500)).toBeGreaterThan(400);
    expect(count(0.1)).toBeLessThan(16);
    const big = space([circle(X, Y, 0, 50)], undefined, 0.01);
    const lines = linesOf(big);
    const middle = lines.filter((_, i) => i % 2 === 0).map((p, i) => Math.hypot((p[0] + lines[i * 2 + 1][0]) / 2 - X, (p[1] + lines[i * 2 + 1][1]) / 2 - Y));
    expect(Math.min(...middle)).toBeGreaterThan(50 - 0.05);
  });

  it('draws a SOLID as the plan washes it, and as a body with a thickness; a paragraph like a text', () => {
    const solid = new Solid();
    solid.firstCorner = new XYZ(X, Y, 2);
    solid.secondCorner = new XYZ(X + 1, Y, 2);
    solid.thirdCorner = new XYZ(X, Y + 1, 2);
    solid.fourthCorner = new XYZ(X + 1, Y + 1, 2);
    const flat = space([solid]);
    expect(triangleArea(flat, flat.layers[0].washes![0])).toBeCloseTo(1, 3);
    solid.thickness = 1;
    const body = space([solid]);
    expect(body.layers[0].washes).toBeUndefined();
    expect(triangleArea(body, body.layers[0].faces!)).toBeCloseTo(6, 3);
    const paragraph = new MText();
    paragraph.value = 'x';
    paragraph.height = 1;
    paragraph.insertPoint = new XYZ(X, Y, 4);
    expect(() => space([paragraph])).not.toThrow();
  });
});

function triangleArea(content: SpaceContent, faces: { positions: Float32Array; indices: Uint32Array }): number {
  const at = places(content, faces.positions);
  let area = 0;
  for (let i = 0; i < faces.indices.length; i += 3) {
    const [a, b, c] = [at[faces.indices[i]], at[faces.indices[i + 1]], at[faces.indices[i + 2]]];
    const [u, v] = [b.map((n, k) => n - a[k]), c.map((n, k) => n - a[k])];
    area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return area;
}
