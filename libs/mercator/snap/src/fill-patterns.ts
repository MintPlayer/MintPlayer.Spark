import { HatchPatternLine, XY } from '@mintplayer/mercator-cad';

// The built-in fill patterns (styles PRD D36, D46) as print-size line families: lengths are millimetres on paper, so a
// pattern keeps its look at any drawing scale. A plane is written at the drawing's scale `1:n` (a length is `mm * n /
// 1000` drawing units), which is how other programs see it the size it prints.

/**
 * One family of parallel lines, as a hatch's pattern line (DXF 53, 45, 46, 49) before scaling and turning: the lines run
 * at `angle` from +x, `spacing` apart across, each next line shifted `shift` along. `dashes` are the DXF's: a positive
 * length draws, a negative one is a gap, 0 a dot; none is a continuous line.
 */
export interface PatternFamily {
  readonly angle: number;
  readonly spacing: number;
  readonly shift?: number;
  /** How far across the first line lies from the origin: what keeps a double line's two families apart. */
  readonly origin?: number;
  readonly dashes?: readonly number[];
}

export interface FillPattern {
  /** The hatch's pattern name, which the properties panel's Pattern field lists (translated by `app.pattern<Name>`). */
  readonly name: string;
  readonly families: readonly PatternFamily[];
}

const QUARTER = Math.PI / 4;

/**
 * Pythagoras' set, drawn by us (D36), and the starter ones (D46). Pythagoras' help names but does not show the *bies*
 * variants (`polygon_page.htm`): here a bies is a diagonal band, a double bies two bands, and "open" the dashed ones.
 */
export const BUILT_IN_PATTERNS: readonly FillPattern[] = [
  { name: 'HORIZONTAL', families: [{ angle: 0, spacing: 2 }] },
  { name: 'DIAGONAL', families: [{ angle: QUARTER, spacing: 2 }] },
  { name: 'DIAGONAL_BACK', families: [{ angle: -QUARTER, spacing: 2 }] },
  { name: 'CROSS', families: [{ angle: 0, spacing: 2 }, { angle: Math.PI / 2, spacing: 2 }] },
  { name: 'DIAGONAL_CROSS', families: [{ angle: QUARTER, spacing: 2 }, { angle: -QUARTER, spacing: 2 }] },
  { name: 'BIES', families: [{ angle: QUARTER, spacing: 4 }] },
  { name: 'BIES_DOUBLE', families: [{ angle: QUARTER, spacing: 4 }, { angle: QUARTER, spacing: 4, origin: 1 }] },
  { name: 'BIES_OPEN', families: [{ angle: QUARTER, spacing: 4, dashes: [3, -1.5] }] },
  { name: 'BIES_DOUBLE_OPEN', families: [{ angle: QUARTER, spacing: 4, dashes: [3, -1.5] }, { angle: QUARTER, spacing: 4, origin: 1, dashes: [3, -1.5] }] },
  // A brick wall: courses, and joints in every second course.
  { name: 'BRICK', families: [{ angle: 0, spacing: 3 }, { angle: Math.PI / 2, spacing: 3, shift: 3, dashes: [3, -3] }] },
  { name: 'GRASS', families: [{ angle: Math.PI / 3, spacing: 4, shift: 2, dashes: [1.2, -3] }, { angle: Math.PI / 2, spacing: 4, shift: 3, dashes: [1.5, -3.5] }, { angle: (2 * Math.PI) / 3, spacing: 4, shift: 1, dashes: [1.2, -3] }] },
  { name: 'WATER', families: [{ angle: 0, spacing: 2.5, shift: 2, dashes: [4, -2] }] },
  { name: 'CONCRETE', families: [{ angle: 0, spacing: 2.5, shift: 1.3, dashes: [0, -2.6] }, { angle: QUARTER, spacing: 3.5, shift: 2.1, dashes: [0, -3.8] }] },
];

/** What a plane is filled with (D34): Solid, a Pattern, Shading (D36), or nothing. */
export type PlaneFillKind = 'solid' | 'pattern' | 'shading' | 'none';

/** Shading's percentages (D36): its transparency is 100 less. */
export const SHADING_LEVELS = [12, 25, 50, 75, 100] as const;
export type ShadingLevel = (typeof SHADING_LEVELS)[number];

/**
 * The current fill style of the command context, which a new plane takes (D33, D34). `color`, `background` and
 * `transparency` are null where the plane keeps ByLayer, no background and what the shading gives.
 */
export interface PlaneFill {
  readonly kind: PlaneFillKind;
  readonly pattern: string;
  readonly shading: ShadingLevel;
  /** A multiplier of the pattern's print size. */
  readonly patternScale: number;
  /** Radians, counter-clockwise from +x. */
  readonly patternAngle: number;
  readonly color: number | null;
  readonly background: number | null;
  readonly transparency: number | null;
}

export const DEFAULT_PLANE_FILL: PlaneFill = {
  kind: 'pattern',
  pattern: 'DIAGONAL',
  shading: 50,
  patternScale: 1,
  patternAngle: 0,
  color: null,
  background: null,
  transparency: null,
};

/**
 * A pattern's lines for a plane: written at the drawing's scale `1:printScale`, times `scale`, and turned by `angle`
 * (a hatch stores its lines already scaled and turned, DXF 41 and 52); null for a name that is not built in.
 */
export function patternLines(name: string, printScale: number, scale: number, angle: number): HatchPatternLine[] | null {
  const pattern = BUILT_IN_PATTERNS.find((p) => p.name === name);
  if (pattern === undefined) return null;
  const unit = (printScale * scale) / 1000;
  return pattern.families.map((family) => {
    const line = new HatchPatternLine();
    const turn = family.angle + angle;
    const along = (family.shift ?? 0) * unit;
    const across = family.spacing * unit;
    line.angle = turn;
    const origin = (family.origin ?? 0) * unit;
    line.basePoint = new XY(-origin * Math.sin(turn), origin * Math.cos(turn));
    // The offset is a vector of the world, from one line to the next: along the lines, and across them.
    line.offset = new XY(along * Math.cos(turn) - across * Math.sin(turn), along * Math.sin(turn) + across * Math.cos(turn));
    line.dashLengths = (family.dashes ?? []).map((d) => d * unit);
    return line;
  });
}
