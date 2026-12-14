import earcut from 'earcut';
import type { Vec2 } from './draw';
import { MODE_CODES, type DisplayMode } from './linetypes';

/**
 * A hatch vertex's fourth byte (the hatch shader reads it): bits 0-1 the display mode of a print-size fill (0 world size,
 * else `MODE_CODES`; the spacing buffer then holds millimetres), bits 2-7 an explicit opacity of 1/63 steps, 0 for the
 * default (a solid is a light wash, a pattern is opaque).
 */
export function fillByte(display: DisplayMode | undefined, alpha: number | undefined): number {
  const mode = display === undefined ? 0 : MODE_CODES[display];
  const opacity = alpha === undefined ? 0 : Math.min(63, Math.max(1, Math.round(alpha * 63)));
  return mode | (opacity << 2);
}

/** The two halves of {@link fillByte}. */
export function decodeFill(byte: number): { mode: number; alpha: number } {
  return { mode: byte & 3, alpha: byte >> 2 };
}

/** A pattern line family in world units: the direction, a point on its first line, the step to the next, its dashes. */
export interface HatchFamily {
  angle: number;
  base: Vec2;
  /** The step from one line to the next: across it, and along it (the dash shift per line). */
  offset: Vec2;
  /** Positive draws, negative is a gap, 0 a dot. None: whole lines. */
  dashes: readonly number[];
}

/**
 * Clips a family of lines to a fill (even-odd across `loops`, so holes stay empty) and cuts them into their dashes, as
 * segments. A dash pattern is not in the shader (a hatch's dashes are in the entity, not the linetype table), so a family
 * with dashes is made here, as the dashed lines it is. Null when the family would need more than `maxSegments`, or its
 * lines never advance: the caller then draws the lines plain.
 * `dot`: the length given to a dot.
 */
export function dashedFamily(loops: readonly (readonly number[])[], family: HatchFamily, dot: number, maxSegments: number): { a: Vec2; b: Vec2 }[] | null {
  const dir: Vec2 = [Math.cos(family.angle), Math.sin(family.angle)];
  const normal: Vec2 = [-dir[1], dir[0]];
  const across = normal[0] * family.offset[0] + normal[1] * family.offset[1];
  if (!(Math.abs(across) > 1e-12)) return null;
  let low = Infinity;
  let high = -Infinity;
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i += 2) {
      const c = normal[0] * loop[i] + normal[1] * loop[i + 1];
      low = Math.min(low, c);
      high = Math.max(high, c);
    }
  }
  const baseC = normal[0] * family.base[0] + normal[1] * family.base[1];
  const first = Math.ceil((across > 0 ? low - baseC : high - baseC) / across);
  const last = Math.floor((across > 0 ? high - baseC : low - baseC) / across);
  if (last - first + 1 > maxSegments) return null;
  const period = family.dashes.reduce((total, d) => total + Math.abs(d), 0);
  const out: { a: Vec2; b: Vec2 }[] = [];
  const emit = (c: number, from: number, to: number): boolean => {
    out.push({ a: [dir[0] * from + normal[0] * c, dir[1] * from + normal[1] * c], b: [dir[0] * to + normal[0] * c, dir[1] * to + normal[1] * c] });
    return out.length <= maxSegments;
  };
  for (let k = first; k <= last; k++) {
    const c = baseC + k * across;
    const crossings: number[] = [];
    for (const loop of loops) {
      const n = loop.length;
      for (let i = 0; i < n; i += 2) {
        const [px, py, qx, qy] = [loop[i], loop[i + 1], loop[(i + 2) % n], loop[(i + 3) % n]];
        const cp = normal[0] * px + normal[1] * py - c;
        const cq = normal[0] * qx + normal[1] * qy - c;
        if (cp >= 0 === cq >= 0) continue;
        const u = cp / (cp - cq);
        crossings.push(dir[0] * (px + u * (qx - px)) + dir[1] * (py + u * (qy - py)));
      }
    }
    crossings.sort((a, b) => a - b);
    // The pattern starts at this line's own origin, the base point stepped k times.
    const origin = dir[0] * (family.base[0] + k * family.offset[0]) + dir[1] * (family.base[1] + k * family.offset[1]);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const [from, to] = [crossings[i], crossings[i + 1]];
      if (!(to > from)) continue;
      if (period <= 0) {
        if (!emit(c, from, to)) return null;
        continue;
      }
      let cursor = origin + Math.floor((from - origin) / period) * period;
      while (cursor < to) {
        for (const d of family.dashes) {
          const length = d === 0 ? dot : Math.abs(d);
          if (d >= 0) {
            const a = Math.max(cursor, from);
            const b = Math.min(cursor + length, to);
            if (b > a && !emit(c, a, b)) return null;
          }
          // A gap advances by its length, a dot by none: its piece is only drawn.
          cursor += d === 0 ? 0 : length;
          if (cursor >= to) break;
        }
      }
    }
  }
  return out;
}

/**
 * The real lines of a pattern family with whole lines (annotation PRD D13): the lines at `angle`, `spacing` apart, in the
 * phase the shader draws them in (a line through the origin), cut by `loops` (even-odd, holes empty) into segments, for a
 * sink that cannot draw a pattern (a PDF, an SVG). The same clipping as {@link dashedFamily}, which a family with dashes
 * goes through itself. Null when it would need more than `maxSegments` lines or the spacing is not positive.
 */
export function hatchLines(loops: readonly (readonly number[])[], pattern: { angle: number; spacing: number }, maxSegments: number): { a: Vec2; b: Vec2 }[] | null {
  if (!(pattern.spacing > 0)) return null;
  const family: HatchFamily = {
    angle: pattern.angle,
    base: [0, 0],
    offset: [-Math.sin(pattern.angle) * pattern.spacing, Math.cos(pattern.angle) * pattern.spacing],
    dashes: [],
  };
  return dashedFamily(loops, family, 0, maxSegments);
}

/**
 * Triangulates a fill: `loops` are flat x, y pairs in world coordinates, the first the boundary and the others holes.
 * The coordinates come back relative to `origin`, so they fit a Float32 without losing the millimetres (D10).
 */
export function triangulateFill(loops: readonly (readonly number[])[], origin: readonly [number, number]): { coords: number[]; triangles: number[] } {
  const coords: number[] = [];
  const holes: number[] = [];
  loops.forEach((loop, l) => {
    if (l > 0) holes.push(coords.length / 2);
    for (let i = 0; i < loop.length; i += 2) coords.push(loop[i] - origin[0], loop[i + 1] - origin[1]);
  });
  return { coords, triangles: earcut(coords, holes.length ? holes : undefined, 2) };
}
