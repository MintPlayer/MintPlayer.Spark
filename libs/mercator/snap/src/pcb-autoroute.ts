import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import {
  AutoConnection,
  AutoInput,
  AutoKeepout,
  AutoNetRule,
  AutoPad,
  AutoPolygon,
  AutoTrack,
  AutoVia,
  runAutorouter,
  type AutoResult,
  type AutorouteNews,
} from '@mintplayer/mercator-pcb';
import type { CommandIo, CommandOption, CommandRun, ShownDrafts } from './command-session';
import { atWork, DISCARD, KEEP, STOP } from './pcb-arrange';
import { bareLayers, holeClearanceOf } from './pcb-barriers';
import type { RouteTrack, RouteViaPlace } from './pcb-place';
import { PCB_ROUTE_DIALOG, trackOutline, type AutorouteSettings, type RatsnestConnection, type RouteBoard } from './pcb-route';

// AUTOROUTE (docs/mercator_pcb_PRD.md §5.9 A2, A8; docs/mercator_pcb_quality_PRD.md Q-D30, Q-D31): the ratsnest's connections, routed by our own
// router. It starts at once, with the settings of last time, and shows the best board so far until it finds nothing better or is stopped. Nothing
// changes before Keep.

/** The form with AUTOROUTE's settings; its data is an {@link AutorouteForm} and its answer {@link AutorouteSettings}. */
export const PCB_AUTOROUTE_DIALOG = 'pcbAutoroute';

export interface AutorouteForm {
  readonly settings: AutorouteSettings;
  readonly copperCount: number;
  /** The copper layers' names from the top. */
  readonly layerNames: readonly string[];
}

const SETTINGS: CommandOption = { key: 'settings', alias: 'T' };

/** What a via is worth in track, in pitches of the router's grid, for each aim. */
const VIA_WORTH: Readonly<Record<AutorouteSettings['aim'], number>> = { balanced: 25, vias: 100, length: 8 };

/** How many of the nets that stay open are named. */
const NAMED = 8;

const everyLayer = (copperCount: number): number => (1 << copperCount) - 1;

/** The autorouter's input from the board (§5.9 A2): its copper, edge, keep-outs and holes, each net's rules and the connections asked. */
export function autoInput(board: RouteBoard, connections: readonly RatsnestConnection[], settings?: AutorouteSettings): AutoInput {
  const input = new AutoInput();
  input.copperLayers = board.copperCount;
  const polygon = (points: readonly number[]): AutoPolygon => Object.assign(new AutoPolygon(), { points: [...points] });
  const [edge, ...cutouts] = board.outlines ?? [];
  if (edge !== undefined) input.outlines.push(polygon(edge));
  for (const cutout of cutouts) input.cutouts.push(polygon(cutout));
  for (const pad of board.pads) {
    if (pad.layers === 0) continue;
    const round = pad.round || pad.polygon.length < 6;
    input.pads.push(
      Object.assign(new AutoPad(), { id: pad.id, net: pad.net, layers: pad.layers, shape: round ? 0 : 1, x: pad.x, y: pad.y, size: Math.max(pad.w, pad.h), points: round ? [] : [...pad.polygon], drill: pad.drill ?? 0 }),
    );
  }
  // A hole that is not plated is in every net's way where its pad has no copper: as a pad of no net, as much larger as its distance asks more
  // than the nets keep.
  const least = Math.min(board.rules.clearance, ...board.nets.map(({ clearance }) => clearance));
  for (const pad of board.pads) {
    const layers = bareLayers(pad, board.copperCount);
    if (layers === 0) continue;
    const size = pad.drill! + 2 * Math.max(0, holeClearanceOf(board) - least);
    input.pads.push(Object.assign(new AutoPad(), { id: -pad.id, net: 0, layers, shape: 0, x: pad.x, y: pad.y, size, points: [], drill: pad.layers === 0 ? pad.drill! : 0 }));
  }
  for (const track of board.tracks) input.tracks.push(Object.assign(new AutoTrack(), { id: track.id, net: track.net, layer: track.layer, width: track.width, points: [...track.points] }));
  // Filled copper that is no pour (command UI PRD D35) is in the way like a pad of its net.
  for (const area of board.areas ?? []) {
    input.pads.push(Object.assign(new AutoPad(), { id: area.id, net: area.net, layers: 1 << area.layer, shape: 1, x: area.points[0], y: area.points[1], size: 0, points: [...area.points] }));
  }
  for (const via of board.vias) {
    input.vias.push(Object.assign(new AutoVia(), { id: via.id, net: via.net, x: via.x, y: via.y, diameter: via.diameter, drill: via.drill ?? 0, fromLayer: via.from, toLayer: via.to }));
  }
  for (const keepOut of board.keepOuts ?? []) {
    if (keepOut.noTracks || keepOut.noVias) input.keepouts.push(Object.assign(new AutoKeepout(), { points: [...keepOut.points], layers: keepOut.layers, noTracks: keepOut.noTracks, noVias: keepOut.noVias }));
  }
  // Under a part of a board whose maker can't have a via there. Its vias go through the whole board, so either side counts.
  for (const area of board.viaBarred ?? []) input.keepouts.push(Object.assign(new AutoKeepout(), { points: [...area.points], layers: area.layers, noTracks: false, noVias: true }));
  for (const net of board.nets) input.rules.push(Object.assign(new AutoNetRule(), { net: net.id, width: net.width, clearance: net.clearance, viaDiameter: net.viaDiameter, viaDrill: net.viaDrill }));
  // A via into a pour (followups PRD D5) stands in as a round pad on every layer, so the router routes the pad to it and keeps the
  // other nets off it. So does a loose end of copper that is there: the router takes all that hangs together with a pad as that pad.
  for (const { net, toPad, via, spots = [] } of connections) {
    for (const { id, x, y, size, layers } of spots) input.pads.push(Object.assign(new AutoPad(), { id, net, layers, shape: 0, x, y, size, points: [], drill: 0 }));
    if (via !== undefined) input.pads.push(Object.assign(new AutoPad(), { id: toPad, net, layers: everyLayer(board.copperCount), shape: 0, x: via.x, y: via.y, size: via.diameter, points: [], drill: via.drill }));
  }
  for (const { net, fromPad, toPad } of connections) input.connections.push(Object.assign(new AutoConnection(), { net, fromPad, toPad }));
  Object.assign(input, {
    defaultWidth: board.rules.width,
    defaultClearance: board.rules.clearance,
    defaultViaDiameter: board.rules.viaDiameter,
    defaultViaDrill: board.rules.viaDrill,
    edgeClearance: board.edgeClearance ?? 0.3,
    holeToHole: board.holeToHole ?? 0,
  });
  if (settings !== undefined) {
    input.finalViaCost = VIA_WORTH[settings.aim];
    // A layer the user leaves out takes no tracks, wherever on the board.
    const shut = everyLayer(board.copperCount) & ~settings.layers;
    const all = [...board.pads.flatMap(({ x, y }) => [x, y]), ...(edge ?? [])];
    const span = (from: 0 | 1): [number, number] => all.reduce(([low, high], at, i) => (i % 2 === from ? [Math.min(low, at), Math.max(high, at)] : [low, high]), [Infinity, -Infinity]);
    if (shut !== 0 && all.length > 0) {
      const [[x0, x1], [y0, y1]] = [span(0), span(1)];
      const margin = 100;
      input.keepouts.push(
        Object.assign(new AutoKeepout(), { points: [x0 - margin, y0 - margin, x1 + margin, y0 - margin, x1 + margin, y1 + margin, x0 - margin, y1 + margin], layers: shut, noTracks: true, noVias: false }),
      );
    }
  }
  return input;
}

/** The vias into pours (followups PRD D5) whose connections the router made: one through every layer at each spot it reached. */
export function pourVias(copperCount: number, connections: readonly RatsnestConnection[], result: { readonly unrouted: readonly { readonly fromPad: number; readonly toPad: number }[] }): RouteViaPlace[] {
  const unrouted = new Set(result.unrouted.map((c) => `${c.fromPad}:${c.toPad}`));
  return connections.flatMap(({ net, fromPad, toPad, via }) =>
    via === undefined || unrouted.has(`${fromPad}:${toPad}`) ? [] : [{ at: [via.x, via.y] as Vec2, diameter: via.diameter, drill: via.drill, from: 0, to: copperCount - 1, net }],
  );
}

/** A route as the review draws it: each copper layer's tracks in its colour, the lower ones first, and the vias over them. */
function shownRoute(copperCount: number, tracks: readonly RouteTrack[], vias: readonly RouteViaPlace[]): ShownDrafts[] {
  const layers = Array.from({ length: copperCount }, (_, i) => copperCount - 1 - i);
  return [
    ...layers.map((copper): ShownDrafts => ({ copper, drafts: tracks.filter((track) => track.copper === copper).flatMap(({ points, width }) => trackOutline(points, width)) })),
    { drafts: vias.flatMap(({ at, diameter, drill }): Draft[] => [{ kind: 'circle', center: at, radius: diameter / 2 }, { kind: 'circle', center: at, radius: drill / 2 }]) },
  ].filter(({ drafts }) => drafts.length > 0);
}

const lengthOf = (tracks: readonly RouteTrack[]): number =>
  tracks.reduce((sum, { points: p }) => {
    let length = sum;
    for (let i = 0; i + 3 < p.length; i += 2) length += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
    return length;
  }, 0);

/** What a run is about: the board, the connections asked, and the nets of the lines that no connection stands for. */
interface Task {
  readonly board: RouteBoard;
  readonly connections: readonly RatsnestConnection[];
  readonly left: readonly number[];
}

/** A board the router made, as the review shows it and as the design takes it. */
function made({ board, connections, left }: Task, result: AutoResult) {
  const tracks: RouteTrack[] = result.tracks.map((track) => ({ copper: track.layer, width: track.width, points: [...track.points], net: track.net }));
  const vias: RouteViaPlace[] = result.vias.map((via) => ({ at: [via.x, via.y], diameter: via.diameter, drill: via.drill, from: via.fromLayer, to: via.toLayer, net: via.net }));
  vias.push(...pourVias(board.copperCount, connections, result));
  const open = new Set([...result.unrouted.map(({ net }) => net), ...left]);
  return {
    tracks,
    vias,
    // How many are made, of how many; the vias; the length. The lines no connection stands for count as unrouted (followups PRD D5): "8 of 8"
    // never hides them.
    fills: [String(result.routed), String(result.total + left.length), String(vias.length), String(Math.round(lengthOf(tracks)))],
    shown: shownRoute(board.copperCount, tracks, vias),
    unrouted: new Set(connections.map(({ net }) => net).filter((net) => !open.has(net))),
  };
}

/** What a run came to: its best board, and whether the user asked for the settings instead of waiting for it. */
interface Ended {
  readonly board: AutoResult;
  readonly settings: boolean;
}

/** Routes until the router finds nothing better or the user stops it; null when they ended the command. */
async function route(io: CommandIo, task: Task, settings: AutorouteSettings): Promise<Ended | null> {
  // The prompt stays while the router works.
  const work = atWork(io, 'pcbAutorouteRunning', [STOP, SETTINGS]);
  const tell = ({ progress, board }: AutorouteNews): void => {
    if (work.ended !== undefined) return;
    if (board !== null) {
      const { fills, shown, unrouted } = made(task, board);
      io.update?.({ prompt: 'pcbAutorouteBetter', fills, shown, unrouted });
    } else if (progress.phase < 3) io.update?.({ prompt: 'pcbAutorouteNegotiating', fills: [String(progress.pass), String(progress.conflicts)] });
  };
  const run = (io.autoroute ?? runAutorouter)(autoInput(task.board, task.connections, settings), tell);
  const ended = run.result.then((board): Ended => ({ board, settings: work.ended === 'settings' }));
  const answered = work.answer.then((answer) => {
    if (answer === 'cancelled') {
      run.drop();
      return null;
    }
    run.stop();
    return ended;
  });
  return Promise.race([ended, answered]);
}

/** Says which nets stay open: for which there is no way at all, and last, because the bar shows that one, for which others are in the way. */
function sayOpen(io: CommandIo, { board: { nets }, left }: Task, { unrouted }: AutoResult): void {
  const named = (ids: Iterable<number>): string => {
    const names = [...new Set(ids)].map((id) => (nets.find((net) => net.id === id)?.name ?? String(id)).replaceAll(':', ' '));
    return names.length > NAMED ? `${names.slice(0, NAMED).join(', ')}, …` : names.join(', ');
  };
  const shut = [...unrouted.filter(({ inWay }) => inWay.length === 0).map(({ net }) => net), ...left];
  const hindered = unrouted.filter(({ inWay }) => inWay.length > 0);
  if (shut.length > 0) io.say(`pcbAutorouteNoWay:${named(shut)}`);
  if (hindered.length > 0) io.say(`pcbAutorouteInWay:${named(hindered.map(({ net }) => net))}:${named(hindered.flatMap(({ inWay }) => [...inWay]))}`);
}

/**
 * AUTOROUTE: the ratsnest's connections, of the nets of the selected items or of every net. Stop or Enter ends it with the best board so far, Keep makes
 * that one step (command UI PRD D45), and Escape leaves the board as it was. What it cannot route stays as ratsnest.
 */
export const autorouteCommand: CommandRun = async (io) => {
  const handles = new Set(io.selected?.().map(({ handle }) => handle));
  const board = await io.dialog<RouteBoard>({ prompt: 'pcbAutoroute', dialog: PCB_ROUTE_DIALOG, data: { ratsnest: true } });
  if (board === null) return;
  const on = [...board.pads.filter((pad) => pad.handle !== undefined && handles.has(pad.handle)), ...board.tracks.filter((track) => handles.has(track.handle))].map((item) => item.net).filter((net) => net !== 0);
  const asked = (net: number): boolean => on.length === 0 || on.includes(net);
  const task: Task = { board, connections: (board.ratsnest ?? []).filter(({ net }) => asked(net)), left: (board.ratsnestLeft ?? []).filter(asked) };
  if (task.connections.length === 0) {
    io.say(task.left.length === 0 ? 'pcbAutorouteNothing' : `pcbAutorouteDone:0:${task.left.length}`);
    return;
  }
  let settings: AutorouteSettings = board.autoroute ?? { aim: 'balanced', layers: everyLayer(board.copperCount) };
  let found: AutoResult | null = null;
  for (;;) {
    let asksSettings = false;
    if (found === null) {
      const ended = await route(io, task, settings);
      if (ended === null) return;
      [found, asksSettings] = [ended.board, ended.settings];
    }
    if (!asksSettings) {
      const { tracks, vias, fills, shown, unrouted } = made(task, found);
      if (tracks.length === 0 && vias.length === 0) {
        io.say(`pcbAutorouteDone:${fills[0]}:${fills[1]}`);
        sayOpen(io, task, found);
        return;
      }
      const asking = io.choice({ prompt: 'pcbAutorouteFound', fills, options: [KEEP, SETTINGS, DISCARD], default: 'keep', review: true, shown, unrouted });
      sayOpen(io, task, found);
      const answer = await asking;
      if (answer === 'keep') {
        io.modify('pcbAutoroute', [], { kind: 'pcb', op: { op: 'route', net: tracks[0]?.net ?? vias[0]?.net ?? 0, tracks, vias, moved: [] } });
        return;
      }
      if (answer !== 'settings') return;
    }
    const form: AutorouteForm = { settings, copperCount: board.copperCount, layerNames: board.layerNames ?? [] };
    const chosen = await io.dialog<AutorouteSettings>({ prompt: 'pcbAutorouteSettings', dialog: PCB_AUTOROUTE_DIALOG, data: form });
    // Other settings make another board. Without them the board that was found is asked about again.
    if (chosen !== null) [settings, found] = [chosen, null];
  }
};
