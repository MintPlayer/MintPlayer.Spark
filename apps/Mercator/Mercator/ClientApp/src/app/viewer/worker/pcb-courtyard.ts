// The courtyard around the pads (docs/mercator_pcb_followups_PRD.md D18, #896): a footprint's courtyard encloses every one of its
// pads. DRC's own courtyard pass compares two parts' courtyards, so this one is the footprint's alone. Pure, for the spec.

/** A pad as the check reads it: its centre, size and, for a polygon pad, its corners (x, y pairs; empty for a round one). */
export interface CourtyardPad {
  readonly id: number;
  readonly number: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly round: boolean;
  readonly polygon: readonly number[];
}

/** A courtyard's closed polygon, x, y pairs. */
export interface CourtyardShape {
  readonly id: number;
  readonly points: readonly number[];
}

/** What the check found: `padOutsideCourtyard` names the pad's number; `courtyardMissing` has no argument. */
export interface CourtyardFinding {
  readonly code: 'padOutsideCourtyard' | 'courtyardMissing';
  readonly x: number;
  readonly y: number;
  readonly args: readonly string[];
  /** The pad's id, for `padOutsideCourtyard`. */
  readonly pad: number | null;
}

/** Whether (x, y) lies inside the polygon (or on its edge, within a hair). */
export function insidePolygon(points: readonly number[], x: number, y: number): boolean {
  let inside = false;
  const n = points.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi, xj, yj] = [points[2 * i], points[2 * i + 1], points[2 * j], points[2 * j + 1]];
    if (distanceToSegment(x, y, xi, yi, xj, yj) < 1e-6) return true;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The points of a pad that must lie in the courtyard: its corners, or a round pad's four extremes. */
function padPoints(pad: CourtyardPad): [number, number][] {
  if (!pad.round && pad.polygon.length >= 6) {
    const corners: [number, number][] = [];
    for (let i = 0; i + 1 < pad.polygon.length; i += 2) corners.push([pad.polygon[i], pad.polygon[i + 1]]);
    return corners;
  }
  const [rx, ry] = pad.round ? [pad.w / 2, pad.w / 2] : [pad.w / 2, pad.h / 2];
  return [
    [pad.x - rx, pad.y],
    [pad.x + rx, pad.y],
    [pad.x, pad.y - ry],
    [pad.x, pad.y + ry],
  ];
}

/**
 * The pads a footprint's courtyards do not enclose. A pad is enclosed when all its points lie in one courtyard (either side's: a
 * footprint on both sides has one each). A footprint with pads and no courtyard has the one finding `courtyardMissing`, at its first pad.
 */
export function courtyardAroundPads(pads: readonly CourtyardPad[], courtyards: readonly CourtyardShape[]): CourtyardFinding[] {
  if (pads.length === 0) return [];
  const yards = courtyards.filter((yard) => yard.points.length >= 6);
  if (yards.length === 0) return [{ code: 'courtyardMissing', x: pads[0].x, y: pads[0].y, args: [], pad: null }];
  const findings: CourtyardFinding[] = [];
  for (const pad of pads) {
    const points = padPoints(pad);
    const enclosed = yards.some((yard) => points.every(([x, y]) => insidePolygon(yard.points, x, y)));
    if (!enclosed) findings.push({ code: 'padOutsideCourtyard', x: pad.x, y: pad.y, args: [pad.number], pad: pad.id });
  }
  return findings;
}
