import { describe, expect, it } from 'vitest';
import {
  Arc,
  AttachmentPointType,
  AttributeEntity,
  Circle,
  Ellipse,
  Hatch,
  HatchArcEdge,
  HatchBoundaryPath,
  HatchLineEdge,
  HatchPatternLine,
  Insert,
  Line,
  LwPolyline,
  LwPolylineVertex,
  MText,
  mirrorAcross,
  rotationAbout,
  scalingAbout,
  similarityParts,
  TextEntity,
  TextHorizontalAlignment,
  TextVerticalAlignmentType,
  Tolerance,
  transformDraft,
  transformEntity,
  TransformRefused,
  translation,
  XY,
  XYZ,
  type Similarity,
} from './index';

// Mercator's transforms (PRD §5.37, M5b): a similarity moves, rotates, scales and mirrors an entity, in world
// coordinates or in its OCS, and a mirrored text stays readable.

const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 9);
const point = (p: { x: number; y: number }, x: number, y: number) => {
  close(p.x, x);
  close(p.y, y);
};
// An angle in [0, 2π).
const turn = (angle: number) => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
const angle = (actual: number, expected: number) => close(turn(actual + 1e-12) - 1e-12, turn(expected + 1e-12) - 1e-12);

/** The mirror across the y axis, x → −x. */
const mirrorY: Similarity = mirrorAcross([0, 0], [0, 1]);
/** The mirror across the x axis, y → −y. */
const mirrorX: Similarity = mirrorAcross([0, 0], [1, 0]);

describe('similarities (§5.37)', () => {
  it('gives the parts of a move, a rotation, a scale and a mirror, and refuses a shear', () => {
    expect(similarityParts(translation(3, 4))).toEqual({ scale: 1, angle: 0, mirrored: false });
    const turned = similarityParts(rotationAbout([1, 1], Math.PI / 2));
    close(turned.scale, 1);
    close(turned.angle, Math.PI / 2);
    expect(turned.mirrored).toBe(false);
    const scaled = similarityParts(scalingAbout([5, 5], 2.5));
    close(scaled.scale, 2.5);
    expect(scaled.mirrored).toBe(false);
    const mirrored = similarityParts(mirrorX);
    close(mirrored.scale, 1);
    expect(mirrored.mirrored).toBe(true);
    expect(() => similarityParts([1, 0, 0.5, 1, 0, 0])).toThrow();
    expect(() => similarityParts([2, 0, 0, 1, 0, 0])).toThrow();
    expect(() => similarityParts([0, 0, 0, 0, 0, 0])).toThrow();
  });

  it('rotates and scales about their centres, and mirrors across the line through two points', () => {
    const [a, b, c, d, e, f] = rotationAbout([1, 1], Math.PI / 2);
    // (2, 1) turns a quarter about (1, 1) to (1, 2).
    close(a * 2 + c * 1 + e, 1);
    close(b * 2 + d * 1 + f, 2);
    const m = mirrorAcross([0, 1], [1, 2]);
    // Across y = x + 1, (1, 0) goes to (−1, 2).
    close(m[0] * 1 + m[2] * 0 + m[4], -1);
    close(m[1] * 1 + m[3] * 0 + m[5], 2);
  });
});

describe('transformEntity (§5.37)', () => {
  it('moves and turns a line in world coordinates, and scales a circle in its OCS', () => {
    const line = new Line();
    line.startPoint = new XYZ(1, 0, 7);
    line.endPoint = new XYZ(2, 0, 7);
    transformEntity(line, rotationAbout([0, 0], Math.PI / 2));
    point(line.startPoint, 0, 1);
    point(line.endPoint, 0, 2);
    expect(line.startPoint.z).toBe(7);

    const circle = new Circle();
    circle.center = new XYZ(2, 3, 0);
    circle.radius = 1.5;
    transformEntity(circle, scalingAbout([1, 1], 2));
    point(circle.center, 3, 5);
    close(circle.radius, 3);
  });

  it('reverses a mirrored arc, its ends swapped', () => {
    // From (3, 0) counter-clockwise to (2, 1) about (2, 0).
    const arc = new Arc();
    arc.center = new XYZ(2, 0, 0);
    arc.radius = 1;
    arc.startAngle = 0;
    arc.endAngle = Math.PI / 2;
    transformEntity(arc, mirrorY);
    point(arc.center, -2, 0);
    // From (−2, 1) counter-clockwise to (−3, 0).
    angle(arc.startAngle, Math.PI / 2);
    angle(arc.endAngle, Math.PI);
  });

  it('transforms an arc whose normal is −Z in its OCS, whose x is the world\'s mirrored', () => {
    // OCS centre (1, 0) is world (−1, 0).
    const arc = new Arc();
    arc.normal = new XYZ(0, 0, -1);
    arc.center = new XYZ(1, 0, 0);
    arc.radius = 1;
    arc.startAngle = 0;
    arc.endAngle = Math.PI / 2;
    transformEntity(arc, translation(5, 0));
    point(arc.center, -4, 0);
    angle(arc.startAngle, 0);
    angle(arc.endAngle, Math.PI / 2);
    // A quarter turn in the world is a quarter turn back in this OCS.
    transformEntity(arc, rotationAbout([0, 0], Math.PI / 2));
    point(arc.center, 0, 4);
    angle(arc.startAngle, -Math.PI / 2);
    angle(arc.endAngle, 0);
  });

  it('refuses an entity tilted out of the plan, and changes nothing', () => {
    const circle = new Circle();
    circle.normal = new XYZ(1, 0, 0);
    circle.center = new XYZ(1, 2, 3);
    expect(() => transformEntity(circle, translation(1, 0))).toThrow(TransformRefused);
    point(circle.center, 1, 2);
  });

  it('negates a mirrored polyline\'s bulges and scales its widths', () => {
    const polyline = new LwPolyline();
    polyline.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(2, 0))];
    polyline.vertices[0].bulge = 0.5;
    polyline.vertices[0].startWidth = 0.1;
    polyline.constantWidth = 0.2;
    transformEntity(polyline, mirrorAcross([0, 0], [0, 1]));
    point(polyline.vertices[1].location, -2, 0);
    close(polyline.vertices[0].bulge, -0.5);
    transformEntity(polyline, scalingAbout([0, 0], 3));
    close(polyline.vertices[0].startWidth, 0.3);
    close(polyline.constantWidth, 0.6);
    close(polyline.vertices[0].bulge, -0.5);
  });

  it('turns an ellipse\'s axis, and runs a mirrored one\'s parameters the other way', () => {
    const ellipse = new Ellipse();
    ellipse.center = new XYZ(1, 0, 0);
    ellipse.majorAxisEndPoint = new XYZ(2, 0, 0);
    ellipse.radiusRatio = 0.5;
    ellipse.startParameter = 0;
    ellipse.endParameter = Math.PI / 2;
    transformEntity(ellipse, rotationAbout([0, 0], Math.PI / 2));
    point(ellipse.center, 0, 1);
    point(ellipse.majorAxisEndPoint, 0, 2);
    close(ellipse.endParameter, Math.PI / 2);
    // Mirrored across the y axis: the major axis stays (0, 2); the arc's points (0, 3) and (−1, 1) go to (0, 3) and
    // (1, 1), which run counter-clockwise from parameter −π/2 to 0.
    transformEntity(ellipse, mirrorY);
    point(ellipse.center, 0, 1);
    point(ellipse.majorAxisEndPoint, 0, 2);
    angle(ellipse.startParameter, -Math.PI / 2);
    angle(ellipse.endParameter, 0);
  });

  it('keeps a text mirrored across a vertical line readable: its baseline runs on, its justification turns right', () => {
    const text = new TextEntity();
    text.value = 'ABC';
    text.insertPoint = new XYZ(1, 2, 0);
    text.height = 1;
    transformEntity(text, mirrorY);
    angle(text.rotation, 0);
    expect(text.horizontalAlignment).toBe(TextHorizontalAlignment.Right);
    expect(text.verticalAlignment).toBe(TextVerticalAlignmentType.Baseline);
    // A right-justified text hangs from its alignment point.
    point(text.alignmentPoint, -1, 2);
    // Mirrored again, it is left-justified at its insertion point, where it began.
    transformEntity(text, mirrorY);
    expect(text.horizontalAlignment).toBe(TextHorizontalAlignment.Left);
    point(text.insertPoint, 1, 2);
    angle(text.rotation, 0);
  });

  it('keeps a text mirrored across a horizontal line readable: it stays upright, hanging from the mirrored baseline', () => {
    const text = new TextEntity();
    text.value = 'ABC';
    text.insertPoint = new XYZ(1, 2, 0);
    text.height = 2;
    transformEntity(text, mirrorX);
    angle(text.rotation, 0);
    expect(text.horizontalAlignment).toBe(TextHorizontalAlignment.Left);
    expect(text.verticalAlignment).toBe(TextVerticalAlignmentType.Top);
    point(text.alignmentPoint, 1, -2);
    close(text.height, 2);
  });

  it('swaps an aligned text\'s two points when mirrored, so it reads from its new left end', () => {
    const text = new TextEntity();
    text.value = 'ABC';
    text.horizontalAlignment = TextHorizontalAlignment.Aligned;
    text.insertPoint = new XYZ(1, 0, 0);
    text.alignmentPoint = new XYZ(4, 0, 0);
    transformEntity(text, mirrorY);
    expect(text.horizontalAlignment).toBe(TextHorizontalAlignment.Aligned);
    point(text.insertPoint, -4, 0);
    point(text.alignmentPoint, -1, 0);
  });

  it('keeps a mirrored multiline text readable, its attachment mirrored', () => {
    const mtext = new MText();
    mtext.value = 'ABC';
    mtext.insertPoint = new XYZ(1, 2, 0);
    mtext.alignmentPoint = new XYZ(1, 0, 0);
    mtext.attachmentPoint = AttachmentPointType.TopLeft;
    mtext.rectangleWidth = 4;
    transformEntity(mtext, mirrorY);
    point(mtext.insertPoint, -1, 2);
    point(mtext.alignmentPoint, 1, 0);
    expect(mtext.attachmentPoint).toBe(AttachmentPointType.TopRight);
    transformEntity(mtext, scalingAbout([0, 0], 2));
    close(mtext.rectangleWidth, 8);
  });

  it('mirrors an insert with a negative X scale, and its attributes stay readable', () => {
    const insert = new Insert();
    insert.insertPoint = new XYZ(2, 0, 0);
    insert.rotation = 0;
    const attribute = new AttributeEntity();
    attribute.value = 'P1';
    attribute.insertPoint = new XYZ(3, 0, 0);
    insert.attributes = [attribute];
    transformEntity(insert, mirrorY);
    point(insert.insertPoint, -2, 0);
    // diag(−1, 1), unturned, is the mirror x → −x, as AutoCAD's MIRROR leaves it.
    angle(insert.rotation, 0);
    close(insert.xScale, -1);
    close(insert.yScale, 1);
    point(attribute.alignmentPoint, -3, 0);
    expect(attribute.horizontalAlignment).toBe(TextHorizontalAlignment.Right);
    angle(attribute.rotation, 0);
    transformEntity(insert, scalingAbout([0, 0], 2));
    close(insert.xScale, -2);
    close(insert.yScale, 2);
    close(attribute.height, 2);
  });

  it('refuses a type it has no rules for, by its name', () => {
    const leader = new Tolerance();
    let refused: unknown = null;
    try {
      transformEntity(leader, translation(1, 0));
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(TransformRefused);
    expect((refused as TransformRefused).typeName).toBe(leader.objectName());
  });

  // Styles PRD D33, D35: a plane moves, turns, scales and mirrors with its edges, seeds and pattern.
  const plane = (): Hatch => {
    const hatch = new Hatch();
    const path = new HatchBoundaryPath();
    const side = new HatchLineEdge();
    side.start = new XY(0, 0);
    side.end = new XY(2, 0);
    const arc = new HatchArcEdge();
    arc.center = new XY(2, 1);
    arc.radius = 1;
    arc.counterClockWise = true;
    arc.startAngle = -Math.PI / 2;
    arc.endAngle = Math.PI / 2;
    path.edges.push(side, arc);
    hatch.paths.push(path);
    hatch.seedPoints.push(new XY(1, 0.5));
    const line = new HatchPatternLine();
    line.angle = 0;
    line.offset = new XY(0, 0.5);
    line.dashLengths = [1, -1];
    hatch.pattern.lines.push(line);
    hatch.patternScale = 1;
    return hatch;
  };

  it('moves a plane: edges, seed and pattern base', () => {
    const hatch = plane();
    transformEntity(hatch, translation(10, 20));
    const [side, arc] = hatch.paths[0].edges as [HatchLineEdge, HatchArcEdge];
    point(side.start, 10, 20);
    point(side.end, 12, 20);
    point(arc.center, 12, 21);
    point(hatch.seedPoints[0], 11, 20.5);
    point(hatch.pattern.lines[0].offset, 0, 0.5);
  });

  it('turns and scales a plane: the radius, the pattern line and its dashes follow', () => {
    const hatch = plane();
    transformEntity(hatch, rotationAbout([0, 0], Math.PI / 2));
    const [side, arc] = hatch.paths[0].edges as [HatchLineEdge, HatchArcEdge];
    point(side.end, 0, 2);
    angle(arc.startAngle, 0);
    angle(arc.endAngle, Math.PI);
    angle(hatch.pattern.lines[0].angle, Math.PI / 2);
    point(hatch.pattern.lines[0].offset, -0.5, 0);
    transformEntity(hatch, scalingAbout([0, 0], 2));
    close(arc.radius, 2);
    close(hatch.pattern.lines[0].dashLengths[0], 2);
    close(hatch.patternScale, 2);
  });

  it('mirrors a plane: its arc edge runs the other way round, and its bulging side is reflected', () => {
    const hatch = plane();
    transformEntity(hatch, mirrorY);
    const [side, arc] = hatch.paths[0].edges as [HatchLineEdge, HatchArcEdge];
    point(side.end, -2, 0);
    point(arc.center, -2, 1);
    expect(arc.counterClockWise).toBe(false);
    point(hatch.seedPoints[0], -1, 0.5);
  });
});

describe('transformDraft (§5.37)', () => {
  it('moves a line and reverses a mirrored arc, for a command\'s preview', () => {
    expect(transformDraft({ kind: 'line', from: [0, 0], to: [1, 0] }, translation(2, 3))).toEqual({ kind: 'line', from: [2, 3], to: [3, 3] });
    const arc = transformDraft({ kind: 'arc', center: [2, 0], radius: 1, start: 0, end: Math.PI / 2 }, mirrorY);
    expect(arc.kind).toBe('arc');
    if (arc.kind !== 'arc') return;
    close(arc.center[0], -2);
    angle(arc.start, Math.PI / 2);
    angle(arc.end, Math.PI);
    expect(transformDraft({ kind: 'face', corners: [[0, 0], [1, 0], [1, 1]] }, translation(2, 3))).toEqual({ kind: 'face', corners: [[2, 3], [3, 3], [3, 4]] });
    const polyline = transformDraft({ kind: 'polyline', vertices: [[0, 0, 0.5], [1, 0, 0]], closed: false }, mirrorY);
    expect(polyline.kind === 'polyline' && polyline.vertices[0][2]).toBe(-0.5);
  });

  it('moves an ellipse, and runs a mirrored one\'s parameters the other way (M5d)', () => {
    const moved = transformDraft({ kind: 'ellipse', center: [0, 0], major: [2, 0], ratio: 0.5, start: 0, end: 1 }, translation(5, 5));
    expect(moved).toEqual({ kind: 'ellipse', center: [5, 5], major: [2, 0], ratio: 0.5, start: 0, end: 1 });
    const mirrored = transformDraft({ kind: 'ellipse', center: [2, 0], major: [2, 1], ratio: 0.5, start: 0.25, end: 1 }, mirrorY);
    expect(mirrored.kind === 'ellipse' && [mirrored.center[0], mirrored.major[0], mirrored.major[1], mirrored.start, mirrored.end]).toEqual([-2, -2, 1, -1, -0.25]);
    const full = transformDraft({ kind: 'ellipse', center: [0, 0], major: [1, 0], ratio: 1, start: 0, end: 2 * Math.PI }, mirrorY);
    expect(full.kind === 'ellipse' && [full.start, full.end]).toEqual([0, 2 * Math.PI]);
  });

  it('moves the fit points of a spline (M5d)', () => {
    expect(transformDraft({ kind: 'spline', fit: [[0, 0], [1, 1]], closed: true }, translation(1, 2))).toEqual({ kind: 'spline', fit: [[1, 2], [2, 3]], closed: true });
  });
});
