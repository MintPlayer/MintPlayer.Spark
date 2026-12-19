import {
  addEntitiesCommand,
  boardCopperLayers,
  currentLayer,
  eraseCommand,
  Hatch,
  Insert,
  layerOfRole,
  LwPolyline,
  LwPolylineVertex,
  newEntitiesCommand,
  PcbDiffPair,
  PcbKeepOut,
  PcbLabel,
  PcbLabelKind,
  PcbLayerRole,
  PcbLengthGroup,
  PcbParameter,
  PcbPinSwap,
  PcbShape,
  PcbSheetPort,
  PcbSheetSymbol,
  PcbStackKind,
  PcbStackLayer,
  PcbStackup,
  PcbVariant,
  PcbVariantPart,
  replaceCommand,
  XY,
  XYZ,
  type CadDocument,
  type Command,
  type PcbBoard,
  type PcbComponent,
  type PcbDesign,
  type PcbPart,
} from '@mintplayer/mercator-cad';
import { makeTeardrops, MASK_COLORS, SILK_COLORS, type TeardropInput } from '@mintplayer/mercator-pcb';
import { DESIGNATOR_TAG, designatorText, fillEntity, sheetsOf, type PcbOp } from '@mintplayer/mercator-snap';
import type { PlacedCopy } from '../styles/placed-copies';
import { joined, type StylesHost } from '../styles/styles-host';
import { placedParts } from './pcb-board';
import { addToBoard, copperLayer } from './pcb-board-edits';
import { readBoard, type BoardModel } from './pcb-board-items';
import { sheetItems } from './pcb-sheet';

// The worker's side of P6's changes (docs/mercator_pcb_PRD.md §5.9 A8-A10): a sheet symbol, the swaps, a keep-out, the teardrops, the
// pairs and length groups, the stack-up, the variants and an image on the silkscreen. Each is one undoable command, as `pcbModify` makes
// it; this file only builds the command. A string is a message the change was refused with; null changes nothing.

/** The ops this file makes. */
export type AdvancedOp = Extract<
  PcbOp,
  { readonly op: 'sheetSymbol' | 'pinSwap' | 'gateSwap' | 'keepOut' | 'teardrops' | 'diffPair' | 'lengthGroup' | 'stackup' | 'variants' | 'silkImage' | 'boardColors' }
>;

export interface AdvancedContext {
  readonly host: StylesHost;
  readonly document: CadDocument;
  /** The design as the head stores it, changed in place by a change of its data. */
  readonly design: PcbDesign;
  /** The board the change is about, one of the design's. */
  readonly board: PcbBoard;
  /** The block the command runs in: the sheet's, or the board's. */
  readonly owner: string;
  readonly name: string;
  readonly said: string[];
  /** The header operation that stores the design as it now is. */
  readonly designCommand: () => Command;
}

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** A board colour as stored (§5.10 T7): one of the table's names, or #rrggbb in lower case; null for anything else. */
export function boardColor(value: string, names: readonly string[]): string | null {
  const trimmed = value.trim();
  if (names.includes(trimmed)) return trimmed;
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** The pitch of a sheet symbol's ports along its edge: the schematic's 100 mil (D10). */
export const PORT_PITCH = 2.54;

/**
 * A sheet symbol's ports for the hierarchical labels `names` of its child (§5.9 A9): a port whose name is still a label stays where it
 * is; a new one goes on the left edge at the next free pitch from the top, then on the right edge; a port whose label is gone goes.
 */
export function arrangePorts(existing: readonly PcbSheetPort[], names: readonly string[], width: number, height: number): PcbSheetPort[] {
  const wanted = new Set(names);
  const kept = existing.filter((port) => wanted.has(port.name)).map((port) => Object.assign(new PcbSheetPort(), { name: port.name, x: port.x, y: port.y }));
  const taken = new Set(kept.map((port) => `${port.x.toFixed(3)},${port.y.toFixed(3)}`));
  const slots: [number, number][] = [];
  for (const x of [0, width]) for (let y = height - PORT_PITCH; y > 1e-6; y -= PORT_PITCH) slots.push([x, y]);
  const free = slots.filter(([x, y]) => !taken.has(`${x.toFixed(3)},${y.toFixed(3)}`));
  for (const name of names) {
    if (kept.some((port) => port.name === name)) continue;
    // A box too small for its ports takes the rest on its left edge's middle: the user makes it larger.
    const [x, y] = free.shift() ?? [0, height / 2];
    kept.push(Object.assign(new PcbSheetPort(), { name, x, y }));
  }
  return kept;
}

/** A sheet's hierarchical labels' names, once each, from the top down (`owner` its block's handle). */
export async function hierarchicalNames(host: StylesHost, owner: string): Promise<string[]> {
  const labels = [...(await sheetItems(host, owner)).values()]
    .map(({ entity }) => entity)
    .filter((entity): entity is PcbLabel => entity instanceof PcbLabel && entity.kind === PcbLabelKind.Hierarchical && entity.name.trim() !== '')
    .sort((a, b) => b.location.y - a.location.y || a.location.x - b.location.x);
  return [...new Set(labels.map((label) => label.name.trim()))];
}

const componentOf = (design: PcbDesign, part: PcbPart): PcbComponent | undefined => design.components.find((component) => component.id === part.component);

/**
 * Whether two pins of a part may swap (§5.9 A9, D2): a swap group of the component holds both; a component with no swap groups lets
 * two pins of the same gate swap, which is the user's to know.
 */
export function pinsMaySwap(component: PcbComponent, a: string, b: string): boolean {
  if (component.swapGroups.length > 0) return component.swapGroups.some((group) => group.pins.includes(a) && group.pins.includes(b));
  const gateOf = (pin: string): string | undefined => component.footprints.flatMap((choice) => choice.pinPads).find((map) => map.pin === pin)?.gate;
  const [ga, gb] = [gateOf(a), gateOf(b)];
  return ga !== undefined && ga === gb;
}

/** A net's partner by name (§5.9 A8): `X+` and `X-`, `X_P` and `X_N`, `XP` and `XN`; null for a name of no such form. */
export function negativeName(positive: string): string[] | null {
  if (positive.endsWith('+')) return [`${positive.slice(0, -1)}-`];
  if (/_P$/i.test(positive)) return [`${positive.slice(0, -2)}_N`, `${positive.slice(0, -2)}_n`];
  if (/[^_]P$/.test(positive)) return [`${positive.slice(0, -1)}N`];
  return null;
}

/** A pair's name: the nets' common stem. */
const stemOf = (positive: string): string => positive.replace(/(\+|_P|P)$/i, '');

/** Whether a net's name matches a pattern with `*` and `?` (any case). */
export function matchesName(name: string, pattern: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${source}$`, 'i').test(name);
}

/** The teardrops' input from the board (§5.9 A6): its track runs, its pads and vias by copper layer, at the board's clearance. */
export function teardropInput(model: BoardModel, clearance: number): TeardropInput {
  const names = (mask: number): string[] => Array.from({ length: model.copperCount }, (_, copper) => copper).filter((copper) => (mask & (1 << copper)) !== 0).map(String);
  const tracks: TeardropInput['tracks'] = [];
  for (const track of model.tracks) {
    if (track.kind === 'drawing') continue;
    for (let i = 0; i + 3 < track.points.length; i += 2) {
      tracks.push({ id: track.id, net: track.net, layer: String(track.layer), a: [track.points[i], track.points[i + 1]], b: [track.points[i + 2], track.points[i + 3]], width: track.width });
    }
  }
  return {
    tracks,
    pads: model.pads
      .filter((pad) => pad.layers !== 0)
      .map((pad) => ({ id: pad.id, net: pad.net, x: pad.x, y: pad.y, shape: pad.round ? 'circle' : pad.oval ? 'oval' : 'rect', w: pad.w, h: pad.round ? pad.w : pad.h, rotation: pad.rotation, layers: names(pad.layers) })),
    vias: model.vias.map((via) => {
      let mask = 0;
      for (let copper = via.from; copper <= via.to; copper++) mask |= 1 << copper;
      return { id: via.id, net: via.net, x: via.x, y: via.y, diameter: via.diameter, layers: names(mask) };
    }),
    clearance,
  };
}

/** The change an op makes, as a command; a message when it is refused, null when it changes nothing. */
export async function advancedModify(context: AdvancedContext, op: AdvancedOp): Promise<Command | string | null> {
  const { host, document, design, board, owner, name } = context;
  const ownerBlock = document.blockRecords.entries().find((record) => hex(record.handle) === owner);

  if (op.op === 'sheetSymbol') {
    const child = sheetsOf(document).find((layout) => layout.name.toUpperCase() === op.sheet.toUpperCase() && layout.associatedBlock !== null);
    if (child === undefined) return 'pcbSheetSymbolNoSheet';
    if (ownerBlock === undefined || child.associatedBlock!.handle === ownerBlock.handle) return 'pcbSheetSymbolSelf';
    const symbol = new PcbSheetSymbol();
    symbol.location = new XYZ(op.at[0], op.at[1], 0);
    symbol.width = op.width;
    symbol.height = op.height;
    symbol.sheet = child.name;
    symbol.ports = arrangePorts([], await hierarchicalNames(host, hex(child.associatedBlock!.handle)), op.width, op.height);
    const layer = layerOfRole(document, PcbLayerRole.Schematic) ?? currentLayer(document);
    addEntitiesCommand(name, [symbol], ownerBlock, layer, host.view.seed);
    const added = newEntitiesCommand(name, [symbol]);
    host.placeNew(owner, document, [symbol], added.operations);
    return added;
  }

  if (op.op === 'pinSwap') {
    if (design.boards.every(({ frozen }) => frozen)) return 'pcbFrozen';
    const copies = await placedParts(host);
    const picked = copies.find((copy) => copy.records[0][0] === op.handle)?.entity.pcb?.part;
    if (picked === undefined || picked === null) return 'pcbSwapNoPart';
    const component = componentOf(design, picked);
    if (component === undefined) return 'pcbComponentMissing';
    if (!pinsMaySwap(component, op.a, op.b)) return 'pcbPinSwapNotAllowed';
    const same = (swap: PcbPinSwap): boolean => (swap.a === op.a && swap.b === op.b) || (swap.a === op.b && swap.b === op.a);
    const back = picked.pinSwaps.some(same);
    if (!back && picked.pinSwaps.some((swap) => [swap.a, swap.b].some((pin) => pin === op.a || pin === op.b))) return 'pcbPinSwapTaken';
    const swaps = back ? picked.pinSwaps.filter((swap) => !same(swap)) : [...picked.pinSwaps, Object.assign(new PcbPinSwap(), { a: op.a, b: op.b })];
    const changed: PlacedCopy[] = [];
    for (const copy of copies) {
      const part = copy.entity.pcb?.part;
      if (part === null || part === undefined || part.id !== picked.id) continue;
      part.pinSwaps = swaps.map((swap) => Object.assign(new PcbPinSwap(), { a: swap.a, b: swap.b }));
      changed.push(copy);
    }
    context.said.push(back ? 'pcbPinSwapBack' : 'pcbPinSwapDone');
    return changed.length === 0 ? null : replaceCommand(name, changed);
  }

  if (op.op === 'gateSwap') {
    if (design.boards.every(({ frozen }) => frozen)) return 'pcbFrozen';
    const copies = await placedParts(host);
    const [a, b] = [op.a, op.b].map((handle) => copies.find((copy) => copy.records[0][0] === handle));
    const insertA = a?.entity;
    const insertB = b?.entity;
    if (!(insertA instanceof Insert) || !(insertB instanceof Insert)) return 'pcbGateSwapNotGates';
    const [partA, partB] = [insertA.pcb?.part, insertB.pcb?.part];
    if (partA === null || partA === undefined || partB === null || partB === undefined) return 'pcbGateSwapNotGates';
    if (partA.component !== partB.component || insertA.block === null || insertA.block !== insertB.block) return 'pcbGateSwapNotSame';
    if (partA.id === partB.id && partA.gate === partB.gate) return null;
    const component = componentOf(design, partA);
    // The two inserts trade their parts: U1A and U1B trade gates, U1A and U2B trade parts and gates (§5.9 A9).
    insertA.pcb!.part = partB;
    insertB.pcb!.part = partA;
    for (const insert of [insertA, insertB]) {
      const part = insert.pcb!.part!;
      const text = component === undefined ? part.designator : designatorText(part.designator, part.gate, component);
      for (const attribute of insert.attributes) if (attribute.tagName.toUpperCase() === DESIGNATOR_TAG) attribute.value = text;
    }
    return replaceCommand(name, [a!, b!]);
  }

  if (op.op === 'keepOut') {
    const line = new LwPolyline();
    for (const [x, y] of op.vertices) line.vertices.push(new LwPolylineVertex(new XY(x, y)));
    line.isClosed = true;
    const { noTracks, noVias, noPours, noParts, copper } = op.keepOut;
    line.pcb = Object.assign(new PcbShape(), { keepOut: Object.assign(new PcbKeepOut(), { noTracks, noVias, noPours, noParts, copper }) });
    return addToBoard(host, document, board, name, [{ entity: line, layer: layerOfRole(document, PcbLayerRole.KeepOut) ?? currentLayer(document) }]);
  }

  if (op.op === 'teardrops') {
    const model = await readBoard(host, document, board);
    // The teardrops there are go first: they are made again from the tracks as they are now.
    const old = model.teardrops.map(({ handle }) => ({ handle, cell: model.cellOf.get(handle) ?? null }));
    let command: Command | null = null;
    if (old.length > 0) command = eraseCommand(name, (await host.readShapes(old, true)).map(({ records }) => records));
    if (!op.add) return command ?? 'pcbTeardropsNone';
    const drops = makeTeardrops(teardropInput(model, board.rules.minClearance));
    const placed = drops.map((drop) => {
      const ring: [number, number][] = [];
      for (let i = 0; i + 1 < drop.points.length; i += 2) ring.push([drop.points[i], drop.points[i + 1]]);
      const hatch = fillEntity({ kind: 'fill', rings: [ring] }) as Hatch;
      hatch.pcb = Object.assign(new PcbShape(), { net: drop.net, teardrop: true });
      return { entity: hatch, layer: copperLayer(document, board, Number(drop.layer)) };
    });
    context.said.push(`pcbTeardropsMade:${placed.length}`);
    const added = addToBoard(host, document, board, name, placed);
    return command === null ? added : joined(command, added);
  }

  if (op.op === 'diffPair') {
    const byName = new Map(design.nets.map((net) => [net.name, net]));
    const pairs: [number, number, string][] = [];
    const candidates = op.all ? design.nets.map((net) => net.name) : [op.positive];
    for (const positiveName of candidates) {
      const positive = byName.get(positiveName) ?? design.nets.find((net) => net.name.toUpperCase() === positiveName.toUpperCase());
      if (positive === undefined) continue;
      const names = op.negative !== '' && !op.all ? [op.negative] : (negativeName(positive.name) ?? []);
      const negative = names.map((candidate) => byName.get(candidate) ?? design.nets.find((net) => net.name.toUpperCase() === candidate.toUpperCase())).find((net) => net !== undefined);
      if (negative === undefined || negative.id === positive.id) continue;
      pairs.push([positive.id, negative.id, stemOf(positive.name)]);
    }
    if (pairs.length === 0) return op.all ? 'pcbDiffPairNoneFound' : 'pcbDiffPairNoNets';
    let made = 0;
    for (const [positive, negative, stem] of pairs) {
      const taken = design.diffPairs.some((pair) => [pair.positive, pair.negative].some((net) => net === positive || net === negative));
      if (taken) continue;
      design.diffPairs.push(Object.assign(new PcbDiffPair(), { id: design.nextId++, name: stem, positive, negative }));
      made += 1;
    }
    if (made === 0) return 'pcbDiffPairExists';
    context.said.push(`pcbDiffPairMade:${made}`);
    return context.designCommand();
  }

  if (op.op === 'lengthGroup') {
    const existing = design.lengthGroups.findIndex((group) => group.name.toUpperCase() === op.name.toUpperCase());
    if (op.nets.length === 0) {
      if (existing < 0) return null;
      design.lengthGroups.splice(existing, 1);
      return context.designCommand();
    }
    const nets = design.nets.filter((net) => op.nets.some((pattern) => matchesName(net.name, pattern))).map((net) => net.id);
    if (nets.length === 0) return 'pcbLengthGroupNoNets';
    const group = Object.assign(new PcbLengthGroup(), { id: existing < 0 ? design.nextId++ : design.lengthGroups[existing].id, name: op.name, nets, target: op.target, tolerance: op.tolerance });
    if (existing < 0) design.lengthGroups.push(group);
    else design.lengthGroups[existing] = group;
    context.said.push(`pcbLengthGroupMade:${nets.length}`);
    return context.designCommand();
  }

  if (op.op === 'stackup') {
    if (op.layers === null) {
      if (board.stackup === null) return null;
      board.stackup = null;
      return context.designCommand();
    }
    const copperCount = boardCopperLayers(document, board).length;
    if (op.layers.filter((layer) => layer.kind === PcbStackKind.Copper).length !== copperCount) return 'pcbStackupCopperCount';
    let copper = 0;
    board.stackup = Object.assign(new PcbStackup(), {
      layers: op.layers.map((layer) =>
        Object.assign(new PcbStackLayer(), {
          kind: layer.kind as PcbStackKind,
          name: layer.name,
          material: layer.material,
          thickness: layer.thickness,
          permittivity: layer.permittivity,
          lossTangent: layer.lossTangent,
          copper: layer.kind === PcbStackKind.Copper ? copper++ : -1,
        }),
      ),
    });
    return context.designCommand();
  }

  if (op.op === 'variants') {
    const names = new Set<string>();
    design.variants = op.variants
      .filter((variant) => {
        const key = variant.name.trim().toUpperCase();
        if (key === '' || names.has(key)) return false;
        names.add(key);
        return true;
      })
      .map((variant) =>
        Object.assign(new PcbVariant(), {
          name: variant.name.trim(),
          parts: variant.parts
            .filter((part) => !part.fitted || part.parameters.some((parameter) => parameter.value.trim() !== ''))
            .map((part) =>
              Object.assign(new PcbVariantPart(), {
                part: part.part,
                fitted: part.fitted,
                parameters: part.parameters
                  .filter((parameter) => parameter.name.trim() !== '' && parameter.value.trim() !== '')
                  .map((parameter) => Object.assign(new PcbParameter(), { name: parameter.name.trim(), value: parameter.value.trim() })),
              }),
            ),
        }),
      );
    design.activeVariant = design.variants.some((variant) => variant.name === op.active) ? op.active : '';
    return context.designCommand();
  }

  // §5.10 T7: the mask's and the silkscreen's colours, a name of the 3D view's tables or #rrggbb; anything else keeps the colour.
  if (op.op === 'boardColors') {
    const mask = boardColor(op.mask, MASK_COLORS) ?? board.rules.maskColor;
    const silk = boardColor(op.silk, SILK_COLORS) ?? board.rules.silkColor;
    if (mask === board.rules.maskColor && silk === board.rules.silkColor) return null;
    board.rules.maskColor = mask;
    board.rules.silkColor = silk;
    return context.designCommand();
  }

  // SILKIMAGE: each traced polygon a solid hatch on the silkscreen of its side, its holes as the hatch's inner loops.
  const role = op.bottom ? PcbLayerRole.SilkBottom : PcbLayerRole.SilkTop;
  const layer = layerOfRole(document, role) ?? currentLayer(document);
  const placed = op.polygons.map((polygon) => ({
    entity: fillEntity({ kind: 'fill', rings: [polygon.outer, ...polygon.holes].map((ring) => ring.map(([x, y]) => [x, y] as const)) }),
    layer,
  }));
  return placed.length === 0 ? null : addToBoard(host, document, board, name, placed);
}
