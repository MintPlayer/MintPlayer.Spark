import type { Draft } from '@mintplayer/mercator-cad';
import { traceBitmap, type Vec2 } from '@mintplayer/mercator-core';
import type { RouteResult } from '@mintplayer/mercator-pcb';
import { isOption, isPoint, type CommandOption, type CommandRun } from './command-session';
import { onGrid, PIN_GRID } from './pcb-commands';
import { outlineFrom } from './pcb-board-commands';
import {
  placeGatesOf,
  type KeepOutSettings,
  type RouteMoved,
  type StackupLayerSettings,
  type TracedOutline,
  type VariantSettings,
} from './pcb-place';
import { movedTracks, pieceAt } from './pcb-pieces';
import { netLength, PCB_ROUTE_DIALOG, routeRulesOf, routerOf, trackSegmentAt, type RouteBoard } from './pcb-route';

// P6's commands (docs/mercator_pcb_PRD.md §5.9 A8-A10): the schematic's sheet symbols and swaps, units placed later; on the board the
// autorouter, keep-outs, teardrops, differential pairs, length groups and tuning, an image on the silkscreen; the stack-up and the
// variants. What only the worker can read comes through `PCB_QUERY_DIALOG`, which the page answers without a form.

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const grid = (point: Vec2): Vec2 => onGrid(point, PIN_GRID);

/** The dialog the page answers with what the worker reads for a {@link PcbQuery}, without a form. */
export const PCB_QUERY_DIALOG = 'pcbQuery';

/** What a P6 command asks the worker (§5.9). */
export type PcbQuery =
  /** ADDUNIT: the part of a placed gate, and its gates not placed yet with their symbols' outlines. */
  | { readonly q: 'units'; readonly handle: string }
  /** SILKIMAGE: an attached image's file and where it lies (the unit square onto the world). */
  | { readonly q: 'image'; readonly handle: string };

/** What ADDUNIT's query answers: the part's component and its gates not placed yet; null when the entity is no placed gate. */
export interface UnitsChoice {
  readonly libraryId: string;
  /** The component's id in the design: an imported one has no library id. */
  readonly component?: number;
  readonly part: number;
  readonly designator: string;
  readonly gates: readonly { readonly name: string; readonly outline: readonly Draft[] }[];
}

/** An image's pixels as SILKIMAGE takes them: RGBA, rows from the top (as `ImageData.data`); and the unit square's matrix. */
export interface SilkImagePixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray | Uint8Array;
  /** x' = a*x + c*y + e, y' = b*x + d*y + f, from the unit square ((0, 0) the lower left) onto the world. */
  readonly matrix: readonly [number, number, number, number, number, number];
}

/** The forms of P6 (§5.9): the stack-up, the variants and the lengths. */
export const PCB_STACKUP_DIALOG = 'pcbStackup';
export const PCB_VARIANTS_DIALOG = 'pcbVariants';
export const PCB_LENGTHS_DIALOG = 'pcbLengths';
/** SILKIMAGE's image, which the page reads and darkens to pixels (a {@link SilkImagePixels}); the entity is its data. */
export const PCB_SILK_IMAGE_DIALOG = 'pcbSilkImage';

/** What STACKUP's form answers: the layers, or null for the preset's. */
export interface StackupAnswer {
  readonly layers: readonly StackupLayerSettings[] | null;
}

/** What VARIANTS' form answers. */
export interface VariantsAnswer {
  readonly variants: readonly VariantSettings[];
  readonly active: string;
}

// ---- The schematic (A9) ----

const sheetBox = (a: Vec2, b: Vec2): Draft => ({ kind: 'polyline', vertices: [[a[0], a[1], 0], [b[0], a[1], 0], [b[0], b[1], 0], [a[0], b[1], 0]], closed: true });

/**
 * SHEETSYMBOL (§5.9 A9): the child sheet's name, then the box's two corners on the grid. The worker puts a port on its edge for each
 * hierarchical label of the child, and keeps them so when the child's labels change. The child is a sheet of the design: NEWSHEET makes it.
 */
export const sheetSymbolCommand: CommandRun = async (io) => {
  const sheet = (await io.text({ prompt: 'pcbSheetSymbolName' })).trim();
  if (sheet === '') return;
  const first = await io.point({ prompt: 'pcbSheetSymbolFirst', constrain: grid });
  if (!isPoint(first)) return;
  const a = grid(first);
  const other = await io.point({ prompt: 'pcbSheetSymbolOther', from: a, constrain: grid, preview: (to) => [sheetBox(a, grid(to))] });
  if (!isPoint(other)) return;
  const b = grid(other);
  if (a[0] === b[0] || a[1] === b[1]) return;
  const at: Vec2 = [Math.min(a[0], b[0]), Math.min(a[1], b[1])];
  io.modify('pcbSheetSymbol', [], { kind: 'pcb', op: { op: 'sheetSymbol', sheet, at, width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]) } });
};

/** ADDUNIT (§5.9 A9): a placed gate picked, then its part's gates not placed yet, one click each (R turns, M mirrors). */
export const addUnitCommand: CommandRun = async (io) => {
  const [picked] = await io.select({ prompt: 'pcbAddUnitPick', single: true });
  if (picked === undefined) return;
  const choice = await io.dialog<UnitsChoice>({ prompt: 'pcbAddUnitPick', dialog: PCB_QUERY_DIALOG, data: { q: 'units', handle: picked.handle } satisfies PcbQuery });
  if (choice === null) {
    io.say('pcbAddUnitNoPart');
    return;
  }
  if (choice.gates.length === 0) {
    io.say('pcbAddUnitAllPlaced');
    return;
  }
  await placeGatesOf(io, choice, 'pcbAddUnit', 'pcbAddUnitAt');
};

/**
 * PINSWAP (§5.9 A9): a part (a gate on a sheet or its footprint on the board), then two of its pin numbers. The pins trade nets: the
 * symbol stays as drawn and each pin's net goes to the other's pads. Swapping the same two again swaps them back.
 */
export const pinSwapCommand: CommandRun = async (io) => {
  const [picked] = await io.select({ prompt: 'pcbPinSwapPick', single: true });
  if (picked === undefined) return;
  const a = (await io.text({ prompt: 'pcbPinSwapFirst' })).trim();
  if (a === '') return;
  const b = (await io.text({ prompt: 'pcbPinSwapSecond' })).trim();
  if (b === '' || b === a) return;
  io.modify('pcbPinSwap', [picked], { kind: 'pcb', op: { op: 'pinSwap', handle: picked.handle, a, b } });
};

/** GATESWAP (§5.9 A9): two placed gates of the same symbol trade their parts and gates (U1A and U1B, or U1A and U2A). */
export const gateSwapCommand: CommandRun = async (io) => {
  const [a] = await io.select({ prompt: 'pcbGateSwapFirst', single: true, fresh: true });
  if (a === undefined) return;
  const [b] = await io.select({ prompt: 'pcbGateSwapSecond', single: true, fresh: true });
  if (b === undefined || b.handle === a.handle) return;
  io.modify('pcbGateSwap', [a, b], { kind: 'pcb', op: { op: 'gateSwap', a: a.handle, b: b.handle } });
};

// ---- The board (A8) ----

const POLYGON = option('polygon', 'P');
const TRACKS = option('tracks', 'T');
const VIAS = option('vias', 'V');
const POURS = option('pours', 'O');
const PARTS = option('parts', 'A');
const LAYER = option('layer', 'L');

/**
 * KEEPOUT (§5.9 A8): a keep-out area, drawn as OUTLINE draws (two corners, or P for a polygon). Before the first corner T, V, O and A
 * switch what it forbids (tracks, vias, pours, parts; the first three at the start) and L takes it from every copper layer to the
 * current one and back.
 */
export const keepOutCommand: CommandRun = async (io) => {
  const board = await io.dialog<RouteBoard>({ prompt: 'pcbKeepOutFirst', dialog: PCB_ROUTE_DIALOG });
  if (board === null) return;
  let flags: KeepOutSettings = { noTracks: true, noVias: true, noPours: true, noParts: false, copper: -1 };
  for (;;) {
    const first = await io.point({ prompt: 'pcbKeepOutFirst', options: [POLYGON, TRACKS, VIAS, POURS, PARTS, LAYER] });
    const flip = (key: keyof Omit<KeepOutSettings, 'copper'>, name: string): void => {
      flags = { ...flags, [key]: !flags[key] };
      io.say(`${name}${flags[key] ? 'On' : 'Off'}`);
    };
    if (isOption(first, 'tracks')) flip('noTracks', 'pcbKeepOutTracks');
    else if (isOption(first, 'vias')) flip('noVias', 'pcbKeepOutVias');
    else if (isOption(first, 'pours')) flip('noPours', 'pcbKeepOutPours');
    else if (isOption(first, 'parts')) flip('noParts', 'pcbKeepOutParts');
    else if (isOption(first, 'layer')) {
      flags = { ...flags, copper: flags.copper === -1 ? 1 << board.layer : -1 };
      io.say(flags.copper === -1 ? 'pcbKeepOutAllLayers' : `pcbKeepOutOneLayer:${board.layer + 1}`);
    } else {
      const vertices = await outlineFrom(io, 'pcbKeepOut', first);
      if (vertices === null) return;
      if (!flags.noTracks && !flags.noVias && !flags.noPours && !flags.noParts) {
        io.say('pcbKeepOutNothing');
        return;
      }
      io.modify('pcbKeepOut', [], { kind: 'pcb', op: { op: 'keepOut', vertices, keepOut: flags } });
      return;
    }
  }
};

const ADD = option('add', 'A');
const REMOVE = option('remove', 'R');

/** TEARDROPS (§5.9 A8): the teardrops of the whole board made again, or taken away. A change of the tracks asks for them again. */
export const teardropsCommand: CommandRun = async (io) => {
  const which = await io.choice({ prompt: 'pcbTeardrops', options: [ADD, REMOVE], default: 'add' });
  if (which !== null) io.modify('pcbTeardrops', [], { kind: 'pcb', op: { op: 'teardrops', add: which === 'add' } });
};

/**
 * DIFFPAIR (§5.9 A8): a pair of nets by name. The negative's name may be left to the positive's (`USB+` and `USB-`, `CLK_P` and
 * `CLK_N`); `*` makes every pair the names give. The pair's width and gap are its class's until ROUTE's pair mode uses them.
 */
export const diffPairCommand: CommandRun = async (io) => {
  const positive = (await io.text({ prompt: 'pcbDiffPairPositive' })).trim();
  if (positive === '') return;
  if (positive === '*') {
    io.modify('pcbDiffPair', [], { kind: 'pcb', op: { op: 'diffPair', positive: '', negative: '', all: true } });
    return;
  }
  const negative = (await io.text({ prompt: 'pcbDiffPairNegative' })).trim();
  io.modify('pcbDiffPair', [], { kind: 'pcb', op: { op: 'diffPair', positive, negative, all: false } });
};

/**
 * LENGTHGROUP (§5.9 A8): a group's name, its nets (names, `*` and `?` as wildcards; none takes the group away), its target length
 * (0: the longest of them) and its tolerance. DRC reports a net outside it; the Lengths window shows each.
 */
export const lengthGroupCommand: CommandRun = async (io) => {
  const name = (await io.text({ prompt: 'pcbLengthGroupName' })).trim();
  if (name === '') return;
  const nets = (await io.text({ prompt: 'pcbLengthGroupNets' })).split(/[\s,;]+/).filter((net) => net !== '');
  if (nets.length === 0) {
    io.modify('pcbLengthGroup', [], { kind: 'pcb', op: { op: 'lengthGroup', name, nets: [], target: 0, tolerance: 0 } });
    return;
  }
  const target = await io.length({ prompt: 'pcbLengthGroupTarget', default: 0 });
  if (typeof target !== 'number' || target < 0) return;
  const tolerance = await io.length({ prompt: 'pcbLengthGroupTolerance', default: 0.5 });
  if (typeof tolerance !== 'number' || !(tolerance > 0)) return;
  io.modify('pcbLengthGroup', [], { kind: 'pcb', op: { op: 'lengthGroup', name, nets, target, tolerance } });
};

const ACCORDION = option('accordion', 'A');
const TROMBONE = option('trombone', 'T');
const PAIR = option('pair', 'P');

/** A meander's room: its bumps at most `maxAmplitude` high, `spacing` apart, from the track's width and its net's clearance. */
export const meanderRoom = (width: number, clearance: number): { maxAmplitude: number; spacing: number } => ({
  maxAmplitude: Math.max(1, 6 * width),
  spacing: Math.max(3 * width, width + 2 * clearance),
});

/** A group's target for a net: its own, or the longest of its nets (§5.9 A1); null for a net in no group. */
export function groupTarget(board: RouteBoard, net: number): number | null {
  const group = board.groups?.find((candidate) => candidate.nets.includes(net));
  if (group === undefined) return null;
  return group.target > 0 ? group.target : Math.max(...group.nets.map((member) => netLength(board, member)));
}

/**
 * TUNE (§5.9 A8): a track picked, then its net's target length (its group's by default): the track meanders, accordion or trombone
 * (A, T), as far as the clearance allows, to reach it. P tunes a pair's skew instead: the shorter side meanders. Each is one step.
 */
export const tuneCommand: CommandRun = async (io) => {
  const board = await io.dialog<RouteBoard>({ prompt: 'pcbTunePick', dialog: PCB_ROUTE_DIALOG });
  if (board === null) return;
  let style = 0;
  let pair = false;
  for (;;) {
    const picked = await io.point({ prompt: pair ? 'pcbTunePairPick' : 'pcbTunePick', indicates: true, options: [ACCORDION, TROMBONE, PAIR], enter: true });
    if (isOption(picked, 'accordion') || isOption(picked, 'trombone')) {
      style = isOption(picked, 'trombone') ? 1 : 0;
      continue;
    }
    if (isOption(picked, 'pair')) {
      pair = !pair;
      continue;
    }
    if (!isPoint(picked)) return;
    const hit = trackSegmentAt(board, picked);
    if (hit === null) {
      io.say('pcbDragNoTrack');
      continue;
    }
    const { track } = hit;
    const { piece, segment } = pieceAt(board, track, picked);
    const rules = routeRulesOf(board, track.net);
    // A pair is measured by its two whole tracks; a net's length is tuned in one piece of a track, whose joins stay.
    const router = routerOf(board, rules.clearance, pair);
    const { maxAmplitude, spacing } = meanderRoom(track.width, rules.clearance);
    let result: RouteResult;
    if (pair) {
      const of = board.pairs?.find((candidate) => candidate.positive === track.net || candidate.negative === track.net);
      const other = of === undefined ? undefined : of.positive === track.net ? of.negative : of.positive;
      const partner = other === undefined ? null : nearestTrack(board, other, picked);
      if (of === undefined || partner === null) {
        io.say('pcbTuneNoPair');
        continue;
      }
      result = router.tunePair(track.id, partner.id, of.maxSkew, maxAmplitude, spacing, style);
      if (result.ok && result.lines.length === 0) {
        io.say('pcbTuneLevel');
        continue;
      }
    } else {
      const now = netLength(board, track.net);
      const target = await io.length({ prompt: 'pcbTuneTarget', default: groupTarget(board, track.net) ?? Math.round(now * 100) / 100 });
      if (typeof target !== 'number') return;
      // The net's target less what the rest of the net has: what this track must come to.
      const own = router.trackLength(piece.id);
      result = router.tune(piece.id, segment, target - (now - own), maxAmplitude, spacing, style);
    }
    if (!result.ok || result.lines.length === 0) {
      io.say(result.failure === '' ? 'pcbTuneFailed' : 'pcbTuneNoRoom');
      continue;
    }
    if (!result.reached) io.say('pcbTuneShort');
    const points = new Map(result.lines.map((line) => [line.id, [...line.points]]));
    const moved: RouteMoved[] = pair ? board.tracks.filter(({ id }) => points.has(id)).map(({ id, handle }) => ({ handle, points: points.get(id)! })) : movedTracks(board, points);
    io.modify('pcbTune', [], { kind: 'pcb', op: { op: 'route', net: track.net, tracks: [], vias: [], moved } });
    return;
  }
};

/** The track of `net` nearest a point. */
function nearestTrack(board: RouteBoard, net: number, at: Vec2): RouteBoard['tracks'][number] | null {
  let best: RouteBoard['tracks'][number] | null = null;
  let nearest = Infinity;
  for (const track of board.tracks) {
    if (track.net !== net || track.fixed === true) continue;
    for (let i = 0; i + 1 < track.points.length; i += 2) {
      const d = Math.hypot(track.points[i] - at[0], track.points[i + 1] - at[1]);
      if (d < nearest) [nearest, best] = [d, track];
    }
  }
  return best;
}

const ALL = option('all', 'A');
const SELECTED = option('selected', 'S');

const NET = option('net', 'N');

/**
 * RIPUP (followups PRD D7, #884): the routing taken off the board as one step, tracks and vias, zones and parts left alone. All of
 * it; the nets of the items picked (Net); or the tracks and vias picked, the default.
 */
export const ripupCommand: CommandRun = async (io) => {
  const which = await io.choice({ prompt: 'pcbRipup', options: [ALL, NET, SELECTED], default: 'selected' });
  if (which === null) return;
  if (which === 'all') {
    io.modify('pcbRipup', [], { kind: 'pcb', op: { op: 'ripup', scope: 'all' } });
    return;
  }
  const picked = await io.select({ prompt: which === 'net' ? 'pcbRipupNet' : 'pcbRipupSelect' });
  if (picked.length === 0) return;
  io.modify('pcbRipup', picked, { kind: 'pcb', op: { op: 'ripup', scope: which === 'net' ? 'nets' : 'picked' } });
};

/** STACKUP (§5.9 A4): the stack-up's form; its layers, or the preset's again. */
export const stackupCommand: CommandRun = async (io) => {
  const answer = await io.dialog<StackupAnswer>({ prompt: 'pcbStackup', dialog: PCB_STACKUP_DIALOG });
  if (answer !== null) io.modify('pcbStackup', [], { kind: 'pcb', op: { op: 'stackup', layers: answer.layers } });
};

/** VARIANTS (§5.9 A10): the variants' form; which parts each fits, the values it changes, and the active one. */
export const variantsCommand: CommandRun = async (io) => {
  const answer = await io.dialog<VariantsAnswer>({ prompt: 'pcbVariants', dialog: PCB_VARIANTS_DIALOG });
  if (answer !== null) io.modify('pcbVariants', [], { kind: 'pcb', op: { op: 'variants', variants: answer.variants, active: answer.active } });
};

/** LENGTHS (§5.9 A8): the Lengths window, each net and pair with its length, its target and how far off. */
export const lengthsCommand: CommandRun = async (io) => {
  await io.dialog<null>({ prompt: 'pcbLengths', dialog: PCB_LENGTHS_DIALOG });
};

const TOP = option('top', 'T');
const BOTTOM = option('bottom', 'B');

/**
 * An image's dark pixels traced to polygons in the world (§5.9 A7): traced in pixels (the bottom row at y 0), then the unit square's
 * matrix applied to each corner. `tolerance` is in pixels.
 */
export function tracedOutlines(pixels: SilkImagePixels, tolerance: number): TracedOutline[] {
  const { width, height, rgba, matrix } = pixels;
  const [a, b, c, d, e, f] = matrix;
  const world = ([x, y]: readonly [number, number]): Vec2 => {
    const [u, v] = [x / width, y / height];
    return [a * u + c * v + e, b * u + d * v + f];
  };
  return traceBitmap({ width, height, data: rgba }, { threshold: 128, tolerance }).map((polygon) => ({
    outer: polygon.outer.map(world),
    holes: polygon.holes.map((hole) => hole.map(world)),
  }));
}

/**
 * SILKIMAGE (§5.9 A7, A8): an attached image (IMAGEATTACH) picked; its dark areas traced, at its place and size, onto the top's or
 * the bottom's silkscreen as solid hatches. The image stays: erase it when the silkscreen has what it needs.
 */
export const silkImageCommand: CommandRun = async (io) => {
  const [picked] = await io.select({ prompt: 'pcbSilkImagePick', single: true });
  if (picked === undefined) return;
  const pixels = await io.dialog<SilkImagePixels>({ prompt: 'pcbSilkImagePick', dialog: PCB_SILK_IMAGE_DIALOG, data: { q: 'image', handle: picked.handle } satisfies PcbQuery });
  if (pixels === null) {
    io.say('pcbSilkImageNone');
    return;
  }
  const side = await io.choice({ prompt: 'pcbSilkImageSide', options: [TOP, BOTTOM], default: 'top' });
  if (side === null) return;
  // Half a pixel's simplification takes the staircase away and keeps every stroke a pixel wide.
  const polygons = tracedOutlines(pixels, 0.5);
  if (polygons.length === 0) {
    io.say('pcbSilkImageEmpty');
    return;
  }
  io.modify('pcbSilkImage', [], { kind: 'pcb', op: { op: 'silkImage', polygons, bottom: side === 'bottom' } });
};
