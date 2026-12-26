import type { Vec2 } from '@mintplayer/mercator-core';
import type { Router } from '@mintplayer/mercator-pcb';
import type { RouteBoard } from './pcb-route';

// Where copper may not be, whatever its net (docs/mercator_pcb_quality_PRD.md Q-D6, Q-D14, Q-D15): beside the board or near its edge, in a
// keep-out, and over a hole that is not plated. ROUTE, DRAG, MOVEPART and TUNE get it as barriers in the router's world, so a track goes round
// them; a via and a click are asked about here, which says why.

type BoardPad = Pick<RouteBoard['pads'][number], 'id' | 'x' | 'y' | 'layers' | 'drill' | 'plated'>;

/** Why copper cannot be at a place. `componentHole`: a lead goes through it; `bodySide`: the pad there is soldered on the other side; `underPart`: the board's
 *  maker can't have a via under a part (docs/mercator_pcb_capabilities_PRD.md C-D21). */
export type BarredBy = 'outside' | 'edge' | 'keepOut' | 'hole' | 'componentHole' | 'bodySide' | 'underPart';

/** The message of each reason. */
export const BARRED_MESSAGES: Readonly<Record<BarredBy, string>> = {
  outside: 'pcbBarredOutside',
  edge: 'pcbBarredEdge',
  keepOut: 'pcbBarredKeepOut',
  hole: 'pcbBarredHole',
  componentHole: 'pcbBarredComponentHole',
  bodySide: 'pcbBarredBodySide',
  underPart: 'pcbBarredUnderPart',
};

/** What is said of a place where copper cannot be; at a pad of the other side, what helps on this board (C-D17). */
export function barredMessage(board: RouteBoard, barred: BarredBy): string {
  if (barred !== 'bodySide') return BARRED_MESSAGES[barred];
  if (board.copperCount < 2) return 'pcbBarredBodySideOneLayer';
  return board.maker?.platesHoles === true ? 'pcbBarredBodySide' : 'pcbBarredBodySideVia';
}

/** How far copper keeps from the edge and from a hole that is not plated, when the board does not say. */
const EDGE_CLEARANCE = 0.3;
const HOLE_CLEARANCE = 0.2;

export const edgeClearanceOf = (board: RouteBoard): number => board.edgeClearance ?? EDGE_CLEARANCE;
export const holeClearanceOf = (board: RouteBoard): number => board.holeClearance ?? HOLE_CLEARANCE;

// A barrier's id in the router's world: below 0, where no copper of the board has one.
const EDGE_IDS = -1;
const KEEP_OUT_IDS = -1_000_000;
const HOLE_IDS = -2_000_000;

const everyLayer = (copperCount: number): number => (copperCount >= 31 ? 0x7fffffff : (1 << copperCount) - 1);

/** Whether (x, y) is inside a closed ring of x, y pairs. */
export function inFlatRing(ring: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) inside = !inside;
  }
  return inside;
}

/** Whether a closed ring turns one way all along, so it is as large as its convex hull. */
export function isConvex(ring: readonly number[]): boolean {
  const count = ring.length / 2;
  let side = 0;
  for (let i = 0; i < count; i++) {
    const [a, b, c] = [i, (i + 1) % count, (i + 2) % count];
    const [ux, uy, vx, vy] = [ring[b * 2] - ring[a * 2], ring[b * 2 + 1] - ring[a * 2 + 1], ring[c * 2] - ring[b * 2], ring[c * 2 + 1] - ring[b * 2 + 1]];
    const turn = ux * vy - uy * vx;
    if (Math.abs(turn) <= 1e-9 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) continue;
    if (side !== 0 && Math.sign(turn) !== side) return false;
    side = Math.sign(turn);
  }
  return side !== 0;
}

/** The distance from (x, y) to a closed ring's nearest side. */
function toRing(ring: readonly number[], x: number, y: number): number {
  let nearest = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, dx, dy] = [ring[j], ring[j + 1], ring[i] - ring[j], ring[i + 1] - ring[j + 1]];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return nearest;
}

/**
 * The layers on which a pad's hole is bare: it is not plated, and the pad has no copper there. A component's pad that is not plated has copper
 * on its soldering side alone; a mounting hole has none. 0 for a plated hole and a surface pad.
 */
export function bareLayers(pad: BoardPad, copperCount: number): number {
  if ((pad.drill ?? 0) <= 0 || pad.plated !== false) return 0;
  return everyLayer(copperCount) & ~pad.layers;
}

/** A pad's bare hole as a barrier of the router's world. */
export function putHole(router: Router, board: RouteBoard, pad: BoardPad): void {
  const layers = bareLayers(pad, board.copperCount);
  if (layers !== 0) router.addBarrier(HOLE_IDS - pad.id, layers, [pad.x, pad.y], pad.drill! / 2, holeClearanceOf(board), false);
}

export const takeHole = (router: Router, pad: BoardPad): void => void router.removeItem(HOLE_IDS - pad.id);

/** The board's edge, its cut-outs and the keep-outs that forbid tracks, as barriers of the router's world. */
export function putBarriers(router: Router, board: RouteBoard): void {
  const layers = everyLayer(board.copperCount);
  (board.outlines ?? []).forEach((ring, at) => {
    // The first is the edge, whose inside is the board.
    if (ring.length >= 6) router.addBarrier(EDGE_IDS - at, layers, [...ring], 0, edgeClearanceOf(board), at > 0 && isConvex(ring));
  });
  (board.keepOuts ?? []).forEach((keepOut, at) => {
    if (keepOut.noTracks && keepOut.points.length >= 6) router.addBarrier(KEEP_OUT_IDS - at, keepOut.layers, [...keepOut.points], 0, 0, isConvex(keepOut.points));
  });
}

/** Rounding: a place right at its distance is allowed. */
const ROUNDING = 1e-5;

/**
 * Why a disc of copper cannot be at a place: a via, or the end of a track. `layers` is a mask; `drill` is a via's hole. Null when nothing is in
 * its way but, maybe, other copper.
 */
export function barredAt(board: RouteBoard, [x, y]: Vec2, radius: number, layers: number, what: 'track' | { readonly drill: number }): BarredBy | null {
  const [edge, ...cutOuts] = board.outlines ?? [];
  const rings = [edge, ...cutOuts].filter((ring) => ring !== undefined && ring.length >= 6);
  if (edge !== undefined && edge.length >= 6 && !inFlatRing(edge, x, y)) return 'outside';
  if (cutOuts.some((ring) => ring.length >= 6 && inFlatRing(ring, x, y))) return 'outside';
  for (const pad of board.pads) {
    const drill = pad.drill ?? 0;
    if (drill <= 0) continue;
    const distance = Math.hypot(x - pad.x, y - pad.y);
    if (what !== 'track') {
      if (distance < (drill + what.drill) / 2 - ROUNDING) return 'componentHole';
    } else if (pad.layers !== 0 && (bareLayers(pad, board.copperCount) & layers) !== 0 && (pad.polygon.length < 6 ? distance <= Math.max(pad.w, pad.h) / 2 : inFlatRing(pad.polygon, x, y))) {
      return 'bodySide';
    }
    if ((bareLayers(pad, board.copperCount) & layers) !== 0 && distance < drill / 2 + holeClearanceOf(board) + radius - ROUNDING) return 'hole';
  }
  for (const keepOut of board.keepOuts ?? []) {
    if (!(what === 'track' ? keepOut.noTracks : keepOut.noVias) || (keepOut.layers & layers) === 0 || keepOut.points.length < 6) continue;
    if (inFlatRing(keepOut.points, x, y) || toRing(keepOut.points, x, y) < radius - ROUNDING) return 'keepOut';
  }
  if (what !== 'track') {
    // The via's whole copper, on a side of the board that it reaches.
    for (const area of board.viaBarred ?? []) {
      if ((area.layers & layers) !== 0 && (inFlatRing(area.points, x, y) || toRing(area.points, x, y) < radius - ROUNDING)) return 'underPart';
    }
  }
  return rings.some((ring) => toRing(ring, x, y) < edgeClearanceOf(board) + radius - ROUNDING) ? 'edge' : null;
}
