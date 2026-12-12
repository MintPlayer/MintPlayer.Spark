import { arcOf, GEOMETRY_TOLERANCE, segmentLength, type Segment } from './curves';
import { add, perp, scale, sub, type Vec2 } from './geometry';
import { intersectSegments } from './intersect';
import { meetOnlyAtJoint } from './joint';

/** A deterministic pseudo-random sequence, so a failure repeats. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const tolerance = GEOMETRY_TOLERANCE;
/** A survey origin: coordinates 10⁵ m from zero, where rounding is at its worst (S8). */
const origin: Vec2 = [152_000, 168_000];

/** A length from a micrometre-ish to 100 m, spread evenly over its orders of magnitude. */
const lengthFrom = (r: () => number) => 10 ** (-6.5 + 8.5 * r());
const directionFrom = (r: () => number): Vec2 => {
  const angle = 2 * Math.PI * r();
  return [Math.cos(angle), Math.sin(angle)];
};

/** An arc from `joint` leaving along `direction`, turning left (sweep > 0) or right; `a` is the joint exactly. */
function arcLeaving(joint: Vec2, direction: Vec2, radius: number, sweep: number): Segment {
  const center = add(joint, scale(perp(direction), Math.sign(sweep) * radius));
  const start = Math.atan2(joint[1] - center[1], joint[0] - center[0]);
  const b: Vec2 = [center[0] + radius * Math.cos(start + sweep), center[1] + radius * Math.sin(start + sweep)];
  return { a: joint, b, bulge: Math.tan(sweep / 4) };
}

/** The same arc walked backwards: it arrives at `joint`, its `b`, exactly. */
const reversed = (s: Segment): Segment => ({ a: s.b, b: s.a, bulge: -s.bulge });

/**
 * What the offset's search would record for the pair: every crossing `intersectSegments` finds that is not the joint
 * (by the search's own test, `shared` in offset.ts), and every overlap.
 */
function recorded(first: Segment, second: Segment): number {
  const found = intersectSegments(first, second, tolerance);
  const l1 = segmentLength(first);
  const l2 = segmentLength(second);
  const atJoint = (t1: number, t2: number) => (1 - t1) * l1 <= tolerance && t2 * l2 <= tolerance;
  return found.points.filter((c) => !atJoint(c.t1, c.t2)).length + found.overlaps.length;
}

/** Checks the shortcut's promise on `count` pairs from `make`, and returns how often it was taken. */
function taken(count: number, make: () => [Segment, Segment]): number {
  let yes = 0;
  for (let k = 0; k < count; k++) {
    const [first, second] = make();
    if (!meetOnlyAtJoint(first, second, tolerance)) continue;
    yes++;
    if (recorded(first, second) !== 0) throw new Error(`a pair the shortcut passes by records a crossing: ${JSON.stringify([first, second])}`);
  }
  return yes;
}

describe('meetOnlyAtJoint', () => {
  it('is never wrong about two lines, and takes the shortcut on many', () => {
    const r = random(1);
    const yes = taken(20_000, () => {
      const into = directionFrom(r);
      // Every turn, folding back included; half of them within a degree of straight on or straight back.
      const turn = r() < 0.5 ? (r() - 0.5) * (Math.PI / 90) + (r() < 0.5 ? 0 : Math.PI) : 2 * Math.PI * r();
      const out: Vec2 = [Math.cos(Math.atan2(into[1], into[0]) + turn), Math.sin(Math.atan2(into[1], into[0]) + turn)];
      const joint = add(origin, scale(directionFrom(r), 100 * r()));
      return [
        { a: sub(joint, scale(into, lengthFrom(r))), b: joint, bulge: 0 },
        { a: joint, b: add(joint, scale(out, lengthFrom(r))), bulge: 0 },
      ];
    });
    expect(yes).toBeGreaterThan(5_000);
  });

  it('is never wrong about a line and the arc it touches, either way round, and takes the shortcut on many', () => {
    const r = random(2);
    const yes = taken(20_000, () => {
      const direction = directionFrom(r);
      const joint = add(origin, scale(directionFrom(r), 100 * r()));
      const radius = lengthFrom(r) + 1e-3;
      const sweep = (r() < 0.5 ? -1 : 1) * (r() < 0.3 ? 1e-5 * r() : 1.99 * Math.PI * r());
      const line: Segment = { a: sub(joint, scale(direction, lengthFrom(r))), b: joint, bulge: 0 };
      const arc = arcLeaving(joint, direction, radius, sweep);
      if (r() < 0.5) return [line, arc];
      // Both walked backwards: the arc arrives at the joint heading against `direction`, and the line carries on so.
      return [reversed(arc), { a: joint, b: line.a, bulge: 0 }];
    });
    expect(yes).toBeGreaterThan(5_000);
  });

  it('is never wrong about a line and an arc at any angle', () => {
    const r = random(3);
    taken(20_000, () => {
      const joint = add(origin, scale(directionFrom(r), 100 * r()));
      const radius = lengthFrom(r) + 1e-3;
      const arc = arcLeaving(joint, directionFrom(r), radius, (r() < 0.5 ? -1 : 1) * 1.99 * Math.PI * r());
      return [{ a: sub(joint, scale(directionFrom(r), lengthFrom(r))), b: joint, bulge: 0 }, arc];
    });
  });

  it('passes a round join by: the line, and the arc that leaves along it', () => {
    const joint = add(origin, [3, 4]);
    const line: Segment = { a: sub(joint, [2, 0]), b: joint, bulge: 0 };
    const arc = arcLeaving(joint, [1, 0], 0.4, Math.PI / 3);
    expect(meetOnlyAtJoint(line, arc, tolerance)).toBe(true);
    expect(meetOnlyAtJoint(reversed(arc), { a: joint, b: line.a, bulge: 0 }, tolerance)).toBe(true);
  });

  it('compares a line that crosses back through the arc', () => {
    const joint = add(origin, [3, 4]);
    // The arc rises from the joint and turns right over the top of its circle (centre joint + (1, 0)); the line arrives
    // from above it, through the arc's top (joint + (1, 1)).
    const arc = arcLeaving(joint, [0, 1], 1, -Math.PI);
    const line: Segment = { a: add(joint, [1.5, 1.5]), b: joint, bulge: 0 };
    expect(meetOnlyAtJoint(line, arc, tolerance)).toBe(false);
    expect(recorded(line, arc)).toBeGreaterThan(0);
  });

  it('compares a line shorter than the circle lets it be told apart from the arc', () => {
    // 0.5 mm along the tangent of a 0.4 m circle is 0.3 µm off it, within the tolerance.
    const joint = add(origin, [3, 4]);
    const line: Segment = { a: sub(joint, [0.0005, 0]), b: joint, bulge: 0 };
    expect(meetOnlyAtJoint(line, arcLeaving(joint, [1, 0], 0.4, Math.PI / 2), tolerance)).toBe(false);
  });

  it('compares two lines that fold back on each other', () => {
    const joint = add(origin, [3, 4]);
    const into: Segment = { a: sub(joint, [2, 0]), b: joint, bulge: 0 };
    const back: Segment = { a: joint, b: sub(joint, [1, 1e-9]), bulge: 0 };
    expect(meetOnlyAtJoint(into, back, tolerance)).toBe(false);
    expect(recorded(into, back)).toBeGreaterThan(0);
  });

  it('compares pieces that do not share their joint exactly, and two arcs', () => {
    const joint = add(origin, [3, 4]);
    const line: Segment = { a: sub(joint, [2, 0]), b: joint, bulge: 0 };
    const arc = arcLeaving(joint, [1, 0], 0.4, Math.PI / 3);
    // A nanometre: well under the tolerance, but more than the rounding step at 1.5·10⁵ (3·10⁻¹¹).
    expect(meetOnlyAtJoint(line, { ...arc, a: add(joint, [1e-9, 0]) }, tolerance)).toBe(false);
    const next = arcLeaving(arc.b, [0, 1], 0.4, Math.PI / 3);
    expect(arcOf(arc) && arcOf(next)).toBeTruthy();
    expect(meetOnlyAtJoint(arc, next, tolerance)).toBe(false);
  });
});
