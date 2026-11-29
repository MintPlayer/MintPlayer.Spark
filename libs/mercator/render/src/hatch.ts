import earcut from 'earcut';
import { bulgeToArc, ccwSweep, type PolylineVertex } from '@mintplayer/mercator-core';

/**
 * A hatch's loops as one polygon for earcut: the first loop is the boundary and the others are islands (holes).
 * Bulges become chords no further than `tolerance` from the arc. Coordinates are relative to `origin`, so they fit a
 * Float32 later without losing the millimetres (D10).
 */
export function flattenLoops(loops: readonly (readonly PolylineVertex[])[], origin: readonly [number, number], tolerance: number): { coords: number[]; holes: number[] } {
  const coords: number[] = [];
  const holes: number[] = [];
  loops.forEach((loop, l) => {
    if (l > 0) holes.push(coords.length / 2);
    for (let i = 0; i < loop.length; i++) {
      const v = loop[i];
      const w = loop[(i + 1) % loop.length];
      coords.push(v[0] - origin[0], v[1] - origin[1]);
      const arc = bulgeToArc([v[0], v[1]], [w[0], w[1]], v[2]);
      if (!arc) continue;
      const sweep = ccwSweep(arc.start, arc.end);
      // The chord of an angle step d deviates r(1 - cos(d/2)) from the arc.
      const step = 2 * Math.acos(Math.max(-1, 1 - tolerance / arc.radius));
      const n = Math.min(256, Math.max(2, Math.ceil(sweep / step)));
      for (let k = 1; k < n; k++) {
        const t = k / n;
        const angle = arc.ccw ? arc.start + sweep * t : arc.end - sweep * t;
        coords.push(arc.center[0] + arc.radius * Math.cos(angle) - origin[0], arc.center[1] + arc.radius * Math.sin(angle) - origin[1]);
      }
    }
  });
  return { coords, holes };
}

/** Triangulates a hatch: the flattened coordinates and the triangle indices into them. */
export function triangulateHatch(loops: readonly (readonly PolylineVertex[])[], origin: readonly [number, number], tolerance = 0.005): { coords: number[]; triangles: number[] } {
  const { coords, holes } = flattenLoops(loops, origin, tolerance);
  return { coords, triangles: earcut(coords, holes.length ? holes : undefined, 2) };
}
