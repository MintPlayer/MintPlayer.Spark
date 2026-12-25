import {
  Arc,
  boardCopperLayers,
  boardSpace,
  Circle,
  Ellipse,
  Hatch,
  Insert,
  Line,
  LwPolyline,
  MText,
  PcbBoard,
  PcbLayerRole,
  PcbPad,
  PcbPadKind,
  PcbPadShape,
  PcbVia,
  PcbZoneConnection,
  Polyline,
  Spline,
  TextEntity,
  TextMirrorFlag,
  Viewport,
  XYZ,
  rotationAbout,
  transformEntity,
  type CadDocument,
  type Entity,
  type Layer,
  type PcbPart,
  type PcbZone,
  type Similarity,
} from '@mintplayer/mercator-cad';
import { copperOnSide, netsByTouch, outlineLoops, type CopperPiece, type OutlinePath } from '@mintplayer/mercator-pcb';
import { BoundsSink, DrawContext, entityBounds, hatchLoops } from '@mintplayer/mercator-render';
import { fillNewInsert, insertSimilarity, type BoardPart } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';
import { DrawnShapes } from './pcb-drawn';

// A board as plain items (docs/mercator_pcb_PRD.md §5.6 B4–B7): what the board's space holds, read once and handed to the pcb
// library's kernels: the ratsnest (connectivity.pg), the router (router.pg), the pours (pours.ts) and DRC (drc.pg). Coordinates in mm,
// a copper layer by its place from the board's top, a set of layers as a bit mask (bit i: copper layer i).

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * What a stroke of copper was drawn as: `track`, a polyline of straight runs, which the router moves; `line`, a line, an arc, or a polyline with
 * arcs or closed, a track that stays where it is; `drawing`, a circle, a text, or what a symbol or a footprint draws, which is copper but no track.
 */
export type TrackKind = 'track' | 'line' | 'drawing';

/** A stroke of copper with a width and a net; each straight run between two points is a segment. */
export interface BoardTrackItem {
  readonly id: number;
  readonly handle: string;
  readonly kind: TrackKind;
  readonly layer: number;
  /** Its own, or that of the copper it touches when it has none (docs/mercator_command_ui_PRD.md D35). */
  readonly net: number;
  readonly width: number;
  /** x, y pairs. */
  readonly points: readonly number[];
}

export interface BoardViaItem {
  readonly id: number;
  readonly handle: string;
  readonly net: number;
  readonly x: number;
  readonly y: number;
  readonly diameter: number;
  readonly drill: number;
  readonly from: number;
  readonly to: number;
  /** A laser-drilled micro via (§5.9 A1). */
  readonly micro: boolean;
  /** Covered with solder mask. */
  readonly tented: boolean;
}

/** A keep-out area (§5.9 A8): its outline, the copper layers it covers as a mask, and what it forbids. */
export interface BoardKeepOutItem {
  readonly id: number;
  readonly handle: string;
  /** x, y pairs. */
  readonly points: readonly number[];
  readonly layers: number;
  readonly noTracks: boolean;
  readonly noVias: boolean;
  readonly noPours: boolean;
  readonly noParts: boolean;
}

/** A teardrop TEARDROPS made (§5.9 A8): copper of its net on one layer. */
export interface BoardTeardropItem {
  readonly id: number;
  readonly handle: string;
  readonly net: number;
  readonly layer: number;
  /** x, y pairs. */
  readonly points: readonly number[];
}

/** A filled piece of copper that is no pour: a solid hatch, a logo, a letter. Without holes. */
export interface BoardAreaItem {
  readonly id: number;
  readonly handle: string;
  readonly net: number;
  readonly layer: number;
  /** x, y pairs. */
  readonly points: readonly number[];
}

/** A footprint's pad where the board has it: its copper as a circle or a polygon, the layers it is on, and its hole. */
export interface BoardPadItem {
  readonly id: number;
  /** The footprint's insert. */
  readonly handle: string;
  readonly part: number;
  readonly designator: string;
  readonly number: string;
  readonly net: number;
  readonly x: number;
  readonly y: number;
  /** The pad's size and its rotation on the board, in degrees, for the pours; `round` for a circle of diameter `w`. */
  readonly w: number;
  readonly h: number;
  readonly rotation: number;
  readonly round: boolean;
  readonly oval: boolean;
  /** The copper's outline, x, y pairs; empty for a round pad. */
  readonly polygon: readonly number[];
  readonly layers: number;
  readonly drill: number;
  readonly plated: boolean;
  readonly connection: PcbZoneConnection;
  /** What the fab files need (§5.7 F3): its kind and shape, a round rectangle's corner ratio, and its mask and paste expansions
   * (its own, or 0 when it inherits the footprint's or the board's, which have none yet). */
  readonly kind: PcbPadKind;
  readonly shape: PcbPadShape;
  readonly cornerRatio: number;
  readonly maskExpansion: number;
  readonly pasteExpansion: number;
  readonly pinInPaste: boolean;
}

/** A footprint on the board, for the BOM and the pick-and-place file: its part, its origin and its turn as seen from the top. */
export interface BoardFootprintItem {
  readonly handle: string;
  readonly part: PcbPart;
  readonly block: string;
  readonly x: number;
  readonly y: number;
  /** The insert's own turn, counter-clockwise in degrees (a part on the bottom is mirrored as well). */
  readonly rotation: number;
  /** Where its block's drawing units lie on the board. */
  readonly placed: Similarity;
}

/** What a part covers on the side of its body (docs/mercator_pcb_capabilities_PRD.md C-D20): its courtyard, else the box round its pads. */
export interface BoardPartArea {
  readonly id: number;
  readonly part: number;
  readonly designator: string;
  /** 0 the top, 1 the bottom. */
  readonly side: number;
  readonly points: number[];
}

/** A pour: its outline on one copper layer, its net, and its rules. */
export interface BoardZoneItem {
  readonly id: number;
  readonly handle: string;
  readonly net: number;
  readonly layer: number;
  readonly outline: readonly (readonly [number, number])[];
  readonly zone: PcbZone;
}

export interface BoardModel {
  /** The board itself; one of no design (a footprint's drawing) has the rules of a new board. */
  readonly board: PcbBoard;
  /** Its space, as an owner; empty when there is none. */
  readonly owner: string;
  /** Its copper layers from the top (multi-board PRD D5): `layer` and the masks count in these. */
  readonly layers: readonly Layer[];
  readonly copperCount: number;
  /** It has one copper layer, on its bottom (docs/mercator_pcb_quality_PRD.md Q-D21). */
  readonly copperBottom: boolean;
  readonly tracks: readonly BoardTrackItem[];
  readonly vias: readonly BoardViaItem[];
  readonly pads: readonly BoardPadItem[];
  readonly zones: readonly BoardZoneItem[];
  readonly keepOuts: readonly BoardKeepOutItem[];
  readonly teardrops: readonly BoardTeardropItem[];
  readonly areas: readonly BoardAreaItem[];
  /** The board's edge and cut-outs, x, y pairs each: whatever closes on the outline layer, by the first of its shapes' handles. */
  readonly outlines: readonly { readonly id: number; readonly handle: string; readonly points: readonly number[] }[];
  /** Where a shape on the outline layer ends without meeting another, x, y. */
  readonly openEnds: readonly (readonly [number, number])[];
  /** Silkscreen strokes: side 0 the top, 1 the bottom. */
  readonly silk: readonly { readonly id: number; readonly side: number; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly width: number }[];
  readonly courtyards: readonly { readonly id: number; readonly part: number; readonly designator: string; readonly side: number; readonly points: readonly number[] }[];
  /** Only on a board whose maker can't have a via under a part. */
  readonly partAreas: readonly BoardPartArea[];
  readonly footprints: readonly BoardFootprintItem[];
  /** The item behind an id: the handle of its entity (a pad's is its footprint's). */
  readonly handleOf: ReadonlyMap<number, string>;
  /** Where each entity is: its cell's number, or null for one this session added (what `readShapes` takes). */
  readonly cellOf: ReadonlyMap<string, number | null>;
}

/**
 * A part's texts, its designator and its value, as they are read wherever the part was turned to: never upside down, each turned round in its own
 * place. Those on the bottom are backward on the drawing, which looks through the board from above, so that they read right on the board itself.
 */
export function settleTexts(document: CadDocument, insert: Insert): void {
  const bottom = insert.pcb?.part?.bottom === true;
  const context = new DrawContext(document);
  for (const text of insert.attributes) {
    text.mirror = bottom ? text.mirror | TextMirrorFlag.Backward : text.mirror & ~TextMirrorFlag.Backward;
    const [along, up] = [Math.cos(text.rotation), Math.sin(text.rotation)];
    if (along > 1e-6 || (along > -1e-6 && (bottom ? up < 0 : up > 0))) continue;
    const bounds = new BoundsSink();
    entityBounds(text, context, bounds);
    const box = bounds.bounds();
    if (box !== null) transformEntity(text, rotationAbout([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], Math.PI));
  }
}

/**
 * A footprint's texts made from its block again where the insert stands now, with `values`, and settled. Every way a footprint comes on a board,
 * changes its side or gets another block goes through here, or a text on the bottom would read mirrored (docs/mercator_pcb_quality_PRD.md Q-D22).
 */
export function fillFootprint(document: CadDocument, insert: Insert, values: ReadonlyMap<string, string>): void {
  fillNewInsert(insert, (style) => document.textStyles.get(style) ?? null, values);
  settleTexts(document, insert);
}

/** What a footprint's texts say now, by their tag. */
export const footprintValues = (insert: Insert): Map<string, string> => new Map(insert.attributes.map((attribute) => [attribute.tagName.toUpperCase(), attribute.value]));

/** The box of some shapes of a block where `m` puts it; null when there is nothing of them. */
function boxIn(context: DrawContext, entities: readonly Entity[]): (m?: Similarity) => [number, number, number, number] | null {
  const bounds = new BoundsSink();
  for (const entity of entities) entityBounds(entity, context, bounds);
  const box = bounds.bounds();
  if (box === null) return () => null;
  const [x0, y0, x1, y1] = box;
  return (m) => {
    if (m === undefined) return [x0, y0, x1, y1];
    const corners = [apply(m, x0, y0), apply(m, x1, y0), apply(m, x1, y1), apply(m, x0, y1)];
    const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
}

/** What footprints cover, by their blocks and where they are put: the courtyard, or all that is drawn but the texts when there is none. */
export function footprintBoxes(document: CadDocument): (block: string, m?: Similarity) => [number, number, number, number] | null {
  const context = new DrawContext(document);
  const boxes = new Map<string, ReturnType<typeof boxIn>>();
  return (block, m) => {
    let box = boxes.get(block);
    if (box === undefined) {
      const entities = document.blockRecords.get(block)?.entities ?? [];
      const courtyard = entities.filter(({ layer }) => layer?.pcb?.role === PcbLayerRole.CourtyardTop || layer?.pcb?.role === PcbLayerRole.CourtyardBottom);
      boxes.set(block, (box = boxIn(context, courtyard.length > 0 ? courtyard : entities.filter((entity) => !(entity instanceof TextEntity) && !(entity instanceof MText)))));
    }
    return box(m);
  };
}

/** The footprints as the page takes them: by handle and designator, each with the box round all it draws but its texts, which a press on it is taken in. */
export function boardParts(document: CadDocument, model: Pick<BoardModel, 'footprints'>): BoardPart[] {
  const context = new DrawContext(document);
  const boxes = new Map<string, readonly (readonly [number, number])[]>();
  const cornersOf = (name: string): readonly (readonly [number, number])[] => {
    let corners = boxes.get(name);
    if (corners === undefined) {
      const bounds = new BoundsSink();
      for (const entity of document.blockRecords.get(name)?.entities ?? []) if (!(entity instanceof TextEntity) && !(entity instanceof MText)) entityBounds(entity, context, bounds);
      const box = bounds.bounds();
      boxes.set(name, (corners = box === null ? [] : [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]]));
    }
    return corners;
  };
  return model.footprints.map(({ handle, part, block, x, y, placed }) => {
    const corners = [[x, y] as const, ...cornersOf(block).map(([u, v]) => apply(placed, u, v))];
    const [xs, ys] = [corners.map(([u]) => u), corners.map(([, v]) => v)];
    return { handle, name: part.designator, x, y, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
}

/**
 * All of an owner's entities, from its cells and the edit layer, as the session has them now, each with its cell. Without the viewport of a board's
 * layout, which is the sheet of paper and no shape of the board: a copy of a board had it twice, and the second was drawn.
 */
export async function ownerEntities(host: StylesHost, owner: string): Promise<Map<string, { entity: Entity; cell: number | null }>> {
  const { view } = host;
  const cells = view.cells.map((cell, number) => ({ cell, number })).filter(({ cell }) => cell.owner === owner && view.cellVersions.has(cell.name));
  const keyed = await Promise.all(cells.map(async ({ cell }) => ({ key: cell.name, records: await host.cellRecords(cell.name) })));
  const items = new Map<string, { entity: Entity; cell: number | null }>();
  view.builder.entities(keyed).entities.forEach((list, at) => list.forEach(([handle, entity]) => items.set(handle, { entity, cell: cells[at].number })));
  for (const [handle, entity] of view.builder.editEntities(owner).entities) items.set(handle, { entity, cell: null });
  for (const [handle, { entity }] of items) if (entity instanceof Viewport) items.delete(handle);
  return items;
}

const apply = (m: Similarity, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** A pad's copper outline in the block, before the insert's placement: a rectangle turned by its rotation, or its custom polygon. */
function padOutline(pad: PcbPad): number[] {
  const [x, y] = [pad.location.x, pad.location.y];
  const [c, s] = [Math.cos(pad.rotation), Math.sin(pad.rotation)];
  const corner = (u: number, v: number): number[] => [x + u * c - v * s, y + u * s + v * c];
  if (pad.shape === PcbPadShape.Custom && pad.outline.length >= 6) {
    const points: number[] = [];
    for (let i = 0; i + 1 < pad.outline.length; i += 2) points.push(...corner(pad.outline[i], pad.outline[i + 1]));
    return points;
  }
  const [hx, hy] = [pad.sizeX / 2, pad.sizeY / 2];
  return [...corner(-hx, -hy), ...corner(hx, -hy), ...corner(hx, hy), ...corner(-hx, hy)];
}

/** A pad's kind, shape and expansions as the fab files take them (§5.7 F3); a length scaled with its insert. */
function padFacts(pad: PcbPad, scale: number) {
  return {
    kind: pad.kind,
    shape: pad.shape,
    cornerRatio: pad.cornerRatio,
    maskExpansion: pad.inheritMask ? 0 : pad.maskExpansion * scale,
    pasteExpansion: pad.inheritPaste ? 0 : pad.pasteExpansion * scale,
    pinInPaste: pad.pinInPaste,
  };
}

/** The board as its pads' copper needs it. */
interface PadBoard {
  readonly copperCount: number;
  readonly copperBottom: boolean;
  /** Whether its maker plates a component's hole. A footprint's own drawing is of no board: there a pad is as it says. */
  readonly plates: boolean;
}

/**
 * The copper a pad has (docs/mercator_pcb_quality_PRD.md Q-D14, Q-D21b): on every layer in a plated hole, on the soldering side alone in one that is
 * not plated, which is opposite the part's body, and on its own side for a surface pad. A hole is plated when its footprint says so and the board's
 * maker can do it. `layers` is a mask; none on a side that has no copper at all.
 */
function padCopper(pad: PcbPad, partBottom: boolean, board: PadBoard): { readonly layers: number; readonly plated: boolean } {
  if (pad.kind === PcbPadKind.Hole || pad.kind === PcbPadKind.Aperture) return { layers: 0, plated: false };
  const leaded = pad.kind === PcbPadKind.ThroughHole;
  if (leaded && pad.plated && board.plates) return { layers: board.copperCount >= 31 ? 0x7fffffff : (1 << board.copperCount) - 1, plated: true };
  const bottom = leaded ? !partBottom : pad.bottom !== partBottom;
  const copper = copperOnSide(board, bottom ? 1 : 0);
  return { layers: copper < 0 ? 0 : 1 << copper, plated: false };
}

/**
 * Reads a board as plain items, a footprint's pads with its part's nets; ids are dense from 1, one per item, and `handleOf` maps them
 * back. Null reads model space with every copper layer: a footprint's drawing has no board.
 */
export async function readBoard(host: StylesHost, document: CadDocument, board: PcbBoard | null): Promise<BoardModel> {
  const space = board === null ? document.modelSpace() : boardSpace(document, board);
  const layers = boardCopperLayers(document, board);
  const copperCount = Math.max(1, layers.length);
  const copperOf = new Map(layers.map((layer, copper) => [layer.handle, copper]));
  const roleOf = (entity: Entity): PcbLayerRole => entity.layer?.pcb?.role ?? PcbLayerRole.None;
  const bottomCopper = copperCount - 1;
  const copperBottom = copperCount === 1 && board?.copperBottom === true;
  const padBoard: PadBoard = { copperCount, copperBottom, plates: board?.rules.platesHoles ?? true };
  // Copper on an inner layer the board does not have (it came from a thicker one) is read on its bottom, as a layer of no place always was.
  const copperOn = (layer: Layer | null): number => (layer === null ? undefined : copperOf.get(layer.handle)) ?? bottomCopper;
  const copperIndex = (entity: Entity): number => copperOn(entity.layer);

  const model = {
    board: board ?? new PcbBoard(),
    owner: space === null ? '' : hex(space.handle),
    layers,
    copperCount,
    copperBottom,
    tracks: [] as BoardTrackItem[],
    vias: [] as BoardViaItem[],
    pads: [] as BoardPadItem[],
    zones: [] as BoardZoneItem[],
    keepOuts: [] as BoardKeepOutItem[],
    teardrops: [] as BoardTeardropItem[],
    areas: [] as BoardAreaItem[],
    outlines: [] as { id: number; handle: string; points: number[] }[],
    openEnds: [] as (readonly [number, number])[],
    silk: [] as { id: number; side: number; x0: number; y0: number; x1: number; y1: number; width: number }[],
    courtyards: [] as { id: number; part: number; designator: string; side: number; points: number[] }[],
    partAreas: [] as BoardPartArea[],
    footprints: [] as BoardFootprintItem[],
    handleOf: new Map<number, string>(),
    cellOf: new Map<string, number | null>(),
  };
  if (space === null) return model;
  let next = 1;
  const idOf = (handle: string): number => {
    const id = next++;
    model.handleOf.set(id, handle);
    return id;
  };
  const strokes = (entity: Entity, m: Similarity | null): number[][] => {
    const at = (x: number, y: number) => (m === null ? [x, y] : apply(m, x, y));
    if (entity instanceof Line) return [[...at(entity.startPoint.x, entity.startPoint.y), ...at(entity.endPoint.x, entity.endPoint.y)]];
    if (entity instanceof LwPolyline) {
      const points = entity.vertices.flatMap((vertex) => at(vertex.location.x, vertex.location.y));
      if (entity.isClosed && points.length >= 4) points.push(points[0], points[1]);
      const runs: number[][] = [];
      for (let i = 0; i + 3 < points.length; i += 2) runs.push(points.slice(i, i + 4));
      return runs;
    }
    return [];
  };
  let shapes: DrawnShapes | null = null;
  const drawn = (entity: Entity) => (shapes ??= new DrawnShapes(document)).read(entity);
  /** D35: what an entity draws on the copper layers, as strokes and areas; `place` puts a footprint's where its insert does, its sides swapped on the bottom. */
  const addCopper = (handle: string, entity: Entity, kind: TrackKind, net: number, width: number | null, place: { readonly m: Similarity; readonly bottom: boolean } | null = null): void => {
    const { strokes: lines, areas } = drawn(entity);
    const at = (points: number[]): number[] => (place === null ? points : points.flatMap((x, i) => (i % 2 === 0 ? apply(place.m, x, points[i + 1]) : [])));
    const on = (layer: Layer): number => {
      const turned = place?.bottom === true;
      // A board with one copper layer has nothing of what is drawn for its other side.
      if (copperCount === 1) return copperOnSide(padBoard, (layer.pcb?.copper === 0) === turned ? 1 : 0);
      return turned ? bottomCopper - copperOn(layer) : copperOn(layer);
    };
    const scale = place === null ? 1 : Math.hypot(place.m[0], place.m[1]);
    for (const { layer, weight, points } of lines) {
      if (layer.pcb?.role !== PcbLayerRole.Copper || on(layer) < 0) continue;
      model.tracks.push({ id: idOf(handle), handle, kind, layer: on(layer), net, width: (width ?? (weight > 0 ? weight : DRAWN_WIDTH)) * scale, points: at(points) });
    }
    for (const { layer, points } of areas) {
      if (layer.pcb?.role === PcbLayerRole.Copper && on(layer) >= 0) model.areas.push({ id: idOf(handle), handle, net, layer: on(layer), points: at(points) });
    }
  };
  /** What each part's courtyard is drawn with, on the side of its body; only for a board whose maker can't have a via there. */
  const yards = board === null || board.rules.viasUnderParts ? null : new Map<string, { readonly part: PcbPart; readonly paths: OutlinePath[] }>();
  /** D36: what is drawn on the outline layer, for the loops it makes. */
  const edges: (OutlinePath & { readonly handle: string })[] = [];

  for (const [handle, { entity, cell }] of await ownerEntities(host, model.owner)) {
    model.cellOf.set(handle, cell);
    const role = roleOf(entity);
    if (entity instanceof PcbVia) {
      const to = entity.toCopper < 0 ? bottomCopper : Math.min(entity.toCopper, bottomCopper);
      model.vias.push({ id: idOf(handle), handle, net: entity.pcb?.net ?? 0, x: entity.location.x, y: entity.location.y, diameter: entity.diameter, drill: entity.drill, from: entity.fromCopper, to, micro: entity.micro, tented: entity.tented });
      continue;
    }
    const keepOut = entity.pcb?.keepOut;
    if (keepOut !== null && keepOut !== undefined && (entity instanceof LwPolyline || entity instanceof Hatch)) {
      // §5.9 A8: a keep-out area, on whatever layer it is drawn; its mask says which copper it covers.
      const points = entity instanceof LwPolyline ? entity.vertices.flatMap((vertex) => [vertex.location.x, vertex.location.y]) : [...(hatchLoops(entity)[0] ?? [])];
      const all = copperCount >= 31 ? 0x7fffffff : (1 << copperCount) - 1;
      const layers = keepOut.copper < 0 ? all : keepOut.copper & all;
      if (points.length >= 6) model.keepOuts.push({ id: idOf(handle), handle, points, layers, noTracks: keepOut.noTracks, noVias: keepOut.noVias, noPours: keepOut.noPours, noParts: keepOut.noParts });
      continue;
    }
    if (entity instanceof Hatch && entity.pcb?.teardrop === true && role === PcbLayerRole.Copper) {
      const points = [...(hatchLoops(entity)[0] ?? [])];
      if (points.length >= 6) model.teardrops.push({ id: idOf(handle), handle, net: entity.pcb.net, layer: copperIndex(entity), points });
      continue;
    }
    if (entity instanceof Hatch && entity.pcb?.zone !== null && entity.pcb?.zone !== undefined && role === PcbLayerRole.Copper) {
      const loop = hatchLoops(entity)[0] ?? [];
      const outline: [number, number][] = [];
      for (let i = 0; i + 1 < loop.length; i += 2) outline.push([loop[i], loop[i + 1]]);
      if (outline.length >= 3) model.zones.push({ id: idOf(handle), handle, net: entity.pcb.net, layer: copperIndex(entity), outline, zone: entity.pcb.zone });
      continue;
    }
    if (entity instanceof LwPolyline && role === PcbLayerRole.Copper) {
      const own = entity.constantWidth > 0 ? entity.constantWidth : (entity.vertices[0]?.startWidth ?? 0);
      const width = own > 0 ? own : DRAWN_WIDTH;
      const net = entity.pcb?.net ?? 0;
      if (entity.isClosed || entity.vertices.some((vertex) => vertex.bulge !== 0)) {
        addCopper(handle, entity, 'line', net, width);
        continue;
      }
      const points = entity.vertices.flatMap((vertex) => [vertex.location.x, vertex.location.y]);
      if (points.length >= 4) model.tracks.push({ id: idOf(handle), handle, kind: 'track', layer: copperIndex(entity), net, width, points });
      continue;
    }
    if (role === PcbLayerRole.Outline && isCurve(entity)) {
      for (const { points } of drawn(entity).strokes) edges.push({ handle, points, closed: false });
      continue;
    }
    if (role === PcbLayerRole.Copper && !(entity instanceof PcbPad) && !(entity instanceof Insert)) {
      addCopper(handle, entity, entity instanceof Line || entity instanceof Arc ? 'line' : 'drawing', entity.pcb?.net ?? 0, null);
      continue;
    }
    if (role === PcbLayerRole.SilkTop || role === PcbLayerRole.SilkBottom) {
      const width = entity instanceof LwPolyline && entity.constantWidth > 0 ? entity.constantWidth : 0.15;
      for (const [x0, y0, x1, y1] of strokes(entity, null)) model.silk.push({ id: idOf(handle), side: role === PcbLayerRole.SilkTop ? 0 : 1, x0, y0, x1, y1, width });
      continue;
    }
    if (entity instanceof PcbPad) {
      // A pad of the board's own (HOLE's mounting hole, B8): no part, and the net of its shape.
      const round = entity.shape === PcbPadShape.Round;
      model.pads.push({
        id: idOf(handle),
        handle,
        part: 0,
        designator: '',
        number: entity.number,
        net: entity.pcb?.net ?? 0,
        x: entity.location.x,
        y: entity.location.y,
        w: entity.sizeX,
        h: entity.sizeY,
        rotation: (entity.rotation * 180) / Math.PI,
        round,
        oval: entity.shape === PcbPadShape.Oblong,
        polygon: round ? [] : padOutline(entity),
        ...padCopper(entity, false, padBoard),
        drill: entity.drill,
        connection: PcbZoneConnection.Inherit,
        ...padFacts(entity, 1),
      });
      continue;
    }
    if (!(entity instanceof Insert) || entity.block === null) continue;
    if (entity.pcb?.part === null || entity.pcb?.part === undefined) {
      // A symbol that is no part: a logo, a fiducial, a title block.
      addCopper(handle, entity, 'drawing', 0, null);
      continue;
    }

    // A footprint: its pads, silkscreen and courtyard where the insert puts them; a part on the bottom has its sides swapped (D9).
    const part = entity.pcb.part;
    const m = insertSimilarity(entity, entity.block.begin?.basePoint ?? new XYZ(0, 0, 0));
    const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
    const turn = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
    const scale = Math.hypot(m[0], m[1]);
    const netOf = new Map(part.padNets.map((padNet) => [padNet.pad, padNet.net]));
    model.footprints.push({ handle, part, block: entity.block.name, x: entity.insertPoint.x, y: entity.insertPoint.y, rotation: ((((entity.rotation * 180) / Math.PI) % 360) + 360) % 360, placed: m });
    yards?.set(handle, { part, paths: [] });
    for (const inner of entity.block.entities) {
      if (inner instanceof PcbPad) {
        const [x, y] = apply(m, inner.location.x, inner.location.y);
        const round = inner.shape === PcbPadShape.Round || (inner.shape === PcbPadShape.Oblong && inner.sizeX === inner.sizeY);
        const polygon = round ? [] : (() => {
          const local = padOutline(inner);
          const placed: number[] = [];
          for (let i = 0; i + 1 < local.length; i += 2) placed.push(...apply(m, local[i], local[i + 1]));
          return placed;
        })();
        const rotation = turn + ((mirrored ? -1 : 1) * inner.rotation * 180) / Math.PI;
        model.pads.push({
          id: idOf(handle),
          handle,
          part: part.id,
          designator: part.designator,
          number: inner.number,
          net: netOf.get(inner.number) ?? 0,
          x,
          y,
          w: inner.sizeX * scale,
          h: inner.sizeY * scale,
          rotation,
          round,
          oval: inner.shape === PcbPadShape.Oblong,
          polygon,
          ...padCopper(inner, part.bottom, padBoard),
          drill: inner.drill * scale,
          connection: PcbZoneConnection.Inherit,
          ...padFacts(inner, scale),
        });
        continue;
      }
      const innerRole = roleOf(inner);
      if (innerRole === PcbLayerRole.Copper) {
        // Copper the footprint draws beside its pads: an antenna, a net tie.
        addCopper(handle, inner, 'drawing', 0, null, { m, bottom: part.bottom });
        continue;
      }
      // The courtyard on the body's side, in whatever it is drawn: a library draws one as loose lines too, or as a circle.
      if (yards !== null && innerRole === PcbLayerRole.CourtyardTop && isCurve(inner)) {
        for (const { points } of drawn(inner).strokes) yards.get(handle)!.paths.push({ points: points.flatMap((x, i) => (i % 2 === 0 ? apply(m, x, points[i + 1]) : [])), closed: false });
      }
      // The side it is on: the block's top layer is the board's top unless the part is on the bottom.
      const sideOf = (top: PcbLayerRole): number => ((innerRole === top) !== part.bottom ? 0 : 1);
      if (innerRole === PcbLayerRole.SilkTop || innerRole === PcbLayerRole.SilkBottom) {
        const width = inner instanceof LwPolyline && inner.constantWidth > 0 ? inner.constantWidth : 0.15;
        for (const [x0, y0, x1, y1] of strokes(inner, m)) model.silk.push({ id: idOf(handle), side: sideOf(PcbLayerRole.SilkTop), x0, y0, x1, y1, width: width * scale });
      } else if ((innerRole === PcbLayerRole.CourtyardTop || innerRole === PcbLayerRole.CourtyardBottom) && inner instanceof LwPolyline && inner.vertices.length >= 3) {
        const points = inner.vertices.flatMap((vertex) => apply(m, vertex.location.x, vertex.location.y));
        model.courtyards.push({ id: idOf(handle), part: part.id, designator: part.designator, side: sideOf(PcbLayerRole.CourtyardTop), points });
      }
    }
  }
  const { loops, openEnds } = outlineLoops(edges);
  for (const { points, paths } of loops) {
    const { handle } = edges[paths[0]];
    model.outlines.push({ id: idOf(handle), handle, points });
  }
  model.openEnds = openEnds;
  for (const [handle, { part, paths }] of yards ?? []) {
    const [yard] = outlineLoops(paths).loops.map(({ points }) => points).sort((a, b) => boxSize(b) - boxSize(a));
    const points = yard ?? padsBox(model.pads.filter((pad) => pad.handle === handle));
    if (points !== null) model.partAreas.push({ id: idOf(handle), part: part.id, designator: part.designator, side: part.bottom ? 1 : 0, points });
  }
  const nets = netsByTouch(copperPieces(model));
  if (nets.size === 0) return model;
  const netted = <T extends { readonly id: number; readonly net: number }>(item: T): T => (nets.has(item.id) ? { ...item, net: nets.get(item.id)! } : item);
  return { ...model, tracks: model.tracks.map(netted), areas: model.areas.map(netted), vias: model.vias.map(netted) };
}

/** The area of the box round x, y pairs. */
function boxSize(points: readonly number[]): number {
  const [xs, ys] = [points.filter((_, at) => at % 2 === 0), points.filter((_, at) => at % 2 === 1)];
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/** The box round some pads: what a part without a courtyard covers. Null for none. */
function padsBox(pads: readonly BoardPadItem[]): number[] | null {
  if (pads.length === 0) return null;
  const corners = pads.flatMap((pad) => (pad.polygon.length >= 6 ? pad.polygon : [pad.x - pad.w / 2, pad.y - pad.h / 2, pad.x + pad.w / 2, pad.y + pad.h / 2]));
  const [xs, ys] = [corners.filter((_, at) => at % 2 === 0), corners.filter((_, at) => at % 2 === 1)];
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}

/**
 * Where no via can be on a board whose maker can't have one under a part (docs/mercator_pcb_capabilities_PRD.md C-D20, C-D21): what each part covers,
 * with the outer copper layer of its side as a mask. Never among the board's keep-outs, which the pours and the KiCad file read too.
 */
export const viaBarredAreas = ({ partAreas, copperCount }: Pick<BoardModel, 'partAreas' | 'copperCount'>): { readonly points: number[]; readonly layers: number }[] =>
  partAreas.map(({ side, points }) => ({ points: [...points], layers: side === 0 ? 1 : 1 << (copperCount - 1) }));

/** The width of copper drawn without one, in mm. */
const DRAWN_WIDTH = 0.25;

/** A shape that can be a part of the board's edge; a text or a dimension on its layer is none. */
export const isCurve = (entity: Entity): boolean =>
  entity instanceof Line || entity instanceof LwPolyline || entity instanceof Polyline || entity instanceof Arc || entity instanceof Circle || entity instanceof Ellipse || entity instanceof Spline;

/** The board's copper as the pieces that give their net to what touches them (D35). A pad without a net gives none, and takes none: the schematic says what it is on. */
function copperPieces(model: Pick<BoardModel, 'tracks' | 'areas' | 'vias' | 'pads'>): CopperPiece[] {
  return [
    ...model.tracks.map(({ id, net, layer, points, width }) => ({ id, net, layers: 1 << layer, points, width })),
    ...model.areas.map(({ id, net, layer, points }) => ({ id, net, layers: 1 << layer, points, width: null })),
    ...model.vias.map(({ id, net, x, y, diameter, from, to }) => {
      let layers = 0;
      for (let copper = from; copper <= to; copper++) layers |= 1 << copper;
      return { id, net, layers, points: [x, y], width: diameter };
    }),
    ...model.pads
      .filter((pad) => pad.net !== 0 && pad.layers !== 0)
      .map(({ id, net, layers, x, y, w, h, polygon }) => (polygon.length >= 6 ? { id, net, layers, points: polygon, width: null } : { id, net, layers, points: [x, y], width: Math.max(w, h) })),
  ];
}
