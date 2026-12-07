import { XY } from './generated/math/points';
import { HatchPattern, HatchPatternLine } from './generated/entities/hatch';

// AutoCAD's hatch pattern file, `.pat` (docs/mercator_styles_symbols_PRD.md D3, D24, F11, M14), read and written as a
// structure, and a tile turned into the line families a DWG or DXF HATCH holds (S2 (c)).
//
//   *NAME,description
//   angle, x, y, dx, dy[, dash, gap, …]
//
// One line per family: lines at `angle` (degrees) through (x, y), each next line shifted by (dx, dy) in the family's own frame
// (dx along the lines, dy across them), drawn with the dashes (a positive number draws, a negative one skips, 0 is a dot).
// The same numbers are a HATCH's pattern definition lines (DXF groups 53, 43/44, 45/46 and 49), so a family maps to one.

/** One line family of a pattern. */
export interface PatFamily {
  readonly angle: number;
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
  readonly dashes: readonly number[];
}

/** A pattern of a file. */
export interface PatPattern {
  readonly name: string;
  readonly description: string;
  readonly families: readonly PatFamily[];
}

/**
 * Why a pattern could not be read, by the line it was found on (a header's, where the pattern as a whole is at fault).
 * `noHeader`: a family before any `*NAME`; `tooFewNumbers`: fewer than the five a family needs; `badNumber`: a value that is
 * none; `noFamilies`: a header with no family.
 */
export type PatErrorCode = 'noHeader' | 'tooFewNumbers' | 'badNumber' | 'noFamilies';

export interface PatError {
  readonly line: number;
  readonly code: PatErrorCode;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * The patterns of a `.pat` file's text, and the errors of the ones it could not read, which are left out. A line that starts
 * with `;` is a comment, and a comment may end a family's line.
 */
export function parsePat(text: string): { patterns: PatPattern[]; errors: PatError[] } {
  const patterns: PatPattern[] = [];
  const errors: PatError[] = [];
  let header: { name: string; description: string; line: number; families: PatFamily[]; broken: boolean } | null = null;
  const close = (): void => {
    if (header === null) return;
    if (!header.broken && header.families.length === 0) errors.push({ line: header.line, code: 'noFamilies' });
    else if (!header.broken) patterns.push({ name: header.name, description: header.description, families: header.families });
    header = null;
  };
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith(';')) return;
    if (trimmed.startsWith('*')) {
      close();
      const comma = trimmed.indexOf(',');
      header = {
        name: (comma < 0 ? trimmed.slice(1) : trimmed.slice(1, comma)).trim(),
        description: comma < 0 ? '' : trimmed.slice(comma + 1).trim(),
        line,
        families: [],
        broken: false,
      };
      return;
    }
    if (header === null) {
      errors.push({ line, code: 'noHeader' });
      return;
    }
    if (header.broken) return;
    const semicolon = trimmed.indexOf(';');
    const parts = (semicolon < 0 ? trimmed : trimmed.slice(0, semicolon)).split(',').map((part) => part.trim());
    if (parts.length < 5) {
      errors.push({ line, code: 'tooFewNumbers' });
      header.broken = true;
      return;
    }
    if (!parts.every((part) => NUMBER.test(part))) {
      errors.push({ line, code: 'badNumber' });
      header.broken = true;
      return;
    }
    const [angle, x, y, dx, dy, ...dashes] = parts.map(Number);
    header.families.push({ angle, x, y, dx, dy, dashes });
  });
  close();
  return { patterns, errors };
}

/** The text of a `.pat` file for these patterns. */
export function writePat(patterns: readonly PatPattern[]): string {
  let out = '';
  for (const pattern of patterns) {
    out += `*${pattern.name},${pattern.description}\n`;
    for (const family of pattern.families) out += `${[family.angle, family.x, family.y, family.dx, family.dy, ...family.dashes].join(',')}\n`;
  }
  return out;
}

/** The pattern as a HATCH's: each family is a pattern definition line, its angle in radians. */
export function hatchPatternOf(pattern: PatPattern): HatchPattern {
  const hatch = new HatchPattern(pattern.name);
  hatch.description = pattern.description;
  for (const family of pattern.families) {
    const line = new HatchPatternLine();
    line.angle = (family.angle * Math.PI) / 180;
    line.basePoint = new XY(family.x, family.y);
    line.offset = new XY(family.dx, family.dy);
    line.dashLengths.push(...family.dashes);
    hatch.lines.push(line);
  }
  return hatch;
}

type P2 = readonly [number, number];

/** A straight line of a tile. */
export interface TileSegment {
  readonly from: P2;
  readonly to: P2;
}

const TOLERANCE = 1e-9;
/** The tile copies a line's direction is searched through: the lattice vectors (i·width, j·height) with |i|, |j| up to this. */
const LATTICE_REACH = 8;

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/**
 * The line families of a tile: a rectangle `width` × `height` repeated in X and Y, holding straight lines. Each line is the
 * family of every copy of itself: the lines along its direction (the lattice vector of the tile's copies that is parallel to
 * it gives the period), and their spacing (the tile's area over that period), dashed with the line and the gap to its next copy.
 * A line whose direction no short lattice vector follows cannot be a family, and is counted in `skipped`; a line of no length
 * is dropped. An arc is first cut into chords (`arcSegments`).
 */
export function tileFamilies(width: number, height: number, segments: readonly TileSegment[]): { families: PatFamily[]; skipped: number } {
  const families: PatFamily[] = [];
  let skipped = 0;
  for (const { from, to } of segments) {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (!(length > TOLERANCE)) continue;
    const ux = (to[0] - from[0]) / length;
    const uy = (to[1] - from[1]) / length;
    // The shortest lattice vector that runs along the line, as copies of the tile follow each other along it.
    let period = 0;
    for (let i = 0; i <= LATTICE_REACH; i++) {
      for (let j = -LATTICE_REACH; j <= LATTICE_REACH; j++) {
        if ((i === 0 && j <= 0) || gcd(i, j) !== 1) continue;
        const tx = i * width;
        const ty = j * height;
        const size = Math.hypot(tx, ty);
        if (Math.abs(tx * uy - ty * ux) > TOLERANCE * size || tx * ux + ty * uy <= 0) continue;
        if (period === 0 || size < period) period = size;
      }
    }
    if (period === 0) {
      skipped++;
      continue;
    }
    // The next line across: the lattice vector whose component across the line is the spacing, and its shift along the line.
    const spacing = (width * height) / period;
    let shift = 0;
    let found = false;
    for (let a = -2 * LATTICE_REACH; a <= 2 * LATTICE_REACH && !found; a++) {
      for (let b = -2 * LATTICE_REACH; b <= 2 * LATTICE_REACH; b++) {
        const across = -a * width * uy + b * height * ux;
        if (Math.abs(across - spacing) > TOLERANCE * Math.max(spacing, 1)) continue;
        const along = a * width * ux + b * height * uy;
        const reduced = ((along % period) + period) % period;
        if (!found || reduced < shift) shift = reduced;
        found = true;
      }
    }
    if (!found) {
      skipped++;
      continue;
    }
    const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
    families.push({
      angle: Math.abs(angle) < TOLERANCE ? 0 : angle,
      x: from[0],
      y: from[1],
      dx: shift,
      dy: spacing,
      dashes: length >= period - TOLERANCE * period ? [] : [length, -(period - length)],
    });
  }
  return { families, skipped };
}

/**
 * An arc as chords, for a pattern that holds lines only: from `start` counter-clockwise to `end` (radians; the same angle is
 * a whole circle), each chord's sagitta at most `tolerance` from the arc.
 */
export function arcSegments(center: P2, radius: number, start: number, end: number, tolerance: number): TileSegment[] {
  const turn = Math.PI * 2;
  let sweep = (((end - start) % turn) + turn) % turn;
  if (sweep === 0) sweep = turn;
  const step = tolerance >= radius ? Math.PI : 2 * Math.acos(1 - tolerance / radius);
  const count = Math.max(1, Math.ceil(sweep / step));
  const at = (k: number): P2 => [center[0] + radius * Math.cos(start + (sweep * k) / count), center[1] + radius * Math.sin(start + (sweep * k) / count)];
  const chords: TileSegment[] = [];
  let previous = at(0);
  for (let k = 1; k <= count; k++) {
    const next = at(k);
    chords.push({ from: previous, to: next });
    previous = next;
  }
  return chords;
}
