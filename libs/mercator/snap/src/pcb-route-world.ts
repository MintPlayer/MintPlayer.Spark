import type { Vec2 } from '@mintplayer/mercator-core';
import { Router, type Connectivity } from '@mintplayer/mercator-pcb';
import { inFlatRing, putBarriers, putHole } from './pcb-barriers';
import { trackPieces, type TrackPiece } from './pcb-pieces';
import type { RouteBoard } from './pcb-route';

// The board as the router takes it, and the net a route is on (docs/mercator_command_ui_PRD.md D42, D48). Every pin is a net of its own until
// something joins it, so two pads nobody wired are two nets, between which the router keeps its distance. A route takes such copper along.

type BoardTrack = RouteBoard['tracks'][number];
type BoardArea = NonNullable<RouteBoard['areas']>[number];
type BoardVia = RouteBoard['vias'][number];
type BoardPad = RouteBoard['pads'][number];

/** The layers from one copper layer to another, as a bit mask. */
export function copperSpan(from: number, to: number): number {
  let mask = 0;
  for (let copper = from; copper <= to; copper++) mask |= 1 << copper;
  return mask;
}

function putPiece(router: Router, { id, track, points: own }: TrackPiece, net: number, points: readonly number[] = own): void {
  if (track.fixed === true) router.addFixedTrack(id, 1 << track.layer, net, track.width, [...points]);
  else router.addTrack(id, 1 << track.layer, net, track.width, [...points]);
}

const putArea = (router: Router, area: BoardArea, net: number): void => router.addPolygon(area.id, 1 << area.layer, net, [...area.points]);

const putVia = (router: Router, via: BoardVia, net: number): void => router.addCapsule(via.id, copperSpan(via.from, via.to), net, via.x, via.y, via.x, via.y, via.diameter / 2);

export function putPad(router: Router, pad: BoardPad, net: number): void {
  if (pad.layers === 0) return;
  if (pad.round || pad.polygon.length < 6) router.addCapsule(pad.id, pad.layers, net, pad.x, pad.y, pad.x, pad.y, Math.max(pad.w, pad.h) / 2);
  else router.addPolygon(pad.id, pad.layers, net, [...pad.polygon]);
}

/**
 * The world for a net's route: every track, via and pad of the board, at the net's clearance, and where no copper may be. A track is in pieces
 * (pcb-pieces.ts), or `whole` for what measures it.
 */
export function routerOf(board: RouteBoard, clearance: number, whole = false): Router {
  const router = new Router(1.0, clearance);
  for (const track of board.tracks) {
    for (const piece of whole ? [{ id: track.id, track, points: track.points }] : trackPieces(board).get(track.id)!) putPiece(router, piece, track.net);
  }
  for (const area of board.areas ?? []) putArea(router, area, area.net);
  for (const via of board.vias) putVia(router, via, via.net);
  for (const pad of board.pads) {
    putPad(router, pad, pad.net);
    putHole(router, board, pad);
  }
  putBarriers(router, board);
  return router;
}

/** The ids of a track's runs after its first, past the board's own: one item per run, the first with the track's id. */
const RUN_IDS = 1_000_000;

/** A pad, a track or a via as the ratsnest takes it; the ids it has there. */
export function connectPad(connectivity: Connectivity, pad: BoardPad): number[] {
  if (pad.layers === 0) return [];
  if (pad.round || pad.polygon.length < 6) connectivity.addCapsule(pad.id, 0, pad.layers, pad.x, pad.y, pad.x, pad.y, Math.max(pad.w, pad.h), pad.net);
  else connectivity.addPolygon(pad.id, 0, pad.layers, [...pad.polygon], pad.net);
  return [pad.id];
}

export function connectTrack(connectivity: Connectivity, track: Pick<BoardTrack, 'id' | 'layer' | 'net' | 'width' | 'points'>): number[] {
  const ids: number[] = [];
  for (let i = 0; i + 3 < track.points.length; i += 2) {
    const id = i === 0 ? track.id : RUN_IDS + track.id * 1000 + i / 2;
    connectivity.addCapsule(id, 0, 1 << track.layer, track.points[i], track.points[i + 1], track.points[i + 2], track.points[i + 3], track.width, track.net);
    ids.push(id);
  }
  return ids;
}

/** The track that an item of {@link connectTrack} is a run of. */
export const trackOfRun = (id: number): number => (id >= RUN_IDS ? Math.floor((id - RUN_IDS) / 1000) : id);

export function connectVia(connectivity: Connectivity, via: Pick<BoardVia, 'id' | 'net' | 'x' | 'y' | 'diameter' | 'from' | 'to'>): number[] {
  connectivity.addCapsule(via.id, 0, copperSpan(via.from, via.to), via.x, via.y, via.x, via.y, via.diameter, via.net);
  return [via.id];
}

/** Whether (x, y) is on a pad: inside its polygon, or within its radius. */
export function onPad(pad: Pick<BoardPad, 'x' | 'y' | 'w' | 'h' | 'round' | 'polygon'>, x: number, y: number): boolean {
  if (pad.round || pad.polygon.length < 6) return Math.hypot(x - pad.x, y - pad.y) <= Math.max(pad.w, pad.h) / 2;
  return inFlatRing(pad.polygon, x, y);
}

/** The place on a track nearest a point, and how far it is. */
export function nearestOnTrack(points: readonly number[], x: number, y: number): { x: number; y: number; distance: number } {
  let best = { x: points[0], y: points[1], distance: Infinity };
  for (let i = 0; i + 3 < points.length; i += 2) {
    const [ax, ay, dx, dy] = [points[i], points[i + 1], points[i + 2] - points[i], points[i + 3] - points[i + 1]];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const [px, py] = [ax + t * dx, ay + t * dy];
    const distance = Math.hypot(x - px, y - py);
    if (distance < best.distance) best = { x: px, y: py, distance };
  }
  return best;
}

/** A pad, a via or a track at a point of the board, and where a route joins it. */
export interface RouteTarget {
  readonly id: number;
  readonly net: number;
  readonly x: number;
  readonly y: number;
  /** The pad's id; 0 for a via or a track. */
  readonly pad: number;
}

/** How far beside a track a click still means it, in mm: a track is too thin to hit. */
const TRACK_REACH = 0.25;

/** What a route on `layer` can join at a point: a pad first, then a via, then a track, or one within `reach`. */
export function copperAt(board: RouteBoard, [x, y]: Vec2, layer: number, skip: ReadonlySet<number> = new Set(), reach = 0): RouteTarget | null {
  for (const pad of board.pads) {
    if (!skip.has(pad.id) && (pad.layers & (1 << layer)) !== 0 && onPad(pad, x, y)) return { id: pad.id, net: pad.net, x: pad.x, y: pad.y, pad: pad.id };
  }
  for (const via of board.vias) {
    if (!skip.has(via.id) && via.from <= layer && layer <= via.to && Math.hypot(x - via.x, y - via.y) <= via.diameter / 2) return { id: via.id, net: via.net, x: via.x, y: via.y, pad: 0 };
  }
  let best: RouteTarget | null = null;
  let nearest = Infinity;
  for (const track of board.tracks) {
    if (skip.has(track.id) || track.layer !== layer) continue;
    const near = nearestOnTrack(track.points, x, y);
    if (near.distance > Math.max(track.width / 2, reach) || near.distance >= nearest) continue;
    nearest = near.distance;
    best = { id: track.id, net: track.net, x: near.x, y: near.y, pad: 0 };
  }
  return best;
}

/** Whether nothing is joined to a net yet: no net at all, or a pin's own, which nothing else is on and nobody named. A route may take it along. */
export const isFreeNet = (board: RouteBoard, net: number): boolean => net === 0 || board.nets.find(({ id }) => id === net)?.free === true;

/** An id no net of the board has. */
const spareNet = (board: RouteBoard): number => 1 + Math.max(0, ...[board.nets.map(({ id }) => id), ...[board.tracks, board.vias, board.pads, board.areas ?? []].map((items) => items.map(({ net }) => net))].flat());

/** What a finished route is on: its net, and the nets it makes one. */
export interface RouteOutcome {
  readonly net: number;
  /** Two nets the schematic has to join; empty when the route joins what was one already. */
  readonly joins: readonly number[];
  /** One of its pads has no pin on a sheet, so the schematic cannot say what it joins. */
  readonly offSheet: boolean;
}

/**
 * The net a route is on while it is drawn. One that starts on a net keeps it, and takes a free pad it is pointed at along. One that starts on
 * free copper, or on none, takes the net of what it is pointed at, with all it has laid so far.
 */
export class RouteNet {
  /** The net its tracks have in the router's world. */
  net: number;
  /** The net it started on; null when that is free. */
  private readonly given: number | null;
  /** The free copper it started on, which goes with it. */
  private readonly own: readonly number[];
  private readonly skip: ReadonlySet<number>;
  private readonly laid: { readonly id: number; readonly layers: number; readonly width: number; readonly at: Vec2 | null }[] = [];
  private under: RouteTarget | null = null;

  constructor(
    private readonly board: RouteBoard,
    private readonly router: Router,
    private readonly start: { readonly x: number; readonly y: number; readonly net: number; readonly layer: number; readonly pad: number },
  ) {
    const at = copperAt(board, [start.x, start.y], start.layer);
    this.given = isFreeNet(board, start.net) ? null : start.net;
    this.own = this.given !== null || at === null ? [] : this.along(at);
    this.skip = new Set([...this.own, ...(at === null ? [] : [at.id])]);
    this.net = start.net === 0 ? spareNet(board) : start.net;
    if (start.net === 0) for (const id of this.own) this.put(id, this.net);
  }

  /** The net's name; empty while the route has none. */
  get name(): string {
    const net = this.given ?? (this.under !== null && !isFreeNet(this.board, this.under.net) ? this.under.net : 0);
    return this.board.nets.find(({ id }) => id === net)?.name ?? '';
  }

  /** Whether the route can end on copper: that of its net, or free copper it takes along. */
  private reaches(target: RouteTarget): boolean {
    return this.given === null || target.net === this.given || isFreeNet(this.board, target.net);
  }

  /** The route is pointed at `at`: what is there is taken along or gives its net. Returns where its end goes: the middle of what it can end on. */
  aim(at: Vec2, layer: number): Vec2 {
    const beside = copperAt(this.board, at, layer, this.skip, TRACK_REACH);
    const target = beside !== null && this.reaches(beside) ? beside : copperAt(this.board, at, layer, this.skip);
    if (target?.id !== this.under?.id) {
      if (this.under !== null && isFreeNet(this.board, this.under.net)) for (const id of this.along(this.under)) this.put(id, this.under.net);
      if (this.given === null) this.take(this.start.net === 0 ? spareNet(this.board) : this.start.net);
      this.under = target;
      if (target !== null) {
        if (isFreeNet(this.board, target.net)) for (const id of this.along(target)) this.put(id, this.net);
        else if (this.given === null) this.take(target.net);
      }
    }
    return target !== null && this.reaches(target) ? [target.x, target.y] : at;
  }

  /** A track or a via (at a point) the route laid, which changes its net with it. */
  lay(id: number, layers: number, width: number, at: Vec2 | null = null): void {
    this.laid.push({ id, layers, width, at });
  }

  /** What the route is pointed at, when it can end there: copper of its net, or free copper it takes along. */
  end(): RouteTarget | null {
    return this.under !== null && this.reaches(this.under) ? this.under : null;
  }

  outcome(end: RouteTarget | null): RouteOutcome {
    const [from, to] = [this.start.net, end?.net ?? 0];
    const joins = from !== 0 && to !== 0 && from !== to ? [from, to] : [];
    const named = this.given ?? (isFreeNet(this.board, to) ? null : to);
    const offSheet = end !== null && ((this.start.pad !== 0 && from === 0) || (end.pad !== 0 && to === 0));
    // Two free nets become one that does not exist yet: the copper has no net of its own and reads as the one of its pads.
    return { net: named ?? (joins.length > 0 ? 0 : from || to), joins, offSheet };
  }

  /** The copper that goes with a target: itself, or all that its net has. */
  private along(target: RouteTarget): number[] {
    if (target.net === 0) return [target.id];
    const { tracks, vias, pads, areas = [] } = this.board;
    return [...tracks, ...vias, ...pads, ...areas].filter(({ net }) => net === target.net).map(({ id }) => id);
  }

  private take(net: number): void {
    if (net === this.net) return;
    this.net = net;
    for (const id of this.own) this.put(id, net);
    for (const { id, layers, width, at } of this.laid) {
      if (at === null) this.router.addTrack(id, layers, net, width, this.router.trackPoints(id));
      else this.router.addCapsule(id, layers, net, at[0], at[1], at[0], at[1], width / 2);
    }
  }

  /** An item of the board again, on another net. A track stays where the route shoved it. */
  private put(id: number, net: number): void {
    const track = this.board.tracks.find((item) => item.id === id);
    if (track !== undefined) {
      for (const piece of trackPieces(this.board).get(id)!) putPiece(this.router, piece, net, this.router.trackPoints(piece.id));
      return;
    }
    const via = this.board.vias.find((item) => item.id === id);
    if (via !== undefined) return putVia(this.router, via, net);
    const area = this.board.areas?.find((item) => item.id === id);
    if (area !== undefined) return putArea(this.router, area, net);
    const pad = this.board.pads.find((item) => item.id === id);
    if (pad !== undefined) putPad(this.router, pad, net);
  }
}
