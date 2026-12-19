import {
  addEntitiesCommand,
  boardCopperLayers,
  boardSpace,
  composeSimilarity,
  currentLayer,
  eraseCommand,
  Insert,
  layerOfRole,
  LwPolyline,
  LwPolylineVertex,
  mirrorAcross,
  newEntitiesCommand,
  PcbConnectionKind,
  PcbLayerRole,
  PcbLinkedShape,
  PcbNetClass,
  PcbOutlineLink,
  PcbKeepOut,
  PcbPad,
  PcbPadKind,
  PcbPadShape,
  PcbShape,
  PcbVia,
  PcbZone,
  PcbZoneConnection,
  replaceCommand,
  transformEntity,
  XY,
  XYZ,
  type CadDocument,
  type Command,
  type Entity,
  type Layer,
  type PcbBoard,
  type PcbDesign,
  type Similarity,
} from '@mintplayer/mercator-cad';
import {
  fillEntity,
  type LinkedShapeNow,
  type LinkedShapePick,
  type LinkShape,
  type LinkSource,
  type OutlineRole,
  inRing,
  nearestOnTrack,
  onPad,
  type PcbOp,
  raisedSizes,
  sizesOf,
  takeMaker,
  type PcbMakerCopy,
  type PcbRulesSettings,
  type PcbSizes,
  type RouteMoved,
  type RouteTrack,
  type RouteViaPlace,
  type SelectedEntity,
  type ZoneSettings,
  viasInPads,
} from '@mintplayer/mercator-snap';
import type { Vec2 } from '@mintplayer/mercator-core';
import type { PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { numberInsert } from './annotation-modify';
import { onBoard } from './pcb-board';
import { fillFootprint, footprintValues, isCurve, readBoard, settleTexts, type BoardModel, type BoardTrackItem, type BoardViaItem } from './pcb-board-items';
import { connectorParts } from './pcb-wiring';

// The board's edits (docs/mercator_pcb_PRD.md §5.6 B4–B8): a route's tracks and vias with the tracks it shoved, a pour, a flip, a
// mounting hole, and the rules. Each is part of one undoable command, which `pcb-modify.ts` finishes.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The copper layer at a place from a board's top, or the current layer when the board has none there. */
export const copperLayer = (document: CadDocument, board: PcbBoard, copper: number): Layer | null => boardCopperLayers(document, board)[copper] ?? currentLayer(document);

/** New entities on a board, each on its layer, as one command. */
export function addToBoard(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, placed: readonly { entity: Entity; layer: Layer | null }[]): Command {
  const space = boardSpace(document, board);
  if (space === null || placed.length === 0) return emptyCommand(name);
  for (const { entity, layer } of placed) {
    addEntitiesCommand(name, [entity], space, layer, host.view.seed);
    if (entity instanceof Insert) numberInsert(entity, () => host.view.seed.take());
  }
  const entities = placed.map(({ entity }) => entity);
  const added = newEntitiesCommand(name, entities);
  host.placeNew(hex(space.handle), document, entities, added.operations);
  return added;
}

/** The shapes behind handles as copies to change, read as they are now. */
export async function copiesOf(host: StylesHost, entities: readonly SelectedEntity[]): Promise<PlacedCopy[]> {
  if (entities.length === 0) return [];
  return (await host.readShapes(entities, true)).map(({ records }) => ({ records, entity: host.view.builder.detached(records)[0] as Entity }));
}

/** ROUTE and DRAG (B5): the route's new tracks and vias on the net, and the shoved tracks' new points. */
export async function routeCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, net: number, tracks: readonly RouteTrack[], vias: readonly RouteViaPlace[], moved: readonly RouteMoved[]): Promise<Command> {
  const placed: { entity: Entity; layer: Layer | null }[] = [];
  for (const track of tracks) {
    const line = new LwPolyline();
    for (let i = 0; i + 1 < track.points.length; i += 2) line.vertices.push(new LwPolylineVertex(new XY(track.points[i], track.points[i + 1])));
    line.constantWidth = track.width;
    // §5.9 A8: a pair's route, and AUTOROUTE's, carry more nets than one.
    line.pcb = Object.assign(new PcbShape(), { net: track.net ?? net });
    placed.push({ entity: line, layer: copperLayer(document, board, track.copper) });
  }
  const bottom = boardCopperLayers(document, board).length - 1;
  for (const via of vias) {
    const entity = new PcbVia();
    entity.location = new XYZ(via.at[0], via.at[1], 0);
    entity.diameter = via.diameter;
    entity.drill = via.drill;
    entity.fromCopper = via.from;
    // Down to the bottom, whatever copper layers the board gets or the board it is sent to has.
    entity.toCopper = via.to >= bottom ? -1 : via.to;
    entity.micro = via.micro === true;
    entity.pcb = Object.assign(new PcbShape(), { net: via.net ?? net });
    placed.push({ entity, layer: copperLayer(document, board, via.from) });
  }
  let command = addToBoard(host, document, board, name, placed);
  if (moved.length > 0) {
    const { cellOf } = await readBoard(host, document, board);
    const copies = await copiesOf(
      host,
      moved.map(({ handle }) => ({ handle, cell: cellOf.get(handle) ?? null })),
    );
    repoint(copies, moved);
    command = joined(command, replaceCommand(name, copies));
  }
  return command;
}

/** Gives the tracks among `copies` their new points. */
function repoint(copies: readonly PlacedCopy[], moved: readonly RouteMoved[]): void {
  const pointsOf = new Map(moved.map(({ handle, points }) => [handle, points]));
  for (const { records, entity } of copies) {
    const points = pointsOf.get(records[0][0]);
    if (points === undefined || !(entity instanceof LwPolyline)) continue;
    const width = entity.constantWidth;
    entity.vertices = [];
    for (let i = 0; i + 1 < points.length; i += 2) entity.vertices.push(new LwPolylineVertex(new XY(points[i], points[i + 1])));
    entity.constantWidth = width;
  }
}

/**
 * MOVEPART (command UI PRD D43): the parts where `matrix` puts them, on the other side when it mirrors, and their tracks' new points. The
 * tracks that found no way go, and so do the teardrops of the pads that moved: TEARDROPS makes them again where the tracks are now.
 */
export async function movePartsCommand(
  host: StylesHost,
  document: CadDocument,
  board: PcbBoard,
  name: string,
  { parts, matrix, tracks, lost }: Extract<PcbOp, { op: 'moveParts' }>,
): Promise<{ command: Command; moved: number }> {
  const model = await readBoard(host, document, board);
  const read = (handles: readonly string[]) => copiesOf(host, handles.map((handle) => ({ handle, cell: model.cellOf.get(handle) ?? null })));
  const mirrored = matrix[0] * matrix[3] - matrix[1] * matrix[2] < 0;
  const connectors = mirrored ? connectorParts(document.header.pcb, PcbConnectionKind.Stacked) : new Set<number>();
  const footprints = (await read(parts)).filter(({ entity }) => isBoardPart(document, entity) && !connectors.has(entity.pcb!.part!.id));
  if (footprints.length === 0) return { command: emptyCommand(name), moved: 0 };
  for (const { entity } of footprints) moveFootprint(host, document, entity as Insert, matrix);
  const { followed, gone } = await followedTracks(host, model, new Set(parts), tracks, lost);
  const vias = await movedVias(host, model, footprints.map(({ records }) => records[0][0]), () => matrix);
  const command = replaceCommand(name, [...footprints, ...vias, ...followed]);
  return { command: gone.length === 0 ? command : joined(command, eraseCommand(name, gone.map(({ records }) => records))), moved: footprints.length };
}

/** The tracks of footprints that move: those that follow with their new points, and what goes, the tracks without a way and the teardrops on the pads. */
export async function followedTracks(host: StylesHost, model: BoardModel, moving: ReadonlySet<string>, tracks: readonly RouteMoved[], lost: readonly string[]): Promise<{ readonly followed: PlacedCopy[]; readonly gone: PlacedCopy[] }> {
  const read = (handles: readonly string[]) => copiesOf(host, handles.map((handle) => ({ handle, cell: model.cellOf.get(handle) ?? null })));
  const followed = await read(tracks.map(({ handle }) => handle));
  repoint(followed, tracks);
  const pads = model.pads.filter(({ handle }) => moving.has(handle));
  const drops = model.teardrops.filter(({ net, layer, points }) => pads.some((pad) => pad.net === net && (pad.layers & (1 << layer)) !== 0 && points.some((_, i) => i % 2 === 0 && onPad(pad, points[i], points[i + 1]))));
  return { followed, gone: await read([...lost, ...drops.map(({ handle }) => handle)]) };
}

/** The vias in the pads of footprints that move (docs/mercator_pcb_quality_PRD.md Q-D8), each moved by its footprint's matrix; a mirror takes one to the other side. */
export async function movedVias(host: StylesHost, model: BoardModel, footprints: Iterable<string>, matrixOf: (footprint: string) => Similarity): Promise<PlacedCopy[]> {
  const out: PlacedCopy[] = [];
  const taken = new Set<string>();
  for (const footprint of footprints) {
    const own = viasInPads(model.pads.filter(({ handle }) => handle === footprint), model.vias).filter(({ handle }) => !taken.has(handle));
    for (const { handle } of own) taken.add(handle);
    const matrix = matrixOf(footprint);
    for (const copy of await copiesOf(host, own.map(({ handle }) => ({ handle, cell: model.cellOf.get(handle) ?? null })))) {
      const via = copy.entity as PcbVia;
      transformEntity(via, matrix);
      if (matrix[0] * matrix[3] - matrix[1] * matrix[2] < 0) turnOver(via, model.copperCount - 1);
      out.push(copy);
    }
  }
  return out;
}

/** A via's span as the board's other side has it: from the top two layers to the bottom two. A through one stays what it is. */
function turnOver(via: PcbVia, bottom: number): void {
  const to = via.toCopper < 0 ? bottom : via.toCopper;
  const [from, until] = [bottom - to, bottom - via.fromCopper];
  via.fromCopper = from;
  via.toCopper = until >= bottom ? -1 : until;
}

/** Whether an entity is a footprint on a board. */
const isBoardPart = (document: CadDocument, entity: Entity): boolean =>
  entity instanceof Insert && entity.pcb?.part !== null && entity.pcb?.part !== undefined && onBoard(document, entity);

/** A footprint where `matrix` puts it, on the other side of the board when that mirrors; its texts as they are read there. */
export function moveFootprint(host: StylesHost, document: CadDocument, insert: Insert, matrix: Similarity): void {
  const { x, y } = insert.insertPoint;
  const mirrored = matrix[0] * matrix[3] - matrix[1] * matrix[2] < 0;
  if (mirrored) flipInsert(host, document, insert);
  // A flip is the mirror about the part's own upright axis; what is left of the move is a turn and a shift.
  transformEntity(insert, mirrored ? composeSimilarity(matrix, mirrorAcross([x, y], [x, y + 1])) : matrix);
  settleTexts(document, insert);
}

/** A footprint on the other side of the board, mirrored where it is (D9): its part, its layer and its texts follow. */
function flipInsert(host: StylesHost, document: CadDocument, insert: Insert): void {
  const part = insert.pcb!.part!;
  const values = footprintValues(insert);
  insert.xScale = -insert.xScale;
  insert.rotation = -insert.rotation;
  part.bottom = !part.bottom;
  const fab = layerOfRole(document, part.bottom ? PcbLayerRole.FabBottom : PcbLayerRole.FabTop);
  if (fab !== null) insert.layer = fab;
  fillFootprint(document, insert, values);
  numberInsert(insert, () => host.view.seed.take());
}

/** ZONE (B6, D12): the pour, a solid hatch on its copper layer with its net and rules; its fill is the worker's, never stored. */
export function zoneCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, vertices: readonly Vec2[], settings: ZoneSettings): Command {
  const hatch = fillEntity({ kind: 'fill', rings: [vertices.map(([x, y]) => [x, y] as const)] });
  const zone = Object.assign(new PcbZone(), {
    priority: settings.priority,
    clearance: settings.clearance,
    minWidth: settings.minWidth,
    connection: settings.connection as PcbZoneConnection,
    removeIslands: settings.removeIslands,
  });
  hatch.pcb = Object.assign(new PcbShape(), { net: settings.net, zone });
  return addToBoard(host, document, board, name, [{ entity: hatch, layer: copperLayer(document, board, settings.copper) }]);
}

/**
 * FLIP (B4, D9): each footprint to the other side, mirrored where it is (its turn mirrored too), its part's `bottom` turned over and
 * the insert on the other fabrication layer; the pads and the block's layers follow by role. What is no footprint is left alone, and so is a
 * connector of a stack: its side follows from where its board is in it (multi-board PRD D41). Their names are in `stay`.
 */
export async function flipCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, entities: readonly SelectedEntity[]): Promise<{ command: Command; flipped: number; stay: readonly string[] }> {
  const connectors = connectorParts(document.header.pcb, PcbConnectionKind.Stacked);
  const parts = (await copiesOf(host, entities)).filter(({ entity }) => isBoardPart(document, entity));
  const isFixed = ({ entity }: PlacedCopy): boolean => connectors.has(entity.pcb!.part!.id);
  const copies = parts.filter((copy) => !isFixed(copy));
  // The mirror of each part, about its own upright axis: what takes its vias along.
  const mirrors = new Map(copies.map(({ records, entity }) => {
    const { x, y } = (entity as Insert).insertPoint;
    return [records[0][0], mirrorAcross([x, y], [x, y + 1])] as const;
  }));
  const vias = copies.length === 0 ? [] : await movedVias(host, await readBoard(host, document, board), mirrors.keys(), (footprint) => mirrors.get(footprint)!);
  for (const { entity } of copies) flipInsert(host, document, entity as Insert);
  const stay = parts.filter(isFixed).map(({ entity }) => entity.pcb!.part!.designator);
  return { command: copies.length === 0 ? emptyCommand(name) : replaceCommand(name, [...copies, ...vias]), flipped: copies.length, stay };
}

/** Which tracks and vias RIPUP takes, by handle: all, those on the nets of the picked items, or the picked ones (followups PRD D7). */
export function ripupHandles(
  routing: readonly { readonly handle: string; readonly net: number }[],
  netted: readonly { readonly handle: string; readonly net: number }[],
  scope: 'all' | 'nets' | 'picked',
  picked: ReadonlySet<string>,
): string[] {
  if (scope === 'all') return routing.map((item) => item.handle);
  if (scope === 'picked') return routing.filter((item) => picked.has(item.handle)).map((item) => item.handle);
  // A pick names its net: a track's, a via's or a zone's; a net of none (0) is no net to take up.
  const nets = new Set(netted.filter((item) => picked.has(item.handle) && item.net !== 0).map((item) => item.net));
  return routing.filter((item) => nets.has(item.net)).map((item) => item.handle);
}

/** Whether a via is in a pour of its net and no track reaches it. */
export function joinsPoursOnly(model: Pick<BoardModel, 'zones'>, tracks: readonly Pick<BoardTrackItem, 'net' | 'layer' | 'points' | 'width'>[], via: Pick<BoardViaItem, 'net' | 'x' | 'y' | 'diameter' | 'from' | 'to'>): boolean {
  const spans = (layer: number): boolean => via.from <= layer && layer <= via.to;
  const reached = tracks.some((track) => track.net === via.net && spans(track.layer) && nearestOnTrack(track.points, via.x, via.y).distance <= (via.diameter + track.width) / 2);
  return !reached && model.zones.some((zone) => zone.net === via.net && spans(zone.layer) && inRing(zone.outline, [via.x, via.y]));
}

/**
 * RIPUP (followups PRD D7, #884): the board's tracks and vias taken off as one step, all of them, of the nets the picked items are
 * on, or the picked ones; the zones and the parts stay.
 */
export async function ripupCommand(
  host: StylesHost,
  document: CadDocument,
  board: PcbBoard,
  name: string,
  scope: 'all' | 'nets' | 'picked',
  picked: readonly SelectedEntity[],
): Promise<{ command: Command; removed: number }> {
  const model = await readBoard(host, document, board);
  // A logo, a letter or a footprint's own copper is no routing, and its handle may be the whole footprint's.
  const tracks = model.tracks.filter((track) => track.kind !== 'drawing');
  // A via no track reaches, in a pour of its net, is the pour's: it goes only when it is picked itself (docs/mercator_pcb_quality_PRD.md Q-D9).
  const routing = [...tracks, ...(scope === 'picked' ? model.vias : model.vias.filter((via) => !joinsPoursOnly(model, tracks, via)))];
  const handles = ripupHandles(routing, [...routing, ...model.zones], scope, new Set(picked.map((entity) => entity.handle)));
  const copies = await copiesOf(host, handles.map((handle) => ({ handle, cell: model.cellOf.get(handle) ?? null })));
  return { command: copies.length === 0 ? emptyCommand(name) : eraseCommand(name, copies.map((copy) => copy.records)), removed: copies.length };
}

/**
 * OUTLINE's Shapes option (command UI PRD D38): lines, arcs and shapes drawn on the board go to the outline layer, where those that meet
 * make its edge. They are no copper from then on, so a net and a track's width go.
 */
export async function outlineShapesCommand(host: StylesHost, document: CadDocument, name: string, picked: readonly SelectedEntity[]): Promise<{ command: Command; taken: number }> {
  const layer = layerOfRole(document, PcbLayerRole.Outline);
  const copies = layer === null ? [] : (await copiesOf(host, picked)).filter(({ entity }) => isCurve(entity) && onBoard(document, entity));
  for (const { entity } of copies) {
    entity.layer = layer;
    entity.pcb = null;
    if (entity instanceof LwPolyline) entity.constantWidth = 0;
  }
  return { command: copies.length === 0 ? emptyCommand(name) : replaceCommand(name, copies), taken: copies.length };
}

/** HOLE (B8): a mounting hole, a round pad of the board's own without copper or net, on the outline layer. */
export function holeCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, at: Vec2, drill: number): Command {
  const pad = new PcbPad();
  pad.kind = PcbPadKind.Hole;
  pad.shape = PcbPadShape.Round;
  pad.location = new XYZ(at[0], at[1], 0);
  pad.sizeX = drill;
  pad.sizeY = drill;
  pad.drill = drill;
  const layer = layerOfRole(document, PcbLayerRole.Outline) ?? currentLayer(document);
  return addToBoard(host, document, board, name, [{ entity: pad, layer }]);
}

/**
 * Another maker for the board (docs/mercator_pcb_quality_PRD.md Q-D21d): its numbers, the sizes to draw with from now on, and the names of the files. A
 * net class that is too fine for it gets what it can make, and none gets finer (Q-D1). Nothing that is drawn changes. Gives how many classes were raised.
 */
export function applyMaker(design: PcbDesign, board: PcbBoard, maker: PcbMakerCopy, sizes: PcbSizes): number {
  if (board.rules.maker !== maker.id) Object.assign(board, { fab: '', bottomParts: '' });
  takeMaker(board.rules, maker, sizes);
  let raised = 0;
  for (const netClass of design.netClasses) {
    const wanted = raisedSizes(sizesOf(netClass), maker);
    if (netClass.id === 0 || JSON.stringify(wanted) === JSON.stringify(sizesOf(netClass))) continue;
    Object.assign(netClass, wanted);
    raised++;
  }
  return raised;
}

/**
 * The board's parts with leads, put as they are, when its maker `plated` holes before and does not now, or the other way round: the copper of a lead is on
 * other layers then (docs/mercator_pcb_quality_PRD.md Q-D14), and only what a command puts is drawn again.
 */
export async function leadsDrawnAgain(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, plated: boolean): Promise<Command> {
  if (board.rules.platesHoles === plated) return emptyCommand(name);
  const { pads, cellOf } = await readBoard(host, document, board);
  const leaded = new Set(pads.filter(({ kind }) => kind === PcbPadKind.ThroughHole).map(({ handle }) => handle));
  return replaceCommand(name, await copiesOf(host, [...leaded].map((handle) => ({ handle, cell: cellOf.get(handle) ?? null }))));
}

/** RULES (B7, D13): the board's maker with the minimums as the form has them, its sizes, the design's net classes, and each net's class. */
export function applyRules(design: PcbDesign, board: PcbBoard, settings: PcbRulesSettings): void {
  if (board.rules.maker !== settings.maker.id) Object.assign(board, { fab: '', bottomParts: '' });
  takeMaker(board.rules, settings.maker, settings.sizes);
  // A class keeps what the form does not show: its impedance, and its pairs' gap.
  const before = new Map(design.netClasses.map((netClass) => [netClass.id, netClass]));
  design.netClasses = settings.classes.filter(({ id }) => id !== 0).map((netClass) => Object.assign(before.get(netClass.id) ?? new PcbNetClass(), netClass));
  const known = new Set(design.netClasses.map((netClass) => netClass.id));
  for (const net of design.nets) {
    const chosen = settings.netClass[net.id];
    net.netClass = chosen !== undefined && known.has(chosen) ? chosen : 0;
  }
}

/**
 * A linked shape's copy as its role makes it: a closed polyline for the edge or a cut-out, a mounting hole for a circle, and for a
 * keep-out (§5.9 A8) a closed polyline that forbids tracks, vias and pours on every copper layer (KEEPOUT's defaults).
 */
function linkedCopy(shape: LinkShape, role: OutlineRole): Entity | null {
  if (role === 'hole') {
    if (shape.circle === null) return null;
    const pad = new PcbPad();
    pad.kind = PcbPadKind.Hole;
    pad.shape = PcbPadShape.Round;
    shapeHole(pad, shape);
    return pad;
  }
  const edge = new LwPolyline();
  shapeEdge(edge, shape);
  edge.isClosed = true;
  if (role === 'keepOut') {
    edge.pcb = Object.assign(new PcbShape(), { keepOut: Object.assign(new PcbKeepOut(), { noTracks: true, noVias: true, noPours: true, noParts: false, copper: -1 }) });
  }
  return edge;
}

function shapeEdge(edge: LwPolyline, shape: LinkShape): void {
  edge.vertices = shape.polyline.vertices.map(([x, y, bulge]) => Object.assign(new LwPolylineVertex(new XY(x, y)), { bulge }));
}

function shapeHole(pad: PcbPad, shape: LinkShape): void {
  if (shape.circle === null) return;
  const drill = 2 * shape.circle.radius;
  pad.location = new XYZ(shape.circle.center[0], shape.circle.center[1], 0);
  pad.sizeX = drill;
  pad.sizeY = drill;
  pad.drill = drill;
}

/**
 * OUTLINE's Drawing option (§5.8 J6, D22): each picked shape copied to the board's outline layer, and the link that names the drawing,
 * each shape and its copy. A drawing linked again adds its new shapes to the link it has. The caller stores the design.
 */
export function outlineLinkCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, source: LinkSource, picks: readonly LinkedShapePick[]): Command {
  const link = board.links.find((candidate) => candidate.sourceId === source.id) ?? Object.assign(new PcbOutlineLink(), { sourceId: source.id });
  const linked = new Set(link.shapes.map((shape) => shape.source));
  const made = picks.flatMap((pick) => {
    const entity = linked.has(pick.shape.handle) ? null : linkedCopy(pick.shape, pick.role);
    return entity === null ? [] : [{ pick, entity }];
  });
  if (made.length === 0) return emptyCommand(name);
  const outline = layerOfRole(document, PcbLayerRole.Outline) ?? currentLayer(document);
  const keepOut = layerOfRole(document, PcbLayerRole.KeepOut) ?? outline;
  const command = addToBoard(
    host,
    document,
    board,
    name,
    made.map(({ pick, entity }) => ({ entity, layer: pick.role === 'keepOut' ? keepOut : outline })),
  );
  link.sourceName = source.name;
  link.modified = source.modified;
  for (const { pick, entity } of made) link.shapes.push(Object.assign(new PcbLinkedShape(), { source: pick.shape.handle, role: pick.role, copy: hex(entity.handle), gone: false }));
  if (!board.links.includes(link)) board.links.push(link);
  return command;
}

/**
 * A linked drawing's shapes as it has them now (§5.8 J6): each copy takes its shape's new geometry; a shape the drawing no longer has
 * keeps its copy and is marked gone (a conflict, J7). A frozen link takes nothing. The caller stores the design, whose link now has
 * the drawing's `modified` time.
 */
export async function outlineUpdateCommand(host: StylesHost, document: CadDocument, board: PcbBoard, name: string, sourceId: string, modified: string, shapes: readonly LinkedShapeNow[]): Promise<Command> {
  const link = board.links.find((candidate) => candidate.sourceId === sourceId);
  if (link === undefined || link.frozen) return emptyCommand(name);
  const now = new Map(shapes.map(({ handle, shape }) => [handle, shape]));
  for (const linked of link.shapes) if (now.has(linked.source)) linked.gone = now.get(linked.source) === null;
  link.modified = modified;
  const byCopy = new Map(link.shapes.filter((linked) => now.get(linked.source) != null).map((linked) => [linked.copy, linked]));
  if (byCopy.size === 0) return emptyCommand(name);
  const { cellOf } = await readBoard(host, document, board);
  const copies = await copiesOf(
    host,
    [...byCopy.keys()].filter((copy) => cellOf.has(copy)).map((handle) => ({ handle, cell: cellOf.get(handle) ?? null })),
  );
  // Only the copies whose shape moved: an update that changes nothing writes no entity, so a drawing that shows this board (a
  // reference of it, J5) is not woken by it, and the two links settle (§5.8, "P5's decisions").
  const changed = copies.filter((copy) => {
    const linked = byCopy.get(copy.records[0][0]);
    const shape = linked === undefined ? null : now.get(linked.source) ?? null;
    if (shape === null) return false;
    if (copy.entity instanceof LwPolyline) {
      if (sameEdge(copy.entity, shape)) return false;
      shapeEdge(copy.entity, shape);
      return true;
    }
    if (copy.entity instanceof PcbPad) {
      if (sameHole(copy.entity, shape)) return false;
      shapeHole(copy.entity, shape);
      return true;
    }
    return false;
  });
  return changed.length === 0 ? emptyCommand(name) : replaceCommand(name, changed);
}

/** Lengths closer than this are the same, in the board's units: rounding through a unit scale is no change. */
const SAME = 1e-9;

function sameEdge(edge: LwPolyline, shape: LinkShape): boolean {
  const vertices = shape.polyline.vertices;
  return (
    edge.vertices.length === vertices.length &&
    edge.vertices.every((vertex, i) => {
      const [x, y, bulge] = vertices[i]!;
      return Math.abs(vertex.location.x - x) < SAME && Math.abs(vertex.location.y - y) < SAME && Math.abs(vertex.bulge - bulge) < SAME;
    })
  );
}

function sameHole(pad: PcbPad, shape: LinkShape): boolean {
  if (shape.circle === null) return true;
  return Math.abs(pad.location.x - shape.circle.center[0]) < SAME && Math.abs(pad.location.y - shape.circle.center[1]) < SAME && Math.abs(pad.drill - 2 * shape.circle.radius) < SAME;
}
