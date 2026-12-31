import {
  Arc,
  BlockRecord,
  Circle,
  Line,
  LwPolyline,
  PcbLabel,
  PcbLabelKind,
  PcbLayerRole,
  PcbNoConnect,
  instrumentWays,
  PcbBoardSymbol,
  PcbInstrument,
  PcbJunction,
  PcbPad,
  PcbPadShape,
  PcbPin,
  PcbPinType,
  PcbSheetSymbol,
  PcbStackKind,
  PcbZoneConnection,
  XYZ,
  footprintOfPart,
  implementationOf,
  type CadDocument,
  type Entity,
  type PcbBoard,
  type PcbComponent,
  type PcbDesign,
  type PcbImplementation,
  type PcbPart,
} from '@mintplayer/mercator-cad';
import {
  KicadOutBoard,
  KicadOutDesign,
  KicadOutFootprint,
  KicadOutInstance,
  KicadOutKeepOut,
  KicadOutLabel,
  KicadOutLine,
  KicadOutNet,
  KicadOutNetClass,
  KicadOutPadNet,
  KicadOutPoint,
  KicadOutPolygon,
  KicadOutProperty,
  KicadOutSheet,
  KicadOutSheetPort,
  KicadOutSheetSymbol,
  KicadOutSymbol,
  KicadOutTrack,
  KicadOutVia,
  KicadOutWire,
  KicadOutZone,
  PackAssembly,
  PackFootprint,
  PackLayerRole,
  PackPad,
  PackPadKind,
  PackPadShape,
  PackPin,
  PackPinType,
  PackShape,
  PackShapeKind,
  PackSymbol,
  kicadCopperName,
  writeKicadProject,
} from '@mintplayer/mercator-pcb';
import { insertSimilarity, partParameters, partValue, sheetsOf, sizesOf, VALUE_PARAMETER } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';
import { readBoard, type BoardModel } from './pcb-board-items';
import { connectionPoints, isBus, isPlacedGate, isWire, sheetItems } from './pcb-sheet';
import { variantPart } from './pcb-variant';

// The open design as a KiCad 8 project (docs/mercator_pcb_PRD.md §5.4, #851 P8 I1): the sheets, the board and the parts the design uses,
// read into the plain model of kicadwrite.pg, which writes the files. Only the worker's query for the export imports this file.
//
// What the model cannot hold is left out and listed in the report of the change, not here: a board text (the document's text entities),
// arcs of a track (the board's reader makes straight runs), a footprint pad's per-layer shapes, and a symbol's or a footprint's texts
// (a block's own texts; the writer gives every footprint a reference on the silkscreen and a value on the fab layer).

const hex = (handle: number): string => handle.toString(16).toUpperCase();
const degrees = (radians: number): number => (radians * 180) / Math.PI;
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

/** A page of KiCad's, by its short side to its long: the smallest that holds a drawing. */
const PAPERS: readonly { name: string; width: number; height: number }[] = [
  { name: 'A4', width: 297, height: 210 },
  { name: 'A3', width: 420, height: 297 },
  { name: 'A2', width: 594, height: 420 },
  { name: 'A1', width: 841, height: 594 },
  { name: 'A0', width: 1189, height: 841 },
];
/** The room left round a sheet's items when they are moved onto the page, in mm. */
const MARGIN = 10;

const assign = <T extends object>(target: T, values: Partial<T> | Record<string, unknown>): T => Object.assign(target, values);

/** A name a file name can hold, and unique among those used. */
function uniqueName(wanted: string, used: Set<string>): string {
  const base = wanted.replace(/[\\/:*?"<>|]/g, '_').trim() || 'sheet';
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}_${n}`;
  used.add(name.toLowerCase());
  return name;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Parts.

// The enums are the same value for value (pack.pg says so, and a test keeps each pair equal), so a pin's type converts by value.
const packPinType = (type: PcbPinType): PackPinType => type as unknown as PackPinType;

function shapeOf(kind: PackShapeKind, role: PackLayerRole, values: Partial<PackShape>): PackShape {
  return assign(new PackShape(), { kind, role, ...values });
}

/** The graphics of a block's entities in the pack's shapes, relative to `base`: lines, polylines, circles and arcs. */
function blockShapes(block: BlockRecord, base: XYZ, roleOf: (entity: Entity) => PackLayerRole): PackShape[] {
  const shapes: PackShape[] = [];
  for (const entity of block.entities) {
    const role = roleOf(entity);
    if (role === PackLayerRole.None) continue;
    const width = 0;
    if (entity instanceof Line) {
      shapes.push(shapeOf(PackShapeKind.Line, role, { points: [entity.startPoint.x - base.x, entity.startPoint.y - base.y, entity.endPoint.x - base.x, entity.endPoint.y - base.y], width }));
    } else if (entity instanceof LwPolyline) {
      const points = entity.vertices.flatMap((vertex) => [vertex.location.x - base.x, vertex.location.y - base.y]);
      const w = entity.constantWidth > 0 ? entity.constantWidth : 0;
      if (entity.isClosed && points.length >= 6) shapes.push(shapeOf(PackShapeKind.Polygon, role, { points, width: w }));
      else for (let i = 0; i + 3 < points.length; i += 2) shapes.push(shapeOf(PackShapeKind.Line, role, { points: points.slice(i, i + 4), width: w }));
    } else if (entity instanceof Arc) {
      shapes.push(shapeOf(PackShapeKind.Arc, role, { points: [entity.center.x - base.x, entity.center.y - base.y], radius: entity.radius, startAngle: entity.startAngle, endAngle: entity.endAngle, width }));
    } else if (entity instanceof Circle) {
      shapes.push(shapeOf(PackShapeKind.Circle, role, { points: [entity.center.x - base.x, entity.center.y - base.y], radius: entity.radius, width }));
    }
  }
  return shapes;
}

/** A symbol block as a pack symbol: its pins and its graphics (every graphic of a symbol is the schematic's). */
export function packSymbol(block: BlockRecord, name: string): PackSymbol {
  const base = block.begin?.basePoint ?? new XYZ(0, 0, 0);
  const symbol = assign(new PackSymbol(), { name });
  symbol.shapes = blockShapes(block, base, () => PackLayerRole.Schematic);
  for (const entity of block.entities) {
    if (!(entity instanceof PcbPin)) continue;
    symbol.pins.push(
      assign(new PackPin(), {
        number: entity.number,
        name: entity.name,
        pinType: packPinType(entity.pinType),
        x: entity.location.x - base.x,
        y: entity.location.y - base.y,
        rotation: entity.rotation,
        length: entity.length,
        showName: entity.showName,
        showNumber: entity.showNumber,
      }),
    );
  }
  return symbol;
}

const FOOTPRINT_ROLES: Partial<Record<PcbLayerRole, PackLayerRole>> = {
  [PcbLayerRole.SilkTop]: PackLayerRole.SilkTop,
  [PcbLayerRole.SilkBottom]: PackLayerRole.SilkBottom,
  [PcbLayerRole.FabTop]: PackLayerRole.FabTop,
  [PcbLayerRole.FabBottom]: PackLayerRole.FabBottom,
  [PcbLayerRole.CourtyardTop]: PackLayerRole.CourtyardTop,
  [PcbLayerRole.CourtyardBottom]: PackLayerRole.CourtyardBottom,
  [PcbLayerRole.MaskTop]: PackLayerRole.MaskTop,
  [PcbLayerRole.MaskBottom]: PackLayerRole.MaskBottom,
  [PcbLayerRole.PasteTop]: PackLayerRole.PasteTop,
  [PcbLayerRole.PasteBottom]: PackLayerRole.PasteBottom,
  [PcbLayerRole.User]: PackLayerRole.User,
};

/** A part's fields as KiCad keeps them, on the symbol and on the footprint alike; the value is a property of its own. */
const fieldsOf = (own: PcbPart['parameters'], component: PcbComponent | undefined): KicadOutProperty[] =>
  partParameters(own, component)
    .filter(({ name }) => name.toLowerCase() !== VALUE_PARAMETER.toLowerCase())
    .map(({ name, value }) => assign(new KicadOutProperty(), { name, value }));

/** A footprint block as a pack footprint: its pads and its graphics, with a reference and a value text of the writer's. */
function packFootprint(block: BlockRecord, name: string): PackFootprint {
  const base = block.begin?.basePoint ?? new XYZ(0, 0, 0);
  const footprint = assign(new PackFootprint(), { name, assembly: PackAssembly.Auto });
  footprint.shapes = blockShapes(block, base, (entity) => FOOTPRINT_ROLES[entity.layer?.pcb?.role ?? PcbLayerRole.None] ?? PackLayerRole.None);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const entity of block.entities) {
    if (!(entity instanceof PcbPad)) continue;
    footprint.pads.push(packPad(entity, base));
    x0 = Math.min(x0, entity.location.x - base.x - entity.sizeX / 2);
    x1 = Math.max(x1, entity.location.x - base.x + entity.sizeX / 2);
    y0 = Math.min(y0, entity.location.y - base.y - entity.sizeY / 2);
    y1 = Math.max(y1, entity.location.y - base.y + entity.sizeY / 2);
  }
  if (!Number.isFinite(x0)) [x0, y0, x1, y1] = [-1, -1, 1, 1];
  footprint.shapes.push(shapeOf(PackShapeKind.Text, PackLayerRole.SilkTop, { points: [(x0 + x1) / 2, y1 + 1], text: '{Designator}', height: 1, alignX: 0, alignY: 0 }));
  footprint.shapes.push(shapeOf(PackShapeKind.Text, PackLayerRole.FabTop, { points: [(x0 + x1) / 2, (y0 + y1) / 2], text: '{Value}', height: 1, alignX: 0, alignY: 0 }));
  return footprint;
}

function packPad(pad: PcbPad, base: XYZ): PackPad {
  return assign(new PackPad(), {
    number: pad.number,
    kind: pad.kind as unknown as PackPadKind,
    x: pad.location.x - base.x,
    y: pad.location.y - base.y,
    rotation: pad.rotation,
    shape: pad.shape as unknown as PackPadShape,
    sizeX: pad.sizeX,
    sizeY: pad.sizeY,
    cornerRatio: pad.cornerRatio,
    outline: [...pad.outline],
    drill: pad.drill,
    slotLength: pad.slotLength,
    bottom: pad.bottom,
    maskExpansion: pad.maskExpansion,
    pasteExpansion: pad.pasteExpansion,
    inheritMask: pad.inheritMask,
    inheritPaste: pad.inheritPaste,
    castellated: pad.castellated,
    pinInPaste: pad.pinInPaste,
    plated: pad.plated,
  });
}

// ---------------------------------------------------------------------------------------------------------------------------
// Sheets.

/** The footprint a part is built on: the board's implementation's choice (multi-board PRD D42), else its own, else its component's first. */
function footprintOf({ implementation }: Gathering, part: PcbPart, component: PcbComponent | undefined): string {
  const own = part.footprint !== '' ? part.footprint : (component?.footprints[0]?.block ?? '');
  return implementation === null ? own : footprintOfPart(implementation, part.id, own);
}

/** Everything a sheet's items need to be turned into the model: the design's parts. */
interface Gathering {
  readonly document: CadDocument;
  readonly design: PcbDesign;
  /** The way the board of the project is built in. */
  readonly implementation: PcbImplementation | null;
  readonly symbols: Map<string, KicadOutSymbol>;
}

/** The component's symbol, from the first gate placed: every gate of the component is a unit. */
function symbolOf(g: Gathering, component: PcbComponent | undefined): KicadOutSymbol | null {
  if (component === undefined) return null;
  const known = g.symbols.get(component.name);
  if (known !== undefined) return known;
  const symbol = assign(new KicadOutSymbol(), {
    name: component.name,
    prefix: component.prefix === '' ? 'U' : component.prefix,
    description: component.description,
    datasheet: component.datasheet,
    footprint: component.footprints[0]?.block ?? '',
  });
  for (const gate of component.gates) {
    const block = g.document.blockRecords.get(gate.symbolBlock);
    symbol.units.push(block === null ? assign(new PackSymbol(), { name: gate.name }) : packSymbol(block, gate.name));
  }
  g.symbols.set(component.name, symbol);
  return symbol;
}

const LABELS: Record<PcbLabelKind, string> = {
  [PcbLabelKind.Local]: 'local',
  [PcbLabelKind.Global]: 'global',
  [PcbLabelKind.Power]: 'global',
  [PcbLabelKind.Hierarchical]: 'hierarchical',
};

/** A sheet in the sheet's own coordinates (y up, as the drawing has them); the page it is moved onto comes after. */
async function readSheet(host: StylesHost, g: Gathering, owner: number, name: string, file: string, fileOf: (layout: string) => string): Promise<KicadOutSheet> {
  const sheet = assign(new KicadOutSheet(), { name, file });
  const components = new Map(g.design.components.map((component) => [component.id, component]));
  for (const { entity } of (await sheetItems(host, hex(owner))).values()) {
    if (isWire(entity)) {
      sheet.wires.push(assign(new KicadOutWire(), { x0: entity.startPoint.x, y0: entity.startPoint.y, x1: entity.endPoint.x, y1: entity.endPoint.y }));
    } else if (isBus(entity)) {
      sheet.buses.push(assign(new KicadOutWire(), { x0: entity.startPoint.x, y0: entity.startPoint.y, x1: entity.endPoint.x, y1: entity.endPoint.y }));
    } else if (entity instanceof PcbInstrument) {
      // It is not in KiCad's file, but where a current goes through it, it is a wire (docs/mercator_simulation_PRD.md D4).
      const ends = connectionPoints(entity);
      for (const [a, b] of instrumentWays(entity)) sheet.wires.push(assign(new KicadOutWire(), { x0: ends[a][0], y0: ends[a][1], x1: ends[b][0], y1: ends[b][1] }));
    } else if (entity instanceof PcbBoardSymbol) {
      // KiCad has no such symbol: its signals are the wires they join (multi-board PRD D44).
      const ends = connectionPoints(entity);
      for (let at = 0; at + 1 < ends.length; at += 2) sheet.wires.push(assign(new KicadOutWire(), { x0: ends[at][0], y0: ends[at][1], x1: ends[at + 1][0], y1: ends[at + 1][1] }));
    } else if (entity instanceof PcbJunction) {
      sheet.junctions.push(assign(new KicadOutPoint(), { x: entity.location.x, y: entity.location.y }));
    } else if (entity instanceof PcbNoConnect) {
      sheet.noConnects.push(assign(new KicadOutPoint(), { x: entity.location.x, y: entity.location.y }));
    } else if (entity instanceof PcbLabel) {
      sheet.labels.push(assign(new KicadOutLabel(), { name: entity.name, kind: LABELS[entity.kind] ?? 'local', x: entity.location.x, y: entity.location.y, rotation: degrees(entity.rotation) }));
    } else if (entity instanceof PcbSheetSymbol) {
      const symbol = assign(new KicadOutSheetSymbol(), { name: entity.sheet, file: fileOf(entity.sheet), x: entity.location.x, y: entity.location.y + entity.height, width: entity.width, height: entity.height });
      for (const port of entity.ports) {
        // The side of the symbol the port is on gives the pin's direction: left 180, right 0, top 90, bottom 270.
        const rotation = near(port.x, 0) ? 180 : near(port.x, entity.width) ? 0 : near(port.y, entity.height) ? 90 : 270;
        symbol.ports.push(assign(new KicadOutSheetPort(), { name: port.name, x: entity.location.x + port.x, y: entity.location.y + port.y, rotation }));
      }
      sheet.sheetSymbols.push(symbol);
    } else if (isPlacedGate(entity)) {
      const part = entity.pcb!.part!;
      const component = components.get(part.component);
      const symbol = symbolOf(g, component);
      if (symbol === null) continue;
      const unit = Math.max(1, (component?.gates.findIndex((gate) => gate.name === part.gate) ?? 0) + 1);
      const base = entity.block?.begin?.basePoint ?? new XYZ(0, 0, 0);
      const m = insertSimilarity(entity, base);
      const placed = variantPart(g.design, part);
      const own = placed.parameters;
      const value = partValue(own, component);
      sheet.instances.push(
        assign(new KicadOutInstance(), {
          reference: part.designator,
          value,
          symbol: symbol.name,
          unit,
          footprint: footprintOf(g, part, component),
          x: entity.insertPoint.x,
          y: entity.insertPoint.y,
          rotation: degrees(Math.atan2(-m[2], m[3])),
          mirror: m[0] * m[3] - m[1] * m[2] < 0 ? 'y' : '',
          dnp: !placed.fitted,
          fields: fieldsOf(own, component),
        }),
      );
    }
  }
  return sheet;
}

/** The box round a sheet's items: x0, y0, x1, y1. */
function sheetBounds(sheet: KicadOutSheet): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number): void => {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  };
  for (const w of [...sheet.wires, ...sheet.buses]) {
    add(w.x0, w.y0);
    add(w.x1, w.y1);
  }
  for (const p of [...sheet.junctions, ...sheet.noConnects, ...sheet.busEntries, ...sheet.instances, ...sheet.labels]) add(p.x, p.y);
  for (const s of sheet.sheetSymbols) {
    add(s.x, s.y);
    add(s.x + s.width, s.y - s.height);
  }
  return box;
}

/** A sheet's items moved by (dx, dy). */
function shiftSheet(sheet: KicadOutSheet, dx: number, dy: number): void {
  for (const w of [...sheet.wires, ...sheet.buses]) {
    w.x0 += dx;
    w.x1 += dx;
    w.y0 += dy;
    w.y1 += dy;
  }
  for (const p of [...sheet.junctions, ...sheet.noConnects, ...sheet.busEntries, ...sheet.instances, ...sheet.labels]) {
    p.x += dx;
    p.y += dy;
  }
  for (const s of sheet.sheetSymbols) {
    s.x += dx;
    s.y += dy;
    for (const port of s.ports) {
      port.x += dx;
      port.y += dy;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// The board.

const CONNECTIONS: Record<PcbZoneConnection, string> = {
  [PcbZoneConnection.Inherit]: 'thermal',
  [PcbZoneConnection.Solid]: 'solid',
  [PcbZoneConnection.Thermal]: 'thermal',
  [PcbZoneConnection.None]: 'none',
};

/** The copper layers of a stack-up, or the board's own count when it has no stack-up of its own. */
function stackFacts({ rules, stackup: own }: PcbBoard, copperCount: number): { copperCount: number; thickness: number } {
  if (own === null) return { copperCount, thickness: rules.boardThickness };
  const copper = own.layers.filter((layer) => layer.kind === PcbStackKind.Copper).length;
  const thickness = own.layers.filter((layer) => layer.kind !== PcbStackKind.Silkscreen && layer.kind !== PcbStackKind.SolderMask).reduce((sum, layer) => sum + layer.thickness, 0);
  return { copperCount: Math.max(copper, copperCount), thickness: thickness > 0 ? thickness : rules.boardThickness };
}

function readBoardOut(model: BoardModel, document: CadDocument, design: PcbDesign, footprints: Map<string, PackFootprint>): KicadOutBoard {
  const { rules } = model.board;
  const { copperCount: count, thickness } = stackFacts(model.board, model.copperCount);
  // KiCad has no board with one layer: the copper of one that has it on the bottom is on the second of its two.
  const copperCount = model.copperBottom ? 2 : count;
  const layerOf = (copper: number): number => (model.copperBottom ? 1 : copper);
  const board = assign(new KicadOutBoard(), {
    copperCount,
    thickness,
    platesHoles: rules.platesHoles,
    minClearance: rules.minClearance,
    minTrackWidth: rules.minTrackWidth,
    minDrill: rules.minDrill,
    copperToEdge: rules.copperToEdge,
    minHoleToHole: rules.minHoleToHole,
  });
  const netClasses = design.netClasses.filter(({ id }) => id !== 0);
  const classOf = new Map(netClasses.map((netClass) => [netClass.id, netClass.name]));
  for (const net of design.nets) board.nets.push(assign(new KicadOutNet(), { id: net.id, name: net.name }));
  // The board's own sizes are KiCad's default class.
  board.netClasses.push(assign(new KicadOutNetClass(), { name: 'Default', ...sizesOf(rules), nets: [] }));
  for (const netClass of netClasses) {
    board.netClasses.push(
      assign(new KicadOutNetClass(), {
        name: netClass.name,
        clearance: netClass.clearance,
        trackWidth: netClass.trackWidth,
        viaDiameter: netClass.viaDiameter,
        viaDrill: netClass.viaDrill,
        nets: design.nets.filter((net) => classOf.get(net.netClass) === netClass.name).map((net) => net.name),
      }),
    );
  }

  const footprintHandles = new Set(model.footprints.map((item) => item.handle));
  for (const item of model.footprints) {
    const name = item.part.footprint !== '' ? item.part.footprint : item.block;
    if (!footprints.has(name)) {
      const block = document.blockRecords.get(item.block);
      if (block !== null) footprints.set(name, packFootprint(block, name));
    }
    const component = design.components.find((c) => c.id === item.part.component);
    const placed = variantPart(design, item.part);
    const own = placed.parameters;
    board.footprints.push(
      assign(new KicadOutFootprint(), {
        reference: item.part.designator,
        value: partValue(own, component),
        footprint: name,
        x: item.x,
        y: item.y,
        rotation: item.rotation,
        bottom: item.part.bottom,
        dnp: !placed.fitted,
        fields: fieldsOf(own, component),
        padNets: item.part.padNets.map((padNet) => assign(new KicadOutPadNet(), { pad: padNet.pad, net: padNet.net })),
      }),
    );
  }
  // A pad of the board's own (a mounting hole) is a footprint of one pad, and no part: nothing to buy or to place.
  let loose = 0;
  for (const pad of model.pads) {
    if (pad.part !== 0) continue;
    loose += 1;
    const name = `BoardPad_${loose}`;
    const shape = pad.round || pad.shape === PcbPadShape.Round ? PackPadShape.Round : (pad.shape as unknown as PackPadShape);
    const footprint = assign(new PackFootprint(), { name, assembly: PackAssembly.Auto });
    footprint.pads.push(
      assign(new PackPad(), { number: pad.number, kind: pad.kind as unknown as PackPadKind, shape, sizeX: pad.w, sizeY: pad.h, rotation: (pad.rotation * Math.PI) / 180, drill: pad.drill, cornerRatio: pad.cornerRatio, plated: pad.plated, bottom: pad.layers !== 0 && (model.copperBottom || (pad.layers & 1) === 0) }),
    );
    footprints.set(name, footprint);
    board.footprints.push(assign(new KicadOutFootprint(), { footprint: name, x: pad.x, y: pad.y, reference: '', value: name, boardOnly: true, padNets: [assign(new KicadOutPadNet(), { pad: pad.number, net: pad.net })] }));
  }

  for (const track of model.tracks) {
    for (let i = 0; i + 3 < track.points.length; i += 2) {
      const [x0, y0, x1, y1] = track.points.slice(i, i + 4);
      if (x0 === x1 && y0 === y1) continue;
      board.tracks.push(assign(new KicadOutTrack(), { net: track.net, layer: kicadCopperName(layerOf(track.layer), copperCount), width: track.width, x0, y0, x1, y1 }));
    }
  }
  for (const via of model.vias) {
    board.vias.push(assign(new KicadOutVia(), { net: via.net, x: via.x, y: via.y, diameter: via.diameter, drill: via.drill, fromCopper: via.from, toCopper: via.to >= model.copperCount - 1 ? -1 : via.to, micro: via.micro }));
  }
  // One open via among covered ones stays covered there: KiCad 8 can only say it for all of them.
  board.openVias = model.vias.length > 0 && model.vias.every(({ tented }) => !tented);
  for (const zone of model.zones) {
    board.zones.push(
      assign(new KicadOutZone(), {
        net: zone.net,
        copper: layerOf(zone.layer),
        points: zone.outline.flatMap(([x, y]) => [x, y]),
        priority: zone.zone.priority,
        clearance: zone.zone.clearance,
        minWidth: zone.zone.minWidth,
        connection: CONNECTIONS[zone.zone.connection] ?? 'thermal',
        spokeWidth: zone.zone.spokeWidth > 0 ? zone.zone.spokeWidth : 0.5,
        thermalGap: zone.zone.thermalGap > 0 ? zone.zone.thermalGap : 0.5,
        removeIslands: zone.zone.removeIslands,
      }),
    );
  }
  // A filled area drawn as copper is a zone there, which KiCad fills whole: it keeps clear of nothing, as here.
  for (const area of model.areas) {
    board.zones.push(assign(new KicadOutZone(), { net: area.net, copper: layerOf(area.layer), points: [...area.points], priority: 100, minWidth: 0.1, connection: 'solid', removeIslands: false }));
  }
  const all = model.copperCount >= 31 ? 0x7fffffff : (1 << model.copperCount) - 1;
  for (const keepOut of model.keepOuts) {
    const layers = keepOut.layers === all ? [] : Array.from({ length: model.copperCount }, (_, k) => k).filter((k) => (keepOut.layers & (1 << k)) !== 0);
    board.keepOuts.push(assign(new KicadOutKeepOut(), { points: [...keepOut.points], copper: layers, tracks: keepOut.noTracks, vias: keepOut.noVias, pours: keepOut.noPours, footprints: keepOut.noParts }));
  }
  for (const outline of model.outlines) board.outlines.push(assign(new KicadOutPolygon(), { points: [...outline.points] }));
  for (const silk of model.silk) {
    if (footprintHandles.has(model.handleOf.get(silk.id) ?? '')) continue;
    board.lines.push(assign(new KicadOutLine(), { layer: silk.side === 0 ? 'F.SilkS' : 'B.SilkS', x0: silk.x0, y0: silk.y0, x1: silk.x1, y1: silk.y1, width: silk.width }));
  }
  return board;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The project.

/** The design with one of its boards, as a KiCad project has one, as the files of a KiCad 8 project, their names relative to the project's folder (`<name>.kicad_pro`). */
export async function pcbKicadProject(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, name: string): Promise<{ name: string; text: string }[]> {
  const out = assign(new KicadOutDesign(), { name });
  const g: Gathering = { document, design, implementation: implementationOf(design, board), symbols: new Map() };

  // The sheets: the first one no sheet symbol shows is the root, and the others that are not shown are put on it.
  const layouts = sheetsOf(document).filter((layout) => layout.associatedBlock !== null);
  const items = new Map<string, Awaited<ReturnType<typeof sheetItems>>>();
  for (const layout of layouts) items.set(layout.name.toUpperCase(), await sheetItems(host, hex(layout.associatedBlock!.handle)));
  const shown = new Set<string>();
  for (const sheetItemsOf of items.values()) for (const { entity } of sheetItemsOf.values()) if (entity instanceof PcbSheetSymbol) shown.add(entity.sheet.toUpperCase());
  const tops = layouts.filter((layout) => !shown.has(layout.name.toUpperCase()));
  const root = tops[0] ?? layouts[0];
  const used = new Set<string>([name.toLowerCase()]);
  const files = new Map<string, string>();
  for (const layout of layouts) files.set(layout.name.toUpperCase(), layout === root ? `${name}.kicad_sch` : `${uniqueName(`${name}_${layout.name}`, used)}.kicad_sch`);
  const fileOf = (layout: string): string => files.get(layout.toUpperCase()) ?? '';

  const sheets: KicadOutSheet[] = [];
  if (root !== undefined) {
    sheets.push(await readSheet(host, g, root.associatedBlock!.handle, root.name, fileOf(root.name), fileOf));
    for (const layout of layouts) if (layout !== root) sheets.push(await readSheet(host, g, layout.associatedBlock!.handle, layout.name, fileOf(layout.name), fileOf));
    // A sheet nothing shows hangs on the root, in a row under what is there.
    const rest = tops.filter((layout) => layout !== root);
    const [, rootY0] = sheetBounds(sheets[0]);
    rest.forEach((layout, k) => {
      sheets[0].sheetSymbols.push(assign(new KicadOutSheetSymbol(), { name: layout.name, file: fileOf(layout.name), x: 20 + 40 * (k % 4), y: (Number.isFinite(rootY0) ? rootY0 : 0) - 20 - 30 * Math.floor(k / 4) }));
    });
  }

  // Everything is moved onto a page: a margin from the lowest left corner, and the page's height above the items.
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const sheet of sheets) {
    const [x0, y0, x1, y1] = sheetBounds(sheet);
    box[0] = Math.min(box[0], x0);
    box[1] = Math.min(box[1], y0);
    box[2] = Math.max(box[2], x1);
    box[3] = Math.max(box[3], y1);
  }
  const empty = !Number.isFinite(box[0]);
  const [width, height] = empty ? [0, 0] : [box[2] - box[0] + 2 * MARGIN, box[3] - box[1] + 2 * MARGIN];
  const paper = PAPERS.find((p) => width <= p.width && height <= p.height) ?? PAPERS[PAPERS.length - 1];
  // The writer turns y over (file y = -y), so y - top - margin lands an item at its distance from the top plus the margin.
  const [dx, dy] = empty ? [0, 0] : [MARGIN - box[0], -box[3] - MARGIN];
  for (const sheet of sheets) shiftSheet(sheet, dx, dy);
  out.paper = paper.name;
  out.sheets = sheets;

  const model = await readBoard(host, document, board);
  const footprints = new Map<string, PackFootprint>();
  out.board = readBoardOut(model, document, design, footprints);
  // The components of the design that no gate of a sheet placed still have their symbols in the library, and their footprints.
  for (const component of design.components) {
    symbolOf(g, component);
    for (const choice of component.footprints) {
      const block = document.blockRecords.get(choice.block);
      if (block !== null && !footprints.has(choice.block)) footprints.set(choice.block, packFootprint(block, choice.block));
    }
  }
  out.symbols = [...g.symbols.values()];
  out.footprints = [...footprints.values()];
  return writeKicadProject(out).map((file) => ({ name: file.name, text: file.text }));
}
