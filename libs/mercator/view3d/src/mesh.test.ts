import { describe, expect, it } from 'vitest';
import { mat4Multiply, mat4RotateZ, mat4Scale, mat4Translate } from './math';
import {
  box,
  computeNormals,
  extrudePolygon,
  flatPolygon,
  mergeMeshes,
  meshBounds,
  strokeOutline,
  transformMesh,
  tube,
} from './mesh';
import { isClosed, meshVolume, normalsMatchWinding, triangleCount } from './test-util';

const square = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];

describe('extrudePolygon', () => {
  it('extrudes a square with a square hole into a closed solid of the right volume', () => {
    const m = extrudePolygon([square(0, 0, 10, 10), square(3, 3, 7, 7)], 0, 2);
    // (100 - 16) * 2
    expect(meshVolume(m)).toBeCloseTo(168, 4);
    expect(isClosed(m)).toBe(true);
    expect(normalsMatchWinding(m)).toBe(true);
    // Caps: 8 vertices round an annulus triangulate into 8 triangles each; walls: 8 edges, 2 triangles each.
    expect(triangleCount(m)).toBe(8 + 8 + 16);
  });

  it('points the outer walls outwards and the hole walls into the hole', () => {
    const m = extrudePolygon([square(0, 0, 10, 10), square(3, 3, 7, 7)], 0, 2);
    for (let i = 0; i < m.positions.length; i += 3) {
      const [x, y, z] = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
      const [nx, ny, nz] = [m.normals[i], m.normals[i + 1], m.normals[i + 2]];
      if (nz !== 0) continue;
      const onOuter = x === 0 || x === 10 || y === 0 || y === 10;
      // Outward from the solid: away from the centre for the outer wall, towards it for the hole's.
      const away = (x - 5) * nx + (y - 5) * ny;
      expect(onOuter ? away > 0 : away < 0).toBe(true);
      expect(z === 0 || z === 2).toBe(true);
    }
  });

  it('does not mind the winding of its rings', () => {
    const cw = [0, 0, 0, 10, 10, 10, 10, 0];
    const a = extrudePolygon([square(0, 0, 10, 10)], 0, 1);
    const b = extrudePolygon([cw], 0, 1);
    expect(meshVolume(b)).toBeCloseTo(meshVolume(a), 6);
    // A hole wound the wrong way too, and a ring that repeats its first point.
    const c = extrudePolygon([[...cw, 0, 0], [3, 3, 7, 3, 7, 7, 3, 7]], 0, 1);
    expect(meshVolume(c)).toBeCloseTo(84, 6);
    expect(isClosed(c)).toBe(true);
  });

  it('gives an empty mesh for an unusable outer ring', () => {
    expect(extrudePolygon([], 0, 1).indices.length).toBe(0);
    expect(extrudePolygon([[0, 0, 1, 1]], 0, 1).indices.length).toBe(0);
    expect(extrudePolygon([[0, 0, 1, 1, 2, 2]], 0, 1).indices.length).toBe(0);
  });
});

describe('flatPolygon', () => {
  it('faces up when asked, with counter-clockwise triangles', () => {
    const m = flatPolygon([square(0, 0, 4, 4)], 1.5, true);
    expect(triangleCount(m)).toBe(2);
    expect(normalsMatchWinding(m)).toBe(true);
    for (let i = 0; i < m.normals.length; i += 3) expect(m.normals[i + 2]).toBe(1);
    for (let i = 2; i < m.positions.length; i += 3) expect(m.positions[i]).toBe(1.5);
  });

  it('faces down with the winding turned to match', () => {
    const m = flatPolygon([square(0, 0, 4, 4)], 0, false);
    expect(normalsMatchWinding(m)).toBe(true);
    for (let i = 0; i < m.normals.length; i += 3) expect(m.normals[i + 2]).toBe(-1);
  });
});

describe('tube', () => {
  it('makes a solid cylinder when the inner radius is 0', () => {
    const m = tube(5, 5, 2, 0, 0, 3, 64);
    expect(isClosed(m)).toBe(true);
    expect(normalsMatchWinding(m)).toBe(true);
    // The area of a 64-gon in a circle of radius 2 times the height.
    const area = 0.5 * 64 * 4 * Math.sin((2 * Math.PI) / 64);
    expect(meshVolume(m)).toBeCloseTo(area * 3, 4);
  });

  it('makes a barrel with an inner wall facing the axis', () => {
    const m = tube(0, 0, 3, 2, 0, 1, 48);
    expect(isClosed(m)).toBe(true);
    expect(normalsMatchWinding(m)).toBe(true);
    const ring = (r: number): number => 0.5 * 48 * r * r * Math.sin((2 * Math.PI) / 48);
    expect(meshVolume(m)).toBeCloseTo(ring(3) - ring(2), 4);
    // Some wall vertices have normals pointing at the axis.
    let inward = 0;
    for (let i = 0; i < m.positions.length; i += 3) {
      if (m.normals[i + 2] !== 0) continue;
      if (m.positions[i] * m.normals[i] + m.positions[i + 1] * m.normals[i + 1] < 0) inward++;
    }
    expect(inward).toBe(96);
  });

  it('treats an inner radius that is not smaller than the outer as solid', () => {
    expect(isClosed(tube(0, 0, 1, 5, 0, 1))).toBe(true);
  });
});

describe('strokeOutline', () => {
  it('makes a counter-clockwise ring that spans the length plus the round ends', () => {
    const ring = strokeOutline(0, 0, 10, 0, 2, 16);
    let area = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const n = ring.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1];
      minX = Math.min(minX, ring[i * 2]);
      maxX = Math.max(maxX, ring[i * 2]);
      minY = Math.min(minY, ring[i * 2 + 1]);
      maxY = Math.max(maxY, ring[i * 2 + 1]);
    }
    expect(area).toBeGreaterThan(0);
    expect(minX).toBeCloseTo(-1, 6);
    expect(maxX).toBeCloseTo(11, 6);
    expect(minY).toBeCloseTo(-1, 6);
    expect(maxY).toBeCloseTo(1, 6);
    // 20 + pi, roughly.
    expect(area / 2).toBeCloseTo(20 + Math.PI, 1);
  });

  it('turns a zero-length stroke into a dot', () => {
    const ring = strokeOutline(3, 4, 3, 4, 2, 8);
    for (let i = 0; i < ring.length; i += 2) expect(Math.hypot(ring[i] - 3, ring[i + 1] - 4)).toBeCloseTo(1, 9);
  });

  it('extrudes into a closed solid', () => {
    expect(isClosed(extrudePolygon([strokeOutline(0, 0, 5, 5, 1)], 0, 0.1))).toBe(true);
  });
});

describe('box, merge, transform, bounds', () => {
  it('builds a closed box of the right volume with outward normals', () => {
    const b = box([0, 0, 0], [2, 3, 4]);
    expect(triangleCount(b)).toBe(12);
    expect(meshVolume(b)).toBeCloseTo(24, 9);
    expect(isClosed(b)).toBe(true);
    expect(normalsMatchWinding(b)).toBe(true);
  });

  it('merges meshes, offsetting indices and filling missing colours with white', () => {
    const a = { ...box([0, 0, 0], [1, 1, 1]), colors: new Float32Array(24 * 4).fill(0.5) };
    const b = box([5, 0, 0], [6, 1, 1]);
    const m = mergeMeshes([a, b]);
    expect(m.positions.length).toBe(48 * 3);
    expect(triangleCount(m)).toBe(24);
    expect(meshVolume(m)).toBeCloseTo(2, 9);
    expect(m.colors![0]).toBe(0.5);
    expect(m.colors![24 * 4]).toBe(1);
    expect(Math.max(...m.indices)).toBe(47);
    expect(mergeMeshes([box([0, 0, 0], [1, 1, 1])]).colors).toBeUndefined();
  });

  it('transforms positions, and normals by the inverse transpose', () => {
    const b = box([0, 0, 0], [1, 1, 1]);
    const t = transformMesh(b, mat4Multiply(mat4Translate(10, 0, 0), mat4Scale(2, 1, 1)));
    expect(meshBounds(t)).toEqual({ min: [10, 0, 0], max: [12, 1, 1] });
    expect(meshVolume(t)).toBeCloseTo(2, 6);
    expect(normalsMatchWinding(t)).toBe(true);
    // A turned and stretched floor still faces up.
    const tilted = transformMesh(flatPolygon([square(0, 0, 1, 1)], 0, true), mat4Multiply(mat4Scale(1, 1, 5), mat4RotateZ(0.3)));
    for (let i = 0; i < tilted.normals.length; i += 3) expect(tilted.normals[i + 2]).toBeCloseTo(1, 6);
  });

  it('keeps normals outward under a mirroring matrix by flipping the winding', () => {
    const b = box([1, 1, 1], [2, 3, 4]);
    const mirrored = transformMesh(b, mat4Scale(-1, 1, 1));
    expect(normalsMatchWinding(mirrored)).toBe(true);
    expect(meshVolume(mirrored)).toBeCloseTo(6, 6);
    expect(isClosed(mirrored)).toBe(true);
  });

  it('gives bounds, and null for no vertices', () => {
    expect(meshBounds(box([-1, -2, -3], [4, 5, 6]))).toEqual({ min: [-1, -2, -3], max: [4, 5, 6] });
    expect(meshBounds(mergeMeshes([]))).toBeNull();
  });

  it('computes smooth normals from the triangles', () => {
    const p = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(Array.from(computeNormals(p, [0, 1, 2]))).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  });
});
