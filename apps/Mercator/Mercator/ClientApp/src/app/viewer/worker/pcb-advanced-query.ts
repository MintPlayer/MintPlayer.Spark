import { boardCopperLayers, footprintOfPart, implementationOf, Insert, PcbSheetSymbol, PcbStackKind, RasterImage, type CadDocument, type PcbBoard, type PcbComponent, type PcbDesign, type PcbPart } from '@mintplayer/mercator-cad';
import { genericStackup } from '@mintplayer/mercator-pcb';
import { componentValue, footprintOutline, isPcbDesign, sheetsOf, symbolOutlineOf, VALUE_PARAMETER, type PartGates, type PlaceChoice, type UnitsChoice } from '@mintplayer/mercator-snap';
import type { PcbAdvancedAnswer, PcbAdvancedAsk, PcbDesignComponent, PcbFootprintFacts, PcbImageFacts, PcbLengthRow, PcbPickFacts, PcbStackupFacts, PcbVariantsFacts } from '../annotate/annotation.protocol';
import type { StylesHost } from '../styles/styles-host';
import { locate } from './annotations/apply-annotate';
import { collectPictureItems } from './pictures';
import { circuitOf, designSchematic, onBoard, placedParts } from './pcb-board';
import { readBoard, type BoardModel } from './pcb-board-items';
import { openSymbols } from './pcb-board-symbols';
import { layoutFacts } from './pcb-boards-modify';
import { blockFacts, partsOf } from './pcb-send';
import { panelFacts } from './pcb-panel';
import { simulationInput } from './pcb-simulate';
import { simulationFacts, simulationText } from './pcb-simulation';
import { splitFacts } from './pcb-split';
import { boardStackup, storedStackup, viaHeight } from './pcb-stackup';
import { CONNECTOR_SOURCE, connectorParts } from './pcb-wiring';

// What P6's commands and forms read of the design (docs/mercator_pcb_PRD.md §5.9): ADDUNIT's gates not placed, SILKIMAGE's image, the
// stack-up, the variants and the Lengths window.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The answer to a P6 question, about `board` when it is about one; null when the drawing is no design or the question finds nothing. */
export async function pcbAdvancedAnswer(host: StylesHost, board: PcbBoard | null, ask: PcbAdvancedAsk): Promise<PcbAdvancedAnswer> {
  const document: CadDocument = host.view.builder.entities([]).document;
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return null;
  switch (ask.q) {
    case 'units':
      return unitsOf(host, document, design, ask.handle);
    case 'image':
      return imageOf(host, document, ask.handle);
    case 'stackup':
      return board === null ? null : stackupFacts(document, design, board);
    case 'variants':
      return variantsFacts(host, design);
    case 'lengths':
      return board === null ? null : lengthRows(await readBoard(host, document, board), design);
    case 'child':
      return childOf(host, document, ask.handle, ask.cell);
    case 'parts':
      return {
        components: await designComponents(host, design),
        waiting: (await waitingParts(host, document, design)).map(({ part, designator, component }) => ({ part, designator, name: component.name })),
      };
    case 'componentChoice':
      return componentChoice(document, design, ask.component);
    case 'waitingGates':
      return waitingGates(host, document, design, ask.part);
    case 'block':
      return board === null ? null : blockFacts(host, document, design, board, ask);
    case 'split':
      return board === null ? null : splitFacts(host, document, design, board, ask);
    case 'panel':
      return board === null ? null : panelFacts(host, document, design, board, ask);
    case 'layout':
      return board === null ? null : layoutFacts(host, document, design, board, ask.from);
    case 'pick':
      return pickFacts(host, document, design, ask.handle);
    case 'footprints':
      return board === null ? null : footprintFacts(host, document, design, board, ask.handles);
    case 'simulation':
      return simulationFacts(host, document, design, ask.handles);
    case 'simulationText':
      return simulationText(document, design, ask);
    case 'circuit':
      return simulationInput(host, document, design);
  }
}

/** What a shape of the design is, for the menu on it; null for one the design says nothing of. */
async function pickFacts(host: StylesHost, document: CadDocument, design: PcbDesign, handle: string): Promise<PcbPickFacts | null> {
  const [part] = await partsOf(host, [handle]);
  // A connector between boards goes with its connection, and not from board to board (D9).
  if (part !== undefined) return { pick: connectorParts(design).has(part) ? 'connector' : 'part', open: false };
  const read = await designSchematic(host, document, new Map(), true);
  if (read.index.instruments.has(handle)) return { pick: 'instrument', open: false };
  if (read.index.symbols.has(handle)) return { pick: 'symbol', open: openSymbols(circuitOf(read, design), read.index).some((symbol) => symbol.handle === handle) };
  return read.schematic.wires.some(({ id, through }) => !through && read.index.handles.get(id) === handle) ? { pick: 'wire', open: false } : null;
}

/** The footprints of the selected parts (multi-board PRD D42); null when none is selected, or they are not all of one component. */
async function footprintFacts(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, handles: readonly string[]): Promise<PcbFootprintFacts | null> {
  const implementation = implementationOf(design, board);
  const { parts } = await designSchematic(host, document);
  const selected = (await partsOf(host, handles)).flatMap((id) => parts.get(id) ?? []);
  const component = design.components.find(({ id }) => id === selected[0]?.component);
  if (implementation === null || component === undefined || selected.some((part) => part.component !== component.id)) return null;
  const have = new Set(selected.map(({ id, footprint }) => footprintOfPart(implementation, id, footprint)));
  return {
    of: selected.map(({ id, designator }) => ({ part: id, designator })),
    footprints: component.footprints.map(({ block }) => block),
    libraryId: component.libraryId,
    chosen: have.size === 1 ? [...have][0] : '',
  };
}

const naturalOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * The parts placed on a board first (PCB PRD D26) that no sheet shows a gate of yet, with a gate to place: PLACE's form on a sheet
 * offers them, in designator order.
 */
async function waitingParts(host: StylesHost, document: CadDocument, design: PcbDesign): Promise<{ part: number; designator: string; component: PcbComponent }[]> {
  const placed = await placedParts(host);
  const onSheets = new Set(placed.filter(({ entity }) => !onBoard(document, entity)).map(({ entity }) => entity.pcb?.part?.id));
  const components = new Map(design.components.map((component) => [component.id, component]));
  return placed
    .flatMap(({ entity }) => {
      const part = entity.pcb?.part;
      if (!(entity instanceof Insert) || part === null || part === undefined || !part.boardFirst || !onBoard(document, entity) || onSheets.has(part.id)) return [];
      const component = components.get(part.component);
      return component === undefined || component.gates.length === 0 ? [] : [{ part: part.id, designator: part.designator, component }];
    })
    .sort((a, b) => naturalOrder.compare(a.designator, b.designator) || a.part - b.part);
}

/** The components the design's parts are of (D44), with how many there are of each; one no part uses any more is left out. */
async function designComponents(host: StylesHost, design: PcbDesign): Promise<PcbDesignComponent[]> {
  const parts = new Map<number, Set<number>>();
  for (const { entity } of await placedParts(host)) {
    const part = entity.pcb?.part;
    if (part === null || part === undefined) continue;
    const of = parts.get(part.component) ?? new Set<number>();
    parts.set(part.component, of.add(part.id));
  }
  return design.components
    .flatMap((component) => {
      const uses = parts.get(component.id)?.size ?? 0;
      // The connectors between boards are Mercator's to place (multi-board PRD D9).
      return uses === 0 || component.source === CONNECTOR_SOURCE ? [] : [{ component: component.id, name: component.name, description: component.description, prefix: component.prefix, value: componentValue(component), uses }];
    })
    .sort((a, b) => naturalOrder.compare(a.name, b.name) || a.component - b.component);
}

/** PLACE's choice of one of the design's own components (D44): its blocks are in the design, so nothing of the library is read. */
function componentChoice(document: CadDocument, design: PcbDesign, id: number): PlaceChoice | null {
  const component = design.components.find((candidate) => candidate.id === id);
  if (component === undefined) return null;
  const footprint = component.footprints[0] === undefined ? null : document.blockRecords.get(component.footprints[0].block);
  return {
    libraryId: component.libraryId,
    component: component.id,
    gates: gateOutlines(document, component),
    ...(footprint === null ? {} : { footprintOutline: footprintOutline(footprint.entities) }),
  };
}

const gateOutlines = (document: CadDocument, component: PcbComponent): PlaceChoice['gates'] =>
  component.gates.map((gate) => ({ name: gate.name, outline: symbolOutlineOf(document.blockRecords.get(gate.symbolBlock)?.entities ?? []) }));

/** A waiting part's gates (D26), with their symbols' outlines for PLACE's preview; null when it waits no more. */
async function waitingGates(host: StylesHost, document: CadDocument, design: PcbDesign, part: number): Promise<PartGates | null> {
  const waiting = (await waitingParts(host, document, design)).find((candidate) => candidate.part === part);
  if (waiting === undefined) return null;
  return { libraryId: waiting.component.libraryId, component: waiting.component.id, part, gates: gateOutlines(document, waiting.component) };
}

/** The sheet a sheet symbol stands for (§5.9 A9), by its layout's owner; null when it names no other sheet. */
async function childOf(host: StylesHost, document: CadDocument, handle: string, cell: number | null): Promise<{ owner: string } | null> {
  const [shape] = await host.readShapes([{ handle, cell }], false);
  if (shape === undefined || !(shape.entity instanceof PcbSheetSymbol)) return null;
  const name = shape.entity.sheet.toUpperCase();
  const layout = sheetsOf(document).find((candidate) => candidate.name.toUpperCase() === name && candidate.associatedBlock !== null);
  return layout === undefined ? null : { owner: hex(layout.associatedBlock!.handle) };
}

/** ADDUNIT (§5.9 A9): the part of a placed gate on a sheet, and its component's gates no sheet shows yet. */
async function unitsOf(host: StylesHost, document: CadDocument, design: PcbDesign, handle: string): Promise<UnitsChoice | null> {
  const copies = (await placedParts(host)).filter(({ entity }) => entity instanceof Insert && entity.owner !== null && !onBoard(document, entity));
  const picked = copies.find((copy) => copy.records[0][0] === handle)?.entity.pcb?.part;
  if (picked === null || picked === undefined) return null;
  const component = design.components.find((candidate) => candidate.id === picked.component);
  if (component === undefined) return null;
  const placed = new Set(copies.map(({ entity }) => entity.pcb?.part).filter((part): part is PcbPart => part !== null && part !== undefined && part.id === picked.id).map((part) => part.gate));
  const gates = gateOutlines(document, component).filter((gate) => !placed.has(gate.name));
  return { libraryId: component.libraryId, component: component.id, part: picked.id, designator: picked.designator, gates };
}

/** SILKIMAGE (§5.9 A8): an IMAGE on the board, its file and where it lies; null for anything else. */
async function imageOf(host: StylesHost, document: CadDocument, handle: string): Promise<PcbImageFacts | null> {
  const [shape] = await host.readShapes(await locate(host, handle), false);
  if (shape === undefined || !(shape.entity instanceof RasterImage)) return null;
  const [item] = collectPictureItems([[handle, shape.entity]], document, null);
  if (item === undefined || item.fileId === null) return null;
  return { fileId: item.fileId, matrix: item.matrix };
}

/** STACKUP's form (§5.9 A4): the stack-up as the board has it, or the preset's for its copper and thickness. */
function stackupFacts(document: CadDocument, design: PcbDesign, { rules, stackup, ...board }: PcbBoard): PcbStackupFacts {
  const copperCount = Math.max(1, boardCopperLayers(document, board).length);
  const settings = (stored: ReturnType<typeof storedStackup>) =>
    stored.layers.map(({ kind, name, material, thickness, permittivity, lossTangent }) => ({ kind, name, material, thickness, permittivity, lossTangent }));
  const own = stackup !== null && stackup.layers.filter((layer) => layer.kind === PcbStackKind.Copper).length === copperCount;
  return {
    own,
    copperCount,
    thickness: rules.boardThickness,
    layers: settings(storedStackup(boardStackup({ rules, stackup }, copperCount))),
    preset: settings(storedStackup(genericStackup(copperCount, rules.boardThickness))),
    classes: design.netClasses.filter(({ id }) => id !== 0).map((netClass) => ({ name: netClass.name, width: netClass.trackWidth, impedance: netClass.impedance, diffImpedance: netClass.diffImpedance })),
  };
}

/** VARIANTS' form (§5.9 A10): the variants and the design's parts, each once, with its own value. */
async function variantsFacts(host: StylesHost, design: PcbDesign): Promise<PcbVariantsFacts> {
  const parts = new Map<number, { part: number; designator: string; value: string }>();
  for (const { entity } of await placedParts(host)) {
    const part = entity.pcb?.part;
    if (part === null || part === undefined || parts.has(part.id)) continue;
    const own = part.parameters.find((parameter) => parameter.name.toUpperCase() === VALUE_PARAMETER.toUpperCase())?.value ?? '';
    const component = design.components.find((candidate) => candidate.id === part.component);
    parts.set(part.id, { part: part.id, designator: part.designator, value: own !== '' ? own : component === undefined ? '' : componentValue(component) });
  }
  return {
    variants: design.variants.map((variant) => ({
      name: variant.name,
      parts: variant.parts.map((part) => ({ part: part.part, fitted: part.fitted, parameters: part.parameters.map(({ name, value }) => ({ name, value })) })),
    })),
    active: design.activeVariant,
    parts: [...parts.values()].sort((a, b) => a.designator.localeCompare(b.designator, 'en', { numeric: true })),
  };
}

/** Each net's length on a board (§5.9 A3): its tracks, and each via's span through the stack-up. */
export function netLengths(model: BoardModel): Map<number, number> {
  const stackup = boardStackup(model.board, model.copperCount);
  const lengths = new Map<number, number>();
  const add = (net: number, length: number): void => {
    if (net !== 0) lengths.set(net, (lengths.get(net) ?? 0) + length);
  };
  for (const track of model.tracks) {
    if (track.kind === 'drawing') continue;
    let length = 0;
    for (let i = 0; i + 3 < track.points.length; i += 2) length += Math.hypot(track.points[i + 2] - track.points[i], track.points[i + 3] - track.points[i + 1]);
    add(track.net, length);
  }
  for (const via of model.vias) add(via.net, viaHeight(stackup, via.from, via.to));
  return lengths;
}

/**
 * The Lengths window (§5.9 A8): each net of a length group with its group's target (its own, or the longest of the group) and how far
 * off it is, then each differential pair with its skew against its allowance. Nets in no group and no pair are left out.
 */
export function lengthRows(model: BoardModel, design: PcbDesign): PcbLengthRow[] {
  const lengths = netLengths(model);
  const nameOf = new Map(design.nets.map((net) => [net.id, net.name]));
  const rows: PcbLengthRow[] = [];
  for (const group of design.lengthGroups) {
    const target = group.target > 0 ? group.target : Math.max(0, ...group.nets.map((net) => lengths.get(net) ?? 0));
    for (const net of group.nets) {
      const length = lengths.get(net) ?? 0;
      rows.push({ kind: 'net', name: nameOf.get(net) ?? String(net), group: group.name, length, skew: 0, target, tolerance: group.tolerance, off: length - target });
    }
  }
  for (const pair of design.diffPairs) {
    const [positive, negative] = [lengths.get(pair.positive) ?? 0, lengths.get(pair.negative) ?? 0];
    const skew = positive - negative;
    rows.push({ kind: 'pair', name: pair.name, group: '', length: Math.max(positive, negative), skew, target: null, tolerance: pair.maxSkew, off: Math.abs(skew) > pair.maxSkew ? skew : 0 });
  }
  return rows;
}
