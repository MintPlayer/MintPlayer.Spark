import {
  boardById,
  boardCopperLayers,
  boardSpace,
  boardsOf,
  choosePartFootprint,
  cloneEntity,
  copperLayersOf,
  eraseCommand,
  headerCommand,
  implementationOf,
  Insert,
  PcbConnection,
  PcbContact,
  PcbLayerRole,
  PcbPad,
  PcbPartBoard,
  PcbPartFootprint,
  PcbPlug,
  PcbSheetBoard,
  PcbStack,
  PcbStackBoard,
  recordValueOf,
  replaceCommand,
  sendSheet,
  type CadDocument,
  type Command,
  type Entity,
  type PcbBoard,
  type PcbDesign,
  type PcbImplementation,
  type PcbPart,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import {
  addFootprint,
  deleteBoardPlan,
  deleteImplementationPlan,
  divideCopper,
  fillNewInsert,
  newBoardPlan,
  newImplementationPlan,
  renameBoardPlan,
  renameImplementationPlan,
  type BoardsChange,
  type NewBoard,
  type PlanRefusal,
  type TakenLayout,
} from '@mintplayer/mercator-snap';
import type { PcbLayoutFacts } from '../annotate/annotation.protocol';
import type { PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import type { ViewRequest } from '../view.protocol';
import { numberInsert } from './annotation-modify';
import { designSchematic, padNetsOf, padNumbers } from './pcb-board';
import { addToBoard, copiesOf } from './pcb-board-edits';
import { ownerEntities, readBoard, type BoardModel } from './pcb-board-items';
import { stackCommand } from './pcb-board-setup';
import { documentFor, oneStep, store } from './sheet-modify';

// The boards of a design and the ways it is built, changed (docs/mercator_multi_board_PRD.md D2, D38, D42, D43): the plans of the snap library
// run on a document that holds what they touch, as a sheet's do, and what stands on a board copied or taken over from another.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

const hex = (handle: number): string => handle.toString(16).toUpperCase();
const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
const refused = (plan: Command | PlanRefusal): plan is PlanRefusal => 'refused' in plan;

const documentNow = (host: StylesHost): CadDocument => host.view.builder.entities([]).document;
const headerNow = (host: StylesHost): RecordObject | undefined => host.view.contentHead.document['header'] as RecordObject | undefined;

const spaceOwner = (document: CadDocument, board: PcbBoard): string | null => {
  const space = boardSpace(document, board);
  return space === null ? null : hex(space.handle);
};

/** A change to the boards, as one undoable step; the message when it is refused. */
export async function boardsModify(host: StylesHost, request: ModifyRequest, change: BoardsChange, shown: PcbBoard): Promise<string | null> {
  const started = performance.now();
  const context = { host, request, started, said: [] as string[] };
  const design = documentNow(host).header.pcb!;
  const mark = host.view.history.last;
  /** A plan run on the drawing's head with what stands in these spaces, and stored. */
  const planned = async (owners: readonly string[], plan: (document: CadDocument) => Command | PlanRefusal): Promise<string | null> => {
    const { document, seed } = await documentFor(context, owners, []);
    const command = plan(document);
    if (refused(command)) return `pcbBoard${capital(command.refused)}`;
    await store(context, document, seed, command);
    return null;
  };
  const ownersOf = (boards: readonly PcbBoard[]): string[] => boards.flatMap((board) => spaceOwner(documentNow(host), board) ?? []);

  if (change.do === 'new') {
    const implementation = change.implementation ?? implementationOf(design, shown)?.id ?? 0;
    const before = new Set(design.boards.map(({ id }) => id));
    const refusal = await planned([], (document) => newBoardPlan(document, implementation, change.board));
    if (refusal !== null) return refusal;
    await layersFor(host, request, before, change.board.copperLayers);
    oneStep(host, mark);
    return null;
  }
  if (change.do === 'rename') return planned([], (document) => renameBoardPlan(document, change.board, change.name));
  if (change.do === 'delete') {
    const board = boardById(design, change.board);
    return planned(board === null ? [] : ownersOf([board]), (document) => deleteBoardPlan(document, change.board));
  }
  if (change.do === 'newImplementation') return newImplementation(host, request, change, planned);
  if (change.do === 'renameImplementation') return planned([], (document) => renameImplementationPlan(document, change.implementation, change.name));
  if (change.do === 'deleteImplementation') {
    const gone = design.implementations.find(({ id }) => id === change.implementation);
    return planned(gone === undefined ? [] : ownersOf(boardsOf(design, gone)), (document) => deleteImplementationPlan(document, change.implementation));
  }

  // What follows changes the design's own data, and what stands on one board.
  const name = request.name;
  const header = headerNow(host);
  let command = emptyCommand(name);
  if (change.do === 'color') {
    const board = boardById(design, change.board);
    if (board === null || board.color === change.color) return null;
    board.color = change.color;
  } else if (change.do === 'sheet') {
    const implementation = implementationOf(design, shown);
    if (implementation === null) return 'pcbBoardUnknown';
    sendSheet(implementation, change.sheet, change.board);
  } else if (change.do === 'footprint') {
    const implementation = implementationOf(design, shown);
    if (implementation === null) return 'pcbBoardUnknown';
    const parts = await asked(host, change.parts);
    if (change.library !== undefined) {
      const made = host.payloadBlocks?.(change.library.payload, name);
      if (made !== undefined) command = joined(command, made);
      for (const component of design.components) if (parts.some((part) => part.component === component.id)) addFootprint(component, change.library);
    }
    for (const { id, component, footprint } of parts) {
      const known = design.components.find((candidate) => candidate.id === component)?.footprints.some(({ block }) => block === change.footprint) === true;
      if (known) choosePartFootprint(implementation, id, change.footprint, footprint);
    }
  } else {
    const from = boardById(design, change.from);
    if (from === null || from === shown) return 'pcbBoardUnknown';
    if (shown.frozen) return 'pcbFrozen';
    command = await takeLayoutCommand(host, documentNow(host), from, shown, name, change);
  }
  await finish(host, request, joined(command, headerCommand(name, header, { pcb: recordValueOf(design) }, [])), started, []);
  return null;
}

/** The parts with these ids, as the schematic has them. */
async function asked(host: StylesHost, ids: readonly number[]): Promise<PcbPart[]> {
  const { parts } = await designSchematic(host, documentNow(host));
  return ids.flatMap((id) => parts.get(id) ?? []);
}

async function finish(host: StylesHost, request: ModifyRequest, command: Command, started: number, said: string[]): Promise<void> {
  const recorded = host.recorded(await host.associated(request.owner, command));
  await host.applyEdit(recorded.operations, host.view.layoutOwners, started, [], said);
}

/** The copper layers a new board wants that the drawing has not yet (D5), as a command of their own. */
async function layersFor(host: StylesHost, request: ModifyRequest, before: ReadonlySet<number>, wanted: number): Promise<void> {
  const document = documentNow(host);
  const design = document.header.pcb!;
  const made = design.boards.find(({ id }) => !before.has(id));
  if (made === undefined || wanted <= copperLayersOf(document).length) return;
  const header = headerNow(host);
  const setup = { copper: wanted, thickness: made.rules.boardThickness, finish: made.rules.surfaceFinish, weights: [] };
  const { command } = await stackCommand(host, document, design, made, setup, request.name);
  await finish(host, request, joined(command, headerCommand(request.name, header, { pcb: recordValueOf(design) }, [])), performance.now(), []);
}

/** A new way to build the design (D42): one empty board, or a copy of another implementation with what stands on its boards. */
async function newImplementation(
  host: StylesHost,
  request: ModifyRequest,
  { name, copyOf, board }: Extract<BoardsChange, { do: 'newImplementation' }>,
  planned: (owners: readonly string[], plan: (document: CadDocument) => Command | PlanRefusal) => Promise<string | null>,
): Promise<string | null> {
  const design = documentNow(host).header.pcb!;
  const source = copyOf === undefined ? undefined : design.implementations.find(({ id }) => id === copyOf);
  if (copyOf !== undefined && source === undefined) return 'pcbBoardUnknown';
  const from = source === undefined ? [] : boardsOf(design, source);
  const boards: NewBoard[] = source === undefined ? [board] : from.map((each) => ({ name: each.name, copperLayers: each.copperLayers, like: each.id }));
  const mark = host.view.history.last;
  const before = new Set(design.boards.map(({ id }) => id));
  const refusal = await planned([], (document) => newImplementationPlan(document, name, boards));
  if (refusal !== null) return refusal;
  if (source === undefined) {
    await layersFor(host, request, before, board.copperLayers);
    oneStep(host, mark);
    return null;
  }

  const document = documentNow(host);
  const now = document.header.pcb!;
  const header = headerNow(host);
  const made = now.implementations.find(({ boards: ids }) => ids.some((id) => !before.has(id)))!;
  const original = now.implementations.find(({ id }) => id === source.id)!;
  const idOf = new Map(original.boards.map((id, at) => [id, made.boards[at]]));
  made.parts = original.parts.map(({ part, board: at }) => Object.assign(new PcbPartBoard(), { part, board: idOf.get(at) ?? at }));
  made.sheets = original.sheets.map(({ sheet, board: at }) => Object.assign(new PcbSheetBoard(), { sheet, board: idOf.get(at) ?? at }));
  made.footprints = original.footprints.map(({ part, footprint }) => Object.assign(new PcbPartFootprint(), { part, footprint }));
  const plugs = copyConnections(now, original, made, idOf);
  let command = emptyCommand(request.name);
  for (const [was, is] of idOf) {
    const [old, target] = [boardById(now, was)!, boardById(now, is)!];
    target.color = old.color;
    target.copperThickness = [...old.copperThickness];
    command = joined(command, await copyOfBoard(host, document, old, target, request.name, plugs));
  }
  await finish(host, request, joined(command, headerCommand(request.name, header, { pcb: recordValueOf(now) }, [])), performance.now(), []);
  oneStep(host, mark);
  return null;
}

/** The connections of one implementation in another, between its own boards (D42): each connector a part of its own. Gives the new part of each. */
function copyConnections(design: PcbDesign, from: PcbImplementation, to: PcbImplementation, boards: ReadonlyMap<number, number>): Map<number, number> {
  const parts = new Map<number, number>();
  const stackIds = new Map(from.stacks.map(({ id }) => [id, design.nextId++]));
  const boardOf = (id: number): number => boards.get(id) ?? id;
  to.stacks = from.stacks.map((stack) =>
    Object.assign(new PcbStack(), stack, { id: stackIds.get(stack.id), boards: stack.boards.map((at) => Object.assign(new PcbStackBoard(), at, { board: boardOf(at.board) })) }),
  );
  to.connections = from.connections.map((connection) =>
    Object.assign(new PcbConnection(), connection, {
      id: design.nextId++,
      stack: stackIds.get(connection.stack) ?? 0,
      contacts: connection.contacts.map((contact) => Object.assign(new PcbContact(), contact)),
      plugs: connection.plugs.map((plug) => {
        parts.set(plug.part, design.nextId++);
        return Object.assign(new PcbPlug(), plug, { part: parts.get(plug.part), board: boardOf(plug.board) });
      }),
    }),
  );
  return parts;
}

/** All that stands on a board, on another, its connectors as the parts `plugs` gives. The link of its edge to a drawing goes along, on the copies. */
async function copyOfBoard(host: StylesHost, document: CadDocument, from: PcbBoard, to: PcbBoard, name: string, plugs: ReadonlyMap<number, number>): Promise<Command> {
  const owner = spaceOwner(document, from);
  if (owner === null) return emptyCommand(name);
  const items = [...(await ownerEntities(host, owner))];
  const copies = items.map(([handle, { entity }]) => ({ handle, copy: cloneEntity(entity) }));
  for (const { copy } of copies) if (copy.pcb?.part != null) copy.pcb.part.id = plugs.get(copy.pcb.part.id) ?? copy.pcb.part.id;
  const command = addToBoard(host, document, to, name, copies.map(({ copy }) => ({ entity: copy, layer: copy.layer })));
  const handleOf = new Map(copies.map(({ handle, copy }) => [handle, hex(copy.handle)]));
  to.links = from.links.map((link) => {
    const made = Object.assign(Object.create(Object.getPrototypeOf(link)) as typeof link, link);
    made.shapes = link.shapes.map((shape) => Object.assign(Object.create(Object.getPrototypeOf(shape)) as typeof shape, shape, { copy: handleOf.get(shape.copy) ?? '' })).filter(({ copy }) => copy !== '');
    return made;
  });
  return command;
}

// ---- A layout taken over from another implementation (D43) ----

/** Where a footprint stands, for comparing two boards. */
const stanceOf = ({ insertPoint, rotation, xScale, yScale, pcb }: Insert): string =>
  [insertPoint.x, insertPoint.y, rotation, xScale, yScale].map((value) => value.toFixed(6)).join('/') + (pcb?.part?.bottom === true ? 'b' : 't');

interface TwoLayouts {
  readonly from: BoardModel;
  readonly to: BoardModel;
  /** The parts on both boards: their handles on each. */
  readonly both: readonly { readonly part: number; readonly designator: string; readonly from: string; readonly to: string }[];
}

async function twoLayouts(host: StylesHost, document: CadDocument, from: PcbBoard, to: PcbBoard): Promise<TwoLayouts> {
  const [source, target] = [await readBoard(host, document, from), await readBoard(host, document, to)];
  const at = new Map(source.footprints.map(({ handle, part }) => [part.id, handle]));
  const both = target.footprints.flatMap(({ handle, part }) => {
    const there = at.get(part.id);
    return there === undefined ? [] : [{ part: part.id, designator: part.designator, from: there, to: handle }];
  });
  return { from: source, to: target, both };
}

const read = (host: StylesHost, model: BoardModel, handles: Iterable<string>): Promise<PlacedCopy[]> =>
  copiesOf(host, [...handles].map((handle) => ({ handle, cell: model.cellOf.get(handle) ?? null })));

/** What taking a layout over would do (D43), said before anything moves. */
export async function layoutFacts(host: StylesHost, document: CadDocument, design: PcbDesign, to: PcbBoard, from: number): Promise<PcbLayoutFacts | null> {
  const source = boardById(design, from);
  if (source === null || source === to) return null;
  const layouts = await twoLayouts(host, document, source, to);
  const stands = async (model: BoardModel, side: 'from' | 'to') => {
    const copies = await read(host, model, layouts.both.map((each) => each[side]));
    return new Map(copies.map(({ records, entity }) => [records[0][0], stanceOf(entity as Insert)]));
  };
  const [was, is] = [await stands(layouts.from, 'from'), await stands(layouts.to, 'to')];
  const moving = layouts.both.filter((each) => was.get(each.from) !== is.get(each.to));
  const shared = new Set(layouts.both.map(({ to: handle }) => handle));
  return {
    from,
    moves: moving.map(({ designator }) => designator),
    same: layouts.both.length - moving.length,
    stays: layouts.to.footprints.filter(({ handle }) => !shared.has(handle)).map(({ part }) => part.designator),
  };
}

/** One piece of copper as its place and its net say it, whatever its handle. */
const copperKey = (model: BoardModel, handle: string): string | null => {
  const track = model.tracks.find((candidate) => candidate.handle === handle);
  const rounded = (values: readonly number[]): string => values.map((value) => value.toFixed(5)).join(',');
  if (track !== undefined) return `t/${track.layer}/${track.net}/${rounded([track.width, ...track.points])}`;
  const via = model.vias.find((candidate) => candidate.handle === handle);
  return via === undefined ? null : `v/${via.net}/${rounded([via.x, via.y, via.diameter, via.drill, via.from, via.to])}`;
};

/** A board's own shapes of the kinds a layout takes over beside its parts: its pours, or its edge with its holes. */
async function ownShapes(host: StylesHost, document: CadDocument, board: PcbBoard, wanted: (entity: Entity) => boolean): Promise<string[]> {
  const owner = spaceOwner(document, board);
  return owner === null ? [] : [...(await ownerEntities(host, owner))].filter(([, { entity }]) => wanted(entity)).map(([handle]) => handle);
}
const isEdge = (entity: Entity): boolean => entity instanceof PcbPad || entity.layer?.pcb?.role === PcbLayerRole.Outline;
const isPour = (entity: Entity): boolean => entity.pcb?.zone !== null && entity.pcb?.zone !== undefined;

/**
 * The command that gives the parts of `to` the places they have on `from` (D43), and by choice the copper between them, the edge with its holes, and
 * the rules. Parts that only `to` has stay where they are. A part with another footprint gets its place, and no tracks.
 */
async function takeLayoutCommand(host: StylesHost, document: CadDocument, from: PcbBoard, to: PcbBoard, name: string, taken: TakenLayout): Promise<Command> {
  const layouts = await twoLayouts(host, document, from, to);
  const styles = (style: string) => document.textStyles.get(style) ?? null;
  const sources = new Map((await read(host, layouts.from, layouts.both.map((each) => each.from))).map(({ records, entity }) => [records[0][0], entity as Insert]));
  const targets = await read(host, layouts.to, layouts.both.map((each) => each.to));
  const pairOf = new Map(layouts.both.map((each) => [each.to, each]));
  const alike = new Set<string>();
  const changed: PlacedCopy[] = [];
  for (const copy of targets) {
    const insert = copy.entity as Insert;
    const source = sources.get(pairOf.get(copy.records[0][0])!.from)!;
    const same = source.block === insert.block;
    if (same) alike.add(copy.records[0][0]);
    if (stanceOf(source) === stanceOf(insert)) continue;
    const values = new Map(insert.attributes.map((attribute) => [attribute.tagName.toUpperCase(), attribute.value]));
    Object.assign(insert, { insertPoint: source.insertPoint, rotation: source.rotation, xScale: source.xScale, yScale: source.yScale, layer: source.layer });
    const part = insert.pcb!.part!;
    part.bottom = source.pcb!.part!.bottom;
    if (same) {
      // Its texts too stand where they were put there, with the values this part has here.
      insert.attributes = (cloneEntity(source) as Insert).attributes;
      for (const attribute of insert.attributes) attribute.value = values.get(attribute.tagName.toUpperCase()) ?? attribute.value;
    } else fillNewInsert(insert, styles, values);
    part.padNets = padNetsOf(part.padNets.map(({ pad, net }) => [pad, net] as const).filter(([pad]) => insert.block === null || padNumbers(insert.block).includes(pad)));
    numberInsert(insert, () => host.view.seed.take());
    changed.push(copy);
  }
  let command = changed.length === 0 ? emptyCommand(name) : replaceCommand(name, changed);

  const arrives: string[] = [];
  const leaves: string[] = [];
  if (taken.copper) {
    const layers = boardCopperLayers(document, to).length;
    const bottom = layouts.from.copperCount - 1;
    const between = (model: BoardModel, handles: ReadonlySet<string>) =>
      divideCopper({ ...model, tracks: model.tracks.filter(({ kind }) => kind !== 'drawing') }, handles, (copper) => copper === 0 || copper === bottom || copper < layers - 1);
    const come = between(layouts.from, new Set(layouts.both.filter((each) => alike.has(each.to)).map((each) => each.from))).along;
    const there = between(layouts.to, new Set(layouts.both.map((each) => each.to)));
    const keyOf = new Map([...come].map((handle) => [copperKey(layouts.from, handle), handle]));
    const kept = new Set<string>();
    // What is the same on both boards stays as it is.
    for (const handle of new Set([...there.along, ...there.gone])) {
      const key = copperKey(layouts.to, handle);
      if (key !== null && keyOf.has(key)) kept.add(key);
      else leaves.push(handle);
    }
    arrives.push(...[...keyOf].filter(([key]) => key !== null && !kept.has(key)).map(([, handle]) => handle));
    arrives.push(...(await ownShapes(host, document, from, isPour)));
    leaves.push(...(await ownShapes(host, document, to, isPour)));
    leaves.push(...layouts.to.teardrops.map(({ handle }) => handle));
  }
  if (taken.outline) {
    arrives.push(...(await ownShapes(host, document, from, isEdge)));
    leaves.push(...(await ownShapes(host, document, to, isEdge)));
  }
  if (taken.rules) {
    Object.assign(to.rules, from.rules);
    if (from.copperLayers === to.copperLayers) to.copperThickness = [...from.copperThickness];
  }
  const gone = await read(host, layouts.to, leaves);
  if (gone.length > 0) command = joined(command, eraseCommand(name, gone.map(({ records }) => records)));
  const come = (await read(host, layouts.from, arrives)).map(({ entity }) => cloneEntity(entity));
  return come.length === 0 ? command : joined(command, addToBoard(host, document, to, name, come.map((entity) => ({ entity, layer: entity.layer }))));
}
