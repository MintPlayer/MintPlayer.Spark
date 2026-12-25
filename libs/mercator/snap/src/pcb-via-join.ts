import type { Vec2 } from '@mintplayer/mercator-core';
import type { Router, RouteResult } from '@mintplayer/mercator-pcb';
import { bareLayers, barredAt, holeClearanceOf } from './pcb-barriers';
import type { RouteBoard } from './pcb-route';
import { copperSpan, onPad } from './pcb-route-world';

// The way round for a pad that is soldered on the other side (docs/mercator_pcb_capabilities_PRD.md C-D16, C-D18): a via before the pad, and the last bit
// of the track on the side where the pad has its copper. ROUTE offers it while a track is drawn, and the Checks window for one that is there.

type BoardPad = RouteBoard['pads'][number];

export interface ViaJoinInput {
  readonly board: RouteBoard;
  /** The board as `routerOf` gives it, with what the route laid so far. Nothing in it changes. */
  readonly router: Router;
  /** The first of three ids that nothing in the router has. */
  readonly id: number;
  readonly net: number;
  readonly width: number;
  readonly from: Vec2;
  readonly layer: number;
  readonly pad: BoardPad;
  readonly diameter: number;
  readonly drill: number;
  readonly posture?: number;
}

export interface ViaJoin {
  /** To the via on the track's layer, with the via in it, and from the via to the pad on the pad's. */
  readonly first: RouteResult;
  readonly second: RouteResult;
  readonly at: Vec2;
  /** The copper layers the via joins, and the pad's. */
  readonly span: readonly [number, number];
  readonly layer: number;
}

/** How much a mm on the pad's side counts beside one on the track's: a way round is paid for with a via that is a little further from the pad. */
const OTHER_SIDE = 2;
/** How many places are tried with the router, and how far from the pad a via is looked for, in mm past the nearest place. */
const TRIES = 40;
const REACH = 12;
const DIRECTIONS = 16;
/** The router's walk round what is in the way: it moves nothing. */
const WALKAROUND = 1;

/** The pad at a point that a track on `layer` cannot end on, because its copper is on another side; null for none. */
export function otherSidePad(board: RouteBoard, [x, y]: Vec2, layer: number): BoardPad | null {
  return board.pads.find((pad) => pad.layers !== 0 && (bareLayers(pad, board.copperCount) & (1 << layer)) !== 0 && onPad(pad, x, y)) ?? null;
}

/** How near a via of this size can come to a pad whose hole is bare on the via's layers. */
export const nearestToPad = (board: RouteBoard, pad: BoardPad, diameter: number): number => (pad.drill ?? 0) / 2 + holeClearanceOf(board) + diameter / 2;

/** Whether a via's hole keeps its distance from every other hole. */
function holesApart(board: RouteBoard, [x, y]: Vec2, drill: number): boolean {
  const least = board.holeToHole ?? 0;
  const apart = (ox: number, oy: number, other: number): boolean => other <= 0 || Math.hypot(x - ox, y - oy) >= (drill + other) / 2 + least - 1e-6;
  return board.pads.every((pad) => apart(pad.x, pad.y, pad.drill ?? 0)) && board.vias.every((via) => apart(via.x, via.y, via.drill ?? 0));
}

/** Whether a via here is in a surface pad, whose solder would run into it. */
const inSurfacePad = (board: RouteBoard, [x, y]: Vec2): boolean => board.pads.some((pad) => (pad.drill ?? 0) <= 0 && pad.layers !== 0 && onPad(pad, x, y));

const endsAt = (result: RouteResult, [x, y]: Vec2): boolean => result.legal && !result.snapped && Math.hypot(result.endX - x, result.endY - y) < 1e-6;

/**
 * A via between `from` and a pad on the other side, near the pad and on the shortest way that fits: its place keeps to the maker's rules, and both bits
 * of track go round what is there. Null when there is none, and on a board with one copper layer.
 */
export function viaBeforePad({ board, router, id, net, width, from, layer, pad, diameter, drill, posture = 0 }: ViaJoinInput): ViaJoin | null {
  if (board.copperCount < 2) return null;
  const to = Math.log2(pad.layers & -pad.layers);
  const goal: Vec2 = [pad.x, pad.y];
  const span: readonly [number, number] = board.viaRules?.blindBuried === true ? [Math.min(layer, to), Math.max(layer, to)] : [0, board.copperCount - 1];
  const mask = copperSpan(...span);
  const nearest = nearestToPad(board, pad, diameter) + 0.01;
  const step = Math.max(0.3, diameter / 6);
  const places: { readonly at: Vec2; readonly way: number }[] = [];
  const add = (at: Vec2): void => void places.push({ at, way: Math.hypot(at[0] - from[0], at[1] - from[1]) + OTHER_SIDE * Math.hypot(at[0] - goal[0], at[1] - goal[1]) });
  for (let ring = nearest; ring <= nearest + REACH; ring += step) {
    for (let k = 0; k < DIRECTIONS; k++) {
      const angle = (2 * Math.PI * k) / DIRECTIONS;
      add([goal[0] + ring * Math.cos(angle), goal[1] + ring * Math.sin(angle)]);
    }
  }
  places.sort((a, b) => a.way - b.way);
  let tries = 0;
  for (const { at } of places) {
    if (barredAt(board, at, diameter / 2, mask, { drill }) !== null || !holesApart(board, at, drill) || inSurfacePad(board, at)) continue;
    if (tries++ >= TRIES) return null;
    const head = router.propose(id, 1 << layer, net, width, from[0], from[1], at[0], at[1], WALKAROUND, posture);
    if (!endsAt(head, at)) continue;
    const first = router.insertVia(head, id + 1, diameter / 2, mask);
    if (!first.legal) continue;
    const second = router.propose(id + 2, 1 << to, net, width, at[0], at[1], goal[0], goal[1], WALKAROUND, posture);
    if (endsAt(second, goal)) return { first, second, at, span, layer: to };
  }
  return null;
}

/** The place on a track (x, y pairs) this far along it from its end, and the points before it. Null when the track is not that long. */
export function cutBack(points: readonly number[], distance: number): { readonly at: Vec2; readonly kept: readonly number[] } | null {
  let left = distance;
  for (let i = points.length - 2; i >= 2; i -= 2) {
    const [ax, ay, bx, by] = [points[i - 2], points[i - 1], points[i], points[i + 1]];
    const length = Math.hypot(bx - ax, by - ay);
    if (length > left + 1e-9) {
      const t = left / length;
      const at: Vec2 = [bx + (ax - bx) * t, by + (ay - by) * t];
      return { at, kept: [...points.slice(0, i), ...at] };
    }
    left -= length;
  }
  return null;
}
