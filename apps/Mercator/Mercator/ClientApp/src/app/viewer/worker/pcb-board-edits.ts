import {
  addEntitiesCommand,
  currentLayer,
  Insert,
  layerOfRole,
  LwPolyline,
  LwPolylineVertex,
  newEntitiesCommand,
  PcbLayerRole,
  PcbNetClass,
  PcbPad,
  PcbPadKind,
  PcbPadShape,
  PcbShape,
  PcbVia,
  PcbZone,
  PcbZoneConnection,
  replaceCommand,
  XY,
  XYZ,
  type CadDocument,
  type Command,
  type Entity,
  type Layer,
  type PcbDesign,
} from '@mintplayer/mercator-cad';
import { fillEntity, fillNewInsert, type PcbRulesSettings, type RouteMoved, type RouteTrack, type RouteViaPlace, type SelectedEntity, type ZoneSettings } from '@mintplayer/mercator-snap';
import type { Vec2 } from '@mintplayer/mercator-core';
import type { PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { numberInsert } from './annotation-modify';
import { readBoard } from './pcb-board-items';

// The board's edits (docs/mercator_pcb_PRD.md §5.6 B4–B8): a route's tracks and vias with the tracks it shoved, a pour, a flip, a
// mounting hole, and the rules. Each is part of one undoable command, which `pcb-modify.ts` finishes.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The copper layer at a place from the top, or the current layer when the drawing has none there. */
const copperLayer = (document: CadDocument, copper: number): Layer | null => layerOfRole(document, PcbLayerRole.Copper, copper) ?? currentLayer(document);

/** New entities on the board, each on its layer, as one command. */
function addToBoard(host: StylesHost, document: CadDocument, name: string, placed: readonly { entity: Entity; layer: Layer | null }[]): Command {
  const board = document.modelSpace();
  if (board === null || placed.length === 0) return emptyCommand(name);
  for (const { entity, layer } of placed) addEntitiesCommand(name, [entity], board, layer, host.view.seed);
  const entities = placed.map(({ entity }) => entity);
  const added = newEntitiesCommand(name, entities);
  host.placeNew(hex(board.handle), document, entities, added.operations);
  return added;
}

/** The shapes behind handles as copies to change, read as they are now. */
async function copiesOf(host: StylesHost, entities: readonly SelectedEntity[]): Promise<PlacedCopy[]> {
  if (entities.length === 0) return [];
  return (await host.readShapes(entities, true)).map(({ records }) => ({ records, entity: host.view.builder.detached(records)[0] as Entity }));
}

/** ROUTE and DRAG (B5): the route's new tracks and vias on the net, and the shoved tracks' new points. */
export async function routeCommand(host: StylesHost, document: CadDocument, name: string, net: number, tracks: readonly RouteTrack[], vias: readonly RouteViaPlace[], moved: readonly RouteMoved[]): Promise<Command> {
  const placed: { entity: Entity; layer: Layer | null }[] = [];
  for (const track of tracks) {
    const line = new LwPolyline();
    for (let i = 0; i + 1 < track.points.length; i += 2) line.vertices.push(new LwPolylineVertex(new XY(track.points[i], track.points[i + 1])));
    line.constantWidth = track.width;
    line.pcb = Object.assign(new PcbShape(), { net });
    placed.push({ entity: line, layer: copperLayer(document, track.copper) });
  }
  for (const via of vias) {
    const entity = new PcbVia();
    entity.location = new XYZ(via.at[0], via.at[1], 0);
    entity.diameter = via.diameter;
    entity.drill = via.drill;
    entity.fromCopper = via.from;
    entity.toCopper = via.to;
    entity.pcb = Object.assign(new PcbShape(), { net });
    placed.push({ entity, layer: copperLayer(document, via.from) });
  }
  let command = addToBoard(host, document, name, placed);
  if (moved.length > 0) {
    const { cellOf } = await readBoard(host, document);
    const copies = await copiesOf(
      host,
      moved.map(({ handle }) => ({ handle, cell: cellOf.get(handle) ?? null })),
    );
    const pointsOf = new Map(moved.map(({ handle, points }) => [handle, points]));
    for (const copy of copies) {
      const points = pointsOf.get(copy.records[0][0]);
      if (points === undefined || !(copy.entity instanceof LwPolyline)) continue;
      const line = copy.entity;
      const width = line.constantWidth;
      line.vertices = [];
      for (let i = 0; i + 1 < points.length; i += 2) line.vertices.push(new LwPolylineVertex(new XY(points[i], points[i + 1])));
      line.constantWidth = width;
    }
    command = joined(command, replaceCommand(name, copies));
  }
  return command;
}

/** ZONE (B6, D12): the pour, a solid hatch on its copper layer with its net and rules; its fill is the worker's, never stored. */
export function zoneCommand(host: StylesHost, document: CadDocument, name: string, vertices: readonly Vec2[], settings: ZoneSettings): Command {
  const hatch = fillEntity({ kind: 'fill', rings: [vertices.map(([x, y]) => [x, y] as const)] });
  const zone = Object.assign(new PcbZone(), {
    priority: settings.priority,
    clearance: settings.clearance,
    minWidth: settings.minWidth,
    connection: settings.connection as PcbZoneConnection,
    removeIslands: settings.removeIslands,
  });
  hatch.pcb = Object.assign(new PcbShape(), { net: settings.net, zone });
  return addToBoard(host, document, name, [{ entity: hatch, layer: copperLayer(document, settings.copper) }]);
}

/**
 * FLIP (B4, D9): each footprint to the other side, mirrored where it is (its turn mirrored too), its part's `bottom` turned over and
 * the insert on the other fabrication layer; the pads and the block's layers follow by role. What is no footprint is left alone.
 */
export async function flipCommand(host: StylesHost, document: CadDocument, name: string, entities: readonly SelectedEntity[]): Promise<{ command: Command; flipped: number }> {
  const styles = (style: string) => document.textStyles.get(style) ?? null;
  const copies = (await copiesOf(host, entities)).filter(({ entity }) => entity instanceof Insert && entity.pcb?.part !== null && entity.pcb?.part !== undefined && entity.owner?.handle === document.modelSpace()?.handle);
  for (const { entity } of copies) {
    const insert = entity as Insert;
    const part = insert.pcb!.part!;
    const values = new Map(insert.attributes.map((attribute) => [attribute.tagName.toUpperCase(), attribute.value]));
    insert.xScale = -insert.xScale;
    insert.rotation = -insert.rotation;
    part.bottom = !part.bottom;
    const fab = layerOfRole(document, part.bottom ? PcbLayerRole.FabBottom : PcbLayerRole.FabTop);
    if (fab !== null) insert.layer = fab;
    fillNewInsert(insert, styles, values);
    numberInsert(insert, () => host.view.seed.take());
  }
  return { command: copies.length === 0 ? emptyCommand(name) : replaceCommand(name, copies), flipped: copies.length };
}

/** HOLE (B8): a mounting hole, a round pad of the board's own without copper or net, on the outline layer. */
export function holeCommand(host: StylesHost, document: CadDocument, name: string, at: Vec2, drill: number): Command {
  const pad = new PcbPad();
  pad.kind = PcbPadKind.Hole;
  pad.shape = PcbPadShape.Round;
  pad.location = new XYZ(at[0], at[1], 0);
  pad.sizeX = drill;
  pad.sizeY = drill;
  pad.drill = drill;
  const layer = layerOfRole(document, PcbLayerRole.Outline) ?? currentLayer(document);
  return addToBoard(host, document, name, [{ entity: pad, layer }]);
}

/** RULES (B7, D13): the board's minimums and preset, the net classes as the dialog has them, and each net's class. */
export function applyRules(design: PcbDesign, settings: PcbRulesSettings): void {
  const rules = design.rules;
  rules.preset = settings.preset;
  rules.presetChecked = settings.presetChecked;
  for (const [key, value] of Object.entries(settings.minimums) as [keyof typeof settings.minimums, number][]) {
    if (Number.isFinite(value) && value >= 0) rules[key] = value;
  }
  design.netClasses = settings.classes.map((netClass) => Object.assign(new PcbNetClass(), netClass));
  const known = new Set(design.netClasses.map((netClass) => netClass.id));
  for (const net of design.nets) {
    const chosen = settings.netClass[net.id];
    net.netClass = chosen !== undefined && known.has(chosen) ? chosen : 0;
  }
}
