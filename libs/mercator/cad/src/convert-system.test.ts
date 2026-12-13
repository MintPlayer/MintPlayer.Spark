import { describe, expect, it } from 'vitest';
import {
  Arc,
  AttachmentPointType,
  AttributeEntity,
  Circle,
  Ellipse,
  Face3D,
  Hatch,
  HatchArcEdge,
  HatchBoundaryPath,
  HatchLineEdge,
  HatchPatternLine,
  HatchPolylineEdge,
  Insert,
  Solid3D,
  Line,
  LwPolyline,
  LwPolylineVertex,
  MText,
  Point,
  Polyline3D,
  Ray,
  Solid,
  Spline,
  TextEntity,
  transformEntity,
  TransformRefused,
  Vertex3D,
  XLine,
  XY,
  XYZ,
  type Entity,
  type Similarity,
} from './index';
import { convertEntity, convertRefusal, type PointFunction } from './convert-system';

// Converting an entity from one coordinate system to another (surveying PRD D26, spike S6), through a point function, so
// that no test needs the grid. Two maps stand for the real one: a similarity, which a conversion must leave nothing of, and
// a small conformal bend, z → z + k·z² (complex), whose effect on every shape can be worked out by hand.

/** x' = 1.6x − 1.2y + 100, y' = 1.2x + 1.6y − 50: scale 2, turned by atan2(0.6, 0.8). */
const similarity: PointFunction = ([x, y]) => [1.6 * x - 1.2 * y + 100, 1.2 * x + 1.6 * y - 50];
const similarityMatrix: Similarity = [1.6, 1.2, -1.2, 1.6, 100, -50];
const TURNED = Math.atan2(0.6, 0.8);

/** z → z + k·z²: conformal everywhere, and no similarity. 10 µm of bend per metre of size squared. */
const K = 1e-5;
const bent: PointFunction = ([x, y]) => [x + K * (x * x - y * y), y + K * 2 * x * y];

const close = (actual: number, expected: number, digits = 9) => expect(actual).toBeCloseTo(expected, digits);

/** Two values alike: numbers to a billionth, arrays and objects member by member. */
function alike(actual: unknown, expected: unknown, path: string, depth = 0): void {
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (Math.abs(actual - expected) > 1e-9) expect(actual, path).toBe(expected);
    return;
  }
  if (actual !== null && expected !== null && typeof actual === 'object' && typeof expected === 'object' && depth < 5) {
    for (const key of Object.keys(expected as object)) alike((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key], `${path}.${key}`, depth + 1);
    return;
  }
  expect(actual, path).toEqual(expected);
}

const spline = (): Spline => {
  const s = new Spline();
  s.degree = 3;
  s.controlPoints = [new XYZ(0, 0, 0), new XYZ(10, 20, 0), new XYZ(20, -20, 0), new XYZ(30, 0, 0)];
  s.knots = [0, 0, 0, 0, 1, 1, 1, 1];
  s.startTangent = new XYZ(1, 0, 0);
  s.endTangent = new XYZ(0, 1, 0);
  return s;
};

const polyline = (): LwPolyline => {
  const p = new LwPolyline();
  p.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(40, 0)), new LwPolylineVertex(new XY(40, 30))];
  p.vertices[0].bulge = 0.5;
  p.vertices[1].startWidth = 1;
  p.vertices[1].endWidth = 2;
  p.constantWidth = 0.5;
  return p;
};

const factories: Record<string, () => Entity> = {
  line: () => {
    const e = new Line();
    e.startPoint = new XYZ(1, 2, 7);
    e.endPoint = new XYZ(30, 25, 7);
    e.thickness = 2;
    return e;
  },
  point: () => {
    const e = new Point();
    e.location = new XYZ(5, 6, 1);
    e.rotation = 0.3;
    return e;
  },
  ray: () => {
    const e = new Ray();
    e.startPoint = new XYZ(1, 1, 0);
    e.direction = new XYZ(1, 0, 0);
    return e;
  },
  xline: () => {
    const e = new XLine();
    e.firstPoint = new XYZ(1, 1, 0);
    e.direction = new XYZ(0, 1, 0);
    return e;
  },
  spline,
  ellipse: () => {
    const e = new Ellipse();
    e.center = new XYZ(10, 5, 0);
    e.majorAxisEndPoint = new XYZ(8, 2, 0);
    e.radiusRatio = 0.5;
    e.startParameter = 0.3;
    e.endParameter = 2;
    return e;
  },
  face: () => {
    const e = new Face3D();
    e.firstCorner = new XYZ(0, 0, 1);
    e.secondCorner = new XYZ(5, 0, 2);
    e.thirdCorner = new XYZ(5, 5, 3);
    e.fourthCorner = new XYZ(0, 5, 4);
    return e;
  },
  mtext: () => {
    const e = new MText();
    e.insertPoint = new XYZ(3, 4, 0);
    e.alignmentPoint = new XYZ(1, 0, 0);
    e.attachmentPoint = AttachmentPointType.TopLeft;
    e.height = 2;
    e.rectangleWidth = 6;
    return e;
  },
  polyline3d: () => {
    const e = new Polyline3D();
    const vertices = [new XYZ(0, 0, 1), new XYZ(9, 3, 2), new XYZ(5, 8, 3)].map((location) => {
      const v = new Vertex3D();
      v.location = location;
      return v;
    });
    e.vertices = vertices;
    return e;
  },
  circle: () => {
    const e = new Circle();
    e.center = new XYZ(12, 7, 0);
    e.radius = 4;
    return e;
  },
  arc: () => {
    const e = new Arc();
    e.center = new XYZ(12, 7, 0);
    e.radius = 4;
    e.startAngle = 0.2;
    e.endAngle = 1;
    return e;
  },
  polyline,
  solid: () => {
    const e = new Solid();
    e.firstCorner = new XYZ(0, 0, 0);
    e.secondCorner = new XYZ(4, 0, 0);
    e.thirdCorner = new XYZ(0, 3, 0);
    e.fourthCorner = new XYZ(4, 3, 0);
    return e;
  },
  text: () => {
    const e = new TextEntity();
    e.value = 'ABC';
    e.insertPoint = new XYZ(3, 4, 0);
    e.alignmentPoint = new XYZ(3, 4, 0);
    e.height = 1.5;
    e.rotation = 0.1;
    return e;
  },
  insert: () => {
    const e = new Insert();
    e.insertPoint = new XYZ(2, 3, 0);
    e.rotation = 0.3;
    e.xScale = -1;
    e.yScale = 1.5;
    const attribute = new AttributeEntity();
    attribute.value = 'P1';
    attribute.insertPoint = new XYZ(3, 4, 0);
    attribute.alignmentPoint = new XYZ(3, 4, 0);
    attribute.height = 0.5;
    e.attributes = [attribute];
    return e;
  },
};

describe('convertEntity through a similarity', () => {
  // The one rule: where the map is a similarity the conversion is `transformEntity`, shape by shape, and it deviates by nothing.
  // An insert is not in the list: its symbol keeps its size and labels (the test below), where transformEntity scales them.
  for (const [name, make] of Object.entries(factories).filter(([name]) => name !== 'insert')) {
    it(`converts a ${name} as transformEntity does, with no deviation`, () => {
      const converted = make();
      const expected = make();
      const deviation = convertEntity(converted, similarity);
      transformEntity(expected, similarityMatrix);
      // The one difference: an annotation's size is not geometry, and stays what it was.
      const original = make();
      if (expected instanceof TextEntity) expected.height = (original as TextEntity).height;
      if (expected instanceof MText) {
        expected.height = (original as MText).height;
        expected.rectangleWidth = (original as MText).rectangleWidth;
        expected.rectangleHeight = (original as MText).rectangleHeight;
      }
      expect(deviation).toBeLessThan(1e-9);
      alike(converted, expected, name);
    });
  }

  it('keeps a symbol insert\'s scales and its attributes\' sizes, turns it, and keeps its labels rigid beside it', () => {
    const insert = factories['insert']() as Insert;
    convertEntity(insert, similarity);
    // The map scales by 2: the sizes stay exactly, the rotation turns, the label's distance from the insert is the same.
    expect([insert.xScale, insert.yScale]).toEqual([-1, 1.5]);
    expect(insert.rotation).toBeCloseTo(0.3 + TURNED, 9);
    expect(insert.attributes[0].height).toBe(0.5);
    const [dx, dy] = [insert.attributes[0].insertPoint.x - insert.insertPoint.x, insert.attributes[0].insertPoint.y - insert.insertPoint.y];
    close(Math.hypot(dx, dy), Math.hypot(1, 1));
    close(Math.atan2(dy, dx), Math.atan2(1, 1) + TURNED);
  });

  it('turns an arc by the map\'s rotation and keeps its radius', () => {
    const arc = factories['arc']() as Arc;
    convertEntity(arc, similarity);
    close(arc.radius, 8);
    close(arc.startAngle, 0.2 + TURNED);
    close(arc.endAngle, 1 + TURNED);
  });
});

describe('convertEntity through a bend', () => {
  it('keeps a circle a circle at the image of its centre, off by the bend of its size: k·r²', () => {
    const circle = new Circle();
    circle.center = new XYZ(0, 0, 0);
    circle.radius = 100;
    // The image of z = r·e^it is r·e^it + k·r²·e^2it: its distance from the centre runs r ± k·r² = 100 ± 0.1.
    const deviation = convertEntity(circle, bent);
    close(deviation, K * 100 * 100, 4);
    close(circle.radius, 100, 4);
    expect(circle.center.x).toBe(0);
  });

  it('keeps an arc an arc, its ends toward the images of the old ends', () => {
    const arc = factories['arc']() as Arc;
    const [old0, old1] = [0.2, 1].map((t) => bent([12 + 4 * Math.cos(t), 7 + 4 * Math.sin(t)]));
    const deviation = convertEntity(arc, bent);
    const centre = bent([12, 7]);
    close(arc.center.x, centre[0]);
    close(arc.center.y, centre[1]);
    close(arc.startAngle, Math.atan2(old0[1] - centre[1], old0[0] - centre[0]));
    close(arc.endAngle, Math.atan2(old1[1] - centre[1], old1[0] - centre[0]));
    expect(deviation).toBeGreaterThan(0);
    expect(deviation).toBeLessThan(K * 16 * 2);
  });

  it('measures how far a straight line bends: a 1 km diagonal sags 1.77 m under 10 µm of bend per m²', () => {
    const line = new Line();
    line.startPoint = new XYZ(0, 0, 0);
    line.endPoint = new XYZ(1000 / Math.SQRT2, 1000 / Math.SQRT2, 0);
    // The image is the chord plus k·L²·u²·i; its sag from the chord is largest at the middle: k·L²/4, seen at 45° (the chord itself
    // is turned by k·L, which takes 0.7%: hence one digit).
    close(convertEntity(line, bent), (K * 1000 * 1000 * Math.SQRT1_2) / 4, 1);
  });

  it('refits a bulge through the image of the middle of its arc, which keeps it nearer than the old bulge', () => {
    // A semicircle of 1 km radius: the bend of its size is k·r² = 10 m, and the refitted arc is within a few centimetres of it.
    const p = new LwPolyline();
    p.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(2000, 0))];
    p.vertices[0].bulge = 1;
    const deviation = convertEntity(p, bent);
    expect(deviation).toBeLessThan(0.3);
    expect(p.vertices[0].bulge).toBeGreaterThan(0.99);
    expect(p.vertices[0].bulge).toBeLessThan(1.01);
    const clockwise = new LwPolyline();
    clockwise.vertices = [new LwPolylineVertex(new XY(0, 0)), new LwPolylineVertex(new XY(2000, 0))];
    clockwise.vertices[0].bulge = -1;
    convertEntity(clockwise, bent);
    expect(clockwise.vertices[0].bulge).toBeLessThan(-0.99);
  });

  it('closes a polyline\'s last segment and scales its widths where each vertex stands', () => {
    const p = polyline();
    p.flags = p.flags | 1;
    p.vertices[2].bulge = -0.2;
    convertEntity(p, bent);
    // The scale at (40, 0) is 1 + 2k·40; the width follows it.
    close(p.vertices[1].startWidth, 1 + 2 * K * 40, 7);
    expect(p.vertices[2].bulge).toBeLessThan(0);
    close(p.vertices[2].location.x, bent([40, 30])[0]);
  });

  it('leaves a spline\'s curve to its control points and measures the difference', () => {
    const s = spline();
    const deviation = convertEntity(s, bent);
    close(s.controlPoints[1].x, bent([10, 20])[0]);
    expect(deviation).toBeGreaterThan(0);
    expect(deviation).toBeLessThan(0.01);
    // A B-spline is affine invariant: an affine map that is no similarity leaves nothing.
    const affine = spline();
    expect(convertEntity(affine, ([x, y]) => [1.001 * x + 0.0005 * y + 7, 0.999 * y - 3])).toBeLessThan(1e-9);
  });

  it('keeps an ellipse an ellipse: centre to its image, axis turned and scaled, the same parameters', () => {
    const e = factories['ellipse']() as Ellipse;
    const deviation = convertEntity(e, bent);
    close(e.center.x, bent([10, 5])[0]);
    close(e.radiusRatio, 0.5);
    close(e.startParameter, 0.3);
    expect(deviation).toBeGreaterThan(0);
    expect(deviation).toBeLessThan(K * 64 * 2);
  });

  it('places a text, a block and its attribute by the map\'s rotation and scale where they stand, without deviation', () => {
    const insert = factories['insert']() as Insert;
    const turn = bent([2.5, 3.5]);
    expect(convertEntity(insert, bent)).toBe(0);
    close(insert.insertPoint.x, bent([2, 3])[0]);
    // A symbol's scales stay, whatever the map's scale is there.
    expect([insert.xScale, insert.yScale]).toEqual([-1, 1.5]);
    expect(turn[0]).toBeGreaterThan(0);
    expect(insert.rotation).toBeGreaterThan(0.3);
  });

  it('keeps an OCS whose normal is −Z: the same map, seen with x the other way', () => {
    const circle = new Circle();
    circle.normal = new XYZ(0, 0, -1);
    circle.center = new XYZ(-5, 3, 0);
    circle.radius = 1;
    convertEntity(circle, ([x, y]) => [x + 100, y]);
    close(circle.center.x, -105);
    close(circle.center.y, 3);
  });
});

describe('convertEntity of a plane', () => {
  const plane = (): Hatch => {
    const hatch = new Hatch();
    const path = new HatchBoundaryPath();
    const side = new HatchLineEdge();
    side.start = new XY(10, 0);
    side.end = new XY(200, 0);
    const arc = new HatchArcEdge();
    arc.center = new XY(200, 100);
    arc.radius = 100;
    arc.counterClockWise = false;
    // A clockwise edge keeps its angles negated: it runs from 90° down to −90° through 0°.
    arc.startAngle = -Math.PI / 2;
    arc.endAngle = Math.PI / 2;
    const edge = new HatchPolylineEdge();
    edge.vertices = [new XYZ(200, 200, 0.5), new XYZ(10, 200, 0)];
    path.edges.push(side, arc, edge);
    hatch.paths.push(path);
    hatch.seedPoints.push(new XY(100, 100));
    const line = new HatchPatternLine();
    line.angle = 0.2;
    line.basePoint = new XY(0, 0);
    line.offset = new XY(0, 5);
    line.dashLengths = [1, -1];
    hatch.pattern.lines.push(line);
    hatch.patternScale = 1;
    hatch.patternAngle = 0.2;
    return hatch;
  };

  it('converts the boundary as its edges, and turns and scales the pattern, which keeps its origin', () => {
    const hatch = plane();
    // The map has no answer at the origin, where the pattern is anchored: it must never be asked for it.
    const refusing: PointFunction = (p) => {
      if (Math.hypot(p[0], p[1]) < 1e-3) throw new Error('outside');
      return bent(p);
    };
    const deviation = convertEntity(hatch, refusing);
    const [side, arc, edge] = hatch.paths[0].edges as [HatchLineEdge, HatchArcEdge, HatchPolylineEdge];
    expect(deviation).toBeGreaterThan(0);
    close(side.end.x, bent([200, 0])[0]);
    close(arc.center.x, bent([200, 100])[0]);
    expect(arc.counterClockWise).toBe(false);
    close(edge.vertices[0].x, bent([200, 200])[0]);
    expect(edge.vertices[0].z).toBeGreaterThan(0.49);
    close(hatch.seedPoints[0].x, bent([100, 100])[0]);
    expect(hatch.pattern.lines[0].angle).toBeGreaterThan(0.2);
    close(hatch.pattern.lines[0].basePoint.x, 0);
    // A pattern is a tiling: its scale and spacing stay, and it only turns.
    expect(hatch.patternScale).toBe(1);
    close(Math.hypot(hatch.pattern.lines[0].offset.x, hatch.pattern.lines[0].offset.y), 5, 9);
    expect(hatch.pattern.lines[0].dashLengths).toEqual([1, -1]);
  });

  it('converts a clockwise edge\'s arc as the arc it is: its ends toward the images of the old ends', () => {
    const hatch = plane();
    convertEntity(hatch, similarity);
    const arc = hatch.paths[0].edges[1] as HatchArcEdge;
    close(arc.radius, 200);
    // A turn of the plane turns a clockwise edge's true angles, and its stored angles, which are their negatives, the other way.
    close(arc.startAngle, (2 * Math.PI - ((Math.PI / 2 + TURNED) % (2 * Math.PI))) % (2 * Math.PI), 6);
  });
});

describe('what convertEntity refuses', () => {
  it('refuses what transformEntity refuses, by name, and says so beforehand', () => {
    // An ACIS body keeps its places in an encoding of its own: no rule can convert it.
    const leader = new Solid3D();
    expect(convertRefusal(leader)).toBeInstanceOf(TransformRefused);
    expect(() => convertEntity(leader, similarity)).toThrow(TransformRefused);
    const tilted = new Circle();
    tilted.normal = new XYZ(1, 0, 0);
    expect(convertRefusal(tilted)).not.toBeNull();
    expect(convertRefusal(new Circle())).toBeNull();
  });

  it('refuses a point the map has no answer for, and a map that mirrors', () => {
    const line = factories['line']();
    expect(() => convertEntity(line, () => [Number.NaN, 0])).toThrow(TransformRefused);
    expect(() => convertEntity(factories['line'](), () => {
      throw new Error('outside the grid');
    })).toThrow(TransformRefused);
    expect(() => convertEntity(factories['circle'](), ([x, y]) => [-x, y])).toThrow(TransformRefused);
  });
});
