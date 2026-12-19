import { composeSimilarity, mirrorAcross, rotationAbout, transformDraft, translation, type Draft, type Similarity } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { Connectivity, RouteLine, RouteResult, type Router } from '@mintplayer/mercator-pcb';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun } from './command-session';
import { putHole, takeHole } from './pcb-barriers';
import { onGrid, PIN_GRID } from './pcb-commands';
import type { PcbOp, RouteMoved } from './pcb-place';
import { pathLength, PCB_ROUTE_DIALOG, RouteMode, routeRulesOf, trackOutline, type BoardPart, type RouteBoard } from './pcb-route';
import { connectPad, connectTrack, connectVia, copperSpan, isFreeNet, nearestOnTrack, onPad, putPad, routerOf } from './pcb-route-world';

// Moving parts on the board (docs/mercator_command_ui_PRD.md D43, S6). A part is pressed and dragged, or picked with the command and placed
// with a click; R turns it and F sends it to the other side meanwhile. The tracks on its pads go with it: each keeps as much of itself as it
// can and takes a new way from there to the pad, and one that finds no way is taken off, so its unrouted line is back.

type Track = RouteBoard['tracks'][number];
type Pad = RouteBoard['pads'][number];

const place = (m: Similarity, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const mirrors = (m: Similarity): boolean => m[0] * m[3] - m[1] * m[2] < 0;

function placeAll(m: Similarity, flat: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push(...place(m, flat[i], flat[i + 1]));
  return out;
}

/** The part at a point of the board: the smallest of those whose box holds it, so a part between the legs of another can be picked. */
export function partAt(parts: readonly BoardPart[], [x, y]: Vec2): BoardPart | null {
  const size = ({ box }: BoardPart): number => (box[2] - box[0]) * (box[3] - box[1]);
  let best: BoardPart | null = null;
  for (const part of parts) {
    const [x0, y0, x1, y1] = part.box;
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    if (best === null || size(part) < size(best)) best = part;
  }
  return best;
}

/** A copper layer mask as the board's other side has it: the top's bit is the bottom's. */
export function mirroredLayers(layers: number, copperCount: number): number {
  let mask = 0;
  for (let copper = 0; copper < copperCount; copper++) if ((layers & (1 << copper)) !== 0) mask |= 1 << (copperCount - 1 - copper);
  return mask;
}

/** The vias that stand in pads of their own net (docs/mercator_pcb_quality_PRD.md Q-D8): they are the footprint's as much as the pad is, so they go where it goes. */
export function viasInPads<V extends Pick<RouteBoard['vias'][number], 'net' | 'x' | 'y' | 'from' | 'to'>>(
  pads: readonly Pick<Pad, 'net' | 'x' | 'y' | 'w' | 'h' | 'round' | 'polygon' | 'layers'>[],
  vias: readonly V[],
): V[] {
  return vias.filter((via) => via.net !== 0 && pads.some((pad) => pad.net === via.net && (pad.layers & copperSpan(via.from, via.to)) !== 0 && onPad(pad, via.x, via.y)));
}

/** A via as a pad of the part it goes with: a track on any of its layers follows it. */
const viaPad = ({ id, net, x, y, diameter, from, to }: RouteBoard['vias'][number]): Pad => ({ id, net, x, y, w: diameter, h: diameter, round: true, polygon: [], layers: copperSpan(from, to) });

/** A pad where a move puts it. */
function placedPad(pad: Pad, m: Similarity, copperCount: number): Pad {
  const [x, y] = place(m, pad.x, pad.y);
  return { ...pad, x, y, polygon: placeAll(m, pad.polygon), layers: mirrors(m) ? mirroredLayers(pad.layers, copperCount) : pad.layers };
}

/** The corners of a way from one place to another at 45°: the corner between, if any, and the end. The diagonal runs first, or last. */
export function octilinear([ax, ay]: Vec2, [bx, by]: Vec2, diagonalFirst: boolean): number[] {
  const [dx, dy] = [bx - ax, by - ay];
  const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
  const straight = Math.max(Math.abs(dx), Math.abs(dy)) - diagonal;
  if (diagonal < 1e-9 || straight < 1e-9) return [bx, by];
  const [ux, uy] = [Math.sign(dx) * diagonal, Math.sign(dy) * diagonal];
  return diagonalFirst ? [ax + ux, ay + uy, bx, by] : [bx - ux, by - uy, bx, by];
}

/** How a path goes on at its corner `at` (an index of points): the cosine of its turn there, 1 for straight on. */
function bendAt(points: readonly number[], at: number): number {
  const [ax, ay, bx, by, cx, cy] = points.slice(at * 2 - 2, at * 2 + 4);
  const [ux, uy, vx, vy] = [bx - ax, by - ay, cx - bx, cy - by];
  const size = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  return size < 1e-12 ? 1 : (ux * vx + uy * vy) / size;
}

/** The sharpest a track turns where its new part joins what it keeps: 45°, or 90° when there is no other way. */
const GENTLE = Math.SQRT1_2 - 1e-6;
const SQUARE = -1e-6;

/** The most a way turns to one side in all: round the end of a wall and on is a half turn, round a pad and off again a whole one. */
const MOST_TURN = (3 * Math.PI) / 2;

/**
 * Whether a path, from its corner `from` on, doubles back or circles something. Both are ways the router finds when two nets cross, and no one
 * would draw them: the unrouted line says more.
 */
export function winds(points: readonly number[], from: number): boolean {
  let turned = 0;
  let most = 0;
  let least = 0;
  for (let at = from; at + 1 < points.length / 2; at++) {
    if (bendAt(points, at) < SQUARE) return true;
    const [ax, ay, bx, by, cx, cy] = points.slice(at * 2 - 2, at * 2 + 4);
    turned += Math.atan2((bx - ax) * (cy - by) - (by - ay) * (cx - bx), (bx - ax) * (cx - bx) + (by - ay) * (cy - by));
    [most, least] = [Math.max(most, turned), Math.min(least, turned)];
  }
  return most - least > MOST_TURN - 1e-6;
}

/** How long the ways round other copper may be looked for, in ms: while the pointer moves, and at the click. */
const FRAME_BUDGET = 12;
const CLICK_BUDGET = 2000;

/** A path without the corners that are none: two at one place, and those on a straight run. */
export function tidied(points: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const [x, y] = [points[i], points[i + 1]];
    if (out.length >= 2 && Math.hypot(x - out[out.length - 2], y - out[out.length - 1]) < 1e-9) continue;
    if (out.length >= 4 && bendAt([...out.slice(-4), x, y], 1) > 1 - 1e-12) out.length -= 2;
    out.push(x, y);
  }
  return out;
}

/** A track on one of the moving pads, with the pad at its end. */
interface Follower {
  readonly track: Track;
  readonly points: readonly number[];
  readonly reversed: boolean;
  readonly pad: Pad;
  /** The first corner the move may change from: what lies before it has a track, a via or a pad on it. */
  readonly keep: number;
}

/** A track the move changes: its new points. */
export interface FollowedTrack {
  readonly id: number;
  readonly handle: string;
  readonly width: number;
  readonly points: readonly number[];
}

export interface MovedBoard {
  readonly tracks: readonly FollowedTrack[];
  /** The tracks that found no way, by handle. */
  readonly lost: readonly string[];
  /** The unrouted lines of the moving parts' nets, x0, y0, x1, y1 each. */
  readonly unrouted: readonly number[];
  /** The vias in the parts' pads, where they go. */
  readonly vias: readonly { readonly x: number; readonly y: number; readonly diameter: number }[];
}

/**
 * The board while some of its parts move. It is made once, when the move starts; `at` then says for each place of the pointer how the tracks
 * on the parts follow and which lines are unrouted, so the preview shows what the click gives.
 */
export class PartMove {
  private readonly pads: readonly Pad[];
  /** The ids among them that are vias. */
  private readonly vias: ReadonlySet<number>;
  private readonly rigid: readonly Track[] = [];
  private readonly followers: readonly Follower[] = [];
  /** A router per clearance: a net class keeps its own distance. */
  private readonly routers = new Map<number, Router>();
  private readonly connectivity = new Connectivity();
  private readonly placed: number[] = [];
  /** The nets whose unrouted lines `at` gives. One with a pour is left to the worker, which alone knows the pour's copper. */
  readonly nets: ReadonlySet<number>;

  constructor(
    private readonly board: RouteBoard,
    handles: ReadonlySet<string>,
  ) {
    const pads = board.pads.filter(({ handle }) => handle !== undefined && handles.has(handle));
    const vias = viasInPads(pads, board.vias);
    this.vias = new Set(vias.map(({ id }) => id));
    this.pads = [...pads, ...vias.map(viaPad)];
    const [rigid, followers]: [Track[], Follower[]] = [[], []];
    for (const track of board.tracks) {
      if (track.fixed === true || track.points.length < 4) continue;
      const last = track.points.length - 2;
      const start = this.padAt(track, track.points[0], track.points[1]);
      const end = this.padAt(track, track.points[last], track.points[last + 1]);
      if (start !== null && end !== null) rigid.push(track);
      else if (start !== null || end !== null) followers.push(this.follower(track, (end ?? start)!, end === null));
    }
    this.rigid = rigid;
    this.followers = followers;

    const moving = new Set([...this.pads, ...rigid, ...followers.map(({ track }) => track)].map(({ id }) => id));
    const still: RouteBoard = { ...board, pads: board.pads.filter(({ id }) => !moving.has(id)), tracks: board.tracks.filter(({ id }) => !moving.has(id)), vias: board.vias.filter(({ id }) => !moving.has(id)) };
    for (const { net } of [...rigid, ...followers.map(({ track }) => track)]) {
      const { clearance } = routeRulesOf(board, net);
      if (!this.routers.has(clearance)) this.routers.set(clearance, routerOf(still, clearance));
    }
    const poured = new Set(board.poured ?? []);
    this.nets = new Set(this.pads.map(({ net }) => net).filter((net) => !isFreeNet(board, net) && !poured.has(net)));
    for (const pad of still.pads) if (this.nets.has(pad.net)) connectPad(this.connectivity, pad);
    for (const track of still.tracks) if (this.nets.has(track.net)) connectTrack(this.connectivity, track);
    for (const via of still.vias) if (this.nets.has(via.net)) connectVia(this.connectivity, via);
    for (const area of still.areas ?? []) if (this.nets.has(area.net)) this.connectivity.addPolygon(area.id, 0, 1 << area.layer, [...area.points], area.net);
  }

  /** The moving pad a track's end is on. */
  private padAt(track: Track, x: number, y: number): Pad | null {
    return this.pads.find((pad) => (pad.layers & (1 << track.layer)) !== 0 && pad.net === track.net && onPad(pad, x, y)) ?? null;
  }

  private follower(track: Track, pad: Pad, reversed: boolean): Follower {
    const points: number[] = [];
    for (let i = 0; i + 1 < track.points.length; i += 2) {
      const at = reversed ? track.points.length - 2 - i : i;
      points.push(track.points[at], track.points[at + 1]);
    }
    // What joins the track along its way has to stay joined: the last such place becomes a corner, and the way up to it is kept.
    let joint: { segment: number; along: number; x: number; y: number } | null = null;
    for (const [x, y] of this.joints(track)) {
      for (let i = 0; i + 3 < points.length; i += 2) {
        const near = nearestOnTrack(points.slice(i, i + 4), x, y);
        if (near.distance > track.width / 2) continue;
        const along = Math.hypot(near.x - points[i], near.y - points[i + 1]);
        if (joint === null || i / 2 > joint.segment || (i / 2 === joint.segment && along > joint.along)) joint = { segment: i / 2, along, x: near.x, y: near.y };
      }
    }
    if (joint === null || (joint.segment === 0 && joint.along < 1e-9)) return { track, points, reversed, pad, keep: 0 };
    const at = (joint.segment + 1) * 2;
    if (Math.hypot(points[at] - joint.x, points[at + 1] - joint.y) < 1e-9) return { track, points, reversed, pad, keep: joint.segment + 1 };
    return { track, points: [...points.slice(0, at), joint.x, joint.y, ...points.slice(at)], reversed, pad, keep: joint.segment + 1 };
  }

  /** Where the net's other copper may join a track: the ends of its tracks that stay, its vias and its other parts' pads. */
  private joints(track: Track): [number, number][] {
    const bit = 1 << track.layer;
    const ends = this.board.tracks
      .filter((other) => other.id !== track.id && other.net === track.net && other.layer === track.layer)
      .flatMap((other) => [other.points.slice(0, 2), other.points.slice(-2)])
      .filter(([x, y]) => this.padAt(track, x, y) === null) as [number, number][];
    const vias = this.board.vias.filter((via) => !this.vias.has(via.id) && via.net === track.net && via.from <= track.layer && track.layer <= via.to).map(({ x, y }): [number, number] => [x, y]);
    const pads = this.board.pads.filter((pad) => pad.net === track.net && (pad.layers & bit) !== 0 && !this.pads.includes(pad)).map(({ x, y }): [number, number] => [x, y]);
    return [...ends, ...vias, ...pads];
  }

  /**
   * The board with the parts moved by `m`. A way round other copper takes the router long among much of it: past `budget`, in ms, the tracks that
   * need one show as unrouted. The preview has a frame's time; the click looks for them all.
   */
  at(m: Similarity, budget = CLICK_BUDGET): MovedBoard {
    const until = performance.now() + budget;
    const pads = this.pads.map((pad) => placedPad(pad, m, this.board.copperCount));
    const padOf = new Map(pads.map((pad) => [pad.id, pad]));
    for (const router of this.routers.values()) {
      for (const { id } of this.rigid) router.removeItem(id);
      for (const { track } of this.followers) router.removeItem(track.id);
      for (const pad of pads) {
        router.removeItem(pad.id);
        takeHole(router, pad);
        putPad(router, pad, pad.net);
        putHole(router, this.board, pad);
      }
    }
    const tracks: FollowedTrack[] = [];
    const lost: string[] = [];
    const keep = (track: Track, points: readonly number[]): void => {
      for (const router of this.routers.values()) router.addTrack(track.id, 1 << track.layer, track.net, track.width, [...points]);
      tracks.push({ id: track.id, handle: track.handle, width: track.width, points });
    };
    for (const track of this.rigid) {
      const points = placeAll(m, track.points);
      const held = pads.filter((pad) => pad.net === track.net && (pad.layers & (1 << track.layer)) !== 0);
      const on = (at: number): boolean => held.some((pad) => onPad(pad, points[at], points[at + 1]));
      if (on(0) && on(points.length - 2) && this.clear(track, points)) keep(track, points);
      else lost.push(track.handle);
    }
    for (const follower of this.followers) {
      const { track, reversed } = follower;
      const points = this.follow(follower, padOf.get(follower.pad.id)!, m, until);
      if (points !== null) keep(track, reversed ? backwards(points) : points);
      else if (follower.keep > 0) keep(track, reversed ? backwards(follower.points.slice(0, follower.keep * 2 + 2)) : follower.points.slice(0, follower.keep * 2 + 2));
      else lost.push(track.handle);
    }
    const vias = pads.filter(({ id }) => this.vias.has(id)).map(({ x, y, w }) => ({ x, y, diameter: w }));
    return { tracks, lost, unrouted: this.unrouted(pads, tracks), vias };
  }

  /** A track's new points, with its pad moved; null when it has no way there. */
  private follow({ track, points, pad, keep }: Follower, placed: Pad, m: Similarity, until: number): readonly number[] | null {
    if ((placed.layers & (1 << track.layer)) === 0) return null;
    const last = points.length / 2 - 1;
    const end = place(m, points[last * 2], points[last * 2 + 1]);
    if (placed.x === pad.x && placed.y === pad.y && end[0] === points[last * 2] && end[1] === points[last * 2 + 1]) return points;
    const square: { readonly way: number[]; readonly length: number }[] = [];
    // The way that keeps most of the track, with no sharp corner where the new part starts.
    for (let from = last - 1; from >= keep; from--) {
      const start: Vec2 = [points[from * 2], points[from * 2 + 1]];
      const ways = [true, false].map((diagonalFirst) => {
        const way = [...points.slice(0, from * 2 + 2), ...octilinear(start, end, diagonalFirst)];
        return { way, bend: from === 0 ? 1 : bendAt(way, from) };
      });
      for (const { way, bend } of ways.sort((a, b) => b.bend - a.bend)) {
        if (bend >= GENTLE && this.clear(track, way)) return tidied(way);
        if (bend < GENTLE && bend >= SQUARE) square.push({ way, length: pathLength(way) });
      }
    }
    // Then the shortest with a square corner.
    for (const { way } of square.sort((a, b) => a.length - b.length)) if (this.clear(track, way)) return tidied(way);
    return performance.now() > until ? null : this.walk(track, points, keep, end);
  }

  /** A way round what is there, when no straight one is free: from as far along the track as there is one. */
  private walk(track: Track, points: readonly number[], keep: number, end: Vec2): readonly number[] | null {
    const router = this.routerFor(track);
    for (let from = points.length / 2 - 2; from >= keep; from--) {
      const [x, y] = [points[from * 2], points[from * 2 + 1]];
      for (const posture of [0, 1]) {
        const result = router.propose(track.id, 1 << track.layer, track.net, track.width, x, y, end[0], end[1], RouteMode.Walkaround, posture);
        if (!result.ok || !result.complete || result.lines.length === 0) continue;
        const way = result.lines[0].points;
        if (Math.hypot(way[way.length - 2] - end[0], way[way.length - 1] - end[1]) > 1e-6) continue;
        const whole = [...points.slice(0, from * 2), ...way];
        if (winds(tidied(whole), Math.max(1, from)) || !this.clear(track, whole)) continue;
        return tidied(whole);
      }
    }
    return null;
  }

  private routerFor(track: Track): Router {
    return this.routers.get(routeRulesOf(this.board, track.net).clearance)!;
  }

  /** Whether a track with these points keeps its distance to all other copper. One on no net is nobody's, so it has none to keep. */
  private clear(track: Track, points: readonly number[]): boolean {
    if (track.net === 0) return true;
    const result = new RouteResult();
    result.lines = [Object.assign(new RouteLine(), { id: track.id, net: track.net, layers: 1 << track.layer, width: track.width, points: [...points] })];
    return !this.routerFor(track).violates(result);
  }

  private unrouted(pads: readonly Pad[], tracks: readonly FollowedTrack[]): number[] {
    for (const id of this.placed) this.connectivity.remove(id);
    this.placed.length = 0;
    for (const pad of pads) if (this.nets.has(pad.net)) this.placed.push(...connectPad(this.connectivity, pad));
    const own = new Map([...this.rigid, ...this.followers.map(({ track }) => track)].map((track) => [track.id, track]));
    for (const { id, points } of tracks) {
      const track = own.get(id)!;
      if (this.nets.has(track.net)) this.placed.push(...connectTrack(this.connectivity, { ...track, points }));
    }
    return [...this.nets].sort((a, b) => a - b).flatMap((net) => this.connectivity.ratsnest(net).flatMap(({ x0, y0, x1, y1 }) => [x0, y0, x1, y1]));
  }
}

function backwards(points: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = points.length - 2; i >= 0; i -= 2) out.push(points[i], points[i + 1]);
  return out;
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const ROTATE = option('rotate', 'R');
const FLIP = option('flip', 'F');

/** Where a move starts that the page begins: the parts, and the place they are held at (null: their own origin goes under the pointer). */
export interface MoveStart {
  readonly handles: readonly string[];
  readonly at: Vec2 | null;
}

/**
 * MOVEPART (D43): parts go to another place of the board with the tracks on their pads, as one step. `start` names the parts the page pressed;
 * without one the selected parts move, or the part clicked, and then the next one until Enter. The part's origin goes on the board's grid.
 */
export const movePartsCommand = (start: MoveStart | null = null): CommandRun => async (io) => {
  for (;;) {
    const board = await io.dialog<RouteBoard>({ prompt: 'pcbMovePick', dialog: PCB_ROUTE_DIALOG });
    if (board === null) return;
    const parts = board.parts ?? [];
    if (parts.length === 0) {
      io.say('pcbMoveNoParts');
      return;
    }
    const selected = new Set(start?.handles ?? io.selected?.().map(({ handle }) => handle));
    const chosen = parts.filter(({ handle }) => selected.has(handle));
    const moving = chosen.length > 0 ? { parts: chosen, at: start?.at ?? null } : await pickPart(io, parts);
    if (moving === null) return;
    await placeParts(io, board, moving.parts, moving.at);
    if (chosen.length > 0) return;
  }
};

async function pickPart(io: CommandIo, parts: readonly BoardPart[]): Promise<{ readonly parts: readonly BoardPart[]; readonly at: Vec2 } | null> {
  for (;;) {
    const at = await io.point({ prompt: 'pcbMovePick', enter: true, raw: true });
    if (!isPoint(at)) return null;
    const part = partAt(parts, at);
    if (part !== null) return { parts: [part], at };
    io.say('pcbMoveNoPart');
  }
}

/** The parts follow the pointer until a click, a release or a typed place, which is where the origin goes. */
async function placeParts(io: CommandIo, board: RouteBoard, parts: readonly BoardPart[], at: Vec2 | null): Promise<void> {
  const lead = (at === null ? null : partAt(parts, at)) ?? parts[0];
  const origin: Vec2 = [lead.x, lead.y];
  const held: Vec2 = at === null ? [0, 0] : [at[0] - origin[0], at[1] - origin[1]];
  const handles = new Set(parts.map(({ handle }) => handle));
  const outline = io.outlines(parts.map(({ handle }) => ({ handle, cell: null })));
  const move = new PartMove(board, handles);
  let turned: Similarity = translation(0, 0);
  const to = ([x, y]: Vec2): Similarity => composeSimilarity(translation(x - origin[0], y - origin[1]), turned);
  const under = ([x, y]: Vec2): Similarity => to(onGrid([x - held[0], y - held[1]], board.grid ?? PIN_GRID));
  let shown: { readonly key: string; readonly drafts: readonly Draft[] } | null = null;
  const preview = (cursor: Vec2): readonly Draft[] => {
    const m = under(cursor);
    const key = m.join();
    if (shown?.key !== key) shown = { key, drafts: [...outline.map((draft) => transformDraft(draft, m)), ...movedDrafts(move.at(m, FRAME_BUDGET))] };
    return shown.drafts;
  };
  for (;;) {
    const answer = await io.point({ prompt: parts.length === 1 ? 'pcbMoveTo' : 'pcbMoveAllTo', fills: [lead.name, String(parts.length)], options: [ROTATE, FLIP], keys: true, raw: true, unrouted: move.nets, preview });
    if (isOption(answer, 'rotate')) {
      turned = composeSimilarity(rotationAbout(origin, Math.PI / 2), turned);
      continue;
    }
    if (isOption(answer, 'flip')) {
      turned = composeSimilarity(mirrorAcross(origin, [origin[0], origin[1] + 1]), turned);
      continue;
    }
    if (!isPoint(answer)) return;
    const matrix = io.picked() === null ? to(answer) : under(answer);
    if (matrix.every((value, i) => Math.abs(value - (i === 0 || i === 3 ? 1 : 0)) < 1e-9)) return;
    const { tracks, lost } = move.at(matrix);
    const op: PcbOp = {
      op: 'moveParts',
      parts: [...handles],
      matrix,
      tracks: tracks.map(({ handle, points }): RouteMoved => ({ handle, points })),
      lost,
    };
    io.modify('pcbMove', [], { kind: 'pcb', op });
    if (lost.length > 0) io.say(`pcbMoveUnrouted:${lost.length}`);
    return;
  }
}

function movedDrafts({ tracks, unrouted, vias }: MovedBoard): Draft[] {
  const drafts = tracks.flatMap(({ points, width }) => trackOutline(points, width));
  for (const { x, y, diameter } of vias) drafts.push({ kind: 'circle', center: [x, y], radius: diameter / 2 });
  for (let i = 0; i + 3 < unrouted.length; i += 4) drafts.push({ kind: 'line', from: [unrouted[i], unrouted[i + 1]], to: [unrouted[i + 2], unrouted[i + 3]] });
  return drafts;
}
