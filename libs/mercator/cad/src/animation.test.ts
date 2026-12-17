import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion,
  AnimationEasing,
  AnimationProperty,
  AnimationRefused,
  Arc,
  Circle,
  EntityAnimation,
  ExportFormat,
  Hatch,
  HatchBoundaryPath,
  HatchLineEdge,
  HatchPolylineEdge,
  Layer,
  LayerAnimation,
  Line,
  LwPolyline,
  LwPolylineVertex,
  Polyline2D,
  Polyline3D,
  Solid,
  Spline,
  Vertex2D,
  Vertex3D,
  XY,
  XYZ,
  animateEntity,
  animationClip,
  animationKey,
  animationTrack,
  clipDuration,
  clipTime,
  exportDrawing,
  fromRecords,
  layerOpacityAt,
  nextClipId,
  readCadFile,
  readDwg,
  readDxf,
  restoreAnimations,
  rotationAbout,
  scalingAbout,
  toRecords,
  trackValueAt,
  transformEntity,
  translation,
  mirrorAcross,
  composeSimilarity,
  vertexAt,
  vertexCount,
  ANIMATION_CLIPS_RECORD,
  ANIMATION_RECORD,
  type CadDocument,
  type Entity,
  type Similarity,
} from './index';
import { splitSource } from './testing/split-source';
import { streamedImport } from './testing/stream-import';

// M6 (docs/mercator_image_icon_export_PRD.md D13 to D16, S5): the animation in the model, its evaluation from the rest pose, its
// following the shape through a transform (R2), and its way through the records, a DXF and a DWG.

const A = AnimationProperty;
const clips = [animationClip(1, 'spin', 2, true), animationClip(2, 'blink', 1, false)];
const close = (actual: number, expected: number, digits = 9) => expect(actual).toBeCloseTo(expected, digits);
const animated = <T extends Entity>(entity: T, ...tracks: ReturnType<typeof animationTrack>[]): T => {
  entity.animation = new EntityAnimation();
  entity.animation.tracks = tracks;
  return entity;
};
const line = (x1 = 0, y1 = 0, x2 = 10, y2 = 0): Line => {
  const made = new Line();
  made.startPoint = new XYZ(x1, y1, 0);
  made.endPoint = new XYZ(x2, y2, 0);
  return made;
};

describe('the clock', () => {
  it('wraps a looping clip, holds the ends of one that does not loop, and knows its length', () => {
    close(clipTime(clips[0], 3), 1);
    close(clipTime(clips[0], -0.5), 1.5);
    close(clipTime(clips[1], 3), 1);
    close(clipTime(clips[1], -1), 0);
    expect(clipTime(animationClip(9, 'none', 0), 5)).toBe(0);
    const past = animationTrack(1, A.Opacity, [animationKey(0, [0]), animationKey(5, [1])]);
    expect(clipDuration(clips[0], [past])).toBe(5);
    expect(clipDuration(clips[1], [past])).toBe(1);
    expect(nextClipId(clips)).toBe(3);
  });

  it('holds the first value before the first key and the last after the last', () => {
    const track = animationTrack(1, A.Opacity, [animationKey(1, [0.2]), animationKey(2, [0.8])]);
    expect(trackValueAt(track, 0)).toEqual([0.2]);
    expect(trackValueAt(track, 5)).toEqual([0.8]);
    close(trackValueAt(track, 1.5)![0], 0.5);
    expect(trackValueAt(animationTrack(1, A.Opacity, []), 1)).toBeNull();
  });

  it('eases from a key to the next with the first key\'s easing', () => {
    const at = (easing: number, t: number) => trackValueAt(animationTrack(1, A.Opacity, [animationKey(0, [0], easing), animationKey(1, [1])]), t)![0];
    close(at(AnimationEasing.Linear, 0.5), 0.5);
    close(at(AnimationEasing.EaseIn, 0.5), 0.25);
    close(at(AnimationEasing.EaseOut, 0.5), 0.75);
    close(at(AnimationEasing.EaseInOut, 0.25), 0.125);
    close(at(AnimationEasing.EaseInOut, 0.75), 0.875);
    close(at(AnimationEasing.Step, 0.99), 0);
    close(at(AnimationEasing.Step, 1), 1);
  });
});

describe('a frame from the rest pose', () => {
  it('moves, turns and scales about the base point, then moves', () => {
    const shape = animated(
      line(),
      animationTrack(1, A.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [4, 2, 0])]),
      animationTrack(1, A.Rotate, [animationKey(0, [0]), animationKey(2, [Math.PI])], [0, 0, 0]),
      animationTrack(1, A.Scale, [animationKey(0, [1]), animationKey(2, [3])], [0, 0, 0]),
    );
    animateEntity(shape, clips, 1, 1);
    // Scale 2 about the origin: (20, 0); a quarter turn: (0, 20); then the move (2, 1).
    close(shape.endPoint.x, 2);
    close(shape.endPoint.y, 21);
    close(shape.startPoint.x, 2);
    close(shape.startPoint.y, 1);
    // The tracks stay on the shape, untouched by the frame.
    expect(shape.animation!.tracks).toHaveLength(3);
    expect(shape.animation!.tracks[0].keys[1].values).toEqual([4, 2, 0]);
  });

  it('is always from the rest pose: a frame does not depend on the one before it', () => {
    const track = animationTrack(1, A.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [4, 0, 0])]);
    const direct = animated(line(), track);
    animateEntity(direct, clips, 1, 0.5);
    // The frame at 1.5 is made on a copy of the rest pose, as a caller does, so the one at 0.5 after it is the same.
    const copy = animated(line(), track);
    animateEntity(copy, clips, 1, 1.5);
    const again = animated(line(), track);
    animateEntity(again, clips, 1, 0.5);
    expect(again.startPoint.x).toBe(direct.startPoint.x);
    expect(copy.startPoint.x).toBeCloseTo(3);
  });

  it('turns about a base point that is not the origin', () => {
    const shape = animated(line(), animationTrack(1, A.Rotate, [animationKey(0, [0]), animationKey(1, [Math.PI / 2])], [10, 0, 0]));
    animateEntity(shape, clips, 1, 1);
    close(shape.startPoint.x, 10);
    close(shape.startPoint.y, -10);
    close(shape.endPoint.x, 10);
    close(shape.endPoint.y, 0);
  });

  it('gives the colour at t as a true colour, and the opacity beside the shape', () => {
    const shape = animated(
      line(),
      animationTrack(1, A.Colour, [animationKey(0, [255, 0, 0]), animationKey(1, [0, 0, 255])]),
      animationTrack(1, A.Opacity, [animationKey(0, [1]), animationKey(1, [0.5])]),
    );
    const look = animateEntity(shape, clips, 1, 0.5);
    expect([shape.color.r, shape.color.g, shape.color.b]).toEqual([128, 0, 128]);
    expect(shape.color.isTrueColor).toBe(true);
    close(look.opacity!, 0.75);
    // A clip the shape has no track in leaves it as drawn.
    const still = animated(line(), animationTrack(1, A.Opacity, [animationKey(0, [0.1])]));
    expect(animateEntity(still, clips, 2, 0).opacity).toBeNull();
    expect(animateEntity(line(), clips, 1, 0).opacity).toBeNull();
  });

  it('wraps a loop and holds the end of one that does not', () => {
    const track = (clip: number) => animationTrack(clip, A.Opacity, [animationKey(0, [0]), animationKey(1, [1])]);
    const looped = animated(line(), track(1));
    // Clip 1 is two seconds and loops: 2.5 is 0.5.
    close(animateEntity(looped, clips, 1, 2.5).opacity!, 0.5);
    const once = animated(line(), track(2));
    close(animateEntity(once, clips, 2, 7).opacity!, 1);
  });

  it('takes a layer\'s opacity', () => {
    const layer = new Layer('A');
    layer.animation = new LayerAnimation();
    layer.animation.tracks = [animationTrack(1, A.Opacity, [animationKey(0, [1]), animationKey(1, [0])])];
    close(layerOpacityAt(layer, clips, 1, 0.25), 0.75);
    expect(layerOpacityAt(layer, clips, 2, 0.25)).toBe(1);
    expect(layerOpacityAt(new Layer('B'), clips, 1, 0.25)).toBe(1);
  });
});

describe('vertex keys', () => {
  const key = (vertex: number, offset: [number, number, number]) => animationTrack(1, A.Vertex, [animationKey(0, [0, 0, 0]), animationKey(1, offset)], [0, 0, 0], vertex);

  it('moves a line\'s two ends', () => {
    const shape = animated(line(), key(1, [0, 3, 0]), key(0, [1, 0, 0]));
    expect(vertexCount(shape)).toBe(2);
    animateEntity(shape, clips, 1, 1);
    expect([shape.startPoint.x, shape.startPoint.y, shape.endPoint.x, shape.endPoint.y]).toEqual([1, 0, 10, 3]);
  });

  it('moves a lightweight polyline\'s vertex and leaves the bulge', () => {
    const shape = new LwPolyline();
    for (const [x, y] of [[0, 0], [4, 0], [4, 4]]) shape.vertices.push(new LwPolylineVertex(new XY(x, y)));
    shape.vertices[1].bulge = 0.5;
    animated(shape, key(1, [1, 2, 9]));
    expect(vertexCount(shape)).toBe(3);
    animateEntity(shape, clips, 1, 1);
    expect([shape.vertices[1].location.x, shape.vertices[1].location.y, shape.vertices[1].bulge]).toEqual([5, 2, 0.5]);
    expect(shape.vertices[0].location.x).toBe(0);
  });

  it('moves a 2D polyline\'s vertex in the plan, a 3D polyline\'s in space', () => {
    const flat = new Polyline2D();
    const vertex = new Vertex2D();
    vertex.location = new XYZ(1, 1, 0);
    flat.vertices.push(vertex);
    animated(flat, key(0, [1, 1, 1]));
    animateEntity(flat, clips, 1, 1);
    expect([vertex.location.x, vertex.location.y, vertex.location.z]).toEqual([2, 2, 0]);

    const space = new Polyline3D();
    const corner = new Vertex3D();
    corner.location = new XYZ(1, 1, 1);
    space.vertices.push(corner);
    animated(space, key(0, [1, 1, 1]));
    animateEntity(space, clips, 1, 1);
    expect([corner.location.x, corner.location.y, corner.location.z]).toEqual([2, 2, 2]);
  });

  it('moves a spline\'s control point and a solid\'s corner', () => {
    const curve = new Spline();
    curve.controlPoints = [new XYZ(0, 0, 0), new XYZ(1, 1, 0), new XYZ(2, 0, 0)];
    animated(curve, key(2, [0, 5, 0]));
    expect(vertexCount(curve)).toBe(3);
    animateEntity(curve, clips, 1, 1);
    expect(curve.controlPoints[2].y).toBe(5);

    const quad = new Solid();
    quad.firstCorner = new XYZ(0, 0, 0);
    quad.secondCorner = new XYZ(1, 0, 0);
    quad.thirdCorner = new XYZ(0, 1, 0);
    quad.fourthCorner = new XYZ(1, 1, 0);
    animated(quad, key(3, [2, 2, 0]));
    expect(vertexCount(quad)).toBe(4);
    animateEntity(quad, clips, 1, 1);
    expect([quad.fourthCorner.x, quad.fourthCorner.y]).toEqual([3, 3]);
  });

  it('numbers a hatch\'s vertices through its paths and edges, and keeps a polyline edge\'s bulge', () => {
    const fill = new Hatch();
    const polygon = new HatchBoundaryPath();
    const edge = new HatchPolylineEdge();
    edge.vertices = [new XYZ(0, 0, 0), new XYZ(4, 0, 0.5), new XYZ(4, 4, 0)];
    polygon.edges.push(edge);
    const other = new HatchBoundaryPath();
    const segment = new HatchLineEdge();
    segment.start = new XY(1, 1);
    segment.end = new XY(2, 2);
    other.edges.push(segment);
    fill.paths.push(polygon, other);
    expect(vertexCount(fill)).toBe(5);
    expect(vertexAt(fill, 1).x).toBe(4);
    animated(fill, key(1, [1, 1, 7]), key(4, [0, 5, 0]));
    animateEntity(fill, clips, 1, 1);
    expect([edge.vertices[1].x, edge.vertices[1].y, edge.vertices[1].z]).toEqual([5, 1, 0.5]);
    expect([segment.end.x, segment.end.y, segment.start.y]).toEqual([2, 7, 1]);
  });

  it('refuses a type with no vertices, clearly', () => {
    const round = new Circle();
    expect(vertexCount(round)).toBeNull();
    expect(vertexCount(new Arc())).toBeNull();
    expect(() => vertexAt(round, 0)).toThrow(AnimationRefused);
    expect(() => animateEntity(animated(round, key(0, [1, 0, 0])), clips, 1, 1)).toThrow(/no vertices to animate/);
    expect(() => animateEntity(animated(line(), key(5, [1, 0, 0])), clips, 1, 1)).toThrow(RangeError);
  });
});

describe('an animation follows its shape (R2)', () => {
  const sample = (): Line =>
    animated(
      line(0, 0, 10, 0),
      animationTrack(1, A.Move, [animationKey(0, [0, 0, 0]), animationKey(2, [4, 2, 0])]),
      animationTrack(1, A.Rotate, [animationKey(0, [0]), animationKey(2, [Math.PI / 2])], [1, 1, 0]),
      animationTrack(1, A.Scale, [animationKey(0, [1]), animationKey(2, [2])], [1, 1, 0]),
      animationTrack(1, A.Vertex, [animationKey(0, [0, 0, 0]), animationKey(2, [1, 3, 0])], [0, 0, 0], 1),
      animationTrack(1, A.Colour, [animationKey(0, [0, 0, 0]), animationKey(2, [255, 255, 255])]),
    );

  it('transforms base points as points, move vectors and vertex offsets as vectors', () => {
    const shape = sample();
    transformEntity(shape, composeSimilarity(translation(5, 5), rotationAbout([0, 0], Math.PI / 2)));
    const [move, rotate, scale, vertex, colour] = shape.animation!.tracks;
    // A quarter turn then a move: (4, 2) turns to (-2, 4) with no translation; the base (1, 1) to (-1, 1) then (4, 6).
    expect(move.keys[1].values.map((n) => Math.round(n))).toEqual([-2, 4, 0]);
    expect([Math.round(rotate.baseX), Math.round(rotate.baseY)]).toEqual([4, 6]);
    expect([Math.round(scale.baseX), Math.round(scale.baseY)]).toEqual([4, 6]);
    expect(vertex.keys[1].values.map((n) => Math.round(n))).toEqual([-3, 1, 0]);
    expect(rotate.keys[1].values[0]).toBeCloseTo(Math.PI / 2);
    expect(colour.keys[1].values).toEqual([255, 255, 255]);
  });

  it('scales the vectors and leaves a factor, an angle and a colour', () => {
    const shape = sample();
    transformEntity(shape, scalingAbout([0, 0], 3));
    const [move, rotate, scale, vertex] = shape.animation!.tracks;
    expect(move.keys[1].values.map((n) => Math.round(n))).toEqual([12, 6, 0]);
    expect(vertex.keys[1].values.map((n) => Math.round(n))).toEqual([3, 9, 0]);
    expect(rotate.keys[1].values[0]).toBeCloseTo(Math.PI / 2);
    expect(scale.keys[1].values[0]).toBe(2);
    expect([scale.baseX, scale.baseY]).toEqual([3, 3]);
  });

  it('flips the sign of a rotation under a mirror', () => {
    const shape = sample();
    transformEntity(shape, mirrorAcross([0, 0], [1, 0]));
    const [move, rotate, , vertex] = shape.animation!.tracks;
    expect(rotate.keys[1].values[0]).toBeCloseTo(-Math.PI / 2);
    expect([rotate.baseX, rotate.baseY]).toEqual([1, -1]);
    expect(move.keys[1].values).toEqual([4, -2, 0]);
    expect(vertex.keys[1].values).toEqual([1, -3, 0]);
  });

  // The proof: a shape moved with its tracks, then framed, is the shape framed, then moved.
  const similarities: [string, Similarity][] = [
    ['a move', translation(7, -3)],
    ['a turn', rotationAbout([2, 1], 0.7)],
    ['a scale', scalingAbout([1, 2], 2.5)],
    ['a mirror', mirrorAcross([1, 1], [4, 2])],
    ['a mirror, a turn and a move', composeSimilarity(translation(3, 3), composeSimilarity(rotationAbout([0, 0], -1.1), mirrorAcross([0, 0], [1, 1])))],
  ];
  for (const [name, m] of similarities) {
    it(`keeps its motion through ${name}`, () => {
      const moved = sample();
      transformEntity(moved, m);
      animateEntity(moved, clips, 1, 1.3);

      const framed = sample();
      animateEntity(framed, clips, 1, 1.3);
      transformEntity(framed, m);

      for (const [a, b] of [[moved.startPoint, framed.startPoint], [moved.endPoint, framed.endPoint]]) {
        close(a.x, b.x, 6);
        close(a.y, b.y, 6);
      }
    });
  }
});

// ---- The records, a DXF and a DWG ----

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

// A realistic animation: a polyline of 20 vertices with 10 keys each and three transform tracks of 10 keys.
function heavy(): LwPolyline {
  const shape = new LwPolyline();
  for (let i = 0; i < 20; i++) shape.vertices.push(new LwPolylineVertex(new XY(i, (i * 7) % 5)));
  const keys = (values: (k: number) => number[]) => Array.from({ length: 10 }, (_, k) => animationKey(k * 0.2, values(k), k % 5));
  const tracks = [
    ...Array.from({ length: 20 }, (_, v) => animationTrack(1, A.Vertex, keys((k) => [Math.sin(k + v) * 0.37, Math.cos(k * v) * 0.21, 0]), [0, 0, 0], v)),
    animationTrack(1, A.Move, keys((k) => [k * 1.5, k * 0.25, 0])),
    animationTrack(1, A.Rotate, keys((k) => [k * 0.314159]), [10, 1, 0]),
    animationTrack(1, A.Scale, keys((k) => [1 + k * 0.05]), [10, 1, 0]),
  ];
  return animated(shape, ...tracks);
}

function drawing(): CadDocument {
  const document = template();
  const model = document.modelSpace()!;
  const spin = animated(
    line(),
    animationTrack(1, A.Move, [animationKey(0, [0, 0, 0], AnimationEasing.EaseIn), animationKey(2, [4, 2, 0.5])]),
    animationTrack(1, A.Rotate, [animationKey(0, [0]), animationKey(2, [Math.PI])], [0.1, 0.2, 0]),
    animationTrack(2, A.Colour, [animationKey(0, [255, 0, 0], AnimationEasing.Step), animationKey(1, [0, 0, 255])]),
  );
  const plain = line(1, 1, 2, 2);
  for (const shape of [spin, heavy(), plain]) {
    shape.handle = document.header.handleSeed++;
    shape.layer = document.layer('0');
    shape.owner = model;
    model.entities.push(shape);
  }
  const layer = document.layer('0')!;
  layer.animation = new LayerAnimation();
  layer.animation.tracks = [animationTrack(1, A.Opacity, [animationKey(0, [1]), animationKey(1, [0.25], AnimationEasing.EaseOut)])];
  document.header.animationClips = [animationClip(1, 'spin cycle', 2, true), animationClip(2, 'blink', 1, false)];
  return document;
}

const collect = () => {
  const chunks: Uint8Array[] = [];
  return {
    sink: { write: (chunk: Uint8Array) => void chunks.push(chunk.slice()) },
    bytes: () => {
      const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
      }
      return all;
    },
  };
};

describe('the records', () => {
  it('store the animation with the entity, the layer and the head, and bring it back', () => {
    const document = drawing();
    const stored = toRecords(document);
    const json = new Map([...stored.records].map(([key, record]) => [key, JSON.parse(JSON.stringify(record))]));
    const back = fromRecords({ schema: stored.schema, document: JSON.parse(JSON.stringify(stored.document)), records: json });
    const before = document.modelSpace()!.entities.map((entity) => entity.animation);
    expect(before.filter((animation) => animation !== null)).toHaveLength(2);
    expect(back.modelSpace()!.entities.map((entity) => entity.animation)).toEqual(before);
    expect(back.layer('0')!.animation).toEqual(document.layer('0')!.animation);
    expect(back.header.animationClips).toEqual(document.header.animationClips);
  });

  it('cost an entity with no animation nothing', () => {
    const document = drawing();
    const stored = toRecords(document);
    const plainHandle = document.modelSpace()!.entities[2].handle.toString(16).toUpperCase();
    expect(Object.keys(stored.records.get(plainHandle)!)).not.toContain('animation');
  });

  it('measure a realistic animation', () => {
    const document = drawing();
    const shape = document.modelSpace()!.entities[1];
    const stored = toRecords(document);
    const record = stored.records.get(shape.handle.toString(16).toUpperCase())!;
    const bytes = JSON.stringify(record).length;
    const animation = JSON.stringify(record['animation']).length;
    // The verdict's figures (S5-verdict.md): 23 tracks of 230 keys store about 22.8 KB of a 24.1 KB record.
    expect(bytes).toBeGreaterThan(animation);
    expect(animation).toBeGreaterThan(0);
    expect(animation).toBeLessThan(200_000);
  });

  it('keep a moved entity\'s animation, which a move decodes and encodes again', () => {
    const document = drawing();
    const shape = document.modelSpace()!.entities[0];
    transformEntity(shape, translation(3, 3));
    const stored = toRecords(document);
    const back = fromRecords({ schema: stored.schema, document: stored.document, records: stored.records });
    expect(back.modelSpace()!.entities[0].animation!.tracks[0].keys[1].values).toEqual([4, 2, 0.5]);
    expect(back.modelSpace()!.entities[0].animation!.tracks[1].baseX).toBeCloseTo(3.1);
  });
});

describe('a DXF and a DWG', () => {
  const formats: [ExportFormat, number][] = [['dxf', ACadVersion.AC1032], ['dxf', ACadVersion.AC1015], ['dxf-binary', ACadVersion.AC1032], ['dwg', ACadVersion.AC1032], ['dwg', ACadVersion.AC1015]];
  for (const [format, version] of formats) {
    for (const perCell of [1, 100]) {
      it(`keep the animation and the clips through an export as ${format} ${version}, in cells of ${perCell}`, async () => {
        const document = drawing();
        const out = collect();
        await exportDrawing(splitSource(document, perCell), { format, version }, out.sink);
        const read = format === 'dwg' ? readDwg(out.bytes()).document : readDxf(out.bytes()).document;
        // The records are in the file, as Mercator's own XRecords, before the import takes them back.
        const entity = read.modelSpace()!.entities.find((candidate) => candidate.xDictionary?.get(ANIMATION_RECORD) !== undefined && candidate.xDictionary.get(ANIMATION_RECORD) !== null);
        expect(entity).toBeDefined();
        expect(read.rootDictionary!.get(ANIMATION_CLIPS_RECORD)).not.toBeNull();
        restoreAnimations(read);

        expect(read.header.animationClips).toEqual(document.header.animationClips);
        expect(read.layer('0')!.animation).toEqual(document.layer('0')!.animation);
        expect(read.modelSpace()!.entities.map((shape) => shape.animation)).toEqual(document.modelSpace()!.entities.map((shape) => shape.animation));
        // Taken out of the extension dictionaries again: the model holds it once.
        expect(read.modelSpace()!.entities.every((shape) => shape.xDictionary === null || shape.xDictionary.get(ANIMATION_RECORD) === null)).toBe(true);
        expect(read.rootDictionary!.get(ANIMATION_CLIPS_RECORD)).toBeNull();
      });
    }
  }

  for (const format of ['dxf', 'dwg'] as const) {
    it(`come back into the model through the import's reader (${format})`, async () => {
      const document = drawing();
      const out = collect();
      await exportDrawing(splitSource(document, 10), { format, version: ACadVersion.AC1032 }, out.sink);
      const read = readCadFile(out.bytes()).document;
      expect(read.header.animationClips).toEqual(document.header.animationClips);
      expect(read.modelSpace()!.entities.map((shape) => shape.animation)).toEqual(document.modelSpace()!.entities.map((shape) => shape.animation));
      expect(read.rootDictionary!.get(ANIMATION_CLIPS_RECORD)).toBeNull();
    });

    // The app's import streams the file (D33) and restored nothing: an exported animation came back as inert XRecords (found with
    // the PCB parts, docs/mercator_pcb_PRD.md §5.4 L7, 2026-12-17).
    it(`come back into the model through the app's streamed import (${format})`, async () => {
      const document = drawing();
      const out = collect();
      await exportDrawing(splitSource(document, 10), { format, version: ACadVersion.AC1032 }, out.sink);
      const read = streamedImport(out.bytes(), format);
      expect(read.header.animationClips).toEqual(document.header.animationClips);
      expect(read.layer('0')!.animation).toEqual(document.layer('0')!.animation);
      expect(read.modelSpace()!.entities.map((shape) => shape.animation)).toEqual(document.modelSpace()!.entities.map((shape) => shape.animation));
      expect(read.rootDictionary!.get(ANIMATION_CLIPS_RECORD)).toBeNull();
    });
  }

  it('write nothing for a drawing with no animation', async () => {
    const document = template();
    const out = collect();
    await exportDrawing(splitSource(document, 10), { format: 'dxf', version: ACadVersion.AC1032 }, out.sink);
    expect(new TextDecoder().decode(out.bytes())).not.toContain('MERCATOR_ANIMATION');
  });

  it('leave a record that is not Mercator\'s where it is', async () => {
    const document = drawing();
    const out = collect();
    await exportDrawing(splitSource(document, 10), { format: 'dxf', version: ACadVersion.AC1032 }, out.sink);
    const text = new TextDecoder().decode(out.bytes()).replace('{"v":1,"c"', '{"v":9,"c"');
    const read = readDxf(new TextEncoder().encode(text)).document;
    restoreAnimations(read);
    expect(read.header.animationClips).toEqual([]);
    expect(read.rootDictionary!.get(ANIMATION_CLIPS_RECORD)).not.toBeNull();
  });
});
