import { booleanOpWithPolyTree, ClipType, difference, EndType, FillRule, inflatePaths, intersect, JoinType, makePath, PolyTree64, union, type Path64, type Paths64, type PolyPath64 } from 'clipper2-ts';
import { panelGap, type PanelAsk, type PanelPlace } from './panel-pack';
import { SCALE } from './pours';

// Several boards made as one (docs/mercator_multi_board_PRD.md D34, §8.6): what the fab mills, scores, drills and prints so that they come apart, and what is wrong with
// where they lie. Coordinates in mm, the panel's lower left corner at (0, 0).
//
// The numbers are those of the fabs' own pages (read 2026-12-20): JLCPCB's "PCB Panelization" (updated 2026-11-10) and "Different Design in your PCB Files" (2026-11-16), and
// PCBWay's "Instructions and methods for panel PCB" and "V Scoring".

/** A board as a panel takes it. */
export interface PanelBoard {
  readonly id: number;
  /** Its edge first, then its cut-outs, each a closed polygon as it is drawn; empty when it has no edge yet. */
  readonly outlines: readonly (readonly number[])[];
  /** Whether there is copper within `reach` of a point of the board as it is drawn: no hole comes there. */
  readonly copperNear?: (x: number, y: number, reach: number) => boolean;
  /** How close its copper may come to its edge. */
  readonly copperToEdge?: number;
  readonly thickness?: number;
}

export interface Panel extends PanelAsk {
  readonly places: readonly PanelPlace[];
}

/** What is wrong with a panel, and the boards it is about. */
export type PanelTrouble =
  /** A board has no edge. */
  | 'edge'
  | 'overlap'
  /** A board reaches past the panel, or over its strip. */
  | 'outside'
  /** Two boards are closer than the room that was asked. */
  | 'close'
  /** V-cuts: a board that is no rectangle; a board that a cut for another one runs through; cuts too close to each other; copper too close to a cut; a thin board; a small panel. */
  | 'shape'
  | 'through'
  | 'narrow'
  | 'copper'
  | 'thin'
  | 'small'
  /** Tabs: no tab holds the board to the others. */
  | 'loose';

export interface PanelProblem {
  readonly trouble: PanelTrouble;
  readonly boards: readonly number[];
}

/** With one of these no files are made: the boards would be spoilt. */
const STOPS: ReadonlySet<PanelTrouble> = new Set(['edge', 'overlap', 'outside', 'shape', 'through', 'loose']);
export const stopsPanel = ({ trouble }: Pick<PanelProblem, 'trouble'>): boolean => STOPS.has(trouble);

/** What parts the boards. */
export interface PanelCuts {
  /** The edge of what the fab makes, then what it mills out of it. */
  readonly outlines: readonly (readonly number[])[];
  /** V-cuts, from one side of the panel to the other, as x0, y0, x1, y1. */
  readonly vcuts: readonly (readonly [number, number, number, number])[];
  /** Printed lines to saw along, as x, y pairs. */
  readonly lines: readonly (readonly number[])[];
  /** The holes in the tabs. */
  readonly holes: readonly { readonly x: number; readonly y: number; readonly drill: number }[];
  readonly problems: readonly PanelProblem[];
}

/** JLCPCB makes no V-cuts in a smaller panel, and wants this much between two; PCBWay wants this much without copper beside one, and no thinner board. */
export const VCUT_PANEL = 70;
export const VCUT_APART = 2;
export const VCUT_COPPER = 0.4;
export const VCUT_THICKNESS = 0.6;
/** The room between boards that PCBWay mills at least. */
export const TAB_GAP = 1.6;

/** A tab, its holes, and how far apart tabs stand along a side. PCBWay: holes of 0.55 to 0.6 mm, at least 0.35 mm between two, five or six for a tab. */
const TAB = 5;
const HOLE = 0.6;
const HOLE_PITCH = 1;
const TAB_EVERY = 50;
/** Copper stays this far from a hole. */
const HOLE_COPPER = 0.2;
/** The printed line lies just outside the board. */
const PRINT = 0.1;
/** A board's edge is looked at every so many mm, and a tab stands where it is straight to within this; a round board gets its tabs where it is the least round. */
const STEP = 0.25;
const STRAIGHT = 0.3;
const ROUND = 2;
/** Two places this close are one, in mm; and an area that is nothing, in mm². */
const SAME = 0.01;
const NOTHING = 0.02;
/** A rectangle with a little off its corners is one still: a V-cut makes them square. */
const RECTANGLE = 0.99;
const ARC = 0.01 * SCALE;

type Point = readonly [number, number];

/** How a board lies on the panel: a quarter turn and a shift. */
export interface PanelMotion {
  readonly cos: number;
  readonly sin: number;
  readonly x: number;
  readonly y: number;
}

const COS = [1, 0, -1, 0];
const SIN = [0, 1, 0, -1];

export const moved = ({ cos, sin, x, y }: PanelMotion, px: number, py: number): [number, number] => [px * cos - py * sin + x, px * sin + py * cos + y];

/** x, y pairs as they lie on the panel. */
export function movedPoints(motion: PanelMotion, points: readonly number[]): number[] {
  const out: number[] = [];
  for (let at = 0; at + 1 < points.length; at += 2) out.push(...moved(motion, points[at], points[at + 1]));
  return out;
}

interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}
const boxOf = (points: readonly number[]): Box => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let at = 0; at + 1 < points.length; at += 2) {
    x0 = Math.min(x0, points[at]);
    x1 = Math.max(x1, points[at]);
    y0 = Math.min(y0, points[at + 1]);
    y1 = Math.max(y1, points[at + 1]);
  }
  return { x0, y0, x1, y1 };
};

/** A board's motion: the lower left corner of its edge's box, turned, comes at the place. */
export function panelMotion(edge: readonly number[], { x, y, turns }: PanelPlace): PanelMotion {
  const quarter = ((turns % 4) + 4) % 4;
  const turned = { cos: COS[quarter], sin: SIN[quarter], x: 0, y: 0 };
  const { x0, y0 } = boxOf(movedPoints(turned, edge));
  return { ...turned, x: x - x0, y: y - y0 };
}

/** The size of a board as it is drawn; null without an edge. */
export function boardSize({ outlines }: Pick<PanelBoard, 'outlines'>): { readonly width: number; readonly height: number } | null {
  if (outlines.length === 0 || outlines[0].length < 6) return null;
  const { x0, y0, x1, y1 } = boxOf(outlines[0]);
  return { width: x1 - x0, height: y1 - y0 };
}

// ---- Polygons

const signedArea = (path: Path64): number => {
  let sum = 0;
  for (let at = 0; at < path.length; at++) {
    const next = path[(at + 1) % path.length];
    sum += path[at].x * next.y - next.x * path[at].y;
  }
  return sum / 2;
};
const ring = (points: readonly number[]): Path64 => {
  const path = makePath(points.map((value) => Math.round(value * SCALE)));
  return signedArea(path) < 0 ? (path.slice().reverse() as Path64) : path;
};
const flat = (path: Path64): number[] => path.flatMap(({ x, y }) => [x / SCALE, y / SCALE]);
const rectangle = ({ x0, y0, x1, y1 }: Box): number[] => [x0, y0, x1, y0, x1, y1, x0, y1];
const grown = (path: Path64, by: number): Paths64 => inflatePaths([path], by * SCALE, JoinType.Round, EndType.Polygon, 2, ARC);
const areaOf = (paths: Paths64): number => Math.abs(paths.reduce((sum, path) => sum + signedArea(path), 0)) / SCALE ** 2;
const united = (paths: Paths64): Paths64 => (paths.length === 0 ? [] : union(paths, [], FillRule.NonZero));
const without = (from: Paths64, what: Paths64): Paths64 => (from.length === 0 || what.length === 0 ? from : difference(from, what, FillRule.NonZero));
const overlap = (a: Paths64, b: Paths64): number => areaOf(intersect(a, b, FillRule.NonZero));

/** A board where it lies. */
interface Placed {
  readonly id: number;
  readonly board: PanelBoard;
  readonly motion: PanelMotion;
  readonly edge: readonly number[];
  readonly path: Path64;
  readonly cutouts: readonly (readonly number[])[];
  readonly box: Box;
}

const apart = (a: Box, b: Box, room: number): boolean => a.x1 + room < b.x0 || b.x1 + room < a.x0 || a.y1 + room < b.y0 || b.y1 + room < a.y0;

/** The boards with an edge, where they lie. */
function placedOf(boards: readonly PanelBoard[], places: readonly PanelPlace[]): Placed[] {
  const byId = new Map(boards.map((board) => [board.id, board]));
  return places.flatMap((place) => {
    const board = byId.get(place.board);
    if (board === undefined || boardSize(board) === null) return [];
    const motion = panelMotion(board.outlines[0], place);
    const [edge, ...cutouts] = board.outlines.map((outline) => movedPoints(motion, outline));
    return [{ id: board.id, board, motion, edge, path: ring(edge), cutouts, box: boxOf(edge) }];
  });
}

/** What parts the boards of a panel, and what is wrong with how they lie. A board it does not know is left out. */
export function panelCuts(boards: readonly PanelBoard[], panel: Panel): PanelCuts {
  const placed = placedOf(boards, panel.places);
  const problems: PanelProblem[] = [];
  const say = (trouble: PanelTrouble, ...ids: number[]): void => {
    const about = [...new Set(ids)];
    if (!problems.some((one) => one.trouble === trouble && one.boards.length === about.length && one.boards.every((id) => about.includes(id)))) problems.push({ trouble, boards: about });
  };
  for (const board of boards) if (boardSize(board) === null && panel.places.some((place) => place.board === board.id)) say('edge', board.id);

  const gap = panelGap(panel);
  const inner = { x0: panel.rail, y0: panel.rail, x1: panel.width - panel.rail, y1: panel.height - panel.rail };
  placed.forEach((one, at) => {
    const { box } = one;
    if (box.x0 < inner.x0 - SAME || box.y0 < inner.y0 - SAME || box.x1 > inner.x1 + SAME || box.y1 > inner.y1 + SAME) say('outside', one.id);
    for (const other of placed.slice(at + 1)) {
      if (apart(box, other.box, gap)) continue;
      if (overlap([one.path], [other.path]) > NOTHING) say('overlap', one.id, other.id);
      else if (gap > 2 * SAME && overlap(grown(one.path, gap - 2 * SAME), [other.path]) > NOTHING) say('close', one.id, other.id);
    }
  });

  const whole = rectangle({ x0: 0, y0: 0, x1: panel.width, y1: panel.height });
  const cutouts = placed.flatMap((one) => one.cutouts);
  if (panel.parting === 'lines') return { outlines: [whole, ...cutouts], vcuts: [], lines: placed.flatMap((one) => printed(one, panel)), holes: [], problems };
  if (panel.parting === 'vcuts') return { outlines: [whole, ...cutouts], vcuts: scored(placed, panel, say), lines: [], holes: [], problems };
  const { outlines, holes, loose } = milled(placed, panel, ring(whole));
  for (const id of loose) say('loose', id);
  return { outlines, vcuts: [], lines: [], holes, problems };
}

// ---- A line to saw along

/** The line round a board, just outside it. Along the panel's own edge there is nothing to saw. */
function printed({ path }: Placed, { width, height }: Panel): number[][] {
  const out: number[][] = [];
  const inside = (value: number, most: number): number => Math.min(Math.max(value, 0), most);
  for (const around of inflatePaths([path], PRINT * SCALE, JoinType.Miter, EndType.Polygon, 2)) {
    const points = flat(around);
    let run: number[] = [];
    const count = points.length / 2;
    for (let at = 0; at < count; at++) {
      const next = (at + 1) % count;
      const [x0, y0, x1, y1] = [points[2 * at], points[2 * at + 1], points[2 * next], points[2 * next + 1]];
      if ((x0 < 0 && x1 < 0) || (y0 < 0 && y1 < 0) || (x0 > width && x1 > width) || (y0 > height && y1 > height)) {
        if (run.length > 0) out.push(run);
        run = [];
        continue;
      }
      if (run.length === 0) run.push(inside(x0, width), inside(y0, height));
      run.push(inside(x1, width), inside(y1, height));
    }
    if (run.length > 0) out.push(run);
  }
  return out;
}

// ---- V-cuts

/** A V-cut along every side that isn't the panel's own edge. */
function scored(placed: readonly Placed[], panel: Panel, say: (trouble: PanelTrouble, ...ids: number[]) => void): [number, number, number, number][] {
  const { width, height } = panel;
  if (Math.min(width, height) < VCUT_PANEL) say('small');
  for (const { id, board, path, box } of placed) {
    if (areaOf([path]) < RECTANGLE * (box.x1 - box.x0) * (box.y1 - box.y0)) say('shape', id);
    if ((board.copperToEdge ?? Infinity) < VCUT_COPPER - 1e-9) say('copper', id);
    if ((board.thickness ?? Infinity) < VCUT_THICKNESS - 1e-9) say('thin', id);
  }
  const along = (lows: (box: Box) => readonly [number, number], most: number): number[] => {
    const at: { readonly value: number; readonly id: number }[] = [];
    const sides = placed.flatMap(({ id, box }) => lows(box).map((value) => ({ value, id }))).sort((a, b) => a.value - b.value);
    for (const { value, id } of [...(panel.rail > 0 ? [{ value: panel.rail, id: 0 }, { value: most - panel.rail, id: 0 }] : []), ...sides]) {
      if (value > SAME && value < most - SAME && !at.some((one) => Math.abs(one.value - value) < SAME)) at.push({ value, id });
    }
    at.sort((a, b) => a.value - b.value);
    at.forEach((one, place) => {
      const others = placed.filter(({ box }) => lows(box)[0] + SAME < one.value && one.value < lows(box)[1] - SAME).map(({ id }) => id);
      for (const other of others) say('through', other, ...(one.id === 0 ? [] : [one.id]));
      if (place > 0 && one.value - at[place - 1].value < VCUT_APART - SAME) say('narrow', ...[one.id, at[place - 1].id].filter((id) => id !== 0));
    });
    return at.map(({ value }) => value);
  };
  return [
    ...along(({ x0, x1 }) => [x0, x1], width).map((x): [number, number, number, number] => [x, 0, x, height]),
    ...along(({ y0, y1 }) => [y0, y1], height).map((y): [number, number, number, number] => [0, y, width, y]),
  ];
}

// ---- Tabs

/** Where a line across the panel meets some rings: across at y = `at`, or up at x = `at`. */
function crossings(rings: readonly (readonly number[])[], up: boolean, at: number): number[] {
  const found: number[] = [];
  const [along, across] = up ? [1, 0] : [0, 1];
  for (const points of rings) {
    const count = points.length / 2;
    for (let one = 0; one < count; one++) {
      const next = (one + 1) % count;
      const [a, b] = [points[2 * one + across], points[2 * next + across]];
      if (a > at === b > at) continue;
      const [from, to] = [points[2 * one + along], points[2 * next + along]];
      found.push(from + ((at - a) / (b - a)) * (to - from));
    }
  }
  return found;
}

/** What is beside a board on one side, at one place along it. */
interface Beside {
  readonly at: number;
  /** Its own edge there, and what is across the slot, counted away from the board. */
  readonly from: number;
  readonly to: number;
  /** The board across, by its place in the list; WASTE for what is left of the panel. */
  readonly what: number;
}
const WASTE = -1;

interface Tab {
  readonly ring: number[];
  readonly holes: readonly Point[];
  readonly what: number;
}

/** What is across the slot along one side of a board, every step. */
function beside(placed: readonly Placed[], mine: number, waste: readonly (readonly number[])[], gap: number, up: boolean, sign: 1 | -1): Beside[] {
  const one = placed[mine];
  const reach = 3 * gap;
  const near = placed.flatMap((other, at) => (at === mine || apart(one.box, other.box, reach) ? [] : [{ at, edge: [other.edge] }]));
  const [low, high] = up ? [one.box.x0, one.box.x1] : [one.box.y0, one.box.y1];
  const out: Beside[] = [];
  for (let at = low + STEP / 2; at < high; at += STEP) {
    const own = crossings([one.edge], up, at).map((value) => value * sign);
    if (own.length === 0) continue;
    const from = Math.max(...own);
    let [to, what] = [Infinity, WASTE];
    const look = (rings: readonly (readonly number[])[], is: number): void => {
      for (const value of crossings(rings, up, at)) {
        const far = value * sign;
        if (far > from + SAME && far < to) [to, what] = [far, is];
      }
    };
    for (const other of near) look(other.edge, other.at);
    look(waste, WASTE);
    if (to - from <= reach) out.push({ at, from, to, what });
  }
  return out;
}

const spread = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);

/** The tabs along one side of a board: one for every 50 mm of what is straight and has the same thing across, where no copper is in the way of its holes. */
function tabsAlong(placed: readonly Placed[], mine: number, side: readonly Beside[], up: boolean, sign: 1 | -1, straight: number): Tab[] {
  const half = Math.round(TAB / 2 / STEP);
  const windowAt = (at: number): readonly Beside[] | null => {
    const run = side.slice(at - half, at + half + 1);
    if (at < half || run.length < 2 * half + 1 || run.some(({ what }) => what !== side[at].what) || run[run.length - 1].at - run[0].at > (2 * half + 0.5) * STEP) return null;
    return spread(run.map(({ from }) => from)) <= straight && spread(run.map(({ to }) => to)) <= 2 * straight ? run : null;
  };
  const onPanel = (along: number, across: number): Point => (up ? [across, along * sign] : [along * sign, across]);
  const holesAt = (run: readonly Beside[], far: boolean): Point[] =>
    Array.from({ length: Math.round(TAB / HOLE_PITCH) + 1 }, (_, hole) => {
      const step = run[Math.min(run.length - 1, Math.round((hole * HOLE_PITCH) / STEP))];
      return onPanel(far ? step.to : step.from, step.at);
    });
  const blocked = (at: number, points: readonly Point[]): boolean => {
    const { board, motion } = placed[at];
    if (board.copperNear === undefined) return false;
    return points.some(([x, y]) => {
      const [dx, dy] = [x - motion.x, y - motion.y];
      return board.copperNear!(dx * motion.cos + dy * motion.sin, dy * motion.cos - dx * motion.sin, HOLE / 2 + HOLE_COPPER);
    });
  };

  const tabs: Tab[] = [];
  for (let first = 0; first < side.length; first++) {
    if (windowAt(first) === null) continue;
    let last = first;
    while (last + 1 < side.length && side[last + 1].what === side[first].what && windowAt(last + 1) !== null) last++;
    const count = Math.max(1, Math.ceil(((last - first) * STEP + TAB) / TAB_EVERY));
    for (let tab = 0; tab < count; tab++) {
      const [low, high] = [first + ((last - first) * tab) / count, first + ((last - first) * (tab + 1)) / count];
      const middle = Math.round((low + high) / 2);
      const places = Array.from({ length: Math.floor(high) - Math.ceil(low) + 1 }, (_, at) => Math.ceil(low) + at).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
      for (const at of places) {
        const run = windowAt(at)!;
        const { what } = side[at];
        const own = holesAt(run, false);
        const theirs = what === WASTE ? [] : holesAt(run, true);
        if (blocked(mine, own) || (what !== WASTE && blocked(what, theirs))) continue;
        const [near, far] = [Math.min(...run.map(({ from }) => from)) - SAME * 5, Math.max(...run.map(({ to }) => to)) + SAME * 5];
        const [from, to] = [side[at].at - TAB / 2, side[at].at + TAB / 2];
        tabs.push({ what, holes: [...own, ...theirs], ring: [...onPanel(near, from), ...onPanel(far, from), ...onPanel(far, to), ...onPanel(near, to)] });
        break;
      }
    }
    first = last;
  }
  return tabs;
}

/** The fab mills round each board and leaves tabs. What is left of the panel and holds no board falls out, unless a tab holds it. */
function milled(placed: readonly Placed[], panel: Panel, whole: Path64): { outlines: number[][]; holes: { x: number; y: number; drill: number }[]; loose: number[] } {
  const gap = panelGap(panel);
  const round = united(placed.flatMap(({ path }) => grown(path, gap)));
  const waste = without([whole], round).map(flat);
  const held = new Set<number>();
  const tabs: Tab[] = [];
  const along = (mine: number, straight: number, all: boolean): void => {
    for (const up of [false, true]) {
      for (const sign of [1, -1] as const) {
        // Between two boards the first one puts the tabs.
        for (const tab of tabsAlong(placed, mine, beside(placed, mine, waste, gap, up, sign).filter(({ what }) => all || what === WASTE || what > mine), up, sign, straight)) {
          tabs.push(tab);
          held.add(mine).add(tab.what);
        }
      }
    }
  };
  placed.forEach((_, at) => along(at, STRAIGHT, false));
  // A round board has nowhere that is straight.
  placed.forEach((_, at) => {
    if (!held.has(at)) along(at, ROUND, true);
  });

  const solid = united([...placed.map(({ path }) => path), ...tabs.map((tab) => ring(tab.ring))]);
  const gone = united([...without(round, solid), ...placed.flatMap(({ cutouts }) => cutouts.map(ring))]);
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Difference, [whole], gone, tree, FillRule.NonZero);
  const pieces: { readonly outer: Path64; readonly holes: Path64[] }[] = [];
  const walk = (node: PolyPath64): void => {
    for (let at = 0; at < node.count; at++) {
      const outer = node.child(at);
      const holes: Path64[] = [];
      for (let hole = 0; hole < outer.count; hole++) {
        holes.push(outer.child(hole).polygon as Path64);
        walk(outer.child(hole));
      }
      pieces.push({ outer: outer.polygon as Path64, holes });
    }
  };
  walk(tree);
  const of = placed.map(({ path }) => pieces.findIndex(({ outer }) => overlap([outer], [path]) > areaOf([path]) / 2));
  const kept = pieces.map((piece, at) => ({ piece, boards: of.filter((one) => one === at).length })).filter(({ boards }) => boards > 0).sort((a, b) => b.boards - a.boards);
  const main = kept.length === 0 ? -1 : pieces.indexOf(kept[0].piece);
  const rings = [...kept.map(({ piece }) => piece.outer), ...kept.flatMap(({ piece }) => piece.holes)].filter((path) => areaOf([path]) > NOTHING);
  return {
    outlines: rings.map(flat),
    holes: tabs.flatMap((tab) => tab.holes.map(([x, y]) => ({ x, y, drill: HOLE }))),
    loose: placed.filter((_, at) => of[at] !== main).map(({ id }) => id),
  };
}
