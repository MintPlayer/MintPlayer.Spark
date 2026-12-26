import type { Vec2 } from '@mintplayer/mercator-core';
import { isOnGrid, PIN_GRID } from './pcb-commands';

// What an edit moves on a schematic sheet lands on the grid (docs/mercator_pcb_followups_PRD.md D32): WIRE draws on the grid, so a part
// that MOVE, a grip or a paste left between two of its points could never be wired. The worker asks this for every edit that moves or
// copies; `M_202612251400_SchematicPartsOnGrid` does the same to the drawings stored before it.

/** How close two points must come to be one, in mm: the netlist's own tolerance. */
const JOINS = 1e-6;

const near = (a: number, b: number): boolean => Math.abs(a - b) <= JOINS;
const same = (a: Vec2, b: Vec2): boolean => near(a[0], b[0]) && near(a[1], b[1]);

/**
 * The grid's nearest value; one that is on the grid stays exactly as it is. Halfway goes down, also when the sum before it left a rounding
 * error: the pins of a part are the same distance from the grid, and must all go the same way.
 */
const toGrid = (value: number): number => (isOnGrid(value, PIN_GRID) ? value : Math.round(value / PIN_GRID - 1e-5) * PIN_GRID + 0);
const onSheetGrid = ([x, y]: Vec2): boolean => isOnGrid(x, PIN_GRID) && isOnGrid(y, PIN_GRID);

/** An item that an edit moved or made: where it joins the wires. */
export interface SheetItem {
  /**
   * `line` is a wire or a bus, whose ends (its two points) each go to the grid; `whole` is a part, a symbol or a label, which moves in one
   * piece.
   */
  readonly kind: 'line' | 'whole';
  /** Its connection points; without any, a whole item goes by its anchor. */
  readonly points: readonly Vec2[];
  readonly anchor: Vec2;
}

/** What stands on the sheet and is not in the edit: its connection points, and its wires. */
export interface StandingSheet {
  readonly points: readonly Vec2[];
  readonly wires: readonly (readonly [Vec2, Vec2])[];
}

/** Where an item goes: a line's two ends, or how far a whole item moves. */
export type Settled = { readonly kind: 'line'; readonly ends: readonly [Vec2, Vec2] } | { readonly kind: 'whole'; readonly by: Vec2 };

function onWire(point: Vec2, [a, b]: readonly [Vec2, Vec2]): boolean {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(dx, dy);
  if (length <= JOINS) return same(point, a);
  if (Math.abs((point[0] - a[0]) * dy - (point[1] - a[1]) * dx) / length > JOINS) return false;
  const along = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length;
  return along >= -JOINS && along <= length + JOINS;
}

/** How far a whole item goes: to the grid by its connection points; [0, 0] when it is there, or when the grid can't take all of them. */
function wholeBy(points: readonly Vec2[], anchor: Vec2): Vec2 {
  const [x, y] = points[0] ?? anchor;
  const by: Vec2 = [toGrid(x) - x, toGrid(y) - y];
  if (points.every(([px, py]) => onSheetGrid([px + by[0], py + by[1]]))) return by;
  // Pins the grid can't take together: a part turned by 30°, or a symbol drawn off it. WIRE reaches them where they are (`nearestJoint`).
  return points.some(onSheetGrid) ? [0, 0] : [toGrid(anchor[0]) - anchor[0], toGrid(anchor[1]) - anchor[1]];
}

/**
 * Where the items of an edit go, in their order. Nothing comes loose from what stands: an imported sheet can be off the grid as a whole,
 * and a part put on its wires has to stay on them, so an item that the grid would take off what it joins stays where it is. The lines
 * of the edit go along with the pins they end on, and keep the level of a pin that stays off the grid, so they stay straight.
 */
export function settleOnGrid(items: readonly SheetItem[], standing: StandingSheet): Settled[] {
  const comesLoose = (from: Vec2, to: Vec2): boolean =>
    !same(from, to) && (standing.points.some((other) => same(other, from)) || standing.wires.some((wire) => onWire(from, wire) && !onWire(to, wire)));
  const by = items.map((item): Vec2 => {
    if (item.kind === 'line') return [0, 0];
    const [x, y] = wholeBy(item.points, item.anchor);
    return item.points.some((point) => comesLoose(point, [point[0] + x, point[1] + y])) ? [0, 0] : [x, y];
  });

  const carried = items.flatMap((item, i) => (item.kind === 'line' ? [] : item.points.map((from): { from: Vec2; to: Vec2 } => ({ from, to: [from[0] + by[i][0], from[1] + by[i][1]] }))));
  const off = [...standing.points, ...carried.map(({ to }) => to)].filter((point) => !onSheetGrid(point));
  const settled = (end: Vec2): Vec2 => {
    const pin = carried.find(({ from }) => same(from, end));
    if (pin !== undefined) return pin.to;
    const to: Vec2 = [off.some(([x]) => near(x, end[0])) ? end[0] : toGrid(end[0]), off.some(([, y]) => near(y, end[1])) ? end[1] : toGrid(end[1])];
    return comesLoose(end, to) ? end : to;
  };
  return items.map((item, i): Settled => (item.kind === 'line' ? { kind: 'line', ends: [settled(item.points[0]), settled(item.points[1])] } : { kind: 'whole', by: by[i] }));
}

/** The connection points among `points` that no point of the grid reaches: where a wire has to leave the grid to join. */
export const offGridJoints = (points: readonly Vec2[]): Vec2[] => points.filter((point) => !onSheetGrid(point));

/**
 * Where a wire or a label drawn at `point` goes: to the grid, or to a joint off the grid that is nearer. So a pin off the grid can be
 * wired wherever it is, with object snap and without it.
 */
export function nearestJoint(point: Vec2, joints: readonly Vec2[]): Vec2 {
  const to = ([x, y]: Vec2): number => Math.hypot(x - point[0], y - point[1]);
  const grid: Vec2 = [Math.round(point[0] / PIN_GRID) * PIN_GRID, Math.round(point[1] / PIN_GRID) * PIN_GRID];
  return joints.reduce((best, joint) => (to(joint) < to(best) ? joint : best), grid);
}

/** A paste's step on a sheet: whole steps of the grid, and at least one, or the copy would land on what it was copied from. */
export const gridStep = (step: number): number => Math.max(1, Math.ceil(step / PIN_GRID - 1e-9)) * PIN_GRID;
