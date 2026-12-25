import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import type { RouteResult } from '@mintplayer/mercator-pcb';
import { COPPER_OPTION, isOption, isPoint, type CommandOption, type CommandRun } from './command-session';
import { barredAt, barredMessage, type BarredBy } from './pcb-barriers';
import { movedTracks, pieceAt, pieceIds } from './pcb-pieces';
import type { RouteMoved, RouteTrack, RouteViaPlace } from './pcb-place';
import type { PcbMakerLimits } from './pcb-rules';
import { copperAt, copperSpan, nearestOnTrack, onPad, RouteNet, routerOf, type RouteTarget } from './pcb-route-world';
import { otherSidePad, viaBeforePad, type ViaJoin } from './pcb-via-join';

export { connectPad, connectTrack, connectVia, copperSpan, nearestOnTrack, onPad, routerOf, trackOfRun } from './pcb-route-world';
export { rulesOf as routeRulesOf };

// ROUTE and DRAG (docs/mercator_pcb_PRD.md §5.6 B5, D14). The router (pcb/router.pg) runs on the page, inside the command: a head
// follows the pointer with every move, which a worker round trip would make late. Its world is the board as the worker read it when
// the command started (`RouteBoard`); nothing changes on the board until the route ends, as one step.

/** The dialog the page answers ROUTE and DRAG with, without a form: the board as the router takes it. */
export const PCB_ROUTE_DIALOG = 'pcbRouteBoard';

/** A footprint on the board: its insert, its designator, its origin, and the box round all it draws. */
export interface BoardPart {
  readonly handle: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  /** Left, bottom, right, top. */
  readonly box: readonly [number, number, number, number];
}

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
    readonly drill?: number;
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
    /** Its hole's diameter, 0 for none, and whether that is plated: one that is not is bare on the layers where the pad has no copper. */
    readonly drill?: number;
    readonly plated?: boolean;
  }[];
  /** Each net's rules: its class's, or the board's. */
  readonly nets: readonly {
    readonly id: number;
    readonly width: number;
    readonly clearance: number;
    readonly viaDiameter: number;
    readonly viaDrill: number;
    readonly name?: string;
    /** One pin's own net, which nothing else is on and nobody named: a route may join it to another (command UI PRD D48). */
    readonly free?: boolean;
  }[];
  /** The footprints, the board's grid and the nets that have a pour: what a move takes (command UI PRD D43). */
  readonly parts?: readonly BoardPart[];
  readonly grid?: number;
  readonly poured?: readonly number[];
  /** The copper layers' names from the top, in the user's language: the page's. */
  readonly layerNames?: readonly string[];
  /** AUTOROUTE's settings of last time, which the page keeps; none before the first. */
  readonly autoroute?: AutorouteSettings;
  readonly rules: { readonly width: number; readonly clearance: number; readonly viaDiameter: number; readonly viaDrill: number };
  /** What the board's maker can make (docs/mercator_pcb_quality_PRD.md Q-D21e): TRACKSIZE and VIASIZE keep to it. */
  readonly maker?: PcbMakerLimits & { readonly platesHoles?: boolean };
  /**
   * What the parts cover on their side of a board whose maker can't have a via under one (docs/mercator_pcb_capabilities_PRD.md C-D20, C-D21), with the
   * outer copper layer of that side as a mask. A track may pass; a keep-out it is not.
   */
  readonly viaBarred?: readonly { readonly points: readonly number[]; readonly layers: number }[];
  /** §5.9 A1: which via kinds the rules allow, and a micro via's size and the most layers it spans. */
  readonly viaRules?: { readonly blindBuried: boolean; readonly micro: boolean; readonly microDiameter: number; readonly microDrill: number; readonly microMaxSpan: number };
  /** §5.9 A8: the differential pairs by net, with their width and gap (the class's when the pair has none). */
  readonly pairs?: readonly { readonly positive: number; readonly negative: number; readonly width: number; readonly gap: number; readonly maxSkew: number }[];
  /** §5.9 A8: the length groups: their nets, target (0: the longest of them) and tolerance. */
  readonly groups?: readonly { readonly name: string; readonly nets: readonly number[]; readonly target: number; readonly tolerance: number }[];
  /** The board's edge first and its cut-outs (x, y pairs), the keep-outs, and how far copper keeps from the edge and from a hole that is not plated. */
  readonly outlines?: readonly (readonly number[])[];
  readonly keepOuts?: readonly { readonly points: readonly number[]; readonly layers: number; readonly noTracks: boolean; readonly noVias: boolean }[];
  readonly edgeClearance?: number;
  readonly holeClearance?: number;
  /** How far the edges of two holes keep from each other; only AUTOROUTE looks at it. */
  readonly holeToHole?: number;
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

/** What AUTOROUTE goes for, and where it may lay tracks (docs/mercator_pcb_quality_PRD.md Q-D31). */
export interface AutorouteSettings {
  /** As few vias as it can, as short as it can, or the one weighed against the other. */
  readonly aim: 'balanced' | 'vias' | 'length';
  /** The copper layers that take tracks: bit k for layer k from the top. */
  readonly layers: number;
}

/** A place on a track or a via of the net, where a connection begins or ends as it does on a pad. */
export interface RatsnestSpot {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly layers: number;
}

/** A connection AUTOROUTE makes (D5): pad to pad, or pad to a via into the net's pour. An end that is no pad is one of `spots`. */
export interface RatsnestConnection {
  readonly net: number;
  readonly fromPad: number;
  readonly toPad: number;
  readonly spots?: readonly RatsnestSpot[];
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
const WIDTH = option('width', 'I');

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

/** The lowest copper layer of a mask, or -1. */
const lowest = (mask: number): number => (mask === 0 ? -1 : Math.log2(mask & -mask));

/** Where a route starts. */
export interface RouteStart {
  readonly x: number;
  readonly y: number;
  readonly net: number;
  readonly layer: number;
  /** The pad's id; 0 for a via, a track or no copper. */
  readonly pad: number;
}

/**
 * Where a route starts at a point: a pad's or a via's centre, a track's end or a place along it, with its net and the layer it goes on. Null where
 * there is no copper. A track on the board's current layer goes before one on another.
 */
export function routeStart(board: RouteBoard, at: Vec2): RouteStart | null {
  const [x, y] = at;
  for (const pad of board.pads) {
    if (pad.layers === 0 || !onPad(pad, x, y)) continue;
    const layer = (pad.layers & (1 << board.layer)) !== 0 ? board.layer : lowest(pad.layers);
    return { x: pad.x, y: pad.y, net: pad.net, layer, pad: pad.id };
  }
  for (const via of board.vias) {
    if (Math.hypot(x - via.x, y - via.y) > via.diameter / 2) continue;
    return { x: via.x, y: via.y, net: via.net, layer: via.from <= board.layer && board.layer <= via.to ? board.layer : via.from, pad: 0 };
  }
  const starts: { start: RouteStart; rank: number }[] = [];
  for (const track of board.tracks) {
    const reach = Math.max(track.width, 0.5);
    // An end before a place along a track, and the current layer before both.
    const other = track.layer === board.layer ? 0 : 2 * reach;
    const start = { net: track.net, layer: track.layer, pad: 0 };
    for (const end of [0, track.points.length - 2]) {
      const [ex, ey] = [track.points[end], track.points[end + 1]];
      const distance = Math.hypot(ex - x, ey - y);
      if (distance <= reach) starts.push({ start: { x: ex, y: ey, ...start }, rank: distance + other });
    }
    const near = nearestOnTrack(track.points, x, y);
    if (near.distance <= reach) starts.push({ start: { x: near.x, y: near.y, ...start }, rank: near.distance + reach + other });
  }
  return starts.reduce<(typeof starts)[number] | null>((best, one) => (best === null || one.rank < best.rank ? one : best), null)?.start ?? null;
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

/** The outlines of the parts that no via can be under, which VIA and ROUTE show while they are at work. */
const barredDrafts = (board: RouteBoard): Draft[] => (board.viaBarred ?? []).map(({ points }) => ({ kind: 'polyline', vertices: pairsOf(points).map(([x, y]) => [x, y, 0] as const), closed: true }));

/** A result's lines and vias as the preview draws them. */
function resultDrafts(result: RouteResult): Draft[] {
  const drafts: Draft[] = [];
  for (const line of result.lines) drafts.push(...trackOutline(line.points, line.width));
  for (const via of result.vias) drafts.push({ kind: 'circle', center: [via.x, via.y], radius: via.radius });
  return drafts;
}

/**
 * ROUTE (§5.6 B5): from a pad, a via, a track or a place with no copper, a head follows the pointer at 45° (or 90°, `/` switches the corner) and
 * a click keeps it; H, W and S pick the mode (highlight collisions, walk around, shove). V puts a through via at the head's end and goes on
 * on the other layer of the pair, B a blind or buried via to the next layer and M a micro via to it, as the rules allow (§5.9 A8). Another copper
 * layer chosen in the layer list adds the via too (command UI PRD D40). The width is the net class's until I types one, the clearance is the
 * class's. Enter, or a click on copper of the net, ends the route, and the route is one step: its tracks, its vias and the tracks it shoved. A
 * pad that nothing is joined to yet is taken along, and the schematic follows (D48). D at the start routes a differential pair as one (§5.9 A8).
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

/** The copper layer an answer chooses in the layer list (`CommandSession.chooseCopper`), or null. */
function chosenCopper(answer: unknown): number | null {
  const option = typeof answer === 'object' && answer !== null ? (answer as { option?: string }).option : undefined;
  return option?.startsWith(COPPER_OPTION) === true ? Number(option.slice(COPPER_OPTION.length)) : null;
}

/** The route's start; null when Enter ends the command. D switches the pair mode, whose start is copper; a track's can be anywhere. */
async function routeStartOf(io: Parameters<CommandRun>[0], read: RouteBoard, pairMode: boolean, setPair: (on: boolean) => void): Promise<RouteStart | null> {
  let pair = pairMode;
  let board = read;
  for (;;) {
    // `raw`: no object snap. The route finds the copper under the click itself, and a pad's corner is no place to start.
    const first = await io.point({ prompt: pair ? 'pcbRoutePairStart' : 'pcbRouteStart', enter: true, options: [PAIR], copper: board.layer, raw: true });
    const copper = chosenCopper(first);
    if (copper !== null) {
      board = { ...board, layer: copper };
      continue;
    }
    if (isOption(first, 'pair')) {
      pair = !pair;
      setPair(pair);
      continue;
    }
    if (!isPoint(first)) return null;
    const start = routeStart(board, first);
    if (start !== null) return start;
    if (!pair) return { x: first[0], y: first[1], net: 0, layer: board.layer, pad: 0 };
    io.say('pcbRouteNoStart');
  }
}

/** A width as the prompt shows it, in mm. */
const widthText = (width: number): string => String(Math.round(width * 1000) / 1000);

/**
 * VIA (command UI PRD D41): a through via at each click, on the net of what is under it, until Enter. One beside copper of another net is refused.
 */
export const viaCommand: CommandRun = async (io) => {
  for (;;) {
    const board = await io.dialog<RouteBoard>({ prompt: 'pcbViaAt', dialog: PCB_ROUTE_DIALOG });
    if (board === null) return;
    if (board.copperCount < 2) {
      io.say('pcbRouteOneLayer');
      return;
    }
    const areas = barredDrafts(board);
    const at = await io.point({ prompt: 'pcbViaAt', enter: true, raw: true, preview: (cursor) => [...areas, { kind: 'circle', center: viaPlace(board, cursor).at, radius: viaPlace(board, cursor).diameter / 2 }] });
    if (!isPoint(at)) return;
    const via = viaPlace(board, at);
    if (!via.fits) {
      io.say(via.barred === null ? 'pcbViaBlocked' : barredMessage(board, via.barred));
      continue;
    }
    io.modify('pcbVia', [], {
      kind: 'pcb',
      op: { op: 'route', net: via.net, tracks: [], vias: [{ at: via.at, diameter: via.diameter, drill: via.drill, from: 0, to: board.copperCount - 1 }], moved: [] },
    });
  }
};

/** A via at a point: on the middle of the track under it, with its net and its class's size, and whether it can stand there; `barred` says why not, when it is no other copper. */
export function viaPlace(board: RouteBoard, at: Vec2): { at: Vec2; net: number; diameter: number; drill: number; fits: boolean; barred: BarredBy | null } {
  const layers = [board.layer, ...Array.from({ length: board.copperCount }, (_, copper) => copper).filter((copper) => copper !== board.layer)];
  const under = layers.map((layer) => copperAt(board, at, layer)).find((target) => target !== null) ?? null;
  const rules = rulesOf(board, under?.net ?? 0);
  const place: Vec2 = under !== null && under.pad === 0 ? [under.x, under.y] : at;
  const radius = rules.viaDiameter / 2;
  // What the via would be too close to: a disc on every layer, and the router's own reading of the clearance.
  const every = copperSpan(0, board.copperCount - 1);
  const hit = routerOf(board, rules.clearance).propose(freeId(board), every, under?.net ?? 0, radius * 2, place[0], place[1], place[0], place[1], RouteMode.Highlight, 0);
  const barred = barredAt(board, place, radius, every, { drill: rules.viaDrill });
  // Below 0 is a barrier, which `barred` has read by the rules for a via.
  return { at: place, net: under?.net ?? 0, diameter: rules.viaDiameter, drill: rules.viaDrill, fits: barred === null && hit.collisions.every((id) => id === under?.id || id < 0), barred };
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
  const pieces = pieceIds(board);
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
      raw: true,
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
    for (const line of result.lines.slice(2)) if (pieces.has(line.id)) moved.set(line.id, [...line.points]);
    kept.push(...trackOutline(result.lines[0].points, partner.width), ...trackOutline(result.lines[1].points, partner.width));
    nextId += 2;
  }
  const tracks: RouteTrack[] = [
    { copper: layer, width: partner.width, points: a, net: start.net },
    { copper: layer, width: partner.width, points: b, net: partner.net },
  ].filter((track) => track.points.length >= 4);
  if (tracks.length === 0) return;
  const shoved: RouteMoved[] = movedTracks(board, moved);
  io.modify('pcbRoute', [], { kind: 'pcb', op: { op: 'route', net: start.net, tracks, vias: [], moved: shoved } });
}

async function routeFrom(io: Parameters<CommandRun>[0], board: RouteBoard, start: RouteStart): Promise<void> {
  const rules = rulesOf(board, start.net);
  const router = routerOf(board, rules.clearance);
  const route = new RouteNet(board, router, start);
  const pieces = pieceIds(board);
  let nextId = freeId(board);
  let mode: number = RouteMode.Walkaround;
  let posture = 0;
  let width = rules.width;
  let [sx, sy, layer] = [start.x, start.y, start.layer];
  let cursor: Vec2 = [sx, sy];
  /** The layer a via at the next click goes to: chosen before the route had a point to put one at. */
  let pending: number | null = null;
  /** The route so far: its tracks (one per layer and width), its vias, and the shoved tracks' last points. */
  const tracks: { copper: number; width: number; points: number[] }[] = [{ copper: layer, width, points: [sx, sy] }];
  const vias: RouteViaPlace[] = [];
  const moved = new Map<number, number[]>();
  const kept: Draft[] = barredDrafts(board);
  const propose = (at: Vec2): RouteResult => router.propose(nextId, 1 << layer, route.net, width, sx, sy, at[0], at[1], mode, posture);
  /** The way to the pad pointed at, looked for once from where the route is. */
  let found: { readonly key: string; readonly join: ViaJoin | null } | null = null;
  /**
   * The way to a pad that is soldered on the other side: a via before it, and the last bit there (docs/mercator_pcb_capabilities_PRD.md C-D16). Null at any
   * other place, and when there is no room.
   */
  const around = (at: Vec2): ViaJoin | null => {
    const pad = pending === null && board.copperCount > 1 ? otherSidePad(board, at, layer) : null;
    if (pad === null) return null;
    // What the route can end on is read on the pad's own side.
    route.aim(at, Math.log2(pad.layers & -pad.layers));
    if (route.end()?.pad !== pad.id) return null;
    const key = [pad.id, sx, sy, layer, width, posture, route.net].join('/');
    if (found?.key !== key) found = { key, join: viaBeforePad({ board, router, id: nextId, net: route.net, width, from: [sx, sy], layer, pad, diameter: rules.viaDiameter, drill: rules.viaDrill, posture }) };
    return found.join;
  };
  /** The head to a point, with the net of what is there. */
  const head = (at: Vec2): RouteResult => {
    const to = route.aim(at, layer);
    return propose(to);
  };
  const keep = (result: RouteResult): void => {
    router.commit(result);
    const line = result.lines[0];
    const own = tracks[tracks.length - 1];
    if (line !== undefined) {
      // A head whose start was moved off another net's copper (`snapped`) starts elsewhere: its first point is kept too.
      const [lx, ly] = own.points.slice(-2);
      const joins = Math.hypot(line.points[0] - lx, line.points[1] - ly) < 1e-9;
      own.points.push(...(joins ? line.points.slice(2) : line.points));
      route.lay(nextId, 1 << layer, width);
    }
    for (const shoved of result.lines.slice(1)) {
      if (pieces.has(shoved.id)) moved.set(shoved.id, [...shoved.points]);
    }
    kept.push(...(line === undefined ? [] : trackOutline(line.points, line.width)));
    nextId += 1;
    [sx, sy] = [result.endX, result.endY];
  };
  /** The route goes on from where it is, on `copper` and at the width. */
  const run = (copper: number): void => {
    layer = copper;
    const last = tracks[tracks.length - 1];
    if (last.points.length < 4) tracks.pop();
    tracks.push({ copper, width, points: [sx, sy] });
  };
  /** A via at the end of a head, from `span`, after which the route goes on on `to`. Says so when it has no room. */
  const via = (result: RouteResult, to: number, span: readonly [number, number], micro = false): void => {
    const diameter = micro ? board.viaRules!.microDiameter : rules.viaDiameter;
    const drill = micro ? board.viaRules!.microDrill : rules.viaDrill;
    const barred = barredAt(board, [result.endX, result.endY], diameter / 2, copperSpan(...span), { drill });
    if (barred !== null) {
      io.say(barredMessage(board, barred));
      return;
    }
    const placed = router.insertVia(result, nextId + 1, diameter / 2, copperSpan(...span));
    if (!placed.legal) {
      io.say('pcbRouteBlocked');
      return;
    }
    keepVia(placed, to, span, diameter, drill, micro);
  };
  const keepVia = (placed: RouteResult, to: number, span: readonly [number, number], diameter: number, drill: number, micro: boolean): void => {
    keep(placed);
    route.lay(nextId, copperSpan(...span), diameter, [sx, sy]);
    nextId += 1;
    vias.push({ at: [sx, sy], diameter, drill, from: span[0], to: span[1], ...(micro ? { micro } : {}) });
    kept.push({ kind: 'circle', center: [sx, sy], radius: diameter / 2 });
    run(to);
  };
  /** A through via, or the layers between alone where the rules allow a blind one. */
  const spanTo = (to: number): readonly [number, number] => (board.viaRules?.blindBuried === true ? [Math.min(layer, to), Math.max(layer, to)] : [0, board.copperCount - 1]);
  /** Whether the copper the route stands on is on a layer already, so no via is needed: its first pad or via, or the via it just placed. */
  const reaches = (to: number): boolean => {
    if (tracks[tracks.length - 1].points.length >= 4) return false;
    const last = vias[vias.length - 1];
    if (last !== undefined) return last.from <= to && to <= last.to;
    return copperAt(board, [start.x, start.y], start.layer) === null || copperAt(board, [start.x, start.y], to)?.net === start.net;
  };
  const finish = (): void => {
    const done: RouteTrack[] = tracks.filter((track) => track.points.length >= 4).map(({ copper, width, points }) => ({ copper, width, points }));
    if (done.length === 0 && vias.length === 0) return;
    const shoved: RouteMoved[] = movedTracks(board, moved);
    const { net, joins, offSheet } = route.outcome(ended);
    io.modify('pcbRoute', [], { kind: 'pcb', op: { op: 'route', net, tracks: done, vias, moved: shoved, ...(joins.length > 0 ? { joins } : {}) } });
    if (offSheet) io.say('pcbRouteNotOnSheet');
  };
  /** What the route ended on. */
  let ended: RouteTarget | null = null;
  // Command UI PRD D50: only the vias this board can have. Between two layers, a blind one is a through one.
  const vialike = [...(board.copperCount > 1 ? [VIA] : []), ...(board.copperCount > 2 ? [BLIND] : []), ...(board.copperCount > 2 || board.viaRules?.micro === true ? [MICRO] : [])];
  for (;;) {
    const name = route.name;
    const layerName = board.layerNames?.[layer] ?? String(layer + 1);
    const answer = await io.point({
      prompt: name === '' ? 'pcbRouteNextFree' : 'pcbRouteNext',
      fills: name === '' ? [layerName, widthText(width)] : [name, layerName, widthText(width)],
      options: [HIGHLIGHT, WALKAROUND, SHOVE, POSTURE, WIDTH, ...vialike],
      enter: true,
      raw: true,
      copper: layer,
      preview: (at) => {
        cursor = at;
        const join = around(at);
        if (join !== null) return [...kept, ...resultDrafts(join.first), ...resultDrafts(join.second)];
        const result = head(at);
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
    if (isOption(answer, 'width')) {
      const typed = await io.length({ prompt: 'pcbRouteWidth', default: width });
      if (typeof typed === 'number' && typed > 0) {
        width = typed;
        run(layer);
      }
      continue;
    }
    const chosen = chosenCopper(answer);
    if (chosen !== null) {
      pending = null;
      if (chosen === layer) continue;
      if (reaches(chosen)) run(chosen);
      else if (tracks[tracks.length - 1].points.length >= 4) via(propose([sx, sy]), chosen, spanTo(chosen));
      else {
        pending = chosen;
        io.say('pcbRouteViaNext');
      }
      continue;
    }
    if (isOption(answer, 'via') || isOption(answer, 'blind') || isOption(answer, 'micro')) {
      if (board.copperCount < 2) {
        io.say('pcbRouteOneLayer');
        continue;
      }
      // §5.9 A8: a through via to the pair's other layer; a blind, buried or micro via to the next layer, as the rules allow.
      if (isOption(answer, 'via')) {
        via(head(cursor), pairOf(layer, board.copperCount), [0, board.copperCount - 1]);
        continue;
      }
      const micro = isOption(answer, 'micro');
      const next = layer + 1 < board.copperCount ? layer + 1 : layer - 1;
      if (!micro && board.viaRules?.blindBuried !== true && board.copperCount > 2) {
        io.say('pcbRouteBlindOff');
        continue;
      }
      if (micro && board.viaRules?.micro !== true) {
        io.say('pcbRouteMicroOff');
        continue;
      }
      via(head(cursor), next, [Math.min(layer, next), Math.max(layer, next)], micro);
      continue;
    }
    if (!isPoint(answer)) {
      finish();
      return;
    }
    const join = around(answer);
    if (join !== null) {
      ended = route.end();
      keepVia(join.first, join.layer, join.span, rules.viaDiameter, rules.viaDrill, false);
      keep(join.second);
      finish();
      return;
    }
    const result = head(answer);
    // Where no track can be, the click says why; copper the route can end on is where one can.
    const barred = route.end() === null ? barredAt(board, answer, width / 2, 1 << layer, 'track') : null;
    if (barred !== null) {
      io.say(barredMessage(board, barred));
      continue;
    }
    // A head that stopped short is still clean (`limited`): it is kept as far as it went.
    if (!result.ok || result.lines.length === 0) {
      io.say('pcbRouteBlocked');
      continue;
    }
    if (pending !== null) {
      const to = pending;
      pending = null;
      via(result, to, spanTo(to));
      continue;
    }
    keep(result);
    // A click on copper of the net, or on a pad it takes along, ends the route there.
    ended = result.complete ? route.end() : null;
    if (ended !== null) {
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
    const picked = await io.point({ prompt: 'pcbDragPick', indicates: true, enter: true });
    if (!isPoint(picked)) return;
    const hit = trackSegmentAt(board, picked);
    if (hit === null) {
      io.say('pcbDragNoTrack');
      continue;
    }
    const { track } = hit;
    // The piece between what joins the track: its ends stay where they are, so a via on the track keeps it.
    const { piece, segment } = pieceAt(board, track, picked);
    const router = routerOf(board, rulesOf(board, track.net).clearance);
    const [ax, ay, bx, by] = piece.points.slice(segment * 2, segment * 2 + 4);
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
    const offsetAt = ([x, y]: Vec2): number => (x - picked[0]) * nx + (y - picked[1]) * ny;
    const answer = await io.point({
      prompt: 'pcbDragTo',
      indicates: true,
      preview: (at) => resultDrafts(router.dragSegment(piece.id, segment, offsetAt(at), true)),
    });
    if (!isPoint(answer)) return;
    const result = router.dragSegment(piece.id, segment, offsetAt(answer), true);
    if (!result.ok || result.lines.length === 0) {
      io.say('pcbRouteBlocked');
      continue;
    }
    const moved: RouteMoved[] = movedTracks(board, new Map(result.lines.map((line) => [line.id, [...line.points]])));
    io.modify('pcbDrag', [], { kind: 'pcb', op: { op: 'route', net: track.net, tracks: [], vias: [], moved } });
    return;
  }
};
