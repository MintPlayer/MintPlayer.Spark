import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { Router, type RouteResult } from '@mintplayer/mercator-pcb';
import { isOption, isPoint, type CommandOption, type CommandRun } from './command-session';
import type { RouteMoved, RouteTrack, RouteViaPlace } from './pcb-place';

export { rulesOf as routeRulesOf };

// ROUTE and DRAG (docs/mercator_pcb_PRD.md §5.6 B5, D14). The router (pcb/router.pg) runs on the page, inside the command: a head
// follows the pointer with every move, which a worker round trip would make late. Its world is the board as the worker read it when
// the command started (`RouteBoard`); nothing changes on the board until the route ends, as one step.

/** The dialog the page answers ROUTE and DRAG with, without a form: the board as the router takes it. */
export const PCB_ROUTE_DIALOG = 'pcbRouteBoard';

/** The board for the router: its copper, by item, with handles to name what a route shoves. Lengths in mm. */
export interface RouteBoard {
  readonly copperCount: number;
  /** The copper layer a route starts on when its start is on several (the current layer when it is copper). */
  readonly layer: number;
  readonly tracks: readonly {
    readonly id: number;
    readonly handle: string;
    readonly layer: number;
    readonly net: number;
    readonly width: number;
    readonly points: readonly number[];
    /** Copper that stays where it is: a line, an arc, a letter (docs/mercator_command_ui_PRD.md D35). It is kept clear of, never shoved or dragged. */
    readonly fixed?: boolean;
  }[];
  /** Filled copper that is no pour (D35): x, y pairs each. */
  readonly areas?: readonly { readonly id: number; readonly layer: number; readonly net: number; readonly points: readonly number[] }[];
  readonly vias: readonly {
    readonly id: number;
    readonly net: number;
    readonly x: number;
    readonly y: number;
    readonly diameter: number;
    readonly from: number;
    readonly to: number;
    /** Its span's height through the stack-up (§5.9 A3): what it adds to its net's length. */
    readonly height?: number;
  }[];
  readonly pads: readonly {
    readonly id: number;
    readonly net: number;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly round: boolean;
    readonly polygon: readonly number[];
    readonly layers: number;
    /** Its footprint's handle (AUTOROUTE's selected nets, §5.9 A8). */
    readonly handle?: string;
  }[];
  /** Each net's rules: its class's, or the board's. */
  readonly nets: readonly { readonly id: number; readonly width: number; readonly clearance: number; readonly viaDiameter: number; readonly viaDrill: number }[];
  readonly rules: { readonly width: number; readonly clearance: number; readonly viaDiameter: number; readonly viaDrill: number };
  /** §5.9 A1: which via kinds the rules allow, and a micro via's size and the most layers it spans. */
  readonly viaRules?: { readonly blindBuried: boolean; readonly micro: boolean; readonly microDiameter: number; readonly microDrill: number; readonly microMaxSpan: number };
  /** §5.9 A8: the differential pairs by net, with their width and gap (the class's when the pair has none). */
  readonly pairs?: readonly { readonly positive: number; readonly negative: number; readonly width: number; readonly gap: number; readonly maxSkew: number }[];
  /** §5.9 A8: the length groups: their nets, target (0: the longest of them) and tolerance. */
  readonly groups?: readonly { readonly name: string; readonly nets: readonly number[]; readonly target: number; readonly tolerance: number }[];
  /** AUTOROUTE (§5.9 A8): the board's edge first and its cut-outs (x, y pairs), the keep-outs, and how far copper keeps from the edge. */
  readonly outlines?: readonly (readonly number[])[];
  readonly keepOuts?: readonly { readonly points: readonly number[]; readonly layers: number; readonly noTracks: boolean; readonly noVias: boolean }[];
  readonly edgeClearance?: number;
  /**
   * AUTOROUTE: the connections still to make, the ratsnest's, each between two pads of its net. A pad that reaches its pour through a
   * via (followups PRD D5, #882) has `via`: the spot the worker found for it in the pour's fill, whose own id `toPad` names, and which
   * the router routes to as a pad on every layer; the via is placed when that connection is routed.
   */
  readonly ratsnest?: readonly RatsnestConnection[];
  /**
   * AUTOROUTE: the net of each of the ratsnest's lines that is no connection the router can make (no pad, or no spot for a via), which
   * the count shows as unrouted (D5).
   */
  readonly ratsnestLeft?: readonly number[];
}

/** A connection AUTOROUTE makes (D5): pad to pad, or pad to a via into the net's pour. */
export interface RatsnestConnection {
  readonly net: number;
  readonly fromPad: number;
  readonly toPad: number;
  readonly via?: { readonly x: number; readonly y: number; readonly diameter: number; readonly drill: number };
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const HIGHLIGHT = option('highlight', 'H');
const WALKAROUND = option('walkaround', 'W');
const SHOVE = option('shove', 'S');
const POSTURE = option('posture', '/');
const VIA = option('via', 'V');
const BLIND = option('blind', 'B');
const MICRO = option('micro', 'M');
const PAIR = option('pair', 'D');

/** The router's modes, as `propose` takes them. */
export const RouteMode = { Highlight: 0, Walkaround: 1, Shove: 2 } as const;

/** A track's outline as the preview draws it: each run a capsule, as wide as the track. */
export function trackOutline(points: readonly number[], width: number): Draft[] {
  const r = width / 2;
  const drafts: Draft[] = [];
  for (let i = 0; i + 3 < points.length; i += 2) {
    const [ax, ay, bx, by] = [points[i], points[i + 1], points[i + 2], points[i + 3]];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 1e-9) {
      drafts.push({ kind: 'circle', center: [ax, ay], radius: r });
      continue;
    }
    const [nx, ny] = [(-(by - ay) / length) * r, ((bx - ax) / length) * r];
    // The right side forward, a half circle round b, the left side back, a half circle round a: counter-clockwise.
    drafts.push({
      kind: 'polyline',
      vertices: [
        [ax - nx, ay - ny, 0],
        [bx - nx, by - ny, 1],
        [bx + nx, by + ny, 0],
        [ax + nx, ay + ny, 1],
      ],
      closed: true,
    });
  }
  return drafts;
}

/** The world for a net's route: every track, via and pad of the board, at the net's clearance. */
export function routerOf(board: RouteBoard, clearance: number): Router {
  const router = new Router(1.0, clearance);
  for (const track of board.tracks) {
    if (track.fixed === true) router.addFixedTrack(track.id, 1 << track.layer, track.net, track.width, [...track.points]);
    else router.addTrack(track.id, 1 << track.layer, track.net, track.width, [...track.points]);
  }
  for (const area of board.areas ?? []) router.addPolygon(area.id, 1 << area.layer, area.net, [...area.points]);
  for (const via of board.vias) {
    let mask = 0;
    for (let copper = via.from; copper <= via.to; copper++) mask |= 1 << copper;
    router.addCapsule(via.id, mask, via.net, via.x, via.y, via.x, via.y, via.diameter / 2);
  }
  for (const pad of board.pads) {
    if (pad.layers === 0) continue;
    if (pad.round || pad.polygon.length < 6) router.addCapsule(pad.id, pad.layers, pad.net, pad.x, pad.y, pad.x, pad.y, Math.max(pad.w, pad.h) / 2);
    else router.addPolygon(pad.id, pad.layers, pad.net, [...pad.polygon]);
  }
  return router;
}

/** Whether (x, y) is on a pad: inside its polygon, or within its radius. */
function onPad(pad: RouteBoard['pads'][number], x: number, y: number): boolean {
  if (pad.round || pad.polygon.length < 6) return Math.hypot(x - pad.x, y - pad.y) <= Math.max(pad.w, pad.h) / 2;
  let inside = false;
  const p = pad.polygon;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
  }
  return inside;
}

/** The lowest copper layer of a mask, or -1. */
const lowest = (mask: number): number => (mask === 0 ? -1 : Math.log2(mask & -mask));

/** Where a route starts at a point: a pad's centre or a track's end, with its net and the layer it goes on. Null for neither. */
export function routeStart(board: RouteBoard, at: Vec2): { x: number; y: number; net: number; layer: number; pad: number } | null {
  const [x, y] = at;
  for (const pad of board.pads) {
    if (pad.layers === 0 || !onPad(pad, x, y)) continue;
    const layer = (pad.layers & (1 << board.layer)) !== 0 ? board.layer : lowest(pad.layers);
    return { x: pad.x, y: pad.y, net: pad.net, layer, pad: pad.id };
  }
  let best: { x: number; y: number; net: number; layer: number; pad: number } | null = null;
  let nearest = Infinity;
  for (const track of board.tracks) {
    const ends: Vec2[] = [
      [track.points[0], track.points[1]],
      [track.points[track.points.length - 2], track.points[track.points.length - 1]],
    ];
    for (const [ex, ey] of ends) {
      const d = Math.hypot(ex - x, ey - y);
      if (d <= Math.max(track.width, 0.5) && d < nearest) {
        nearest = d;
        best = { x: ex, y: ey, net: track.net, layer: track.layer, pad: 0 };
      }
    }
  }
  return best;
}

/** An id no item of the board has, for what a route adds. */
const freeId = (board: RouteBoard): number => Math.max(0, ...[board.tracks, board.vias, board.pads, board.areas ?? []].flatMap((items) => items.map(({ id }) => id))) + 1;

const rulesOf = (board: RouteBoard, net: number) => board.nets.find((rules) => rules.id === net) ?? board.rules;

/** The other layer of a via's pair: the top and the bottom swap, an inner layer goes to the top. */
const pairOf = (layer: number, count: number): number => (count <= 1 ? 0 : layer === 0 ? count - 1 : 0);

/** The outlines of the items a head collides with, by id. */
function collided(board: RouteBoard, ids: readonly number[]): Draft[] {
  const wanted = new Set(ids);
  const drafts: Draft[] = [];
  for (const track of board.tracks) if (wanted.has(track.id)) drafts.push(...trackOutline(track.points, track.width));
  for (const via of board.vias) if (wanted.has(via.id)) drafts.push({ kind: 'circle', center: [via.x, via.y], radius: via.diameter / 2 });
  const ring = (points: readonly number[]): Draft => ({ kind: 'polyline', vertices: pairsOf(points).map(([x, y]) => [x, y, 0] as const), closed: true });
  for (const area of board.areas ?? []) if (wanted.has(area.id)) drafts.push(ring(area.points));
  for (const pad of board.pads) {
    if (!wanted.has(pad.id)) continue;
    if (pad.round || pad.polygon.length < 6) drafts.push({ kind: 'circle', center: [pad.x, pad.y], radius: Math.max(pad.w, pad.h) / 2 });
    else drafts.push(ring(pad.polygon));
  }
  return drafts;
}

const pairsOf = (flat: readonly number[]): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
};

/** A result's lines and vias as the preview draws them. */
function resultDrafts(result: RouteResult): Draft[] {
  const drafts: Draft[] = [];
  for (const line of result.lines) drafts.push(...trackOutline(line.points, line.width));
  for (const via of result.vias) drafts.push({ kind: 'circle', center: [via.x, via.y], radius: via.radius });
  return drafts;
}

/**
 * ROUTE (§5.6 B5): from a pad or a track's end, a head follows the pointer at 45° (or 90°, `/` switches the corner) and a click
 * keeps it; H, W and S pick the mode (highlight collisions, walk around, shove); V puts a through via at the head's end and goes on
 * on the other layer of the pair, B a blind or buried via to the next layer and M a micro via to it, as the rules allow (§5.9 A8). The
 * width and the clearance are the net class's. Enter, or a click on a pad of the net, ends the route, and the route is one step: its
 * tracks, its vias and the tracks it shoved. D at the start routes a differential pair as one (§5.9 A8).
 */
export const routeCommand: CommandRun = async (io) => {
  let pairMode = false;
  for (;;) {
    // The board is read again for each route: the next one meets the tracks the last one laid and shoved (the worker applied them).
    const board = await io.dialog<RouteBoard>({ prompt: 'pcbRouteStart', dialog: PCB_ROUTE_DIALOG });
    if (board === null) return;
    const start = await routeStartOf(io, board, pairMode, (on) => (pairMode = on));
    if (start === null) return;
    const partner = pairMode ? pairPartner(board, start) : null;
    if (pairMode && partner === null) io.say('pcbRouteNoPair');
    if (partner !== null) await routePairFrom(io, board, start, partner);
    else await routeFrom(io, board, start);
  }
};

/** The route's start, asked until it is a pad or a track's end; null when Enter ends the command. D switches the pair mode. */
async function routeStartOf(io: Parameters<CommandRun>[0], board: RouteBoard, pairMode: boolean, setPair: (on: boolean) => void): Promise<ReturnType<typeof routeStart>> {
  let pair = pairMode;
  for (;;) {
    const first = await io.point({ prompt: pair ? 'pcbRoutePairStart' : 'pcbRouteStart', enter: true, options: [PAIR] });
    if (isOption(first, 'pair')) {
      pair = !pair;
      setPair(pair);
      continue;
    }
    if (!isPoint(first)) return null;
    const start = routeStart(board, first);
    if (start !== null) return start;
    io.say('pcbRouteNoStart');
  }
}

/** The length of a polyline (x, y pairs). */
export function pathLength(points: readonly number[]): number {
  let length = 0;
  for (let i = 0; i + 3 < points.length; i += 2) length += Math.hypot(points[i + 2] - points[i], points[i + 3] - points[i + 1]);
  return length;
}

/** A net's length (§5.9 A3): its tracks, and each via's span through the stack-up. */
export const netLength = (board: RouteBoard, net: number): number =>
  board.tracks.filter((track) => track.net === net).reduce((sum, track) => sum + pathLength(track.points), 0) +
  board.vias.filter((via) => via.net === net).reduce((sum, via) => sum + (via.height ?? 0), 0);

/** A pair's other net and its pad nearest the start, with the pair's width and gap; null when the start's net is in no pair. */
export function pairPartner(board: RouteBoard, start: { x: number; y: number; net: number; layer: number }): { net: number; x: number; y: number; width: number; gap: number; positive: boolean } | null {
  const pair = board.pairs?.find((candidate) => candidate.positive === start.net || candidate.negative === start.net);
  if (pair === undefined) return null;
  const positive = pair.positive === start.net;
  const other = positive ? pair.negative : pair.positive;
  let best: RouteBoard['pads'][number] | null = null;
  for (const pad of board.pads) {
    if (pad.net !== other || (pad.layers & (1 << start.layer)) === 0) continue;
    if (best === null || Math.hypot(pad.x - start.x, pad.y - start.y) < Math.hypot(best.x - start.x, best.y - start.y)) best = pad;
  }
  if (best === null) return null;
  const rules = rulesOf(board, start.net);
  return { net: other, x: best.x, y: best.y, width: pair.width > 0 ? pair.width : rules.width, gap: pair.gap > 0 ? pair.gap : rules.clearance, positive };
}

/**
 * A differential pair's route (§5.9 A8, D14): the two pads' exits, then the pair's centre line follows the pointer as one line, its two
 * tracks at the pair's gap; a click keeps it. W and S pick walk around or shove, `/` the corner. Enter ends, as one step of both nets.
 */
async function routePairFrom(
  io: Parameters<CommandRun>[0],
  board: RouteBoard,
  start: { x: number; y: number; net: number; layer: number; pad: number },
  partner: { net: number; x: number; y: number; width: number; gap: number },
): Promise<void> {
  const rules = rulesOf(board, start.net);
  const router = routerOf(board, rules.clearance);
  const handleOf = new Map(board.tracks.map((track) => [track.id, track.handle]));
  let nextId = freeId(board);
  let shove = false;
  let diagonalFirst = true;
  const layer = start.layer;
  const a: number[] = [start.x, start.y];
  const b: number[] = [partner.x, partner.y];
  const moved = new Map<number, number[]>();
  const kept: Draft[] = [];
  const propose = (at: Vec2): RouteResult =>
    router.routePair(nextId, nextId + 1, 1 << layer, start.net, partner.net, partner.width, partner.gap, a[a.length - 2], a[a.length - 1], b[b.length - 2], b[b.length - 1], at[0], at[1], shove, diagonalFirst);
  const append = (own: number[], points: readonly number[]): void => {
    const joins = Math.hypot(points[0] - own[own.length - 2], points[1] - own[own.length - 1]) < 1e-9;
    own.push(...(joins ? points.slice(2) : points));
  };
  for (;;) {
    const answer = await io.point({
      prompt: 'pcbRoutePairNext',
      options: [WALKAROUND, SHOVE, POSTURE],
      enter: true,
      preview: (at) => [...kept, ...resultDrafts(propose(at))],
    });
    if (isOption(answer, 'walkaround') || isOption(answer, 'shove')) {
      shove = isOption(answer, 'shove');
      continue;
    }
    if (isOption(answer, 'posture')) {
      diagonalFirst = !diagonalFirst;
      continue;
    }
    if (!isPoint(answer)) break;
    const result = propose(answer);
    if (!result.ok || result.lines.length < 2) {
      io.say('pcbRouteBlocked');
      continue;
    }
    router.commit(result);
    append(a, result.lines[0].points);
    append(b, result.lines[1].points);
    for (const line of result.lines.slice(2)) if (handleOf.has(line.id)) moved.set(line.id, [...line.points]);
    kept.push(...trackOutline(result.lines[0].points, partner.width), ...trackOutline(result.lines[1].points, partner.width));
    nextId += 2;
  }
  const tracks: RouteTrack[] = [
    { copper: layer, width: partner.width, points: a, net: start.net },
    { copper: layer, width: partner.width, points: b, net: partner.net },
  ].filter((track) => track.points.length >= 4);
  if (tracks.length === 0) return;
  const shoved: RouteMoved[] = [...moved].map(([id, points]) => ({ handle: handleOf.get(id)!, points }));
  io.modify('pcbRoute', [], { kind: 'pcb', op: { op: 'route', net: start.net, tracks, vias: [], moved: shoved } });
}

async function routeFrom(io: Parameters<CommandRun>[0], board: RouteBoard, start: { x: number; y: number; net: number; layer: number; pad: number }): Promise<void> {
  const rules = rulesOf(board, start.net);
  const router = routerOf(board, rules.clearance);
  const handleOf = new Map(board.tracks.map((track) => [track.id, track.handle]));
  let nextId = freeId(board);
  let mode: number = RouteMode.Walkaround;
  let posture = 0;
  let [sx, sy, layer] = [start.x, start.y, start.layer];
  let cursor: Vec2 = [sx, sy];
  /** The route so far: its tracks (one per layer run), its vias, and the shoved tracks' last points. */
  const tracks: { copper: number; points: number[] }[] = [{ copper: layer, points: [sx, sy] }];
  const vias: RouteViaPlace[] = [];
  const moved = new Map<number, number[]>();
  const kept: Draft[] = [];
  const propose = (at: Vec2): RouteResult => router.propose(nextId, 1 << layer, start.net, rules.width, sx, sy, at[0], at[1], mode, posture);
  const keep = (result: RouteResult): void => {
    router.commit(result);
    const head = result.lines[0];
    const own = tracks[tracks.length - 1];
    if (head !== undefined) {
      // A head whose start was moved off another net's copper (`snapped`) starts elsewhere: its first point is kept too.
      const [lx, ly] = own.points.slice(-2);
      const joins = Math.hypot(head.points[0] - lx, head.points[1] - ly) < 1e-9;
      own.points.push(...(joins ? head.points.slice(2) : head.points));
    }
    for (const line of result.lines.slice(1)) {
      if (handleOf.has(line.id)) moved.set(line.id, [...line.points]);
    }
    kept.push(...(head === undefined ? [] : trackOutline(head.points, head.width)));
    nextId += 1;
    [sx, sy] = [result.endX, result.endY];
  };
  const finish = (): void => {
    const done: RouteTrack[] = tracks.filter((track) => track.points.length >= 4).map((track) => ({ copper: track.copper, width: rules.width, points: track.points }));
    if (done.length === 0 && vias.length === 0) return;
    const shoved: RouteMoved[] = [...moved].map(([id, points]) => ({ handle: handleOf.get(id)!, points }));
    io.modify('pcbRoute', [], { kind: 'pcb', op: { op: 'route', net: start.net, tracks: done, vias, moved: shoved } });
  };
  for (;;) {
    const answer = await io.point({
      prompt: 'pcbRouteNext',
      options: [HIGHLIGHT, WALKAROUND, SHOVE, POSTURE, VIA, BLIND, MICRO],
      enter: true,
      preview: (at) => {
        cursor = at;
        const result = propose(at);
        // Highlight mode: what the straight head would hit, outlined.
        const hit = mode === RouteMode.Highlight ? collided(board, result.collisions) : [];
        return [...kept, ...resultDrafts(result), ...hit];
      },
    });
    if (isOption(answer, 'highlight') || isOption(answer, 'walkaround') || isOption(answer, 'shove')) {
      mode = isOption(answer, 'highlight') ? RouteMode.Highlight : isOption(answer, 'walkaround') ? RouteMode.Walkaround : RouteMode.Shove;
      continue;
    }
    if (isOption(answer, 'posture')) {
      posture = (posture + 1) % 4;
      continue;
    }
    if (isOption(answer, 'via') || isOption(answer, 'blind') || isOption(answer, 'micro')) {
      if (board.copperCount < 2) {
        io.say('pcbRouteOneLayer');
        continue;
      }
      // §5.9 A8: a through via to the pair's other layer; a blind, buried or micro via to the next layer, as the rules allow.
      const micro = isOption(answer, 'micro');
      const next = isOption(answer, 'via') ? null : layer + 1 < board.copperCount ? layer + 1 : layer - 1;
      if (isOption(answer, 'blind') && board.viaRules?.blindBuried !== true && board.copperCount > 2) {
        io.say('pcbRouteBlindOff');
        continue;
      }
      if (micro && board.viaRules?.micro !== true) {
        io.say('pcbRouteMicroOff');
        continue;
      }
      const to = next ?? pairOf(layer, board.copperCount);
      const diameter = micro ? board.viaRules!.microDiameter : rules.viaDiameter;
      const drill = micro ? board.viaRules!.microDrill : rules.viaDrill;
      const result = router.insertVia(propose(cursor), nextId + 1, diameter / 2, 1 << to);
      if (!result.legal) {
        io.say('pcbRouteBlocked');
        continue;
      }
      keep(result);
      nextId += 1;
      vias.push({ at: [result.endX, result.endY], diameter, drill, from: Math.min(layer, to), to: Math.max(layer, to), ...(micro ? { micro } : {}) });
      kept.push({ kind: 'circle', center: [result.endX, result.endY], radius: diameter / 2 });
      layer = to;
      tracks.push({ copper: layer, points: [sx, sy] });
      continue;
    }
    if (!isPoint(answer)) {
      finish();
      return;
    }
    const result = propose(answer);
    // A head that stopped short is still clean (`limited`): it is kept as far as it went.
    if (!result.ok || result.lines.length === 0) {
      io.say('pcbRouteBlocked');
      continue;
    }
    keep(result);
    // A click on a pad of the net, other than the start's, ends the route there.
    const end = board.pads.find((pad) => pad.id !== start.pad && pad.net === start.net && pad.net !== 0 && (pad.layers & (1 << layer)) !== 0 && onPad(pad, sx, sy));
    if (end !== undefined && result.complete) {
      finish();
      return;
    }
  }
}

/** The segment of a track nearest a point, within its width: its track's id and the segment's index. Copper that stays where it is has none. */
export function trackSegmentAt(board: RouteBoard, at: Vec2): { track: RouteBoard['tracks'][number]; segment: number } | null {
  const [x, y] = at;
  let best: { track: RouteBoard['tracks'][number]; segment: number } | null = null;
  let nearest = Infinity;
  for (const track of board.tracks) {
    if (track.fixed === true) continue;
    for (let i = 0; i + 3 < track.points.length; i += 2) {
      const [ax, ay, bx, by] = [track.points[i], track.points[i + 1], track.points[i + 2], track.points[i + 3]];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
      if (d <= Math.max(track.width, 0.5) && d < nearest) {
        nearest = d;
        best = { track, segment: i / 2 };
      }
    }
  }
  return best;
}

/**
 * DRAG (§5.6 B5): a track's segment, picked, follows the pointer along its normal while its neighbours keep their angles; the tracks
 * in its way are shoved. A click keeps it, as one step.
 */
export const dragCommand: CommandRun = async (io) => {
  const board = await io.dialog<RouteBoard>({ prompt: 'pcbDragPick', dialog: PCB_ROUTE_DIALOG });
  if (board === null) return;
  for (;;) {
    const picked = await io.point({ prompt: 'pcbDragPick', enter: true });
    if (!isPoint(picked)) return;
    const hit = trackSegmentAt(board, picked);
    if (hit === null) {
      io.say('pcbDragNoTrack');
      continue;
    }
    const { track, segment } = hit;
    const router = routerOf(board, rulesOf(board, track.net).clearance);
    const [ax, ay, bx, by] = track.points.slice(segment * 2, segment * 2 + 4);
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
    const offsetAt = ([x, y]: Vec2): number => (x - picked[0]) * nx + (y - picked[1]) * ny;
    const answer = await io.point({
      prompt: 'pcbDragTo',
      preview: (at) => resultDrafts(router.dragSegment(track.id, segment, offsetAt(at), true)),
    });
    if (!isPoint(answer)) return;
    const result = router.dragSegment(track.id, segment, offsetAt(answer), true);
    if (!result.ok || result.lines.length === 0) {
      io.say('pcbRouteBlocked');
      continue;
    }
    const handles = new Map(board.tracks.map((t) => [t.id, t.handle]));
    const moved: RouteMoved[] = result.lines.filter((line) => handles.has(line.id)).map((line) => ({ handle: handles.get(line.id)!, points: [...line.points] }));
    io.modify('pcbDrag', [], { kind: 'pcb', op: { op: 'route', net: track.net, tracks: [], vias: [], moved } });
    return;
  }
};
