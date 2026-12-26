import {
  addPaperLayout,
  AttributeDefinition,
  AttributeEntity,
  BlockRecord,
  Hatch,
  HatchBoundaryPath,
  HatchPattern,
  HatchPatternType,
  HatchPolylineEdge,
  Insert,
  Layer,
  layerOfRole,
  Line,
  LwPolyline,
  LwPolylineVertex,
  PaperMargin,
  PcbComponent,
  PcbFootprintChoice,
  PcbGate,
  PcbJunction,
  PcbKeepOut,
  PcbLabel,
  PcbLayerRole,
  PcbNet,
  PcbPad,
  PcbPadKind,
  PcbPadNet,
  PcbParameter,
  PcbPart,
  PcbPinPads,
  PcbPowerStyle,
  PCB_WIRE_LAYER,
  PcbShape,
  PcbVia,
  PcbZone,
  PcbZoneConnection,
  PlotRotation,
  renameLayout,
  Seqend,
  XY,
  XYZ,
  type CadDocument,
  type Entity,
  type Layout,
  type PcbDesign,
} from '@mintplayer/mercator-cad';
import { copperLayerName } from './board-document';
import { ImportedLabelKind, type ImportedBoard, type ImportedDesign, type ImportedPart } from './generated/importdesign';
import { PackLayerRole, PackShapeKind, type PackComponent, type PackFootprint, type PackLibrary, type PackShape, type PackSymbol } from './generated/pack';
import { addLayers, designTemplate, NEWSTROKE_STYLE, padEntity, pinEntity, shapeEntity } from './pack-drawing';

// A PCB design as a drawing, from an imported design (docs/mercator_pcb_PRD.md D3-D5, §2.4; issue #851 P8): what EAGLE's, and later
// EasyEDA's, files hold as an `ImportedDesign` (Mercator.Pcb/pg/importdesign.pg), built the way the app builds one by hand. The design
// keeps its own copies of the parts it uses (D5): each symbol and footprint is a block of the drawing, each component a `PcbComponent`
// naming them, each placed part a `PcbPart` shared by its gates on the sheets and its footprint on the board (D4).

const xyz = (x: number, y: number): XYZ => new XYZ(x, y, 0);

/** The design's own copy of a component: a component of its design with the blocks it names. */
interface MadeComponent {
  readonly component: PcbComponent;
  readonly source: PackComponent | null;
}

const DESIGNATOR = 'DESIGNATOR';
const VALUE = 'VALUE';

/** The attribute tag a placeholder text becomes (D13): DESIGNATOR, VALUE, or FIELD:<names> for any other `{names}`, which a part without it shows empty. */
function placeholderTag(text: string): string | null {
  if (text === '{Designator}') return DESIGNATOR;
  if (text === '{Value}') return VALUE;
  const names = /^\{([^{}]+)\}$/.exec(text.trim());
  const list = names === null ? [] : names[1].split(/\s+or\s+|\|/).map((n) => n.trim()).filter((n) => n !== '');
  return list.length === 0 ? null : `FIELD:${list.join('|')}`;
}

/** What the sheets a design has are made with when the template has fewer layouts: A4 landscape, a 10 mm margin all round. */
const SHEET_PAPER = 'ISO_A4_(297.00_x_210.00_MM)';

class Assembler {
  private readonly made = new Map<string, MadeComponent>();
  private readonly blocks = new Map<string, string>();
  private readonly nets = new Map<string, number>();
  private readonly partIds = new Map<string, number>();
  private readonly libraries = new Map<string, PackLibrary>();
  private model!: BlockRecord;

  constructor(
    private document: CadDocument,
    private readonly imported: ImportedDesign,
  ) {
    for (const library of imported.libraries) this.libraries.set(library.name, library);
  }

  private get pcb(): PcbDesign {
    return this.document.header.pcb!;
  }

  private take(): number {
    const handle = this.document.header.handleSeed;
    this.document.header.handleSeed = handle + 1;
    return handle;
  }

  build(): CadDocument {
    const board = this.imported.board;
    this.document = designTemplate(this.document);
    const model = this.document.modelSpace();
    if (model === null) throw new Error('The template has no model space.');
    this.model = model;
    this.copperStack(board?.copperCount ?? 2);
    if (board !== null) this.rules(board);
    this.parts();
    this.sheets();
    if (board !== null) this.board(board);
    return this.document;
  }

  // ---- Layers ----

  /** A board of more than two copper layers: the bottom is the last, and the inner ones are between (`In1.Cu`, ...). */
  private copperStack(count: number): void {
    this.pcb.boards[0].copperLayers = count;
    const bottom = this.document.layers.get('B.Cu');
    if (bottom?.pcb != null) bottom.pcb.copper = count - 1;
    for (let k = 1; k < count - 1; k++) addLayers(this.document, [{ name: copperLayerName(k, count), role: PcbLayerRole.Copper, copper: k }]);
  }

  private layerFor(role: PcbLayerRole, copper = 0): Layer | null {
    if (role === PcbLayerRole.None) role = PcbLayerRole.User;
    const found = role === PcbLayerRole.Copper && copper > 0 ? layerOfRole(this.document, role, copper) : layerOfRole(this.document, role, copper < 0 ? -1 : copper);
    if (found !== null) return found;
    const own: Partial<Record<PcbLayerRole, string>> = { [PcbLayerRole.KeepOut]: 'KeepOut', [PcbLayerRole.User]: 'User.1' };
    const name = own[role];
    if (name === undefined) return role === PcbLayerRole.Copper ? layerOfRole(this.document, role, 0) : this.document.layers.get('0');
    addLayers(this.document, [{ name, role, copper: -1 }]);
    return this.document.layers.get(name);
  }

  /**
   * The sizes the board was drawn with, as the file has them. Its minimums are not kept (docs/mercator_pcb_capabilities_PRD.md C-D11): they were those
   * of whoever made it there, and a board's limits are its maker's.
   */
  private rules(board: ImportedBoard): void {
    const { rules } = this.pcb.boards[0];
    if (board.rules.clearance > 0) rules.clearance = board.rules.clearance;
    rules.trackWidth = Math.max(rules.trackWidth, board.rules.minTrackWidth);
    rules.viaDrill = Math.max(rules.viaDrill, board.rules.minDrill);
    rules.viaDiameter = Math.max(rules.viaDiameter, rules.viaDrill + 2 * Math.max(rules.minAnnularRing, board.rules.minAnnularRing));
    // Nobody says who makes it yet, but a board that has plated holes is made by someone who can plate them (Q-D21b).
    rules.platesHoles = this.imported.libraries.some(({ footprints }) => footprints.some(({ pads }) => pads.some((pad) => pad.plated && pad.drill > 0)));
  }

  // ---- Entities ----

  private put<T extends Entity>(entity: T, owner: BlockRecord, layer: Layer | null): T {
    entity.handle = this.take();
    entity.owner = owner;
    entity.layer = layer ?? this.document.layers.get('0');
    const styled = entity as unknown as { style?: unknown };
    if ('style' in entity && styled.style === null) styled.style = this.document.textStyles.get(NEWSTROKE_STYLE) ?? this.document.textStyles.get('Standard');
    owner.entities.push(entity);
    return entity;
  }

  private newBlock(wanted: string): BlockRecord {
    const clean = wanted.replace(/[<>/\\":;?*|,=`]/g, '_');
    let name = clean;
    for (let n = 2; this.document.blockRecords.get(name) !== null; n++) name = `${clean}_${n}`;
    const block = new BlockRecord(name);
    block.handle = this.take();
    block.blockEntity.handle = this.take();
    block.blockEnd.handle = this.take();
    this.document.blockRecords.add(block);
    return block;
  }

  /** The shapes of a part in `block`; a {Designator} or {Value} text is the attribute definition a placed part shows. */
  private shapesIn(block: BlockRecord, shapes: readonly PackShape[], fallback: PcbLayerRole): void {
    for (const shape of shapes) {
      const entity = shapeEntity(shape);
      if (entity === null) continue;
      const role = shape.role === PackLayerRole.None ? fallback : shape.role;
      const layer = this.layerFor(role, shape.copper);
      const tag = shape.kind === PackShapeKind.Text ? placeholderTag(shape.text) : null;
      if (tag !== null) {
        const definition = Object.assign(new AttributeDefinition(), {
          tagName: tag,
          prompt: tag,
          value: tag === DESIGNATOR ? '?' : '',
          height: shape.height,
          rotation: shape.rotation,
          insertPoint: xyz(shape.points[0] ?? 0, shape.points[1] ?? 0),
        });
        if (shape.alignX !== -1 || shape.alignY !== -1) {
          definition.horizontalAlignment = shape.alignX + 1;
          definition.verticalAlignment = shape.alignY === -1 ? 1 : shape.alignY === 0 ? 2 : 3;
          definition.alignmentPoint = definition.insertPoint;
        }
        this.put(definition, block, layer);
      } else {
        this.put(entity, block, layer);
      }
    }
  }

  private symbolBlock(reference: string): string | null {
    const known = this.blocks.get(`S:${reference}`);
    if (known !== undefined) return known;
    const [libraryName, name] = split(reference);
    const symbol = this.libraries.get(libraryName)?.symbols.find((s: PackSymbol) => s.name === name);
    if (symbol === undefined) return null;
    const block = this.newBlock(`${libraryName}_${name}`);
    const schematic = this.layerFor(PcbLayerRole.Schematic);
    this.shapesIn(block, symbol.shapes, PcbLayerRole.Schematic);
    for (const pin of symbol.pins) this.put(pinEntity(pin), block, schematic);
    this.blocks.set(`S:${reference}`, block.name);
    return block.name;
  }

  private footprintBlock(reference: string): string | null {
    const known = this.blocks.get(`F:${reference}`);
    if (known !== undefined) return known;
    const [libraryName, name] = split(reference);
    const footprint = this.libraries.get(libraryName)?.footprints.find((f: PackFootprint) => f.name === name);
    if (footprint === undefined) return null;
    const block = this.newBlock(`${libraryName}_${name}`);
    this.shapesIn(block, footprint.shapes, PcbLayerRole.User);
    for (const pad of footprint.pads) this.put(padEntity(pad), block, this.layerFor(PcbLayerRole.Copper, pad.bottom ? -1 : 0));
    this.blocks.set(`F:${reference}`, block.name);
    return block.name;
  }

  // ---- Components and parts ----

  /** The design's copy of a component, made once (D5); a part with a footprint only gets a component of its own. */
  private componentOf(part: ImportedPart): MadeComponent {
    const key = part.component !== '' ? part.component : `footprint:${part.footprint}`;
    const known = this.made.get(key);
    if (known !== undefined) return known;
    const [libraryName, name] = split(part.component);
    const source = part.component === '' ? null : (this.libraries.get(libraryName)?.components.find((c: PackComponent) => c.name === name) ?? null);
    const component = Object.assign(new PcbComponent(), {
      id: this.pcb.nextId++,
      name: source?.name ?? split(part.footprint)[1],
      prefix: source?.prefix ?? designatorPrefix(part.designator),
      source: 'own',
      licence: '',
      description: source?.description ?? '',
      datasheet: source?.datasheet ?? '',
    });
    for (const gate of source?.gates ?? []) {
      const block = this.symbolBlock(gate.symbol);
      if (block !== null) component.gates.push(Object.assign(new PcbGate(), { name: gate.name, symbolBlock: block }));
    }
    for (const choice of source?.footprints ?? []) {
      const block = this.footprintBlock(choice.footprint);
      if (block === null) continue;
      component.footprints.push(
        Object.assign(new PcbFootprintChoice(), {
          block,
          pinPads: choice.pinPads.map((m) => Object.assign(new PcbPinPads(), { gate: m.gate, pin: m.pin, pads: [...m.pads] })),
        }),
      );
    }
    for (const parameter of source?.parameters ?? [{ name: 'Value', value: '' }]) component.parameters.push(Object.assign(new PcbParameter(), { name: parameter.name, value: parameter.value }));
    this.pcb.components.push(component);
    const made = { component, source };
    this.made.set(key, made);
    return made;
  }

  private parts(): void {
    for (const part of this.imported.parts) {
      const { component } = this.componentOf(part);
      // The part's footprint: the one it names, which the component takes in when it had not the choice (a board of its own).
      if (part.footprint !== '') {
        const block = this.footprintBlock(part.footprint);
        if (block !== null && !component.footprints.some((choice) => choice.block === block)) component.footprints.push(Object.assign(new PcbFootprintChoice(), { block }));
      }
      this.partIds.set(part.designator, this.pcb.nextId++);
    }
  }

  /** The block of the footprint a part uses: the one it names, else its component's first. */
  private footprintBlockOf(imported: ImportedPart, component: PcbComponent): string {
    return (imported.footprint === '' ? null : this.footprintBlock(imported.footprint)) ?? component.footprints[0]?.block ?? '';
  }

  private partOf(imported: ImportedPart, gate: string): PcbPart {
    const { component } = this.componentOf(imported);
    const block = this.footprintBlockOf(imported, component);
    const made = Object.assign(new PcbPart(), {
      id: this.partIds.get(imported.designator) ?? 0,
      component: component.id,
      designator: imported.designator,
      gate,
      footprint: block,
    });
    const values = [...imported.parameters];
    if (imported.value !== '' && !values.some((p) => p.name === 'Value')) values.push(Object.assign(new PcbParameter(), { name: 'Value', value: imported.value }));
    made.parameters = values.map((p) => Object.assign(new PcbParameter(), { name: p.name, value: p.value }));
    return made;
  }

  /** An insert's attributes from its block's definitions, each in the drawing where the insert puts it, with `values` by tag. */
  private attributes(insert: Insert, values: Record<string, string>): void {
    const block = insert.block;
    if (block === null) return;
    const [c, s] = [Math.cos(insert.rotation), Math.sin(insert.rotation)];
    const world = (p: XYZ): XYZ => {
      const [x, y] = [p.x * insert.xScale, p.y * insert.yScale];
      return xyz(insert.insertPoint.x + x * c - y * s, insert.insertPoint.y + x * s + y * c);
    };
    for (const definition of block.entities) {
      if (!(definition instanceof AttributeDefinition)) continue;
      const attribute = new AttributeEntity();
      Object.assign(attribute, {
        tagName: definition.tagName,
        value: values[definition.tagName.toUpperCase()] ?? definition.value,
        height: definition.height * Math.abs(insert.yScale),
        rotation: definition.rotation + insert.rotation,
        insertPoint: world(definition.insertPoint),
        alignmentPoint: world(definition.alignmentPoint),
        horizontalAlignment: definition.horizontalAlignment,
        verticalAlignment: definition.verticalAlignment,
        style: definition.style,
        layer: definition.layer,
        handle: this.take(),
        owner: insert.owner,
      });
      insert.attributes.push(attribute);
    }
    if (insert.attributes.length > 0) {
      insert.seqend = new Seqend();
      insert.seqend.handle = this.take();
      insert.seqend.layer = insert.layer;
      insert.seqend.owner = insert.owner;
    }
  }

  // ---- Sheets ----

  private sheetBlock(index: number, name: string): BlockRecord | null {
    const layouts = (): Layout[] =>
      this.document
        .layouts()
        .filter((layout) => layout.isPaperSpace())
        .sort((a, b) => a.tabOrder - b.tabOrder);
    const own = layouts()[index];
    if (own !== undefined) {
      if (own.name !== name) renameLayout(this.document, own, name);
      return own.associatedBlock;
    }
    const margin = Object.assign(new PaperMargin(), { left: 10, bottom: 10, right: 10, top: 10 });
    return addPaperLayout(this.document, name, SHEET_PAPER, 210, 297, PlotRotation.Degrees90, margin, 1, 1, '')?.associatedBlock ?? null;
  }

  private sheets(): void {
    const wires = this.document.layers.get(PCB_WIRE_LAYER);
    const schematic = this.layerFor(PcbLayerRole.Schematic);
    this.imported.sheets.forEach((sheet, index) => {
      const paper = this.sheetBlock(index, sheet.name);
      if (paper === null) return;
      for (const shape of sheet.graphics) {
        const entity = shapeEntity(shape);
        if (entity !== null) this.put(entity, paper, schematic);
      }
      for (const wire of sheet.wires) {
        const line = Object.assign(new Line(), { startPoint: xyz(wire.x1, wire.y1), endPoint: xyz(wire.x2, wire.y2) });
        line.pcb = Object.assign(new PcbShape(), { wire: true });
        this.put(line, paper, wires);
      }
      for (const junction of sheet.junctions) this.put(Object.assign(new PcbJunction(), { location: xyz(junction.x, junction.y) }), paper, schematic);
      for (const label of sheet.labels) {
        const style = label.kind === ImportedLabelKind.Power ? (/^(A|D|P)?GND|^VSS/i.test(label.name) ? PcbPowerStyle.Ground : PcbPowerStyle.Bar) : PcbPowerStyle.Ground;
        this.put(Object.assign(new PcbLabel(), { location: xyz(label.x, label.y), name: label.name, kind: label.kind as number, style, rotation: label.rotation }), paper, schematic);
      }
      for (const placed of sheet.instances) {
        const imported = this.imported.parts.find((p) => p.designator === placed.part);
        if (imported === undefined) continue;
        const { component } = this.componentOf(imported);
        const gate = component.gates.find((g) => g.name === placed.gate);
        const block = gate === undefined ? null : this.document.blockRecords.get(gate.symbolBlock);
        if (gate === undefined || block === null) continue;
        const insert = new Insert();
        insert.block = block;
        insert.insertPoint = xyz(placed.x, placed.y);
        insert.rotation = placed.rotation;
        if (placed.mirrored) insert.xScale = -1;
        insert.pcb = Object.assign(new PcbShape(), { part: this.partOf(imported, gate.name) });
        this.put(insert, paper, schematic);
        this.attributes(insert, { [DESIGNATOR]: component.gates.length > 1 ? `${imported.designator}${gate.name}` : imported.designator, [VALUE]: imported.value });
      }
    });
  }

  // ---- The board ----

  private net(name: string): number {
    if (name === '') return 0;
    const known = this.nets.get(name);
    if (known !== undefined) return known;
    const id = this.pcb.nextId++;
    this.nets.set(name, id);
    this.pcb.nets.push(Object.assign(new PcbNet(), { id, name, netClass: 0 }));
    return id;
  }

  private polyline(points: readonly number[], closed: boolean): LwPolyline {
    const line = new LwPolyline();
    for (let i = 0; i + 1 < points.length; i += 2) line.vertices.push(new LwPolylineVertex(new XY(points[i], points[i + 1])));
    line.isClosed = closed;
    return line;
  }

  private board(board: ImportedBoard): void {
    const model = this.model;
    const outline = this.layerFor(PcbLayerRole.Outline);
    if (board.outline.length >= 6) this.put(this.polyline(board.outline, true), model, outline);
    for (const cutout of board.cutouts) this.put(this.polyline(cutout.points, true), model, outline);
    for (const hole of board.holes) {
      const pad = Object.assign(new PcbPad(), { kind: PcbPadKind.Hole, location: xyz(hole.x, hole.y), sizeX: hole.drill, sizeY: hole.drill, drill: hole.drill });
      this.put(pad, model, outline);
    }
    for (const shape of board.graphics) {
      const entity = shapeEntity(shape);
      if (entity !== null) this.put(entity, model, this.layerFor(shape.role, shape.copper));
    }
    for (const keepOut of board.keepouts) {
      const line = this.polyline(keepOut.points, true);
      line.pcb = Object.assign(new PcbShape(), {
        keepOut: Object.assign(new PcbKeepOut(), { noTracks: keepOut.noTracks, noVias: keepOut.noVias, noPours: keepOut.noPours, noParts: keepOut.noParts, copper: keepOut.copper }),
      });
      this.put(line, model, this.layerFor(PcbLayerRole.KeepOut));
    }
    for (const placement of board.placements) {
      const imported = this.imported.parts.find((p) => p.designator === placement.part);
      if (imported === undefined) continue;
      const block = this.document.blockRecords.get(this.footprintBlockOf(imported, this.componentOf(imported).component));
      if (block === null) continue;
      const made = this.partOf(imported, '');
      made.bottom = placement.bottom;
      made.padNets = board.padNets
        .filter((pn) => pn.part === placement.part && pn.net !== '')
        .map((pn) => Object.assign(new PcbPadNet(), { pad: pn.pad, net: this.net(pn.net) }));
      const insert = new Insert();
      insert.block = block;
      insert.insertPoint = xyz(placement.x, placement.y);
      insert.rotation = placement.rotation;
      if (placement.bottom) insert.xScale = -1;
      insert.pcb = Object.assign(new PcbShape(), { part: made, locked: placement.locked });
      this.put(insert, model, this.layerFor(placement.bottom ? PcbLayerRole.FabBottom : PcbLayerRole.FabTop));
      this.attributes(insert, { [DESIGNATOR]: imported.designator, [VALUE]: imported.value });
    }
    for (const track of board.tracks) {
      const line = this.polyline(track.points, false);
      line.constantWidth = track.width;
      line.pcb = Object.assign(new PcbShape(), { net: this.net(track.net) });
      this.put(line, model, this.layerFor(PcbLayerRole.Copper, track.copper));
    }
    for (const via of board.vias) {
      const entity = Object.assign(new PcbVia(), { location: xyz(via.x, via.y), diameter: via.diameter, drill: via.drill, fromCopper: via.fromCopper, toCopper: via.toCopper });
      entity.pcb = Object.assign(new PcbShape(), { net: this.net(via.net) });
      this.put(entity, model, this.layerFor(PcbLayerRole.Copper, via.fromCopper));
    }
    for (const zone of board.zones) {
      const hatch = solid(zone.points);
      const rules = Object.assign(new PcbZone(), {
        priority: zone.priority,
        clearance: zone.clearance,
        minWidth: zone.minWidth,
        connection: zone.thermal ? PcbZoneConnection.Thermal : PcbZoneConnection.Solid,
      });
      hatch.pcb = Object.assign(new PcbShape(), { net: this.net(zone.net), zone: rules });
      this.put(hatch, model, this.layerFor(PcbLayerRole.Copper, zone.copper));
    }
  }
}

const split = (reference: string): [string, string] => {
  const at = reference.indexOf(':');
  return at < 0 ? ['', reference] : [reference.slice(0, at), reference.slice(at + 1)];
};

const designatorPrefix = (designator: string): string => /^[A-Za-z]+/.exec(designator)?.[0] ?? 'U';

/** A solid hatch of a polygon: a pour's outline. */
function solid(points: readonly number[]): Hatch {
  const edge = new HatchPolylineEdge();
  for (let i = 0; i + 1 < points.length; i += 2) edge.vertices.push(xyz(points[i], points[i + 1]));
  const path = new HatchBoundaryPath();
  path.edges.push(edge);
  const hatch = new Hatch();
  hatch.paths.push(path);
  hatch.isSolid = true;
  hatch.patternType = HatchPatternType.SolidFill;
  hatch.pattern = new HatchPattern('SOLID');
  return hatch;
}

/**
 * Makes a PCB design drawing of `document`, a bare template, from an imported design (§2.4): the design header (components, parts, nets,
 * the rules the file states), the schematic sheets as paper-space layouts with their wires, junctions, labels and placed gates, and
 * the board in model space with its edge, footprints, tracks, vias, pours, holes and keep-outs. Returns the document, which may be a
 * new one (`designTemplate` scales the template).
 */
export function importedDesignToDrawing(document: CadDocument, design: ImportedDesign): CadDocument {
  return new Assembler(document, design).build();
}
