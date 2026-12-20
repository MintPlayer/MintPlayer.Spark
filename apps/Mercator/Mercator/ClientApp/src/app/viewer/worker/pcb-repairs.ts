import { Insert, PcbPad, PcbPadKind, PcbVia, replaceCommand, type CadDocument, type Command, type Entity, type PcbBoard, type PcbDesign, type RecordObject } from '@mintplayer/mercator-cad';
import { drc, DrcSeverity } from '@mintplayer/mercator-pcb';
import { makerOf, nearestVia, viaCanBeMade } from '@mintplayer/mercator-snap';
import { currentBlocks } from '../styles/block-records';
import type { PlacedCopy } from '../styles/placed-copies';
import type { StylesHost } from '../styles/styles-host';
import { copiesOf, copperLayer } from './pcb-board-edits';
import { readBoard, type BoardModel, type BoardPadItem, type BoardTrackItem } from './pcb-board-items';
import { boardWithFills, drcBoard, drcRules } from './pcb-board-view';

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
    const [before, after] = [errorsOf(model, fills, design, track.net), errorsOf(moved, fills, design, track.net)];
    const total = (counts: ReadonlyMap<string, number>): number => [...counts.values()].reduce((sum, count) => sum + count, 0);
    if (total(after) >= total(before) || [...after].some(([code, count]) => count > (before.get(code) ?? 0))) return null;
    const copies = await copiesOf(host, [{ handle: track.handle, cell: model.cellOf.get(track.handle) ?? null }]);
    for (const { entity } of copies) entity.layer = copperLayer(document, board, layer);
    return copies.length === 0 ? null : replaceCommand(name, copies);
  }
  return null;
}

/** "Plate the holes of this footprint": in the design's own copy of it, so every part that has it follows (Q-D13). Null when there is nothing to plate. */
export async function plateHolesCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, handles: readonly string[]): Promise<Command | null> {
  const { footprints, cellOf } = await readBoard(host, document, board);
  const named = new Set(handles);
  const copies = await copiesOf(host, footprints.filter(({ handle }) => named.has(handle)).map(({ handle }) => ({ handle, cell: cellOf.get(handle) ?? null })));
  const blocks = new Set(copies.flatMap(({ entity }) => (entity instanceof Insert && entity.block !== null ? [hex(entity.block.handle)] : [])));
  const pads: PlacedCopy[] = [];
  for (const { shapes } of (await currentBlocks(host, blocks)).values()) {
    for (const records of shapes) {
      const own = records.map(([handle, record]): [string, RecordObject] => [handle, record]);
      const entity = host.view.builder.detached(own)[0] as Entity;
      if (!(entity instanceof PcbPad) || entity.kind !== PcbPadKind.ThroughHole || entity.plated) continue;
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
