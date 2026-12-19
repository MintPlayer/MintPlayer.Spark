import type { RouteMoved } from './pcb-place';
import type { RouteBoard } from './pcb-route';

// A track as the router has it (docs/mercator_pcb_quality_PRD.md Q-D7): in pieces, divided where other copper of its net joins it along its way,
// a via, a pad or another track's end. The router keeps the ends of what it shoves and drags, so each join holds. The board's track stays
// one: a change gives it all its pieces' points.

type BoardTrack = RouteBoard['tracks'][number];

export interface TrackPiece {
  /** The track's own id for its first piece; one past the board's for the others. */
  readonly id: number;
  readonly track: BoardTrack;
  /** x, y pairs. */
  readonly points: readonly number[];
}

/** The ids of a track's pieces after its first, past the board's own. */
const PIECE_IDS = 10_000_000;

const made = new WeakMap<RouteBoard, ReadonlyMap<number, readonly TrackPiece[]>>();

/** Where copper joins others of its net on a layer: the ends of the tracks, the vias and the pads, by net and layer. */
function jointsOf(board: RouteBoard): Map<string, [number, number][]> {
  const joints = new Map<string, [number, number][]>();
  const add = (net: number, layer: number, x: number, y: number): void => {
    const key = `${net}|${layer}`;
    const found = joints.get(key);
    if (found === undefined) joints.set(key, [[x, y]]);
    else found.push([x, y]);
  };
  for (const { net, layer, points } of board.tracks) {
    if (points.length < 4) continue;
    add(net, layer, points[0], points[1]);
    add(net, layer, points[points.length - 2], points[points.length - 1]);
  }
  for (const { net, from, to, x, y } of board.vias) for (let layer = from; layer <= to; layer++) add(net, layer, x, y);
  for (const { net, layers, x, y } of board.pads) for (let layer = 0; layer < board.copperCount; layer++) if ((layers & (1 << layer)) !== 0) add(net, layer, x, y);
  return joints;
}

function divide(track: BoardTrack, joints: readonly [number, number][]): TrackPiece[] {
  const { points } = track;
  const whole = [{ id: track.id, track, points }];
  if (track.fixed === true || points.length < 4) return whole;
  const last = points.length / 2 - 2;
  // Each join as a place on the track: its segment, how far along it, and the point of the track itself.
  const cuts: { segment: number; along: number; x: number; y: number }[] = [];
  for (const [x, y] of joints) {
    let best: (typeof cuts)[number] | null = null;
    let nearest = track.width / 2;
    for (let segment = 0; segment <= last; segment++) {
      const [ax, ay, bx, by] = points.slice(segment * 2, segment * 2 + 4);
      const [dx, dy] = [bx - ax, by - ay];
      const along = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const [px, py] = [ax + along * dx, ay + along * dy];
      const distance = Math.hypot(x - px, y - py);
      if (distance > nearest) continue;
      nearest = distance;
      best = { segment, along, x: px, y: py };
    }
    if (best !== null) cuts.push(best);
  }
  cuts.sort((a, b) => a.segment - b.segment || a.along - b.along);
  const pieces: number[][] = [];
  let own = points.slice(0, 2);
  let at = 0;
  const near = (x: number, y: number): boolean => Math.hypot(x - own[own.length - 2], y - own[own.length - 1]) < 1e-6;
  for (const cut of cuts) {
    for (; at < cut.segment; at++) if (!near(points[at * 2 + 2], points[at * 2 + 3])) own.push(points[at * 2 + 2], points[at * 2 + 3]);
    if (!near(cut.x, cut.y)) own.push(cut.x, cut.y);
    if (own.length < 4 || Math.hypot(cut.x - points[points.length - 2], cut.y - points[points.length - 1]) < 1e-6) continue;
    pieces.push(own);
    own = [cut.x, cut.y];
  }
  for (; at <= last; at++) if (!near(points[at * 2 + 2], points[at * 2 + 3])) own.push(points[at * 2 + 2], points[at * 2 + 3]);
  if (own.length >= 4) pieces.push(own);
  if (pieces.length < 2) return whole;
  return pieces.map((piece, index) => ({ id: index === 0 ? track.id : PIECE_IDS + track.id * 1000 + index, track, points: piece }));
}

/** The pieces of a board's tracks, by the track's id. */
export function trackPieces(board: RouteBoard): ReadonlyMap<number, readonly TrackPiece[]> {
  const known = made.get(board);
  if (known !== undefined) return known;
  const joints = jointsOf(board);
  const pieces = new Map(board.tracks.map((track) => [track.id, divide(track, joints.get(`${track.net}|${track.layer}`) ?? [])]));
  made.set(board, pieces);
  return pieces;
}

/** The ids of every piece: what the router can shove or drag. */
export const pieceIds = (board: RouteBoard): ReadonlySet<number> => new Set([...trackPieces(board).values()].flatMap((pieces) => pieces.map(({ id }) => id)));

/** The piece of a track nearest a point, and the segment of it. */
export function pieceAt(board: RouteBoard, track: BoardTrack, [x, y]: readonly [number, number]): { readonly piece: TrackPiece; readonly segment: number } {
  let best: { piece: TrackPiece; segment: number } | null = null;
  let nearest = Infinity;
  for (const piece of trackPieces(board).get(track.id) ?? [{ id: track.id, track, points: track.points }]) {
    for (let i = 0; i + 3 < piece.points.length; i += 2) {
      const [ax, ay, bx, by] = piece.points.slice(i, i + 4);
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (distance < nearest) [nearest, best] = [distance, { piece, segment: i / 2 }];
    }
  }
  return best!;
}

/** The board's tracks that some moved pieces are of, each whole, as a change takes them. `moved` gives a piece's new points by its id. */
export function movedTracks(board: RouteBoard, moved: ReadonlyMap<number, readonly number[]>): RouteMoved[] {
  const out: RouteMoved[] = [];
  for (const pieces of trackPieces(board).values()) {
    if (!pieces.some(({ id }) => moved.has(id))) continue;
    const points: number[] = [];
    for (const { id, points: own } of pieces) {
      const now = moved.get(id) ?? own;
      points.push(...(points.length === 0 ? now : now.slice(2)));
    }
    out.push({ handle: pieces[0].track.handle, points });
  }
  return out;
}
