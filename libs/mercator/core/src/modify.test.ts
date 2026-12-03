import { arcOf, arcSegment, distanceToSegment, pointAt, segmentsOf, type Polyline, type Segment } from './curves';
import { type PolylineVertex } from './geometry';
import { chamferSegments, extendPolyline, filletSegments, trimPolyline } from './modify';

/** Lambert 72 coordinates near Brussels: every case runs 10⁵ m from the origin, as survey drawings do. */
const E = 152_000;
const N = 168_000;
const line = (x1: number, y1: number, x2: number, y2: number): Segment => ({ a: [E + x1, N + y1], b: [E + x2, N + y2], bulge: 0 });
const arc = (cx: number, cy: number, r: number, from: number, sweep: number): Segment => arcSegment([E + cx, N + cy], r, from, sweep);
const P = (x: number, y: number): [number, number] => [E + x, N + y];
const open = (...points: [number, number, number?][]): Polyline => ({
  vertices: points.map(([x, y, b]) => [E + x, N + y, b ?? 0] as PolylineVertex),
  closed: false,
});
/** A polyline's vertices in local coordinates, rounded to the nanometre. */
const local = (p: Polyline) => p.vertices.map(([x, y, b]) => [round(x - E), round(y - N), round(b)]);
const round = (v: number) => Math.round(v * 1e9) / 1e9 + 0;
const near = (actual: readonly number[], expected: readonly number[], digits = 9) => actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], digits));

describe('S8 corpus: trim', () => {
  const edges = [line(3, -1, 3, 1), line(7, -1, 7, 1)];

  it('removes the stretch between the cuts on either side of the pick', () => {
    const out = trimPolyline(open([0, 0], [10, 0]), edges, P(5, 0.2))!;
    expect(out.map(local)).toEqual([
      [[0, 0, 0], [3, 0, 0]],
      [[7, 0, 0], [10, 0, 0]],
    ]);
  });

  it('removes up to the first cut when the pick is past the last one', () => {
    expect(trimPolyline(open([0, 0], [10, 0]), edges, P(1, 0))!.map(local)).toEqual([[[3, 0, 0], [10, 0, 0]]]);
  });

  it('cuts at a tangent point', () => {
    const out = trimPolyline(open([-5, 3], [5, 3]), [arc(0, 0, 3, 0, Math.PI)], P(-4, 3))!;
    expect(out.map(local)).toEqual([[[0, 3, 0], [5, 3, 0]]]);
  });

  it('cuts at both ends of a stretch shared with a collinear edge', () => {
    const out = trimPolyline(open([0, 0], [10, 0]), [line(4, 0, 6, 0)], P(5, 0))!;
    expect(out.map(local)).toEqual([
      [[0, 0, 0], [4, 0, 0]],
      [[6, 0, 0], [10, 0, 0]],
    ]);
  });

  it('opens a circle cut twice, keeping the side away from the pick', () => {
    const circle: Polyline = { vertices: [[E + 5, N, 1], [E - 5, N, 1]], closed: true };
    const out = trimPolyline(circle, [line(-10, 0, 10, 0)], P(0, 5))!;
    expect(out).toHaveLength(1);
    const [kept] = segmentsOf(out[0].vertices, false);
    near(pointAt(kept, 0.5), P(0, -5));
    expect(arcOf(kept)!.radius).toBeCloseTo(5, 9);
  });

  it('cannot trim a circle cut once, or a line nothing cuts', () => {
    const circle: Polyline = { vertices: [[E + 5, N, 1], [E - 5, N, 1]], closed: true };
    expect(trimPolyline(circle, [line(-10, 5, 10, 5)], P(0, -5))).toBeNull();
    expect(trimPolyline(open([0, 0], [10, 0]), [line(0, 5, 10, 5)], P(5, 0))).toBeNull();
  });

  it('does not cut at an end that merely touches an edge', () => {
    expect(trimPolyline(open([0, 0], [10, 0]), [line(10, -1, 10, 1)], P(5, 0))).toBeNull();
  });
});

describe('S8 corpus: extend', () => {
  it('carries a line on to a boundary, from either end', () => {
    expect(local(extendPolyline(open([0, 0], [5, 0]), 'end', [line(10, -1, 10, 1)])!)).toEqual([[0, 0, 0], [10, 0, 0]]);
    expect(local(extendPolyline(open([0, 0], [5, 0]), 'start', [line(-3, -1, -3, 1)])!)).toEqual([[-3, 0, 0], [5, 0, 0]]);
  });

  it('carries a line on to the nearest of several boundaries, an arc among them', () => {
    const out = extendPolyline(open([0, 0], [5, 0]), 'end', [line(30, -1, 30, 1), arc(20, 0, 5, Math.PI / 2, Math.PI)])!;
    expect(local(out)).toEqual([[0, 0, 0], [15, 0, 0]]);
  });

  it('carries an arc on around its circle to a line', () => {
    const out = extendPolyline(open([5, 0, Math.tan(Math.PI / 8)], [0, 5]), 'end', [line(-10, 0, -1, 0)])!;
    expect(out.vertices).toHaveLength(2);
    near(out.vertices[1], [E - 5, N, 0]);
    expect(out.vertices[0][2]).toBeCloseTo(1, 9);
  });

  it('stops at the near end of a boundary lying along the extension', () => {
    expect(local(extendPolyline(open([0, 0], [5, 0]), 'end', [line(12, 0, 20, 0)])!)).toEqual([[0, 0, 0], [12, 0, 0]]);
  });

  it('meets a nearly parallel boundary far off, and none that is parallel within the tolerance', () => {
    // 2 microradians: they part by 2 mm over a kilometre, and meet at x = 510.
    const far = extendPolyline(open([0, 0], [5, 0]), 'end', [line(10, 1e-3, 1010, -1e-3)])!;
    expect(Math.abs(far.vertices[1][0] - E - 510)).toBeLessThan(1e-4);
    expect(far.vertices[1][1]).toBe(N);
    expect(extendPolyline(open([0, 0], [5, 0]), 'end', [line(10, 1, 20, 1 + 1e-12)])).toBeNull();
  });
});

describe('S8 corpus: fillet', () => {
  /** Every result: the arc tangent to both kept parts, which meet it end to end. */
  function expectTangent(out: ReturnType<typeof filletSegments>, radius: number) {
    if (!out.ok || !out.arc) throw new Error(`no fillet: ${JSON.stringify(out)}`);
    const fillet = arcOf(out.arc)!;
    expect(fillet.radius).toBeCloseTo(radius, 9);
    near(out.first.b, out.arc.a);
    near(out.arc.b, out.second.a);
    // Tangent: the fillet's centre keeps the radius from a kept line's carrier, and sits at R ± r from a kept arc's centre.
    for (const kept of [out.first, out.second]) {
      const carrier = arcOf(kept);
      if (carrier) {
        const d = Math.hypot(fillet.center[0] - carrier.center[0], fillet.center[1] - carrier.center[1]);
        expect(Math.min(Math.abs(d - (carrier.radius + radius)), Math.abs(d - Math.abs(carrier.radius - radius)))).toBeLessThan(1e-9);
      } else {
        const beyond: Segment = { a: kept.a, b: [2 * kept.b[0] - kept.a[0], 2 * kept.b[1] - kept.a[1]], bulge: 0 };
        expect(Math.abs(distanceToSegment(beyond, fillet.center) - radius)).toBeLessThan(1e-9);
      }
    }
  }

  it('rounds a right-angled corner', () => {
    const out = filletSegments(line(0, 0, 10, 0), P(2, 0), line(10, 0, 10, 10), P(10, 8), 2);
    expectTangent(out, 2);
    if (!out.ok) return;
    near(out.first.a, P(0, 0));
    near(out.first.b, P(8, 0));
    near(out.second.a, P(10, 2));
    near(out.second.b, P(10, 10));
    expect(out.arc!.bulge).toBeCloseTo(Math.tan(Math.PI / 8), 9);
  });

  it('keeps the picked sides of two crossing lines', () => {
    const out = filletSegments(line(-10, 0, 10, 0), P(-8, 0), line(0, -10, 0, 10), P(0, -8), 1);
    expectTangent(out, 1);
    if (!out.ok) return;
    near(out.first.a, P(-10, 0));
    near(out.second.b, P(0, -10));
    near(arcOf(out.arc!)!.center, P(-1, -1));
  });

  it('extends lines that stop short of the corner', () => {
    const out = filletSegments(line(0, 0, 5, 0), P(1, 0), line(10, 3, 10, 10), P(10, 9), 2);
    expectTangent(out, 2);
    if (!out.ok) return;
    near(out.first.b, P(8, 0));
    near(out.second.a, P(10, 2));
  });

  it('meets at a corner with radius 0', () => {
    const out = filletSegments(line(0, 0, 5, 0), P(1, 0), line(10, 3, 10, 10), P(10, 9), 0);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.arc).toBeNull();
    near(out.first.b, P(10, 0));
    near(out.second.a, P(10, 0));
  });

  it('says the radius is too large when a tangent point falls past a kept end', () => {
    expect(filletSegments(line(0, 0, 10, 0), P(2, 0), line(10, 0, 10, 10), P(10, 8), 12)).toEqual({ ok: false, reason: 'too-large' });
  });

  it('says lines parallel within the tolerance are parallel', () => {
    expect(filletSegments(line(0, 0, 10, 0), P(5, 0), line(0, 1, 10, 1 + 1e-9), P(5, 1), 0.5)).toEqual({ ok: false, reason: 'parallel' });
  });

  it('fillets lines a milliradian from parallel, far off and still tangent', () => {
    // They meet 1 km away; the fillet sits there, tangent to both.
    const out = filletSegments(line(0, 0, 10, 0), P(5, 0), line(0, 1, 10, 0.99), P(5, 0.995), 0.2);
    expectTangent(out, 0.2);
  });

  it('fillets a line and an arc', () => {
    const out = filletSegments(line(-10, 0, 10, 0), P(-8, 0), arc(0, 0, 5, 0.2, Math.PI - 0.4), P(-4, 3), 1);
    expectTangent(out, 1);
  });

  it('fillets two arcs', () => {
    // Two arcs crossing at (4, 3), picked below the crossing: the fillet rounds the crossing between them.
    const out = filletSegments(arc(0, 0, 5, -1, 2), P(5 * Math.cos(0.3), 5 * Math.sin(0.3)), arc(8, 0, 5, Math.PI - 1, 2), P(8 - 5 * Math.cos(0.3), 5 * Math.sin(0.3)), 0.5);
    expectTangent(out, 0.5);
    if (!out.ok) return;
    near(arcOf(out.arc!)!.center, P(4, Math.sqrt(4.5 * 4.5 - 16)));
  });
});

describe('M5e: chamfer', () => {
  // Two lines meeting at the corner (0, 0): along +x to 10, along +y to 10.
  const horizontal = line(0, 0, 10, 0);
  const vertical = line(0, 0, 0, 10);

  it('cuts both at their distances from the corner and joins the cuts', () => {
    const out = chamferSegments(horizontal, P(8, 0), vertical, P(0, 8), 2, 3);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    near(out.first.a, P(10, 0));
    near(out.first.b, P(2, 0));
    near(out.chamfer!.a, P(2, 0));
    near(out.chamfer!.b, P(0, 3));
    near(out.second.a, P(0, 3));
    near(out.second.b, P(0, 10));
  });

  it('keeps the side that was picked', () => {
    const out = chamferSegments(line(-10, 0, 10, 0), P(-8, 0), vertical, P(0, 8), 2, 2);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    near(out.first.a, P(-10, 0));
    near(out.first.b, P(-2, 0));
  });

  it('extends a segment that stops short of the corner', () => {
    const out = chamferSegments(line(4, 0, 10, 0), P(8, 0), line(0, 4, 0, 10), P(0, 8), 2, 2);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    near(out.first.b, P(2, 0));
    near(out.second.a, P(0, 2));
  });

  it('meets them at the corner with distances of 0', () => {
    const out = chamferSegments(horizontal, P(8, 0), vertical, P(0, 8), 0, 0);
    expect(out.ok && out.chamfer).toBeNull();
    if (out.ok) near(out.first.b, P(0, 0));
  });

  it('refuses parallel lines, arcs and a distance past the kept end', () => {
    expect(chamferSegments(horizontal, P(5, 0), line(0, 1, 10, 1), P(5, 1), 1, 1)).toEqual({ ok: false, reason: 'parallel' });
    expect(chamferSegments(horizontal, P(5, 0), arc(0, 0, 5, 0, 1), P(5, 0), 1, 1).ok).toBe(false);
    expect(chamferSegments(horizontal, P(8, 0), vertical, P(0, 8), 11, 1)).toEqual({ ok: false, reason: 'too-large' });
  });
});
