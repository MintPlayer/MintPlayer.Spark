import {
  addEntitiesCommand,
  boardSpace,
  composeSimilarity,
  currentLayer,
  eraseCommand,
  headerCommand,
  implementationOf,
  layerOfRole,
  newEntitiesCommand,
  PcbLayerRole,
  PcbConnectionKind,
  PcbPad,
  PcbParameter,
  PcbPart,
  PcbShape,
  recordValueOf,
  replaceCommand,
  sendParts,
  transformDraft,
  translation,
  XYZ,
  type BlockRecord,
  type CadDocument,
  type Command,
  type Insert,
  type Layer,
  type PcbBoard,
  type PcbComponent,
  type PcbDesign,
  type PcbPadNet,
  type RecordObject,
  type Similarity,
} from '@mintplayer/mercator-cad';
import { sideOfCopper, type ArrangePad, type ArrangePart, type Box } from '@mintplayer/mercator-pcb';
export type { Box } from '@mintplayer/mercator-pcb';
import {
  buildInsert,
  turnedOver,
  DESIGNATOR_TAG,
  footprintOutline,
  footprintPadNets,
  insertSpec,
  onPad,
  partFieldValues,
  partValue,
  VALUE_TAG,
  type ArrangeFacts,
  type BoardMove,
  type BoardPlacement,
  type PartToArrange,
  type StandingThere,
} from '@mintplayer/mercator-snap';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { numberInsert } from './annotation-modify';
import { boardPlan, boardWants, designPlan, goesBelow, padNetsOf, padNumbers } from './pcb-board';
import { copiesOf, moveFootprint } from './pcb-board-edits';
import { fillFootprint, footprintBoxes, footprintValues, readBoard, type BoardModel } from './pcb-board-items';
import { boardEdges } from './pcb-probe';
import { connectorParts } from './pcb-wiring';

// Parts that wait put on the board, one (PLACEBOARD) or many (Place all), and what Place all has to know of the board
// (docs/mercator_command_ui_PRD.md D45, D49).

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The letters a connector's designator starts with. X is a connector's in EAGLE and a crystal's elsewhere: one of many pins is a connector. */
const CONNECTORS = new Set(['J', 'P', 'CN', 'CON', 'SV', 'USB']);
const MANY_PINS = 5;
const HOLES = new Set(['H', 'MH']);

export function standsOf(designator: string, pads: readonly ArrangePad[]): ArrangePart['stands'] {
  const letters = /^[A-Za-z]+/.exec(designator)?.[0].toUpperCase() ?? '';
  if (CONNECTORS.has(letters) || (letters === 'X' && pads.length >= MANY_PINS)) return 'edge';
  return HOLES.has(letters) ? 'corner' : undefined;
}

/** A track's runs as boxes a part keeps off: a slanting one in pieces, whose box would be a large square otherwise. */
export function trackBoxes({ points, width }: BoardModel['tracks'][number]): Box[] {
  const boxes: Box[] = [];
  const r = width / 2 + 0.2;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const [x0, y0, x1, y1] = points.slice(i, i + 4);
    const pieces = x0 === x1 || y0 === y1 ? 1 : Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2));
    for (let k = 0; k < pieces; k++) {
      const [ax, ay] = [x0 + ((x1 - x0) * k) / pieces, y0 + ((y1 - y0) * k) / pieces];
      const [bx, by] = [x0 + ((x1 - x0) * (k + 1)) / pieces, y0 + ((y1 - y0) * (k + 1)) / pieces];
      boxes.push([Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r]);
    }
  }
  return boxes;
}

const around = (x: number, y: number, w: number, h: number): Box => [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
const union = (boxes: readonly Box[]): Box | null =>
  boxes.length === 0 ? null : [Math.min(...boxes.map((box) => box[0])), Math.min(...boxes.map((box) => box[1])), Math.max(...boxes.map((box) => box[2])), Math.max(...boxes.map((box) => box[3]))];

/** The tracks that end on pads of some footprints, and the teardrops there: what is taken off when those parts go elsewhere on their own. */
export function copperOn(model: BoardModel, handles: ReadonlySet<string>): { tracks: string[]; teardrops: string[] } {
  const pads = model.pads.filter(({ handle }) => handles.has(handle));
  const held = (net: number, layer: number, x: number, y: number): boolean => pads.some((pad) => pad.net === net && (pad.layers & (1 << layer)) !== 0 && onPad(pad, x, y));
  return {
    tracks: model.tracks.filter(({ kind, net, layer, points }) => kind === 'track' && (held(net, layer, points[0], points[1]) || held(net, layer, points[points.length - 2], points[points.length - 1]))).map(({ handle }) => handle),
    teardrops: model.teardrops.filter(({ net, layer, points }) => points.some((_, i) => i % 2 === 0 && held(net, layer, points[i], points[i + 1]))).map(({ handle }) => handle),
  };
}

/** What Place all arranges, and the board round it: the selected parts of the board, or those that wait for it. */
export async function arrangeFacts(host: StylesHost, document: CadDocument, design: PcbDesign, board: PcbBoard, selected: readonly string[]): Promise<ArrangeFacts> {
  const model = await readBoard(host, document, board);
  const boxOf = footprintBoxes(document);
  const picked = new Set(selected);
  const moving = new Set(model.footprints.filter(({ handle }) => picked.has(handle)).map(({ handle }) => handle));
  const padsOf = (of: string): ArrangePad[] => model.pads.filter(({ handle }) => handle === of).map(({ x, y, net }) => ({ x, y, net }));
  const through = new Set(model.pads.filter(({ drill }) => drill > 0).map(({ handle }) => handle));
  const parts: PartToArrange[] = [];
  const wants = await boardPlan(host, document, design, board);
  const drawnOf = (id: number): ArrangePart['drawn'] => {
    const anchor = wants?.anchors.get(id);
    return anchor === undefined ? undefined : { sheet: anchor.owner, x: anchor.x, y: anchor.y };
  };
  for (const { handle, part, block, x, y, placed } of model.footprints) {
    if (!moving.has(handle)) continue;
    const entities = document.blockRecords.get(block)?.entities ?? [];
    const own = composeSimilarity(translation(-x, -y), placed);
    const pads = padsOf(handle).map((pad) => ({ ...pad, x: pad.x - x, y: pad.y - y }));
    parts.push({
      id: part.id,
      box: boxOf(block, own) ?? [-0.5, -0.5, 0.5, 0.5],
      pads,
      stands: standsOf(part.designator, pads),
      drawn: drawnOf(part.id),
      outline: footprintOutline(entities).map((draft) => transformDraft(draft, own)),
      bottom: part.bottom,
      through: through.has(handle),
      on: { handle, at: [x, y] },
    });
  }
  if (parts.length === 0 && !board.frozen && wants !== null) {
    for (const { part: id } of wants.waiting) {
      const part = wants.parts.get(id);
      const footprint = part === undefined ? '' : wants.footprintOf(part);
      const block = document.blockRecords.get(footprint);
      if (part === undefined || block === null) continue;
      const netOf = new Map(footprintPadNets(wants.plan, id, padNumbers(block)));
      const bottom = wants.plugBelow(id) ?? goesBelow(document, board, block);
      const pads = block.entities.flatMap((entity): ArrangePad[] => (entity instanceof PcbPad ? [{ x: entity.location.x, y: entity.location.y, net: netOf.get(entity.number) ?? 0 }] : []));
      const upright: PartToArrange = {
        id,
        box: boxOf(footprint) ?? [-0.5, -0.5, 0.5, 0.5],
        pads,
        stands: standsOf(part.designator, pads),
        drawn: drawnOf(id),
        outline: footprintOutline(block.entities),
        through: block.entities.some((entity) => entity instanceof PcbPad && entity.drill > 0),
      };
      parts.push(bottom ? turnedOver(upright) : upright);
    }
  }
  const stays = model.footprints.filter(({ handle }) => !moving.has(handle));
  const sideAt = (layer: number): Pick<StandingThere, 'side'> => {
    const side = sideOfCopper(model, layer);
    return side === null ? {} : { side: side === 1 ? 'bottom' : 'top' };
  };
  const gone = new Set(copperOn(model, moving).tracks);
  const footprints = new Set(model.footprints.map(({ handle }) => handle));
  const fixed: StandingThere[] = [
    ...stays.map(
      ({ handle, part, block, x, y, placed }): StandingThere => ({
        box: boxOf(block, placed) ?? around(x, y, 1, 1),
        pads: padsOf(handle),
        ...(through.has(handle) ? {} : { side: part.bottom ? 'bottom' : 'top' }),
      }),
    ),
    // The board's own holes, and the copper that is there: a pad on either is a short.
    ...model.pads.filter(({ handle }) => !footprints.has(handle)).map(({ x, y, w, h, net }) => ({ box: around(x, y, w + 1, h + 1), pads: [{ x, y, net }] })),
    ...model.tracks.filter(({ handle }) => !gone.has(handle)).flatMap((track) => trackBoxes(track).map((box) => ({ box, pads: [], ...sideAt(track.layer) }))),
    ...model.vias.map(({ x, y, diameter }) => ({ box: around(x, y, diameter + 0.4, diameter + 0.4), pads: [] })),
  ];
  const [outline, ...cutOuts] = boardEdges(model);
  const there = [...stays.map(({ block, placed }) => boxOf(block, placed)), outline === undefined ? null : flatBox(outline)];
  return {
    parts,
    fixed,
    outline: outline ?? null,
    holes: [...cutOuts, ...model.keepOuts.filter(({ noParts }) => noParts).map(({ points }) => [...points])],
    edgeClearance: board.rules.copperToEdge,
    grid: design.grid,
    beside: union(there.filter((box) => box !== null)),
    ...(board.frozen ? { frozen: true } : {}),
  };
}

function flatBox(points: readonly number[]): Box {
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const isMirrored = (m: Similarity | undefined): boolean => m !== undefined && m[0] * m[3] - m[1] * m[2] < 0;

/** What a footprint of a part is made of. */
export interface NewFootprint {
  readonly component: PcbComponent;
  /** Its id, its designator and its parameters. */
  readonly part: PcbPart;
  readonly block: BlockRecord;
  readonly at: readonly [number, number];
  readonly rotation: number;
  readonly bottom: boolean;
  readonly padNets: PcbPadNet[];
}

/** A part's footprint in a board's space: an INSERT of its block, its texts filled in, on the layer of its side. The caller's command adds it. */
export function newFootprint(host: StylesHost, document: CadDocument, space: BlockRecord, name: string, { component, part, block, at, rotation, bottom, padNets }: NewFootprint): Insert {
  const { seed } = host.view;
  const placed = Object.assign(new PcbPart(), {
    id: part.id,
    component: part.component,
    designator: part.designator,
    gate: '',
    footprint: block.name,
    bottom,
    parameters: part.parameters.map((parameter) => Object.assign(new PcbParameter(), { name: parameter.name, value: parameter.value })),
    padNets,
  });
  const values = { ...partFieldValues(block, component), [DESIGNATOR_TAG]: part.designator, [VALUE_TAG]: partValue(part.parameters, component) };
  const insert = buildInsert(block, insertSpec([at[0], at[1]], { rotation, values }), (style) => document.textStyles.get(style) ?? null);
  if (bottom) insert.xScale = -1;
  insert.pcb = Object.assign(new PcbShape(), { part: placed });
  fillFootprint(document, insert, new Map(Object.entries(values)));
  addEntitiesCommand(name, [insert], space, sideLayer(document, bottom), seed);
  numberInsert(insert, () => seed.take());
  return insert;
}

const sideLayer = (document: CadDocument, bottom: boolean): Layer | null => layerOfRole(document, bottom ? PcbLayerRole.FabBottom : PcbLayerRole.FabTop) ?? currentLayer(document);

/** A footprint somewhere else and on the other side: its texts are made again there, with what they said. */
export function turnFootprint(host: StylesHost, document: CadDocument, insert: Insert, { x, y, rotation, bottom }: { readonly x: number; readonly y: number; readonly rotation: number; readonly bottom: boolean }): void {
  const values = footprintValues(insert);
  Object.assign(insert, { insertPoint: new XYZ(x, y, insert.insertPoint.z), rotation, xScale: bottom ? -1 : 1, layer: sideLayer(document, bottom) ?? insert.layer });
  insert.pcb!.part!.bottom = bottom;
  fillFootprint(document, insert, values);
  numberInsert(insert, () => host.view.seed.take());
}

/**
 * Parts that wait, put on a board (§5.6 B2), as one command: each one's footprint where it goes, with its pads' nets. One that was sent to another
 * board, or to none yet, is this one's from then on (multi-board PRD D3). `said` is why one was left out: it is there already, or its component is
 * gone.
 */
export async function placeOnBoard(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  board: PcbBoard,
  header: RecordObject | undefined,
  name: string,
  placements: readonly BoardPlacement[],
): Promise<{ command: Command; placed: number; said: string[] }> {
  const space = boardSpace(document, board);
  const implementation = implementationOf(design, board);
  if (space === null || implementation === null) throw new Error(`Board ${board.id} has no space or no implementation.`);
  if (board.frozen) return { command: emptyCommand(name), placed: 0, said: ['pcbFrozen'] };
  const all = await designPlan(host, document, design);
  const { plan, parts, nets, footprintOf } = boardWants(design, all, board)!;
  const { places, wiring } = all.implementations.find((own) => own.implementation === implementation)!;
  const waiting = new Set(plan.unplaced);
  const said = new Set<string>();
  const moved: number[] = [];
  const inserts: Insert[] = [];
  for (const { part: id, at, rotation, bottom } of placements) {
    const part = parts.get(id);
    // A connector is of one board, and its side follows from the stack (multi-board PRD D41).
    const connector = wiring?.plugs.get(id);
    if (part === undefined || (connector !== undefined && connector.plug.board !== board.id) || !waiting.delete(id)) {
      said.add('pcbPartPlaced');
      continue;
    }
    const component = design.components.find((candidate) => candidate.id === part.component);
    const footprint = footprintOf(part);
    const block = document.blockRecords.get(footprint);
    if (component === undefined || block === null) {
      said.add('pcbComponentMissing');
      continue;
    }
    const insert = newFootprint(host, document, space, name, {
      component,
      part,
      block,
      at: [at[0], at[1]],
      rotation,
      bottom: connector?.bottom ?? bottom,
      padNets: padNetsOf(footprintPadNets(plan, part.id, padNumbers(block))),
    });
    inserts.push(insert);
    if (connector === undefined && places.of(id) !== board.id) moved.push(id);
  }
  if (inserts.length === 0) return { command: emptyCommand(name), placed: 0, said: [...said] };
  let command = newEntitiesCommand(name, inserts);
  host.placeNew(hex(space.handle), document, inserts, command.operations);
  if (moved.length > 0) sendParts(implementation, moved, board.id);
  if (nets.netsChanged) design.nets = [...nets.nets];
  if (moved.length > 0 || nets.netsChanged) {
    command = joined(command, headerCommand(name, header, { pcb: recordValueOf(design) }, []));
  }
  return { command, placed: inserts.length, said: [...said] };
}

/**
 * Place all (D45): the waiting parts on the board and the selected ones elsewhere on it, as one step. Each selected part goes its own way, so the tracks
 * on its pads are taken off, and their unrouted lines are back.
 */
export async function arrangeCommand(
  host: StylesHost,
  document: CadDocument,
  design: PcbDesign,
  board: PcbBoard,
  header: RecordObject | undefined,
  name: string,
  { place, move }: { readonly place: readonly BoardPlacement[]; readonly move: readonly BoardMove[] },
): Promise<{ command: Command; said: string[] }> {
  let command = emptyCommand(name);
  const said: string[] = [];
  if (move.length > 0) {
    const model = await readBoard(host, document, board);
    const read = (handles: readonly string[]) => copiesOf(host, handles.map((handle) => ({ handle, cell: model.cellOf.get(handle) ?? null })));
    const parts = new Set(model.footprints.map(({ handle }) => handle));
    const matrixOf = new Map(move.filter(({ handle }) => parts.has(handle)).map(({ handle, matrix }) => [handle, matrix]));
    // A connector of a stack is on the side its board's place in it asks (multi-board PRD D41): it stays where it is when the others are turned over.
    const connectors = connectorParts(design, PcbConnectionKind.Stacked);
    const stay = model.footprints.filter(({ handle, part }) => connectors.has(part.id) && isMirrored(matrixOf.get(handle)));
    for (const { handle } of stay) matrixOf.delete(handle);
    if (stay.length > 0) said.push(`pcbConnectorSide:${stay.map(({ part }) => part.designator).join(', ')}`);
    const copies = await read([...matrixOf.keys()]);
    for (const { records, entity } of copies) moveFootprint(host, document, entity as Insert, matrixOf.get(records[0][0])!);
    if (copies.length > 0) command = replaceCommand(name, copies);
    const { tracks, teardrops } = copperOn(model, new Set(matrixOf.keys()));
    const gone = await read([...tracks, ...teardrops]);
    if (gone.length > 0) command = joined(command, eraseCommand(name, gone.map(({ records }) => records)));
    if (tracks.length > 0) said.push(`pcbMoveUnrouted:${tracks.length}`);
  }
  if (place.length > 0) {
    const placed = await placeOnBoard(host, document, design, board, header, name, place);
    if (placed.placed > 0) command = joined(command, placed.command);
    said.push(...placed.said);
  }
  return { command, said };
}
