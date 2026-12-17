// The generated 3D bodies of the footprint wizard's package families (docs/mercator_pcb_followups_PRD.md D12, #877): a chip with its end
// terminals, SOD, SOT, SOIC and QFP with gull-wing leads, a QFN with its terminals, a DIP, a pin header with its pins and a
// through-hole LED with its dome. No file, nothing to download: the footprint stores the family and the dimensions (`PcbBody3D`), and
// BOARD3D builds the body from them and from the footprint's own pads.
//
// Everything is in the footprint's coordinates (mm, y up) and in heights above the surface the part sits on, before the placement and
// the side are applied: a solid is a ring of x, y pairs with the heights it spans.

/** What a footprint stores of its package (`PcbBody3D`). */
export interface BodyShape {
  /** chip, sod, sot, soic, qfp, qfn, dip, header or led. */
  readonly family: string;
  /** The body's size along x and along y, and where its centre is along y. */
  readonly sizeX: number;
  readonly sizeY: number;
  readonly centerY: number;
  /** A chip's terminal length, a QFN's terminal depth. */
  readonly leadLength: number;
  /** A header's pin: the side of its square. */
  readonly leadWidth: number;
}

/** A pad's centre and extents along x and y, in the footprint's coordinates. */
export interface LocalPad {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly drilled: boolean;
}

export type SolidRole = 'body' | 'lead' | 'dome';

/** A prism: `ring` (x, y pairs) from `z0` to `z1` above the surface. */
export interface Solid {
  readonly ring: readonly number[];
  readonly z0: number;
  readonly z1: number;
  readonly role: SolidRole;
}

/** The families that have a generated body. */
export const BODY_FAMILIES: readonly string[] = ['chip', 'sod', 'sot', 'soic', 'qfp', 'qfn', 'dip', 'header', 'led'];

/** A gull-wing lead's metal thickness, and how far it reaches past the body before it turns down. */
const LEAD_THICKNESS = 0.15;
const LEAD_SHOULDER = 0.3;
/** A header's pin above its plastic, and a pin's default side. */
const PIN_ABOVE = 6.0;
const PIN_SIDE = 0.64;
/** The body of a DIP, SOT, SOIC and QFP stands this far off the board. */
const STANDOFF = 0.1;
const DOME_SLICES = 4;
const ROUND = 24;

const rect = (x0: number, x1: number, y0: number, y1: number): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];

function circle(cx: number, cy: number, r: number): number[] {
  const ring: number[] = [];
  for (let i = 0; i < ROUND; i++) ring.push(cx + r * Math.cos((2 * Math.PI * i) / ROUND), cy + r * Math.sin((2 * Math.PI * i) / ROUND));
  return ring;
}

/** A lead of a pad outside the body: shoulder, riser and foot, outward along the side the pad is on. Null for a pad under the body. */
function gullLead(shape: BodyShape, height: number, pad: LocalPad): Solid[] | null {
  const hx = shape.sizeX / 2;
  const hy = shape.sizeY / 2;
  const dx = Math.abs(pad.x) - hx;
  const dy = Math.abs(pad.y - shape.centerY) - hy;
  if (dx <= 0 && dy <= 0) return null;
  const alongX = dx >= dy;
  const sign = (alongX ? pad.x : pad.y - shape.centerY) < 0 ? -1 : 1;
  const edge = alongX ? hx : hy;
  const outer = (alongX ? Math.abs(pad.x) + pad.w / 2 : Math.abs(pad.y - shape.centerY) + pad.h / 2);
  const cross = alongX ? pad.h : pad.w;
  const centre = alongX ? pad.y : pad.x;
  const half = (cross * 0.7) / 2;
  const t = LEAD_THICKNESS;
  const shoulderZ = Math.max(0.2, height * 0.4 - t / 2);
  // a: outward from the body's centre; mapped to x or y.
  const part = (a0: number, a1: number, z0: number, z1: number): Solid => {
    const [lo, hi] = [Math.min(sign * a0, sign * a1), Math.max(sign * a0, sign * a1)];
    const ring = alongX ? rect(lo, hi, centre - half, centre + half) : rect(centre - half, centre + half, shape.centerY + lo, shape.centerY + hi);
    return { ring, z0, z1, role: 'lead' };
  };
  const knee = edge + LEAD_SHOULDER;
  return [part(edge - 0.05, knee, shoulderZ, shoulderZ + t), part(knee - t, knee, 0, shoulderZ + t), part(knee - t, Math.max(knee + 0.3, outer - 0.1), 0, t)];
}

/** A QFN's terminal: flush with the body's edge, `depth` long, at the bottom. */
function flatLead(shape: BodyShape, pad: LocalPad): Solid | null {
  const hx = shape.sizeX / 2;
  const hy = shape.sizeY / 2;
  const dx = Math.abs(pad.x) - hx;
  const dy = Math.abs(pad.y - shape.centerY) - hy;
  // The exposed pad and the pads inside the body's outline have no terminal on a side.
  if (Math.abs(pad.x) < hx - (shape.leadLength || 0.4) * 2 && Math.abs(pad.y - shape.centerY) < hy - (shape.leadLength || 0.4) * 2) return null;
  const depth = shape.leadLength > 0 ? shape.leadLength : 0.4;
  const alongX = dx >= dy;
  const sign = (alongX ? pad.x : pad.y - shape.centerY) < 0 ? -1 : 1;
  const cross = alongX ? pad.h : pad.w;
  const half = (cross * 0.8) / 2;
  const edge = alongX ? hx : hy;
  const [lo, hi] = [Math.min(sign * (edge - depth), sign * (edge + 0.05)), Math.max(sign * (edge - depth), sign * (edge + 0.05))];
  const centre = alongX ? pad.y : pad.x;
  const ring = alongX ? rect(lo, hi, centre - half, centre + half) : rect(centre - half, centre + half, shape.centerY + lo, shape.centerY + hi);
  return { ring, z0: 0, z1: 0.2, role: 'lead' };
}

/**
 * The solids of a footprint's generated body, from its stored family and sizes, its height and its pads. An unknown family has none
 * (the caller draws the plain box).
 */
export function bodySolids(shape: BodyShape, height: number, pads: readonly LocalPad[]): Solid[] {
  const hx = shape.sizeX / 2;
  const hy = shape.sizeY / 2;
  const cy = shape.centerY;
  const out: Solid[] = [];
  switch (shape.family) {
    case 'chip': {
      // The ceramic between two terminals that wrap the ends.
      const t = Math.min(shape.leadLength > 0 ? shape.leadLength : shape.sizeX * 0.25, shape.sizeX * 0.4);
      out.push({ ring: rect(-hx + t, hx - t, cy - hy * 0.92, cy + hy * 0.92), z0: 0, z1: height * 0.92, role: 'body' });
      out.push({ ring: rect(-hx, -hx + t, cy - hy, cy + hy), z0: 0, z1: height, role: 'lead' });
      out.push({ ring: rect(hx - t, hx, cy - hy, cy + hy), z0: 0, z1: height, role: 'lead' });
      break;
    }
    case 'sod':
    case 'sot':
    case 'soic':
    case 'qfp': {
      out.push({ ring: rect(-hx, hx, cy - hy, cy + hy), z0: STANDOFF, z1: height, role: 'body' });
      for (const pad of pads) if (!pad.drilled) out.push(...(gullLead(shape, height, pad) ?? []));
      break;
    }
    case 'qfn': {
      out.push({ ring: rect(-hx, hx, cy - hy, cy + hy), z0: 0, z1: height, role: 'body' });
      for (const pad of pads) {
        const lead = pad.drilled ? null : flatLead(shape, pad);
        if (lead !== null) out.push(lead);
      }
      break;
    }
    case 'dip': {
      out.push({ ring: rect(-hx, hx, cy - hy, cy + hy), z0: 0.3, z1: height, role: 'body' });
      break;
    }
    case 'header': {
      out.push({ ring: rect(-hx, hx, cy - hy, cy + hy), z0: 0, z1: height, role: 'body' });
      const half = (shape.leadWidth > 0 ? shape.leadWidth : PIN_SIDE) / 2;
      for (const pad of pads) if (pad.drilled) out.push({ ring: rect(pad.x - half, pad.x + half, pad.y - half, pad.y + half), z0: height, z1: height + PIN_ABOVE, role: 'lead' });
      break;
    }
    case 'led': {
      // A flange, the barrel, and a dome of stacked slices: its legs are the pads' tubes.
      const r = Math.min(hx, hy);
      const flange = Math.min(1, height * 0.12);
      const barrelTop = Math.max(flange, height - r);
      out.push({ ring: circle(0, cy, r + 0.2), z0: 0, z1: flange, role: 'body' });
      out.push({ ring: circle(0, cy, r), z0: flange, z1: barrelTop, role: 'dome' });
      for (let i = 0; i < DOME_SLICES; i++) {
        const a0 = ((i / DOME_SLICES) * Math.PI) / 2;
        const a1 = (((i + 1) / DOME_SLICES) * Math.PI) / 2;
        out.push({ ring: circle(0, cy, r * Math.cos(a0)), z0: barrelTop + (height - barrelTop) * Math.sin(a0), z1: barrelTop + (height - barrelTop) * Math.sin(a1), role: 'dome' });
      }
      break;
    }
  }
  return out;
}
