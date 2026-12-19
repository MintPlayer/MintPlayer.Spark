import type { FabHouse, FabPad, FabPart } from './fab-board';

// The turn a fab's pick-and-place file adds to a footprint's own (docs/mercator_pcb_quality_PRD.md §4.7 Q-D34). Every fab has its own drawing of a
// package, with pin 1 at a place of its own; the machine turns that drawing. So the turn is the angle from the fab's pin 1 to the footprint's:
//
// - Eurocircuits follows IEC 61188-7 ("Lower/Bottom left for Pin1 and 90° rotation is CCW", their page on pin 1 and zero-point rotation, read
//   2026-12-19): the lower left of a package with pins round it, the left of a two-pole part and of a connector.
// - JLCPCB places LCSC's footprints. Measured in its placement viewer, twenty-three packages on both sides (2026-12-19): the lower left (SOIC, TSSOP,
//   DIP, SOT-23-5, SOT-23-6, SOT-363, LQFP, crystals, and a header of two rows), the lower right where one pin faces all others (SOT-23, SOT-89,
//   SOT-223, TO-263-5), but the upper left for two leads and a big tab (TO-252), and the left for two-pole parts, headers and TO-220. Their drawings
//   are made per part: one QFN-32 had pin 1 at the upper left, and a JST connector at the right. So the form shows the turns, and they can be changed.
// - PCBWay's people place the parts by the silkscreen, and AISLER reads the board itself: they have no turn of their own.

/** A pad as the board has it. */
type BoardPad = Pick<FabPad, 'number' | 'x' | 'y' | 'w' | 'h' | 'rotation' | 'polygon'>;

/** A pad where its footprint draws it, the part neither turned nor on the bottom: its middle, and the box round its copper. */
export interface DrawnPad {
  readonly number: string;
  readonly x: number;
  readonly y: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
}

type Placed = Pick<FabPart, 'x' | 'y' | 'rotation' | 'side'>;

const turned = (x: number, y: number, degrees: number): [number, number] => {
  const a = (degrees * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

/** The corners of a pad's copper, x and y apart. */
function cornersOf(pad: BoardPad): [number, number][] {
  if (pad.polygon.length >= 6) return Array.from({ length: pad.polygon.length >> 1 }, (_, i) => [pad.polygon[2 * i], pad.polygon[2 * i + 1]]);
  return [-1, 1].flatMap((sx) =>
    [-1, 1].map((sy): [number, number] => {
      const [dx, dy] = turned((sx * pad.w) / 2, (sy * pad.h) / 2, pad.rotation);
      return [pad.x + dx, pad.y + dy];
    }),
  );
}

/** The pads of a placed part as its footprint draws them. */
export function drawnPads(part: Placed, pads: readonly BoardPad[]): DrawnPad[] {
  const drawn = (px: number, py: number): [number, number] => {
    const [x, y] = turned(px - part.x, py - part.y, -part.rotation);
    return [part.side === 1 ? -x : x, y];
  };
  return pads.map((pad) => {
    const [x, y] = drawn(pad.x, pad.y);
    const corners = cornersOf(pad).map(([cx, cy]) => drawn(cx, cy));
    const [xs, ys] = [corners.map(([cx]) => cx), corners.map(([, cy]) => cy)];
    return { number: pad.number, x, y, left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
  });
}

interface Span {
  readonly middle: number;
  /** Half its length. */
  readonly half: number;
}

const spanOf = (from: readonly number[], to: readonly number[] = from): Span => {
  const [a, b] = [Math.min(...from), Math.max(...to)];
  return { middle: (a + b) / 2, half: (b - a) / 2 };
};

/** The pads' middles along each axis, and the copper itself. */
function spansOf(pads: readonly DrawnPad[]): { x: Span; y: Span; copperX: Span; copperY: Span } {
  return {
    x: spanOf(pads.map(({ x }) => x)),
    y: spanOf(pads.map(({ y }) => y)),
    copperX: spanOf(
      pads.map(({ left }) => left),
      pads.map(({ right }) => right),
    ),
    copperY: spanOf(
      pads.map(({ bottom }) => bottom),
      pads.map(({ top }) => top),
    ),
  };
}

/** Pads whose middles are this near one line, for their spread along it, are in a row. */
const IN_A_ROW = 0.05;

/**
 * The middle of a part's pads on the board, which is where a fab's machine holds it; its footprint's origin when it has no pads. It is the middle of
 * the pads' middles, as LCSC's own footprints have it, and that of the copper across a row: the tab of KiCad's SOT-89 is part of its middle lead.
 */
export function partMiddle(part: Placed, pads: readonly BoardPad[]): [x: number, y: number] {
  if (pads.length === 0) return [part.x, part.y];
  const { x, y, copperX, copperY } = spansOf(drawnPads(part, pads));
  const along = Math.max(x.half, y.half) * IN_A_ROW;
  const [mx, my] = [x.half <= along ? copperX.middle : x.middle, y.half <= along ? copperY.middle : y.middle];
  const [dx, dy] = turned(part.side === 1 ? -mx : mx, my, part.rotation);
  return [part.x + dx, part.y + dy];
}

type Facing = 'none' | 'lead' | 'tab';

interface PinOne {
  /** Its place round the middle: 0 at the right, 90 above; at 45 and so on in a corner. */
  readonly degrees: number;
  /** All pins are on one line. */
  readonly row: boolean;
  /** What faces all the other pins: one lead, or, opposite two leads, the big tab a power package sits on. */
  readonly facing: Facing;
}

/** Both sides of a tab a power package sits on are at least this, in millimetres: TO-252 has 6, and the wide leads of SOT-223 and SOT-89 have 2. */
const TAB = 4;

const angle = (degrees: number): number => ((degrees % 360) + 360) % 360;

const corner = (dx: number, dy: number): number => (dx < 0 ? (dy < 0 ? 225 : 135) : dy < 0 ? 315 : 45);

const areaOf = ({ left, right, bottom, top }: DrawnPad): number => (right - left) * (top - bottom);

/** A header of two rows counts across them: 1 and 2 side by side at one end, and 3 beside 1, a quarter turn clockwise. */
function countsAcross(pins: readonly DrawnPad[]): boolean {
  const [one, two, three] = ['1', '2', '3'].map((name) => pins.find(({ number }) => number === name));
  if (one === undefined || two === undefined || three === undefined) return false;
  const [ax, ay, bx, by] = [two.x - one.x, two.y - one.y, three.x - one.x, three.y - one.y];
  const size = Math.hypot(ax, ay) * Math.hypot(bx, by);
  return ax * by - ay * bx < -0.99 * size;
}

/**
 * Where pin 1 of a footprint is; null when that tells no turn: no pin 1, pin 1 in the middle of a side, or pins that count neither round the part nor
 * across its two rows.
 */
function pinOneOf(pads: readonly DrawnPad[]): PinOne | null {
  const pins = pads.filter(({ number }) => /^\d+$/.test(number));
  const one = pins.find(({ number }) => number === '1');
  if (one === undefined || new Set(pins.map(({ number }) => number)).size < 2) return null;
  const { x, y, copperX, copperY } = spansOf(pins);
  const [dx, dy] = [one.x - x.middle, one.y - y.middle];
  if (y.half <= x.half * IN_A_ROW) {
    if (Math.abs(dx) < x.half * 0.9) return null;
    const off = y.middle - copperY.middle;
    // The copper reaches to one side of the row only: there is the tab, as a part of one of the leads.
    return Math.abs(off) > copperY.half * 0.2 ? { degrees: corner(dx, off), row: false, facing: 'lead' } : { degrees: dx < 0 ? 180 : 0, row: true, facing: 'none' };
  }
  if (x.half <= y.half * IN_A_ROW) {
    if (Math.abs(dy) < y.half * 0.9) return null;
    const off = x.middle - copperX.middle;
    return Math.abs(off) > copperX.half * 0.2 ? { degrees: corner(off, dy), row: false, facing: 'lead' } : { degrees: dy < 0 ? 270 : 90, row: true, facing: 'none' };
  }
  if (Math.abs(dx) < x.half * 0.1 || Math.abs(dy) < y.half * 0.1) return null;
  // The pin that has a side to itself: every pin is at one of two sides, and one of those has a single pin.
  const alone = [pins.map((pin) => (pin.x - x.middle) / x.half), pins.map((pin) => (pin.y - y.middle) / y.half)].flatMap((along) => {
    const sides = [along.flatMap((at, i) => (at < -0.9 ? [i] : [])), along.flatMap((at, i) => (at > 0.9 ? [i] : []))];
    return sides[0].length + sides[1].length === pins.length ? sides.filter((side) => side.length === 1).flat() : [];
  });
  // The others count round the part counter-clockwise; a power tab counts as pin 2 or as the last one.
  const round = new Map(pins.filter((_, i) => !alone.includes(i)).map((pin) => [Number(pin.number), (Math.atan2(pin.y - y.middle, pin.x - x.middle) * 180) / Math.PI] as const));
  const angles = [...round].sort(([a], [b]) => a - b).slice(0, 3).map(([, at]) => at);
  const counts = angles.length >= 2 && angles.slice(1).every((at, i) => angle(at - angles[i]) > 0 && angle(at - angles[i]) <= 180);
  if (!counts && !countsAcross(pins)) return null;
  // The middle pin of a TO-92 or a potentiometer stands across from the others too, on a pad like theirs: of those nothing is known.
  if (alone.some((i) => pins[i].number === '2' && areaOf(pins[i]) < 1.5 * areaOf(one))) return null;
  const tab = round.size === 2 && alone.some((i) => Math.min(pins[i].right - pins[i].left, pins[i].top - pins[i].bottom) >= TAB);
  return { degrees: corner(dx, dy), row: false, facing: alone.length === 0 ? 'none' : tab ? 'tab' : 'lead' };
}

/** Where JLCPCB's own drawing has pin 1. */
const JLCPCB: Record<Facing, number> = { none: 225, lead: 315, tab: 135 };

/** Where the fab's own drawing has that pin 1; null when the fab has no drawing of its own. */
function fabPinOne(fab: FabHouse, { row, facing }: PinOne): number | null {
  if (fab === 'eurocircuits') return row ? 180 : 225;
  if (fab === 'jlcpcb') return row ? 180 : JLCPCB[facing];
  return null;
}

/**
 * The degrees a fab's pick-and-place file adds to this footprint's turn, counter-clockwise in [0, 360); null when that is not known. Which end of a
 * diode, a LED, an electrolytic capacitor or a connector is pin 1 differs per part: of those this says how they lie, not which way round.
 */
export function fabTurn(fab: FabHouse, pads: readonly DrawnPad[]): number | null {
  const one = pinOneOf(pads);
  if (one === null) return null;
  const theirs = fabPinOne(fab, one);
  return theirs === null ? null : angle(one.degrees - theirs);
}
