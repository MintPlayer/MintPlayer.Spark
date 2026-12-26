import {
  addFirstBoard,
  Arc,
  Circle,
  Color,
  drawingScaleCommand,
  fromRecords,
  Layer,
  LineWeightType,
  Line,
  LwPolyline,
  LwPolylineVertex,
  layerOfRole,
  PcbBody3D,
  PcbDesign,
  PcbLayer,
  PcbLayerRole,
  PCB_WIRE_LAYER,
  PcbPad,
  PcbPadLayerShape,
  PcbPartInfo,
  PcbPin,
  pinAngle,
  TextEntity,
  TextStyle,
  toRecords,
  UnitsType,
  XY,
  XYZ,
  type CadDocument,
  type Entity,
} from '@mintplayer/mercator-cad';
import { boardLayerColor } from './board-document';
import { PackBody, PackFootprint, PackPad, PackPadLayerShape, PackPin, PackShape, PackShapeKind, PackSymbol } from './generated/pack';

// A library part as a drawing (docs/mercator_pcb_PRD.md §5.4 L6, S12): the browser turns a pack's symbol or footprint into the entities of
// a symbol or footprint drawing, on a minimal template, and back. The pack enums equal the CAD ones by value (pack-enums.test.ts), so
// they are copied across as they are.

/** What a part drawing is: `PcbDesign.kind`, as the server's drawing kind says it (PcbSymbol, PcbFootprint). */
export type PartKind = 'Symbol' | 'Footprint';

/** A layer a part's template has: its name, role and, for copper, its place in the stack. */
export interface PartLayer {
  readonly name: string;
  readonly role: PcbLayerRole;
  readonly copper: number;
}

/**
 * The line weight a part layer gets (#891, D17): silkscreen and fabrication 0.12 mm (the nearest standard weight is 0.13), the
 * courtyard 0.05 mm. Other layers keep the default.
 */
export function partLayerLineWeight(role: PcbLayerRole): LineWeightType | null {
  switch (role) {
    case PcbLayerRole.SilkTop:
    case PcbLayerRole.SilkBottom:
    case PcbLayerRole.FabTop:
    case PcbLayerRole.FabBottom:
      return LineWeightType.W13;
    case PcbLayerRole.CourtyardTop:
    case PcbLayerRole.CourtyardBottom:
      return LineWeightType.W5;
    default:
      return null;
  }
}

const SYMBOL_LAYERS: readonly PartLayer[] = [{ name: 'Schematic', role: PcbLayerRole.Schematic, copper: -1 }];

/** A footprint's layers (D9): copper top and bottom, silk, fab, courtyard, mask and paste, each side. */
const FOOTPRINT_LAYERS: readonly PartLayer[] = [
  { name: 'F.Cu', role: PcbLayerRole.Copper, copper: 0 },
  { name: 'B.Cu', role: PcbLayerRole.Copper, copper: 1 },
  { name: 'F.SilkS', role: PcbLayerRole.SilkTop, copper: -1 },
  { name: 'B.SilkS', role: PcbLayerRole.SilkBottom, copper: -1 },
  { name: 'F.Fab', role: PcbLayerRole.FabTop, copper: -1 },
  { name: 'B.Fab', role: PcbLayerRole.FabBottom, copper: -1 },
  { name: 'F.CrtYd', role: PcbLayerRole.CourtyardTop, copper: -1 },
  { name: 'B.CrtYd', role: PcbLayerRole.CourtyardBottom, copper: -1 },
  { name: 'F.Mask', role: PcbLayerRole.MaskTop, copper: -1 },
  { name: 'B.Mask', role: PcbLayerRole.MaskBottom, copper: -1 },
  { name: 'F.Paste', role: PcbLayerRole.PasteTop, copper: -1 },
  { name: 'B.Paste', role: PcbLayerRole.PasteBottom, copper: -1 },
];

/**
 * What a footprint may draw beside its own layers (#944): the board's edge, a keep-out, a guide for the reader. A footprint's drawing gets such a layer
 * when it has a shape for it.
 */
const EXTRA_LAYERS: readonly PartLayer[] = [
  { name: 'Edge.Cuts', role: PcbLayerRole.Outline, copper: -1 },
  { name: 'KeepOut', role: PcbLayerRole.KeepOut, copper: -1 },
  { name: 'User.1', role: PcbLayerRole.User, copper: -1 },
];

/** The layers a kind's template has. */
export const partLayers = (kind: PartKind): readonly PartLayer[] => (kind === 'Symbol' ? SYMBOL_LAYERS : FOOTPRINT_LAYERS);

/**
 * A PCB design's layers (§5.5 C2, D9): the schematic's (its shapes, and the wires apart), then the board's, a 2-layer board's copper with
 * a footprint's layers and the outline. The first of each role is where a tool's shape of that role goes (`layerOfRole`).
 */
export const DESIGN_LAYERS: readonly PartLayer[] = [
  ...SYMBOL_LAYERS,
  { name: PCB_WIRE_LAYER, role: PcbLayerRole.Schematic, copper: -1 },
  ...FOOTPRINT_LAYERS,
  { name: 'Edge.Cuts', role: PcbLayerRole.Outline, copper: -1 },
  { name: 'KeepOut', role: PcbLayerRole.KeepOut, copper: -1 },
];

/**
 * Makes a PCB design of `document`, a bare template (§5.5 C2): units mm at 1:1, `header.pcb` a design, and the design's layers by role.
 * The schematic's sheets are the page's to add (`addSchematicFrame` in the snap library), as the board is model space.
 */
export function designTemplate(document: CadDocument): CadDocument {
  document.header.insUnits = UnitsType.Millimeters;
  const design = new PcbDesign();
  design.kind = 'Design';
  // One way to build it, with one board, in model space (multi-board PRD D42).
  addFirstBoard(design);
  document.header.pcb = design;
  addLayers(document, DESIGN_LAYERS);
  addNewstrokeStyle(document);
  document.header.currentLayerName = DESIGN_LAYERS[0].name;
  return atFullSize(document);
}

/** A bare template as a drawing of things at their own size, such as a design's enclosure (command UI PRD D56): in millimetres at 1:1. */
export function millimetreDrawing(document: CadDocument): CadDocument {
  document.header.insUnits = UnitsType.Millimeters;
  return atFullSize(document);
}

export function addLayers(document: CadDocument, layers: readonly PartLayer[]): void {
  let seed = document.header.handleSeed;
  for (const spec of layers) {
    if (document.layers.get(spec.name) !== null) continue;
    const layer = new Layer(spec.name);
    layer.handle = seed++;
    layer.pcb = Object.assign(new PcbLayer(), { role: spec.role, copper: spec.copper });
    const color = boardLayerColor(spec.name);
    if (color !== null) layer.color = Color.fromRgb(color[0], color[1], color[2]);
    const weight = partLayerLineWeight(spec.role);
    if (weight !== null) layer.lineWeight = weight;
    document.layers.add(layer);
  }
  document.header.handleSeed = seed;
}

/**
 * The text style of what Mercator generates (#883, followups PRD D16): on Newstroke, the font KiCad itself draws with, which Mercator
 * ships (the text library's `NEWSTROKE_FONT`). A drawing from elsewhere keeps its own fonts and the notice for the missing ones.
 */
export const NEWSTROKE_STYLE = 'Newstroke';

/** Adds the Newstroke style to `document` (once) and makes it the current one; returns it. */
export function addNewstrokeStyle(document: CadDocument): TextStyle {
  let style = document.textStyles.get(NEWSTROKE_STYLE);
  if (style === null || style === undefined) {
    style = new TextStyle(NEWSTROKE_STYLE);
    style.filename = NEWSTROKE_STYLE;
    style.handle = document.header.handleSeed++;
    document.textStyles.add(style);
  }
  document.header.currentTextStyleName = NEWSTROKE_STYLE;
  return style;
}

/** The part info a new drawing starts with: the user's own, empty. */
export function newPartInfo(overrides: Partial<PcbPartInfo> = {}): PcbPartInfo {
  return Object.assign(new PcbPartInfo(), { source: 'own' }, overrides);
}

/**
 * Makes a part drawing of `document`, a bare template (the standard tables and objects, no survey styles, blocks or layouts of
 * its own): units mm, `header.pcb` of the kind with the part info, and the layers of the kind by role. The default layer "0" stays.
 */
export function partTemplate(document: CadDocument, kind: PartKind, info: PcbPartInfo = newPartInfo()): CadDocument {
  document.header.insUnits = UnitsType.Millimeters;
  const design = new PcbDesign();
  design.kind = kind;
  design.part = info;
  document.header.pcb = design;
  addLayers(document, partLayers(kind));
  addNewstrokeStyle(document);
  document.header.currentLayerName = partLayers(kind)[0].name;
  return atFullSize(document);
}

/**
 * The document at the scale 1:1. A part is drawn at its own size, and a drawing without a scale counts as 1:500 (styles PRD D29),
 * where a line's printed width is 500 times as wide in the model: a 2.54 mm pin read as a disc 12 cm across. The drawing scale's
 * own command sets it, with the variable dictionary and the scale list entry a template may lack.
 */
function atFullSize(document: CadDocument): CadDocument {
  const root = document.rootDictionary;
  if (root === null) return document;
  const stored = toRecords(document);
  let seed = document.header.handleSeed;
  const command = drawingScaleCommand('SCALE', stored.records, root.handle.toString(16).toUpperCase(), 1, () => seed++);
  if (command === null) return document;
  for (const operation of command.operations) {
    if (operation.op === 'put') stored.records.set(operation.handle, operation.record);
    else if (operation.op === 'remove') stored.records.delete(operation.handle);
  }
  const scaled = fromRecords(stored);
  scaled.header.handleSeed = seed;
  return scaled;
}

const xyz = (x: number, y: number): XYZ => new XYZ(x, y, 0);

/** Adds entities to model space, with handles and the layer of a role. */
class Sheet {
  private seed: number;
  private readonly model;

  constructor(private readonly document: CadDocument, private readonly fallback: Layer | null) {
    this.seed = document.header.handleSeed;
    const model = document.modelSpace();
    if (model === null) throw new Error('The template has no model space.');
    this.model = model;
  }

  add<T extends Entity>(entity: T, layer: Layer | null): T {
    entity.handle = this.seed++;
    entity.owner = this.model;
    entity.layer = layer ?? this.fallback ?? this.document.layers.get('0');
    if (entity instanceof TextEntity && entity.style === null) entity.style = this.document.textStyles.get(NEWSTROKE_STYLE);
    this.model.entities.push(entity);
    return entity;
  }

  done(): void {
    this.document.header.handleSeed = this.seed;
  }
}

export function shapeEntity(shape: PackShape): Entity | null {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = shape.points;
  switch (shape.kind) {
    case PackShapeKind.Line:
      return Object.assign(new Line(), { startPoint: xyz(x1, y1), endPoint: xyz(x2, y2) });
    case PackShapeKind.Arc:
      return Object.assign(new Arc(), { center: xyz(x1, y1), radius: shape.radius, startAngle: shape.startAngle, endAngle: shape.endAngle });
    case PackShapeKind.Circle:
      return Object.assign(new Circle(), { center: xyz(x1, y1), radius: shape.radius });
    case PackShapeKind.Rect:
      return polygon([x1, y1, x2, y1, x2, y2, x1, y2]);
    case PackShapeKind.Polygon:
      return polygon(shape.points);
    case PackShapeKind.Text: {
      const text = new TextEntity();
      text.value = shape.text;
      text.height = shape.height;
      text.rotation = shape.rotation;
      text.insertPoint = xyz(x1, y1);
      if (shape.alignX !== -1 || shape.alignY !== -1) {
        text.horizontalAlignment = shape.alignX + 1;
        text.verticalAlignment = shape.alignY === -1 ? 1 : shape.alignY === 0 ? 2 : 3;
        text.alignmentPoint = xyz(x1, y1);
      }
      return text;
    }
    default:
      return null;
  }
}

function polygon(points: readonly number[]): LwPolyline {
  const made = new LwPolyline();
  for (let i = 0; i + 1 < points.length; i += 2) made.vertices.push(new LwPolylineVertex(new XY(points[i], points[i + 1])));
  made.isClosed = true;
  return made;
}

function addShapes(sheet: Sheet, document: CadDocument, shapes: readonly PackShape[], fallbackRole: PcbLayerRole): void {
  for (const shape of shapes) {
    const entity = shapeEntity(shape);
    if (entity === null) continue;
    const role = shape.role === PcbLayerRole.None ? fallbackRole : shape.role;
    sheet.add(entity, layerOfRole(document, role, shape.copper));
  }
}

/** A library or imported pin as a drawing's: the one way in for every reader, so a rounded quarter turn becomes exact here (#942). */
export function pinEntity(pin: PackPin): PcbPin {
  return Object.assign(new PcbPin(), {
    number: pin.number,
    name: pin.name,
    pinType: pin.pinType,
    location: xyz(pin.x, pin.y),
    rotation: pinAngle(pin.rotation),
    length: pin.length,
    showName: pin.showName,
    showNumber: pin.showNumber,
  });
}

export function padEntity(pad: PackPad): PcbPad {
  return Object.assign(new PcbPad(), {
    number: pad.number,
    kind: pad.kind,
    location: xyz(pad.x, pad.y),
    rotation: pad.rotation,
    shape: pad.shape,
    sizeX: pad.sizeX,
    sizeY: pad.sizeY,
    cornerRatio: pad.cornerRatio,
    outline: [...pad.outline],
    drill: pad.drill,
    plated: pad.plated,
    slotLength: pad.slotLength,
    bottom: pad.bottom,
    maskExpansion: pad.maskExpansion,
    pasteExpansion: pad.pasteExpansion,
    inheritMask: pad.inheritMask,
    inheritPaste: pad.inheritPaste,
    castellated: pad.castellated,
    pinInPaste: pad.pinInPaste,
    layerShapes: pad.layerShapes.map((own) => Object.assign(new PcbPadLayerShape(), { copper: own.copper, shape: own.shape, sizeX: own.sizeX, sizeY: own.sizeY })),
  });
}

/**
 * Puts a symbol's shapes and pins into `document`, a symbol template (`partTemplate`), and sets the part info from it. Filled shapes
 * and a stroke's width are not kept: a symbol is drawn with the layer's line.
 */
export function symbolToDrawing(document: CadDocument, symbol: PackSymbol, info: Partial<PcbPartInfo> = {}): CadDocument {
  const base = layerOfRole(document, PcbLayerRole.Schematic);
  const sheet = new Sheet(document, base);
  addShapes(sheet, document, symbol.shapes, PcbLayerRole.Schematic);
  for (const pin of symbol.pins) sheet.add(pinEntity(pin), base);
  sheet.done();
  const part = document.header.pcb?.part ?? newPartInfo();
  Object.assign(part, { description: symbol.description, keywords: symbol.keywords, upstream: symbol.name }, info);
  if (document.header.pcb !== null) document.header.pcb.part = part;
  return document;
}

/** Puts a footprint's shapes and pads into `document`, a footprint template, and sets the part info (the mask and paste expansion too). */
export function footprintToDrawing(document: CadDocument, footprint: PackFootprint, info: Partial<PcbPartInfo> = {}): CadDocument {
  const roles = new Set(footprint.shapes.map(({ role }) => (role === PcbLayerRole.None ? PcbLayerRole.User : role)));
  addLayers(document, EXTRA_LAYERS.filter(({ role }) => roles.has(role) && layerOfRole(document, role) === null));
  // A shape whose role has no layer is a drawing, never copper: copper would be made (#944).
  const sheet = new Sheet(document, layerOfRole(document, PcbLayerRole.FabTop));
  addShapes(sheet, document, footprint.shapes, PcbLayerRole.User);
  for (const pad of footprint.pads) sheet.add(padEntity(pad), layerOfRole(document, PcbLayerRole.Copper, pad.bottom ? -1 : 0));
  sheet.done();
  const part = document.header.pcb?.part ?? newPartInfo();
  Object.assign(
    part,
    {
      description: footprint.description,
      keywords: footprint.keywords,
      upstream: footprint.name,
      maskExpansion: footprint.maskExpansion,
      pasteExpansion: footprint.pasteExpansion,
      inheritMask: footprint.inheritMask,
      inheritPaste: footprint.inheritPaste,
      assembly: footprint.assembly,
    },
    info,
  );
  // The wizard's generated 3D body (D12, #877): the family and its dimensions, which BOARD3D builds the body from.
  if (footprint.body !== null && footprint.body !== undefined) {
    const { family, height, sizeX, sizeY, centerY, leadLength, leadWidth } = footprint.body;
    part.body = Object.assign(new PcbBody3D(), { family, height, sizeX, sizeY, centerY, leadLength, leadWidth });
  }
  if (document.header.pcb !== null) document.header.pcb.part = part;
  return document;
}

// ---- And back ----

function shapeOf(entity: Entity, role: PcbLayerRole, copper: number): PackShape | null {
  const shape = Object.assign(new PackShape(), { role, copper: role === PcbLayerRole.Copper ? copper : 0 });
  if (entity instanceof Arc) {
    Object.assign(shape, { kind: PackShapeKind.Arc, radius: entity.radius, startAngle: entity.startAngle, endAngle: entity.endAngle });
    shape.points = [entity.center.x, entity.center.y];
  } else if (entity instanceof Circle) {
    shape.kind = PackShapeKind.Circle;
    shape.radius = entity.radius;
    shape.points = [entity.center.x, entity.center.y];
  } else if (entity instanceof Line) {
    shape.kind = PackShapeKind.Line;
    shape.points = [entity.startPoint.x, entity.startPoint.y, entity.endPoint.x, entity.endPoint.y];
  } else if (entity instanceof LwPolyline) {
    if (entity.vertices.some((vertex) => vertex.bulge !== 0)) return null;
    shape.kind = PackShapeKind.Polygon;
    shape.points = entity.vertices.flatMap((vertex) => [vertex.location.x, vertex.location.y]);
    // An open polyline has no pack form: it is read as its lines.
    if (!entity.isClosed) return null;
  } else if (entity instanceof TextEntity) {
    Object.assign(shape, { kind: PackShapeKind.Text, text: entity.value, height: entity.height, rotation: entity.rotation });
    shape.points = [entity.insertPoint.x, entity.insertPoint.y];
    shape.alignX = entity.horizontalAlignment === 0 ? -1 : entity.horizontalAlignment === 1 ? 0 : 1;
    shape.alignY = entity.verticalAlignment === 3 ? 1 : entity.verticalAlignment === 2 ? 0 : -1;
  } else {
    return null;
  }
  return shape;
}

/** The segments of an open polyline, as lines on its layer. */
function openLines(entity: LwPolyline, role: PcbLayerRole, copper: number): PackShape[] {
  if (entity.isClosed || entity.vertices.some((vertex) => vertex.bulge !== 0)) return [];
  const lines: PackShape[] = [];
  for (let i = 0; i + 1 < entity.vertices.length; i++) {
    const [a, b] = [entity.vertices[i].location, entity.vertices[i + 1].location];
    lines.push(Object.assign(new PackShape(), { kind: PackShapeKind.Line, role, copper, points: [a.x, a.y, b.x, b.y] }));
  }
  return lines;
}

/** What a drawing's shapes hold that a pack can: its shapes by layer role, and what it could not take, by entity type. */
function readShapes(document: CadDocument): { shapes: PackShape[]; entities: Entity[]; skipped: string[] } {
  const entities = document.modelSpace()?.entities ?? [];
  const shapes: PackShape[] = [];
  const skipped: string[] = [];
  const rest: Entity[] = [];
  for (const entity of entities) {
    if (entity instanceof PcbPad || entity instanceof PcbPin) {
      rest.push(entity);
      continue;
    }
    const role = entity.layer?.pcb?.role ?? PcbLayerRole.None;
    const copper = entity.layer?.pcb?.copper ?? 0;
    const made = shapeOf(entity, role, copper);
    if (made !== null) shapes.push(made);
    else if (entity instanceof LwPolyline && openLines(entity, role, copper).length > 0) shapes.push(...openLines(entity, role, copper));
    else skipped.push(entity.objectName());
  }
  return { shapes, entities: rest, skipped };
}

/** The symbol a symbol drawing holds, and the names of the entity types the pack format has no shape for. */
export function drawingToSymbol(document: CadDocument, name: string): { symbol: PackSymbol; skipped: string[] } {
  const { shapes, entities, skipped } = readShapes(document);
  const symbol = new PackSymbol();
  symbol.name = name;
  const part = document.header.pcb?.part;
  symbol.description = part?.description ?? '';
  symbol.keywords = part?.keywords ?? '';
  symbol.shapes = shapes;
  symbol.pins = entities.filter((entity): entity is PcbPin => entity instanceof PcbPin).map((pin) =>
    Object.assign(new PackPin(), {
      number: pin.number,
      name: pin.name,
      pinType: pin.pinType,
      x: pin.location.x,
      y: pin.location.y,
      rotation: pin.rotation,
      length: pin.length,
      showName: pin.showName,
      showNumber: pin.showNumber,
    }),
  );
  return { symbol, skipped };
}

/** The footprint a footprint drawing holds, and the names of the entity types the pack format has no shape for. */
export function drawingToFootprint(document: CadDocument, name: string): { footprint: PackFootprint; skipped: string[] } {
  const { shapes, entities, skipped } = readShapes(document);
  const footprint = new PackFootprint();
  footprint.name = name;
  const part = document.header.pcb?.part;
  if (part !== null && part !== undefined) {
    Object.assign(footprint, {
      description: part.description,
      keywords: part.keywords,
      maskExpansion: part.maskExpansion,
      pasteExpansion: part.pasteExpansion,
      inheritMask: part.inheritMask,
      inheritPaste: part.inheritPaste,
      assembly: part.assembly,
    });
    const body = part.body;
    if (body !== null && body.family !== '') {
      footprint.body = Object.assign(new PackBody(), {
        family: body.family,
        height: body.height,
        sizeX: body.sizeX,
        sizeY: body.sizeY,
        centerY: body.centerY,
        leadLength: body.leadLength,
        leadWidth: body.leadWidth,
      });
    }
  }
  footprint.shapes = shapes;
  footprint.pads = entities.filter((entity): entity is PcbPad => entity instanceof PcbPad).map((pad) =>
    Object.assign(new PackPad(), {
      number: pad.number,
      kind: pad.kind,
      x: pad.location.x,
      y: pad.location.y,
      rotation: pad.rotation,
      shape: pad.shape,
      sizeX: pad.sizeX,
      sizeY: pad.sizeY,
      cornerRatio: pad.cornerRatio,
      outline: [...pad.outline],
      drill: pad.drill,
      plated: pad.plated,
      slotLength: pad.slotLength,
      bottom: pad.bottom,
      maskExpansion: pad.maskExpansion,
      pasteExpansion: pad.pasteExpansion,
      inheritMask: pad.inheritMask,
      inheritPaste: pad.inheritPaste,
      castellated: pad.castellated,
      pinInPaste: pad.pinInPaste,
      layerShapes: pad.layerShapes.map((own) => Object.assign(new PackPadLayerShape(), { copper: own.copper, shape: own.shape, sizeX: own.sizeX, sizeY: own.sizeY })),
    }),
  );
  return { footprint, skipped };
}
