import { eraseCommand, Insert, PcbPad, PcbPadKind, PcbVia, replaceCommand, type CadDocument, type Command, type Entity, type PcbBoard, type PcbDesign, type RecordObject } from '@mintplayer/mercator-cad';
import { drc, DrcSeverity } from '@mintplayer/mercator-pcb';
import { cutBack, makerOf, nearestToPad, nearestVia, routerOf, viaBeforePad, viaCanBeMade, type RouteBoard, type RouteTrack } from '@mintplayer/mercator-snap';
import { currentBlocks } from '../styles/block-records';
import type { PlacedCopy } from '../styles/placed-copies';
import { joined, type StylesHost } from '../styles/styles-host';
import { copiesOf, copperLayer, routeCommand } from './pcb-board-edits';
import { readBoard, type BoardModel, type BoardPadItem, type BoardTrackItem } from './pcb-board-items';
import { boardWithFills, drcBoard, drcRules } from './pcb-board-view';
import { pcbRouteBoard } from './pcb-probe';

// The repairs the Checks window offers beside an error (docs/mercator_pcb_quality_PRD.md Q-D18, Q-D21d), each one undoable step. A repair that would
// give another error is refused.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** Whether a track ends on a pad, so that a change of its layer joins them. */
function endsOn(track: BoardTrackItem, pad: BoardPadItem): boolean {
  const reach = Math.max(pad.w, pad.h) / 2;
  return [0, track.points.length - 2].some((at) => Math.hypot(track.points[at] - pad.x, track.points[at + 1] - pad.y) <= reach);
}

/** The board's errors, counted by code. The pours of other nets are left out: they make room for what moves. */
function errorsOf(model: BoardModel, fills: Awaited<ReturnType<typeof boardWithFills>>['fills'], design: PcbDesign, net: number): Map<string, number> {
  const own = new Set(model.zones.filter((zone) => zone.net === net).map(({ id }) => String(id)));
  const counts = new Map<string, number>();
  for (const { code, severity } of drc(drcBoard(model, new Map([...fills].filter(([zone]) => own.has(zone))), design), drcRules(design, model.board))) {
    if (severity === DrcSeverity.Error) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return counts;
}

/** Whether a board with other copper has fewer errors, and more of no kind. */
function better(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): boolean {
  const total = (counts: ReadonlyMap<string, number>): number => [...counts.values()].reduce((sum, count) => sum + count, 0);
  return total(after) < total(before) && ![...after].some(([code, count]) => count > (before.get(code) ?? 0));
}

/** "Other side": a track that ends on a pad's body side goes to the pad's soldering side. Null when it does not fit there, or joins less than it did. */
export async function otherSideCommand(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, name: string, handles: readonly string[]): Promise<Command | null> {
  const { model, fills } = await boardWithFills(host, document, design, board);
  const named = new Set(handles);
  const pads = model.pads.filter(({ handle, drill, layers }) => named.has(handle) && drill > 0 && layers !== 0);
  for (const track of model.tracks) {
    if (track.kind === 'drawing' || !named.has(track.handle)) continue;
    const pad = pads.find((each) => (each.layers & (1 << track.layer)) === 0 && endsOn(track, each));
    if (pad === undefined) continue;
    const layer = Math.log2(pad.layers & -pad.layers);
    const moved: BoardModel = { ...model, tracks: model.tracks.map((each) => (each.handle === track.handle ? { ...each, layer } : each)) };
    if (!better(errorsOf(model, fills, design, track.net), errorsOf(moved, fills, design, track.net))) return null;
    const copies = await copiesOf(host, [{ handle: track.handle, cell: model.cellOf.get(track.handle) ?? null }]);
    for (const { entity } of copies) entity.layer = copperLayer(document, board, layer);
    return copies.length === 0 ? null : replaceCommand(name, copies);
  }
  return null;
}

/** How much of a track is taken back before a via is looked for, in mm past the nearest place a via can have. */
const TAKEN_BACK = [0, 1, 2.5, 5, 10, 20];

/**
 * "Join it with a via" (docs/mercator_pcb_capabilities_PRD.md C-D18): the end of the track at a pad that is soldered on the other side goes, and what is
 * left goes on to a via before the pad and on the pad's side to it, as ROUTE would have drawn it. Null when no way leaves the board with fewer errors.
 */
export async function addViaCommand(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, name: string, handles: readonly string[]): Promise<Command | null> {
  const { model, fills } = await boardWithFills(host, document, design, board);
  const named = new Set(handles);
  const pads = model.pads.filter(({ handle, drill, layers }) => named.has(handle) && drill > 0 && layers !== 0);
  const route = await pcbRouteBoard(host, document, design, board);
  const next = Math.max(0, ...model.handleOf.keys()) + 1;
  for (const track of model.tracks) {
    if (track.kind !== 'track' || !named.has(track.handle)) continue;
    const item = pads.find((each) => (each.layers & (1 << track.layer)) === 0 && endsOn(track, each));
    const pad = route.pads.find(({ id }) => id === item?.id);
    if (pad === undefined) continue;
    const { viaDiameter: diameter, viaDrill: drill, clearance } = route.nets.find(({ id }) => id === track.net) ?? route.rules;
    const pairs = Array.from({ length: track.points.length / 2 }, (_, i) => [track.points[2 * i], track.points[2 * i + 1]]);
    const [first, last] = [pairs[0], pairs[pairs.length - 1]].map(([x, y]) => Math.hypot(x - pad.x, y - pad.y));
    const points = (first < last ? pairs.reverse() : pairs).flat();
    const before = errorsOf(model, fills, design, track.net);
    const nearest = nearestToPad(route, pad, diameter);
    // The whole track last, however short it is.
    const starts = [...TAKEN_BACK.flatMap((more) => cutBack(points, nearest + more) ?? []), { at: [points[0], points[1]] as const, kept: [] as readonly number[] }];
    for (const { at, kept } of starts) {
      const others = route.tracks.filter(({ id }) => id !== track.id);
      const without: RouteBoard = { ...route, tracks: kept.length < 4 ? others : [...others, { ...route.tracks.find(({ id }) => id === track.id)!, points: kept }] };
      const join = viaBeforePad({ board: without, router: routerOf(without, clearance), id: next, net: track.net, width: track.width, from: at, layer: track.layer, pad, diameter, drill });
      if (join === null) continue;
      const head = join.first.lines[0]?.points ?? [];
      const tracks: RouteTrack[] = [
        { copper: track.layer, width: track.width, points: kept.length < 4 ? [...head] : [...kept, ...head.slice(2)] },
        { copper: join.layer, width: track.width, points: [...(join.second.lines[0]?.points ?? [])] },
      ].filter((each) => each.points.length >= 4);
      const via = { at: join.at, diameter, drill, from: join.span[0], to: join.span[1] };
      const made: BoardModel = {
        ...model,
        tracks: [...model.tracks.filter(({ id }) => id !== track.id), ...tracks.map((each, n) => ({ ...track, id: next + n, layer: each.copper, points: [...each.points] }))],
        vias: [...model.vias, { id: next + 2, handle: '', net: track.net, x: join.at[0], y: join.at[1], diameter, drill, from: via.from, to: via.to, micro: false, tented: true }],
      };
      if (!better(before, errorsOf(made, fills, design, track.net))) continue;
      const old = await copiesOf(host, [{ handle: track.handle, cell: model.cellOf.get(track.handle) ?? null }]);
      return joined(eraseCommand(name, old.map(({ records }) => records)), await routeCommand(host, document, board, name, track.net, tracks, [via], []));
    }
  }
  return null;
}

/**
 * "Plate the holes": in the design's own copies of the footprints, so every part that has one follows (Q-D13): the footprint named by a check, or with
 * null those of all parts on the board (docs/mercator_pcb_capabilities_PRD.md C-D15). A mounting hole stays as it is. Null when there is nothing to plate.
 */
export async function plateHolesCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, handles: readonly string[] | null): Promise<Command | null> {
  const { footprints, cellOf } = await readBoard(host, document, board);
  const named = handles === null ? null : new Set(handles);
  const copies = await copiesOf(host, footprints.filter(({ handle }) => named?.has(handle) ?? true).map(({ handle }) => ({ handle, cell: cellOf.get(handle) ?? null })));
  const blocks = new Set(copies.flatMap(({ entity }) => (entity instanceof Insert && entity.block !== null ? [hex(entity.block.handle)] : [])));
  const pads: PlacedCopy[] = [];
  for (const { shapes } of (await currentBlocks(host, blocks)).values()) {
    for (const records of shapes) {
      const own = records.map(([handle, record]): [string, RecordObject] => [handle, record]);
      const entity = host.view.builder.detached(own)[0] as Entity;
      if (!(entity instanceof PcbPad) || entity.kind !== PcbPadKind.ThroughHole || entity.drill <= 0 || entity.plated) continue;
      entity.plated = true;
      pads.push({ records: own, entity });
    }
  }
  return pads.length === 0 ? null : replaceCommand(name, pads);
}

/** "Give these vias the nearest size": every via of the board that its maker can't make, its hole one they have and its copper wide enough. */
export async function viaSizesCommand(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, name: string): Promise<{ readonly command: Command; readonly count: number } | null> {
  const { model } = await boardWithFills(host, document, design, board);
  const maker = makerOf(board.rules);
  const wrong = model.vias.filter(({ micro, diameter, drill }) => !micro && !viaCanBeMade(maker, diameter, drill));
  const copies = await copiesOf(host, wrong.map(({ handle }) => ({ handle, cell: model.cellOf.get(handle) ?? null })));
  for (const { entity } of copies) if (entity instanceof PcbVia) Object.assign(entity, nearestVia(maker, entity.diameter, entity.drill));
  return copies.length === 0 ? null : { command: replaceCommand(name, copies), count: copies.length };
}
