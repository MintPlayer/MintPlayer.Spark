import type { CadObject } from './generated/cadobject';
import type { CadDocument } from './generated/document';
import type { Entity } from './generated/entities/entity';
import { Circle, Line } from './generated/entities/line';
import { LwPolyline, LwPolylineVertex } from './generated/entities/lwpolyline';
import { XY, XYZ } from './generated/math/points';
import { XRecord } from './generated/objects/xrecord';
import {
  PcbBoard,
  PcbBody3D,
  PcbComponent,
  PcbConnection,
  PcbContact,
  PcbDesign,
  PcbDiffPair,
  PcbExclusion,
  PcbFootprintChoice,
  PcbGate,
  PcbImplementation,
  PcbKeepOut,
  PcbLayer,
  PcbLayerRole,
  PcbLengthGroup,
  PcbModelPin,
  PcbModelText,
  PcbNet,
  PcbNetClass,
  PcbPadNet,
  PcbParameter,
  PcbLinkedShape,
  PcbOutlineLink,
  PcbPart,
  PcbPartBoard,
  PcbPlug,
  PcbPartFootprint,
  PcbPartInfo,
  PcbPinPads,
  PcbPinSwap,
  PcbRotationOffset,
  PcbRules,
  PcbShape,
  PcbSheetBoard,
  PcbSimulation,
  PcbPanel,
  PcbPanelBoard,
  PcbStack,
  PcbStackBoard,
  PcbStackLayer,
  PcbStackup,
  PcbSwapGroup,
  PcbVariant,
  PcbVariantPart,
  PcbZone,
} from './generated/pcb/pcb';
import {
  PcbJunction,
  PcbLabel,
  PcbNoConnect,
  PcbPad,
  PcbPadKind,
  PcbPadLayerShape,
  PcbPadShape,
  PcbPin,
  PcbSheetPort,
  PcbSheetSymbol,
  PcbBoardSignal,
  PcbBoardSymbol,
  PcbInstrument,
  PcbVia,
} from './generated/pcb/pcbentities';
import { designWithBoards } from './pcb-records';
import { markTextEntity, pinMark, schematicMark, type SchematicMark } from './pcb-schematic-marks';
import { attachRecord as attach, detachRecord as detach, jsonOf, recordIn, textRecord } from './xrecord-json';

// The PCB data in a DXF or DWG (docs/mercator_pcb_PRD.md D3, spike S1), on the animation's pattern (animation-xrecord.ts): the model
// keeps it as members (Entity.pcb, Layer.pcb, CadHeader.pcb), and the generated writers write only members with a DXF code. So on
// export each member becomes an XRecord named MERCATOR_PCB in the object's extension dictionary (the design: MERCATOR_PCB_DESIGN in
// the root dictionary), and on import `restorePcb` puts them back and takes the records out again.
//
// The PCB entities (PcbPad, PcbVia, PcbPin, and the schematic's PcbJunction, PcbNoConnect and PcbLabel) have no DXF or DWG form (their
// objectType is UNLISTED, which the DXF writer cannot name and the DWG writer writes as a class). On export each is LOWERED to plain
// geometry a DWG viewer shows (a pad: its outline as a closed polyline, and a circle for its drill; a via: two circles; a pin: a line;
// a schematic entity: its mark, pcb-schematic-marks.ts), the first shape taking the entity's handle,
// layer and colour, and carrying an XRecord (MERCATOR_PCB_ENTITY) with the entity's own members. On import the entity is RAISED again
// and the placeholder geometry dropped. A drawing without a design (every survey drawing) is written as before: nothing is added.

/** The key of an entity's or a layer's PCB XRecord in its extension dictionary. */
export const PCB_RECORD = 'MERCATOR_PCB';
/** The key of a lowered PCB entity's XRecord in its extension dictionary. */
export const PCB_ENTITY_RECORD = 'MERCATOR_PCB_ENTITY';
/** The key of the design's XRecord in the root dictionary. */
export const PCB_DESIGN_RECORD = 'MERCATOR_PCB_DESIGN';

const VERSION = 1;

// ---- The members as JSON ----

type Ctor = new () => object;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

// The class of each member that holds one class instance, or a list of them (a member with a plain value needs no entry). A class with
// a member that is itself a class instance is stored by its members, and rebuilt by its class from here.
const children = new Map<Ctor, Record<string, Ctor>>([
  [PcbShape, { zone: PcbZone, part: PcbPart, keepOut: PcbKeepOut }],
  [PcbPart, { parameters: PcbParameter, padNets: PcbPadNet, pinSwaps: PcbPinSwap, simulation: PcbSimulation }],
  [PcbSimulation, { settings: PcbParameter, pins: PcbModelPin }],
  [
    PcbDesign,
    {
      nets: PcbNet,
      netClasses: PcbNetClass,
      components: PcbComponent,
      implementations: PcbImplementation,
      boards: PcbBoard,
      part: PcbPartInfo,
      exclusions: PcbExclusion,
      rotationOffsets: PcbRotationOffset,
      diffPairs: PcbDiffPair,
      lengthGroups: PcbLengthGroup,
      variants: PcbVariant,
      models: PcbModelText,
    },
  ],
  [PcbBoard, { rules: PcbRules, stackup: PcbStackup, links: PcbOutlineLink, exclusions: PcbExclusion }],
  [PcbImplementation, { parts: PcbPartBoard, sheets: PcbSheetBoard, footprints: PcbPartFootprint, connections: PcbConnection, stacks: PcbStack, panel: PcbPanel }],
  [PcbPanel, { boards: PcbPanelBoard }],
  [PcbConnection, { contacts: PcbContact, plugs: PcbPlug }],
  [PcbStack, { boards: PcbStackBoard }],
  [PcbOutlineLink, { shapes: PcbLinkedShape }],
  [PcbComponent, { gates: PcbGate, footprints: PcbFootprintChoice, parameters: PcbParameter, swapGroups: PcbSwapGroup, simulation: PcbSimulation }],
  [PcbFootprintChoice, { pinPads: PcbPinPads, body: PcbBody3D }],
  [PcbPartInfo, { body: PcbBody3D }],
  [PcbPad, { layerShapes: PcbPadLayerShape }],
  [PcbStackup, { layers: PcbStackLayer }],
  [PcbVariant, { parts: PcbVariantPart }],
  [PcbVariantPart, { parameters: PcbParameter }],
  [PcbSheetSymbol, { ports: PcbSheetPort }],
  [PcbBoardSymbol, { signals: PcbBoardSignal }],
  [PcbInstrument, { settings: PcbParameter }],
]);

function encode(value: unknown): Json {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(encode);
  if (typeof value === 'object') {
    const out: { [key: string]: Json } = {};
    for (const [member, inner] of Object.entries(value)) out[member] = encode(inner);
    return out;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return value;
  return null;
}

/** Fills `target`'s members from `json`; a member the JSON lacks keeps the constructor's value, one the class lacks is ignored. */
function fill(target: object, json: Json, only?: ReadonlySet<string>): void {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return;
  const kinds = children.get(target.constructor as Ctor) ?? {};
  const members = target as Record<string, unknown>;
  for (const [member, value] of Object.entries(json)) {
    if (!(member in target) || (only !== undefined && !only.has(member))) continue;
    members[member] = revive(members[member], value, kinds[member]);
  }
}

function revive(current: unknown, value: Json, kind: Ctor | undefined): unknown {
  if (value === null) return null;
  if (current instanceof XYZ) {
    const point = value as { [key: string]: Json };
    return new XYZ(point['x'] as number, point['y'] as number, point['z'] as number);
  }
  if (kind !== undefined) {
    if (Array.isArray(value)) return value.map((item) => revive(null, item, kind));
    const made = new kind();
    fill(made, value);
    return made;
  }
  return value;
}

const recordOf = (owner: CadObject, key: string) => recordIn(owner.xDictionary, key);

// ---- Lowering ----

// What every entity has (CadObject and Entity): the members a placeholder takes from the PCB entity and the PCB entity takes back.
const BASE = [
  'handle', 'owner', 'xDictionary', 'reactors', 'extendedData', 'color', 'isInvisible', 'layer', 'lineType', 'lineTypeScale', 'lineWeight',
  'transparency', 'material', 'plotStyleType', 'plotStyle', 'animation', 'pcb',
] as const;

// The members only the PCB entity has.
const own = (made: Entity): string[] => Object.keys(made).filter((member) => !(BASE as readonly string[]).includes(member));

const KINDS: { name: string; make: () => Entity; test: (entity: Entity) => boolean }[] = [
  { name: 'pad', make: () => new PcbPad(), test: (entity) => entity instanceof PcbPad },
  { name: 'via', make: () => new PcbVia(), test: (entity) => entity instanceof PcbVia },
  { name: 'pin', make: () => new PcbPin(), test: (entity) => entity instanceof PcbPin },
  { name: 'junction', make: () => new PcbJunction(), test: (entity) => entity instanceof PcbJunction },
  { name: 'noConnect', make: () => new PcbNoConnect(), test: (entity) => entity instanceof PcbNoConnect },
  { name: 'label', make: () => new PcbLabel(), test: (entity) => entity instanceof PcbLabel },
  { name: 'sheetSymbol', make: () => new PcbSheetSymbol(), test: (entity) => entity instanceof PcbSheetSymbol },
  { name: 'boardSymbol', make: () => new PcbBoardSymbol(), test: (entity) => entity instanceof PcbBoardSymbol },
  { name: 'instrument', make: () => new PcbInstrument(), test: (entity) => entity instanceof PcbInstrument },
];

const takeBase = (to: Entity, from: Entity): void => {
  const target = to as unknown as Record<string, unknown>;
  const source = from as unknown as Record<string, unknown>;
  for (const member of BASE) target[member] = source[member];
};

const closed = (points: readonly [number, number, number][], z: number): LwPolyline => {
  const polygon = new LwPolyline();
  polygon.isClosed = true;
  polygon.elevation = z;
  polygon.vertices = points.map(([x, y, bulge]) => {
    const vertex = new LwPolylineVertex(new XY(x, y));
    vertex.bulge = bulge;
    return vertex;
  });
  return polygon;
};

/** A circle as a closed polyline of two half arcs. */
const ring = (x: number, y: number, radius: number, z: number): LwPolyline => closed([[x - radius, y, 1], [x + radius, y, 1]], z);

const BULGE_QUARTER = Math.tan(Math.PI / 8);

/** The outline of a pad as the polygon a viewer draws: (x, y, bulge) about the pad's location, turned by its rotation. */
function padOutline(pad: PcbPad): [number, number, number][] {
  const { sizeX: w, sizeY: h } = pad;
  let points: [number, number, number][];
  if (pad.kind === PcbPadKind.Hole) {
    points = [[-pad.drill / 2, 0, 1], [pad.drill / 2, 0, 1]];
  } else if (pad.shape === PcbPadShape.Round && w === h) {
    points = [[-w / 2, 0, 1], [w / 2, 0, 1]];
  } else if (pad.shape === PcbPadShape.Round || pad.shape === PcbPadShape.Oblong) {
    // A stadium: the short side is the diameter of its two ends.
    if (w >= h) points = [[-(w - h) / 2, -h / 2, 0], [(w - h) / 2, -h / 2, 1], [(w - h) / 2, h / 2, 0], [-(w - h) / 2, h / 2, 1]];
    else points = [[w / 2, -(h - w) / 2, 0], [w / 2, (h - w) / 2, 1], [-w / 2, (h - w) / 2, 0], [-w / 2, -(h - w) / 2, 1]];
  } else if (pad.shape === PcbPadShape.RoundRect) {
    const r = Math.min(w, h) * Math.min(Math.max(pad.cornerRatio, 0), 0.5);
    const x = w / 2;
    const y = h / 2;
    points = [[-x + r, -y, 0], [x - r, -y, BULGE_QUARTER], [x, -y + r, 0], [x, y - r, BULGE_QUARTER], [x - r, y, 0], [-x + r, y, BULGE_QUARTER], [-x, y - r, 0], [-x, -y + r, BULGE_QUARTER]];
  } else if (pad.shape === PcbPadShape.Octagon) {
    const c = Math.min(w, h) / (2 + Math.SQRT2);
    const x = w / 2;
    const y = h / 2;
    points = [[-x + c, -y, 0], [x - c, -y, 0], [x, -y + c, 0], [x, y - c, 0], [x - c, y, 0], [-x + c, y, 0], [-x, y - c, 0], [-x, -y + c, 0]];
  } else if (pad.shape === PcbPadShape.Custom && pad.outline.length >= 6) {
    points = [];
    for (let i = 0; i + 1 < pad.outline.length; i += 2) points.push([pad.outline[i], pad.outline[i + 1], 0]);
  } else {
    points = [[-w / 2, -h / 2, 0], [w / 2, -h / 2, 0], [w / 2, h / 2, 0], [-w / 2, h / 2, 0]];
  }
  const cos = Math.cos(pad.rotation);
  const sin = Math.sin(pad.rotation);
  return points.map(([x, y, bulge]) => [pad.location.x + x * cos - y * sin, pad.location.y + x * sin + y * cos, bulge]);
}

/** The placeholder geometry of a PCB entity: the carrier (which takes its place and its handle) and what goes beside it. */
function lowerGeometry(entity: Entity): { carrier: Entity; extras: Entity[] } {
  if (entity instanceof PcbPad) {
    const carrier = closed(padOutline(entity), entity.location.z);
    const extras: Entity[] = [];
    if (entity.kind !== PcbPadKind.Hole && entity.drill > 0) {
      const hole = new Circle();
      hole.center = entity.location;
      hole.radius = entity.drill / 2;
      extras.push(hole);
    }
    return { carrier, extras };
  }
  if (entity instanceof PcbVia) {
    const carrier = new Circle();
    carrier.center = entity.location;
    carrier.radius = entity.diameter / 2;
    const hole = new Circle();
    hole.center = entity.location;
    hole.radius = entity.drill / 2;
    return { carrier, extras: [hole] };
  }
  const mark = schematicMark(entity);
  if (mark !== null) return markGeometry(mark);
  const pin = entity as PcbPin;
  const carrier = new Line();
  carrier.startPoint = pin.location;
  const { lines: [[, , endX, endY]], texts } = pinMark(pin);
  carrier.endPoint = new XYZ(endX, endY, pin.location.z);
  return { carrier, extras: texts.map(markTextEntity) };
}

/**
 * A schematic mark as plain geometry (§5.5 C1): a junction's dot is a ring polyline as wide as its radius (a viewer fills it), the
 * strokes are lines, a no-connect's cross one polyline through its centre, and a label's text a TEXT. The text carries the record
 * when there is one, else the first shape.
 */
function markGeometry(mark: SchematicMark): { carrier: Entity; extras: Entity[] } {
  const shapes: Entity[] = [];
  for (const dot of mark.dots) {
    const disc = ring(dot.x, dot.y, dot.radius / 2, 0);
    disc.constantWidth = dot.radius;
    shapes.push(disc);
  }
  if (mark.texts.length === 0 && mark.lines.length === 2 && mark.dots.length === 0 && mark.circles.length === 0) {
    // A no-connect's cross: one stroke from corner to corner, back to the centre, then the other diagonal.
    const [[ax, ay, bx, by], [cx, cy, dx, dy]] = mark.lines;
    const cross = new LwPolyline();
    cross.vertices = [[ax, ay], [bx, by], [(ax + bx) / 2, (ay + by) / 2], [cx, cy], [dx, dy]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    shapes.push(cross);
  } else {
    for (const [x0, y0, x1, y1] of mark.lines) {
      const stroke = new Line();
      stroke.startPoint = new XYZ(x0, y0, 0);
      stroke.endPoint = new XYZ(x1, y1, 0);
      shapes.push(stroke);
    }
  }
  for (const round of mark.circles) {
    const circle = new Circle();
    circle.center = new XYZ(round.x, round.y, 0);
    circle.radius = round.radius;
    shapes.push(circle);
  }
  shapes.unshift(...mark.texts.map(markTextEntity));
  const [carrier, ...extras] = shapes;
  return { carrier, extras };
}

/**
 * For a writer: lowers the PCB entities of `entities` in place (see the header) and gives the entities that have a PCB member its
 * XRecord. `allocate` gives each new object (placeholder, dictionary, record) its handle. The export calls it for each cell it loads.
 */
export function attachEntityPcb(entities: Entity[], allocate: () => number): void {
  for (let at = 0; at < entities.length; at++) {
    const entity = entities[at];
    const kind = KINDS.find((candidate) => candidate.test(entity));
    if (kind !== undefined) {
      const { carrier, extras } = lowerGeometry(entity);
      takeBase(carrier, entity);
      for (const extra of extras) {
        takeBase(extra, entity);
        extra.handle = allocate();
        extra.xDictionary = null;
        extra.extendedData = null;
        extra.reactors = null;
        extra.animation = null;
        extra.pcb = null;
      }
      const members: { [key: string]: Json } = {};
      for (const member of own(kind.make())) members[member] = encode((entity as unknown as Record<string, unknown>)[member]);
      attach(carrier, PCB_ENTITY_RECORD, textRecord({ v: VERSION, k: kind.name, m: members, x: extras.map((extra) => extra.handle) }), allocate);
      entities.splice(at, 1, carrier, ...extras);
      at += extras.length;
      if (carrier.pcb !== null) attach(carrier, PCB_RECORD, textRecord({ v: VERSION, s: encode(carrier.pcb) }), allocate);
      continue;
    }
    if (entity.pcb !== null) attach(entity, PCB_RECORD, textRecord({ v: VERSION, s: encode(entity.pcb) }), allocate);
  }
}

/** For a writer: the XRecords of the layers' PCB members and of the design (in the root dictionary). */
export function attachDocumentPcb(document: CadDocument, allocate: () => number): void {
  for (const layer of document.layers.entries()) {
    if (layer.pcb === null) continue;
    attach(layer, PCB_RECORD, textRecord({ v: VERSION, s: encode(layer.pcb) }), allocate);
  }
  const root = document.rootDictionary;
  const design = document.header.pcb;
  if (root !== null && design !== null) {
    root.remove(PCB_DESIGN_RECORD);
    const record = textRecord({ v: VERSION, s: encode(design) });
    record.handle = allocate();
    root.add(PCB_DESIGN_RECORD, record);
  }
}

/** Whether the document has a PCB design to write. Without one nothing PCB is written (a survey drawing's file is the writer's own). */
export const hasPcb = (document: CadDocument): boolean => document.header.pcb !== null;

// ---- Raising ----

function memberOf<T extends object>(owner: CadObject, key: string, make: new () => T): T | null {
  const found = recordOf(owner, key);
  if (found === null) return null;
  const json = jsonOf(found) as { v?: unknown; s?: Json } | undefined;
  if (json?.v !== VERSION || json.s === undefined || json.s === null) return null;
  const made = new make();
  fill(made, json.s);
  detach(owner, key);
  return made;
}

/**
 * Puts the PCB data a DXF or DWG carried back in the model: the members, and the PCB entities in place of their placeholder geometry.
 * Call it on a document `readDxf` or `readDwg` returned, before `toRecords`. A record that is not Mercator's (a wrong version or
 * shape) is left where it is, and the drawing keeps what it was read with.
 */
export function restorePcb(document: CadDocument): void {
  restoreHeadPcb(document);
  for (const block of document.blockRecords.entries()) {
    const dropped = new Set<number>();
    for (let at = 0; at < block.entities.length; at++) block.entities[at] = raiseEntityPcb(block.entities[at], dropped);
    if (dropped.size > 0) block.entities = block.entities.filter((entity) => !dropped.has(entity.handle));
  }
}

/**
 * The head's part of `restorePcb`: the design (in the root dictionary) and the layers' members. An import that streams the drawing
 * (docs/mercator_PRD.md D33) calls it once the head is built, and `raiseEntityPcb` for each entity as it comes (`StreamedRestore`).
 */
export function restoreHeadPcb(document: CadDocument): void {
  // The layers first: a file of before the design had boards gets one, with the copper layers they say (multi-board PRD D2).
  for (const layer of document.layers.entries()) {
    const pcb = memberOf(layer, PCB_RECORD, PcbLayer);
    if (pcb !== null) layer.pcb = pcb;
  }
  const root = document.rootDictionary;
  const designRecord = root === null ? null : root.get(PCB_DESIGN_RECORD);
  if (root !== null && designRecord instanceof XRecord) {
    const json = jsonOf(designRecord) as { v?: unknown; s?: Json } | undefined;
    if (json?.v === VERSION && json.s !== undefined) {
      if (json.s !== null && typeof json.s === 'object' && !Array.isArray(json.s)) {
        const copper = document.layers.entries().filter((layer) => layer.pcb?.role === PcbLayerRole.Copper).length;
        designWithBoards(json.s, copper, () => ({}));
      }
      const design = new PcbDesign();
      fill(design, json.s);
      document.header.pcb = design;
      root.remove(PCB_DESIGN_RECORD);
    }
  }
}

/**
 * One entity's part of `restorePcb`: its PCB member, and a PCB entity in place of the placeholder geometry it was written as. Gives
 * the entity to keep (the PCB entity takes the placeholder's handle, owner and place), and adds the handles of the placeholder's extra
 * geometry to `dropped`, which the caller leaves out.
 */
export function raiseEntityPcb(carrier: Entity, dropped: Set<number>): Entity {
  const pcb = memberOf(carrier, PCB_RECORD, PcbShape);
  if (pcb !== null) carrier.pcb = pcb;
  const record = recordOf(carrier, PCB_ENTITY_RECORD);
  if (record === null) return carrier;
  const json = jsonOf(record) as { v?: unknown; k?: unknown; m?: Json; x?: unknown } | undefined;
  const kind = KINDS.find((candidate) => candidate.name === json?.k);
  if (json?.v !== VERSION || kind === undefined || json.m === undefined || !Array.isArray(json.x)) return carrier;
  const raised = kind.make();
  takeBase(raised, carrier);
  fill(raised, json.m);
  detach(raised, PCB_ENTITY_RECORD);
  for (const handle of json.x) dropped.add(handle as number);
  return raised;
}
