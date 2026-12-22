import { describe, expect, it } from 'vitest';
import { cutPlanes, type Cut } from './cut';
import { mat4Multiply, mat4RotateZ, mat4Scale, mat4Translate, vec3Dot, vec3Normalize, type Mat4, type Vec3 } from './math';
import { acrossPoints, rayOnPoints, type PixelAlong, type PlacedPoints } from './ray-points';
import { boundsIn } from './scene';

const PLACE = mat4Translate(150_000_000, 170_000_000, 0);
const at = (x: number, y: number, z: number): Vec3 => [150_000_000 + x, 170_000_000 + y, z];
const cloud = (points: readonly Vec3[], place: Mat4 = PLACE): PlacedPoints => {
  const positions = Float32Array.from(points.flat());
  return { place, bounds: boundsIn(positions, place)!, points: { origin: [0, 0, 0], positions } };
};
/** Points of a wall, or of the ground, a little beside where they should be. */
const sheet = (size: number, step: number, to: (a: number, b: number, noise: number) => Vec3): Vec3[] => {
  const all: Vec3[] = [];
  for (let a = 0; a <= size; a += step) for (let b = 0; b <= size; b += step) all.push(to(a, b, ((a * 7 + b * 13) % 5) - 2));
  return all;
};
/** A pixel covers 10 mm everywhere. */
const PARALLEL: PixelAlong = { start: 10, per: 0 };
const DOWN: Vec3 = [0, 0, -1];

describe('a ray on points', () => {
  const ground = cloud(sheet(5000, 50, (x, y, noise) => [x, y, noise]));
  const wall = cloud(sheet(5000, 50, (x, z, noise) => [x, 3000 + noise, z]));

  it('finds the point that is nearest to it, and which way the surface looks there', () => {
    const hit = rayOnPoints([wall, ground], at(1010, 1020, 9000), DOWN, [], PARALLEL)!;
    expect(hit.point.map((v, i) => v - at(0, 0, 0)[i]).slice(0, 2)).toEqual([1000, 1000]);
    expect(hit.distance).toBeCloseTo(9000 - hit.point[2], 6);
    expect(hit.normal[2]).toBeGreaterThan(0.99);
    const ahead: Vec3 = [0, 1, 0];
    const seen = rayOnPoints([wall, ground], at(2000, -8000, 2500), ahead, [], PARALLEL)!;
    expect(seen.normal[1]).toBeLessThan(-0.99);
    expect(rayOnPoints([wall, ground], at(9000, 9000, 9000), DOWN, [], PARALLEL)).toBeNull();
    // Nothing is seen that is behind the eye.
    expect(rayOnPoints([ground], at(1000, 1000, -500), DOWN, [], PARALLEL)).toBeNull();
  });

  it('doesn\'t look through the gaps of a wall, and reaches further where a pixel covers more', () => {
    const behind = cloud([[1025, 4000, 1025]]);
    const through = at(1025, 0, 1025);
    expect(rayOnPoints([wall, behind], through, [0, 1, 0], [], PARALLEL)!.point[1]).toBeLessThan(at(0, 3100, 0)[1]);
    // The next point is 35 mm beside the ray: 3.5 pixels here, and 35 where a pixel covers 1 mm.
    expect(rayOnPoints([wall], through, [0, 1, 0], [], { start: 1, per: 0 })).toBeNull();
    expect(rayOnPoints([wall], through, [0, 1, 0], [], { start: 0, per: 0.004 })).not.toBeNull();
  });

  it('passes over what a cut took away', () => {
    const roof = cloud(sheet(5000, 50, (x, y) => [x, y, 4000]));
    const level: Cut = { kind: 'plane', at: at(0, 0, 3000), normal: [0, 0, 1] };
    const from = at(1000, 1000, 9000);
    expect(rayOnPoints([roof, ground], from, DOWN, [], PARALLEL)!.point[2]).toBe(4000);
    expect(rayOnPoints([roof, ground], from, DOWN, cutPlanes([level]), PARALLEL)!.point[2]).toBeLessThan(10);
    expect(rayOnPoints([{ ...roof, uncut: true }, ground], from, DOWN, cutPlanes([level]), PARALLEL)!.point[2]).toBe(4000);
  });

  it('works in the scene, where a cloud in metres is turned and enlarged', () => {
    const place = mat4Multiply(mat4Multiply(mat4Translate(...at(0, 0, 0)), mat4RotateZ(Math.PI / 4)), mat4Scale(1000, 1000, 1000));
    const facade = cloud(sheet(5, 0.05, (x, z) => [x, 3, z]), place);
    const direction = vec3Normalize([-1, 1, 0]);
    const hit = rayOnPoints([facade], at(1000, 1000, 2500), direction, [], PARALLEL)!;
    expect(hit.distance).toBeCloseTo(3000, 1);
    expect(vec3Dot(hit.normal, direction)).toBeCloseTo(-1, 5);
  });

  it('finds a moved point where it is drawn (docs/mercator_field_scans_PRD.md D23)', () => {
    const left = sheet(5000, 50, (x, y, noise) => [x, y, noise]).filter(([x]) => x < 2500);
    const right = sheet(5000, 50, (x, y, noise) => [x, y, noise]).filter(([x]) => x >= 2500);
    // The second slot is lifted by 500 in the block's own numbers.
    const moves = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 500]);
    const lifted: PlacedPoints = {
      place: PLACE,
      bounds: boundsIn(Float32Array.from([...left, ...right.map(([x, y, z]): Vec3 => [x, y, z + 500])].flat()), PLACE)!,
      points: { origin: [0, 0, 0], positions: Float32Array.from([...left, ...right].flat()), slots: Uint8Array.from([...left.map(() => 0), ...right.map(() => 1)]), parts: [0, 1] },
      moves,
    };
    expect(rayOnPoints([lifted], at(1010, 1020, 9000), DOWN, [], PARALLEL)!.point[2]).toBeLessThan(10);
    expect(rayOnPoints([lifted], at(4010, 1020, 9000), DOWN, [], PARALLEL)!.point[2]).toBeGreaterThan(490);
  });

  it('looks at the eye where the points are no surface', () => {
    expect(rayOnPoints([cloud([[0, 0, 0]])], at(0, 0, 100), DOWN, [], PARALLEL)).toEqual({ point: at(0, 0, 0), distance: 100, normal: [-0, -0, 1], guessed: true });
    expect(acrossPoints([[0, 0, 0], [1, 1, 1], [2, 2, 2], [5, 5, 5]])).toBeNull();
    expect(acrossPoints([[0, 0, 0], [1, 0, 0]])).toBeNull();
    const slope = acrossPoints([[0, 0, 0], [1, 0, 1], [0, 1, 0], [1, 1, 1]])!;
    expect(Math.abs(vec3Dot(slope, vec3Normalize([-1, 0, 1])))).toBeCloseTo(1, 12);
  });
});
