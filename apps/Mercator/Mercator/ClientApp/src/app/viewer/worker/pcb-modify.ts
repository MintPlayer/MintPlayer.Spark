import {
  addEntitiesCommand,
  boardAsked,
  boardOfSpace,
  boardSpace,
  currentLayer,
  headerCommand,
  implementationOf,
  Insert,
  layerOfRole,
  newEntitiesCommand,
  ownersOf,
  PcbExclusion,
  PcbInstrument,
  PcbLayerRole,
  PcbParameter,
  PcbPartInfo,
  PcbPinSwap,
  PcbRotationOffset,
  PcbShape,
  recordValueOf,
  replaceCommand,
  type CadDocument,
  type Command,
  type Entity,
  type PcbComponent,
  type PcbBoard,
  type PcbDesign,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import {
  addComponentCopy,
  annotate,
  applyMakers,
  buildInsert,
  changeConnection,
  componentOf,
  componentValue,
  connectorNames,
  DESIGNATOR_TAG,
  designatorText,
  fillNewInsert,
  insertSpec,
  isPcbDesign,
  newPart,
  nextDesignator,
  partFieldValues,
  pinBoards,
  proposedSimulation,
  refreshComponent,
  sheetsOf,
  sizesOf,
  storedBody3d,
  VALUE_PARAMETER,
  VALUE_TAG,
  type PcbChange,
  type PlacedGate,
  type StyleLookup,
} from '@mintplayer/mercator-snap';
import { changeInstrument, instrumentNames, sheetOfInstrument } from './pcb-instrument-edits';
import { currentBlocks } from '../styles/block-records';
import { type PlacedCopy } from '../styles/placed-copies';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import type { ViewRequest } from '../view.protocol';
import { numberInsert } from './annotation-modify';
import { arrangeCommand as arrangeEdit, newFootprint, placeOnBoard } from './pcb-arrange';
import { circuitOf, designPlan, designSchematic, offFootprint, onBoard, padNetsOf, padNumbers, placedParts, planOf } from './pcb-board';
import { changePartSettings, changeSimulation } from './pcb-simulation';
import { joinOnSheets } from './pcb-sheet-join';
import { addViaCommand, otherSideCommand, plateHolesCommand, viaSizesCommand } from './pcb-repairs';
import {
  applyRules,
  copiesOf,
  flipCommand as flipEdit,
  movePartsCommand as movePartsEdit,
  holeCommand as holeEdit,
  leadsDrawnAgain,
  outlineLinkCommand,
  outlineUpdateCommand,
  outlineShapesCommand,
  ripupCommand as ripupEdit,
  routeCommand as routeEdit,
  zoneCommand as zoneEdit,
} from './pcb-board-edits';
import { outlineCommand, stackCommand } from './pcb-board-setup';
import { boardSymbolCommand, completeSymbolCommand, openSymbols } from './pcb-board-symbols';
import { boardsModify } from './pcb-boards-modify';
import { partsBeside, sendCommand, sendRefusal, shapesInside } from './pcb-send';
import { advancedModify } from './pcb-advanced-modify';
import { dimensionsInUnit } from './annotations/worker-glue';
import { oneStep } from './sheet-modify';

// The worker's side of a PCB design's own changes (docs/mercator_pcb_PRD.md §5.5 C3, C6, C7): the copy of a component with its blocks,
// a placed gate, ANNOTATE and an excluded check. Each is one undoable command; the design's data (`header.pcb`) changes through a
// header operation in the same command.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

const documentOf = (view: Opened): CadDocument => view.builder.entities([]).document;
const stylesOf = (view: Opened): StyleLookup => (name) => documentOf(view).textStyles.get(name) ?? null;
const hex = (handle: number): string => handle.toString(16).toUpperCase();
const naturalOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

// The part the gates of the PLACE that is going on belong to, by component: a gate after the first is of the part placed last.
const lastParts = new WeakMap<Opened, Map<number, number>>();

/** The design's data as the head stores it, and the header record its command restores. */
function designOf(view: Opened): { design: PcbDesign; header: RecordObject | undefined } | null {
  const document = documentOf(view);
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return null;
  return { design, header: view.contentHead.document['header'] as RecordObject | undefined };
}

/** The header operation that stores the design as it now is (changed in place). */
const designCommand = (name: string, header: RecordObject | undefined, design: PcbDesign): Command => headerCommand(name, header, { pcb: recordValueOf(design) }, []);

/** The design's component a place is of: its own copy by id (command UI PRD D44), else the copy of the library component. */
const placedComponent = (design: PcbDesign, { component, libraryId }: { readonly component?: number; readonly libraryId: string }): PcbComponent | undefined =>
  component === undefined ? componentOf(design, libraryId) : design.components.find((candidate) => candidate.id === component);

async function finish(host: StylesHost, request: ModifyRequest, command: Command, started: number, said: string[]): Promise<void> {
  const recorded = host.recorded(await host.associated(request.owner, command));
  // A change on a sheet reaches the boards, and one on a board the sheets: every space it touches is drawn again.
  await host.applyEdit(recorded.operations, [...new Set([request.owner, ...ownersOf(recorded)])], started, [], said);
}

export async function pcbModify(host: StylesHost, request: ModifyRequest, change: PcbChange): Promise<void> {
  const started = performance.now();
  const said: string[] = [];
  const { view } = host;
  const held = designOf(view);
  const nothing = (message?: string): Promise<void> => host.applyEdit([], [], started, [], message === undefined ? [] : [message]);
  // §5.10 T6: a footprint drawing's 3D body, its part data's own; the only op that is not a design's.
  if (change.op.op === 'body3d') {
    const pcb = documentOf(view).header.pcb;
    if (pcb === null || pcb.kind !== 'Footprint') return nothing('pcbNotFootprint');
    pcb.part ??= new PcbPartInfo();
    pcb.part.body = storedBody3d(change.op.body);
    return finish(host, request, designCommand(request.name, view.contentHead.document['header'] as RecordObject | undefined, pcb), started, said);
  }
  if (held === null) return nothing('pcbNotDesign');
  const { design, header } = held;
  const board = boardAsked(documentOf(view), request.owner, change.board);
  if (board === null) throw new Error('A design has a board.');
  const op = change.op;
  const name = request.name;

  if (op.op === 'component') {
    // D5: a component is copied into the design once; its later library versions are C9's.
    if (componentOf(design, op.source.libraryId) !== undefined) return nothing();
    let command = emptyCommand(name);
    for (const payload of op.source.blocks) {
      const made = host.payloadBlocks?.(payload, name);
      if (made !== undefined) command = joined(command, made);
    }
    addComponentCopy(design, op.source);
    command = joined(command, designCommand(name, header, design));
    return finish(host, request, command, started, said);
  }

  if (op.op === 'place') {
    const component = placedComponent(design, op);
    const gate = component?.gates.find((g) => g.name === op.gate);
    const document = documentOf(view);
    const block = gate === undefined ? null : document.blockRecords.get(gate.symbolBlock);
    if (component === undefined || gate === undefined || block === null) return nothing('pcbComponentMissing');
    const owner = document.blockRecords.entries().find((record) => hex(record.handle) === request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
    // A gate goes on a sheet: a board's sync takes a placed part for a footprint (PLACE puts the footprint there, D26).
    if (boardOfSpace(document, owner.handle) !== null) return nothing('pcbSheetOnly');
    const parts = lastParts.get(view) ?? new Map<number, number>();
    lastParts.set(view, parts);
    const shape = newPart(design, component, gate.name, op.part ?? (op.first ? undefined : parts.get(component.id)));
    parts.set(component.id, shape.part!.id);
    // The design keeps the model it proposes now, so a later version of the rule changes no old simulation (simulation PRD D35, D37).
    component.simulation ??= proposedSimulation(component, document.blockRecords);
    if (op.part === undefined) {
      // Command UI PRD D51: numbered at once, as a part placed on the board is; the gates of one part share its number.
      const others = (await placedParts(host)).flatMap(({ entity }) => entity.pcb?.part ?? []);
      shape.part!.designator = others.find(({ id }) => id === shape.part!.id)?.designator ?? nextDesignator(component.prefix, new Set([...others.map(({ designator }) => designator), ...connectorNames(design)]));
    }
    // A part's footprint placed on the board first (D26) waits no more once its first gate is on a sheet: the same step clears its flag.
    let settled: PlacedCopy | undefined;
    if (op.part !== undefined) {
      // ADDUNIT (§5.9 A9): the gate is of a part on a sheet already, so it takes that part's designator, footprint, parameters and swaps.
      // A part waiting on the board (D26) gives its footprint's.
      const copies = (await placedParts(host)).filter(({ entity }) => entity.pcb?.part?.id === op.part);
      const onSheet = copies.find(({ entity }) => !onBoard(document, entity));
      settled = onSheet === undefined ? copies.find(({ entity }) => onBoard(document, entity) && entity.pcb?.part?.boardFirst === true) : undefined;
      const copy = (onSheet ?? settled)?.entity.pcb?.part;
      if (copy === undefined || copy === null) return nothing('pcbAddUnitNoPart');
      Object.assign(shape.part!, {
        designator: copy.designator,
        footprint: copy.footprint,
        bottom: onSheet === undefined ? false : copy.bottom,
        parameters: copy.parameters.map((parameter) => Object.assign(new PcbParameter(), { name: parameter.name, value: parameter.value })),
        // One object of the design is as good as another: it is written, never changed.
        simulation: onSheet === undefined ? null : copy.simulation,
        pinSwaps: copy.pinSwaps.map((swap) => Object.assign(new PcbPinSwap(), { a: swap.a, b: swap.b })),
      });
      if (settled !== undefined) settled.entity.pcb!.part!.boardFirst = false;
    }
    const values = { ...partFieldValues(block, component), [DESIGNATOR_TAG]: designatorText(shape.part!.designator, gate.name, component), [VALUE_TAG]: componentValue(component) };
    const insert = buildInsert(block, insertSpec(op.at, { rotation: op.rotation, values }), stylesOf(view));
    if (op.mirrored) {
      insert.xScale = -1;
      fillNewInsert(insert, stylesOf(view), new Map(Object.entries(values)));
    }
    insert.pcb = shape;
    // A part goes on the schematic's layer, whatever the current layer is (as a pin does, L6).
    const layer = layerOfRole(document, PcbLayerRole.Schematic) ?? currentLayer(document);
    addEntitiesCommand(name, [insert], owner, layer, view.seed);
    numberInsert(insert, () => view.seed.take());
    const added = newEntitiesCommand(name, [insert]);
    host.placeNew(request.owner, document, [insert], added.operations);
    let command = joined(added, designCommand(name, header, design));
    if (settled !== undefined) command = joined(command, replaceCommand(name, [settled]));
    return finish(host, request, command, started, said);
  }

  if (op.op === 'placeFirst') {
    // D26: PLACE on the board, a new part of the component with its first footprint and the next free number. Its pads have no net yet: it
    // waits for its gates, which PLACE on a sheet offers, and the sync keeps it meanwhile.
    const document = documentOf(view);
    const space = boardSpace(document, board);
    if (space === null) throw new Error(`Board ${board.id} has no space.`);
    const component = placedComponent(design, op);
    const footprint = component?.footprints[0]?.block;
    const block = footprint === undefined ? null : document.blockRecords.get(footprint);
    if (component === undefined || footprint === undefined || block === null) return nothing('pcbPlaceNoFootprint');
    const used = new Set([...(await placedParts(host)).map(({ entity }) => entity.pcb?.part?.designator), ...connectorNames(design)]);
    const part = Object.assign(newPart(design, component, '').part!, { designator: nextDesignator(component.prefix, used) });
    const insert = newFootprint(host, document, space, name, {
      component,
      part,
      block,
      at: [op.at[0], op.at[1]],
      rotation: op.rotation,
      bottom: op.bottom,
      padNets: padNetsOf([...new Set(padNumbers(block))].sort((a, b) => naturalOrder.compare(a, b)).map((pad) => [pad, 0] as const)),
    });
    insert.pcb!.part!.boardFirst = true;
    const added = newEntitiesCommand(name, [insert]);
    host.placeNew(hex(space.handle), document, [insert], added.operations);
    return finish(host, request, joined(added, designCommand(name, header, design)), started, said);
  }

  if (op.op === 'instrument') {
    const names = new Set((await instrumentNames(host)).values());
    const changed = (await copiesOf(host, request.entities)).filter(({ entity }) => entity instanceof PcbInstrument && changeInstrument(entity, op, names));
    if (changed.length === 0) return nothing();
    // On its own sheet, whichever is in front: the wires follow there when its terminals move.
    const sheet = (await sheetOfInstrument(host, request.entities[0].handle)) ?? request.owner;
    return finish(host, { ...request, owner: sheet }, replaceCommand(name, changed), started, said);
  }

  if (op.op === 'annotate') {
    const placed = await placedParts(host);
    const document = documentOf(view);
    const sheets = new Map(sheetsOf(document).map((layout, index) => [layout.associatedBlock === null ? '' : hex(layout.associatedBlock.handle), index + 1]));
    const components = new Map(design.components.map((component) => [component.id, component]));
    const gates: PlacedGate[] = placed.flatMap(({ entity }) => {
      const part = entity.pcb?.part;
      const component = part === undefined || part === null ? undefined : components.get(part.component);
      if (!(entity instanceof Insert) || part === null || part === undefined || component === undefined) return [];
      // The board's footprints are numbered with their part's gates, not by where they lie; a part waiting on the board for its gates
      // (D26) is numbered as itself, after the sheets, so ANNOTATE all never gives a sheet's part its number.
      if (onBoard(document, entity) && !part.boardFirst) return [];
      const sheet = sheets.get(entity.owner === null ? '' : hex(entity.owner.handle)) ?? Number.MAX_SAFE_INTEGER;
      return [{ part: part.id, sheet, x: entity.insertPoint.x, y: entity.insertPoint.y, prefix: component.prefix, designator: part.designator }];
    });
    const designators = annotate(gates, op.all, connectorNames(design));
    const changed = placed.filter(({ entity }) => entity.pcb?.part !== null && entity.pcb?.part !== undefined && designators.has(entity.pcb.part.id));
    if (changed.length === 0) return nothing('pcbAnnotateNothing');
    for (const { entity } of changed) {
      const part = entity.pcb!.part!;
      part.designator = designators.get(part.id)!;
      setDesignator(entity as Insert, designatorText(part.designator, part.gate, components.get(part.component)!));
    }
    // A part's footprint on the board takes its number too (§5.6 B2); the message counts the gates, and the parts waiting for theirs (D26).
    said.push(`pcbAnnotated:${changed.filter(({ entity }) => !onBoard(document, entity) || entity.pcb?.part?.boardFirst === true).length}`);
    return finish(host, request, replaceCommand(name, changed), started, said);
  }

  if (op.op === 'update') {
    // C9: each library version into the design, its copy pointed at its blocks, and every placed gate of it on its gate's block, with
    // its attributes made again from the new ATTDEFs, keeping their values. One command for them all. A block of the copy's own that
    // the library version names alike is redefined in place (followups PRD D3, #879): it keeps its name and handle, so the board's
    // footprints show the new definition where they stand and the BOM keeps its names; the page chose free names for the others.
    let command = emptyCommand(name);
    const updated = new Map<number, { oldFootprints: string[] }>();
    // An implementation's own choice of footprint names its block (multi-board PRD D42), and keeps it.
    const chosen = new Set(design.implementations.flatMap(({ footprints }) => footprints.map(({ footprint }) => footprint)));
    for (const source of op.sources) {
      const component = componentOf(design, source.libraryId);
      if (component === undefined) continue;
      const ownNames = new Set([...component.gates.map((gate) => gate.symbolBlock), ...component.footprints.map((choice) => choice.block)].map((block) => block.toUpperCase()));
      const own = documentOf(view)
        .blockRecords.entries()
        .filter((block) => ownNames.has(block.name.toUpperCase()));
      const current = await currentBlocks(host, own.map((block) => hex(block.handle)));
      const redefine = new Map(own.flatMap((block) => {
        const found = current.get(hex(block.handle));
        return found === undefined ? [] : [[block.name.toUpperCase(), found] as const];
      }));
      for (const payload of source.blocks) {
        const made = host.payloadBlocks?.(payload, name, redefine);
        if (made === undefined) continue;
        // In the open document ahead of the command, so the inserts below find the new definitions (as BLOCK's insert does).
        host.prepare(made);
        command = joined(command, made);
      }
      updated.set(component.id, { oldFootprints: component.footprints.map((choice) => choice.block) });
      refreshComponent(design, component, source, chosen);
    }
    if (updated.size === 0) return nothing('pcbComponentMissing');
    const document = documentOf(view);
    // A redefined block opens the document again from its records (`CellSceneBuilder.apply`), whose header is the head's: the design
    // as it was. The design changes in place ahead of its command, as every op here does, so the board's sync in the same command
    // plans against the refreshed components (followups PRD D2, S1).
    document.header.pcb = design;
    for (const component of design.components) {
      if (updated.has(component.id)) component.simulation ??= proposedSimulation(component, document.blockRecords);
    }
    const changed: PlacedCopy[] = [];
    for (const copy of await placedParts(host)) {
      const { entity } = copy;
      // The boards' footprints follow in the sync (§5.6 B2), which swaps a footprint whose part chose another.
      if (onBoard(document, entity)) continue;
      const part = entity.pcb?.part;
      const was = part === null || part === undefined ? undefined : updated.get(part.component);
      const component = was === undefined ? undefined : design.components.find((c) => c.id === part!.component);
      if (!(entity instanceof Insert) || part === null || part === undefined || was === undefined || component === undefined) continue;
      const gate = component.gates.find((g) => g.name === part.gate) ?? component.gates[0];
      const block = gate === undefined ? null : document.blockRecords.get(gate.symbolBlock);
      if (block === null) continue;
      const values = new Map(entity.attributes.map((attribute) => [attribute.tagName.toUpperCase(), attribute.value]));
      entity.block = block;
      fillNewInsert(entity, stylesOf(view), values);
      numberInsert(entity, () => view.seed.take());
      const at = was.oldFootprints.indexOf(part.footprint);
      part.footprint = component.footprints[at]?.block ?? component.footprints[0]?.block ?? '';
      changed.push(copy);
    }
    if (changed.length > 0) command = joined(command, replaceCommand(name, changed));
    said.push(`pcbUpdated:${updated.size}:${changed.length}`);
    return finish(host, request, joined(command, designCommand(name, header, design)), started, said);
  }

  if (op.op === 'simulation') {
    const changed = await changeSimulation(host, documentOf(view), design, op);
    if (changed === null) return nothing('pcbComponentMissing');
    const command = designCommand(name, header, design);
    return finish(host, request, changed.length === 0 ? command : joined(replaceCommand(name, changed), command), started, said);
  }

  if (op.op === 'partSettings') {
    const changed = await changePartSettings(host, documentOf(view), design, op);
    if (changed === null) return nothing('pcbComponentMissing');
    return changed.length === 0 ? nothing() : finish(host, request, joined(replaceCommand(name, changed), designCommand(name, header, design)), started, said);
  }

  if (op.op === 'simulationGround') {
    if (design.simulationGround === op.net) return nothing();
    design.simulationGround = op.net;
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'saved') {
    const component = componentOf(design, op.libraryId);
    if (component === undefined) return nothing('pcbComponentMissing');
    component.libraryModified = op.modified;
    component.changedLocally = false;
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'freeze') {
    // §5.6 B2 (D4): frozen, the board keeps its own nets; thawed, what waited is applied with the thaw, as one step: the board's
    // follower (pcb-followers.ts) runs on this command, as on every change of the design's data, and the board is no longer frozen.
    if (board.frozen === op.frozen) return nothing();
    board.frozen = op.frozen;
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'stack') {
    // §5.6 B1 (D9): the stack a preset's, the thickness and the finish, as one step; a layer that holds something stays.
    const { command, kept } = await stackCommand(host, documentOf(view), design, board, op.setup, name);
    if (kept.length > 0) said.push(`pcbStackKept:${kept.join(', ')}`);
    return finish(host, request, joined(command, designCommand(name, header, design)), started, said);
  }

  if (op.op === 'outline') {
    // §5.6 B1: the board's edge on the outline layer.
    return finish(host, request, outlineCommand(host, documentOf(view), board, op.vertices, name), started, said);
  }

  if (op.op === 'outlineShapes') {
    // Command UI PRD D38: what is drawn already becomes the board's edge.
    const { command, taken } = await outlineShapesCommand(host, documentOf(view), name, request.entities);
    return taken === 0 ? nothing('pcbOutlineShapesNone') : finish(host, request, command, started, said);
  }

  if (op.op === 'placeBoard') {
    // §5.6 B2: a part from the tray, its footprint on the board with its pads' nets.
    const { command, placed, said: why } = await placeOnBoard(host, documentOf(view), design, board, header, name, [op]);
    if (placed === 0) return nothing(why[0]);
    await finish(host, request, command, started, said);
    return sayPinsWithoutPad(host, board.id, [op.part]);
  }

  if (op.op === 'arrange') {
    // Command UI PRD D45: Place all, as one step.
    const { command, said: why } = await arrangeEdit(host, documentOf(view), design, board, header, name, op);
    if (command.operations.length === 0) return nothing(why[0] ?? 'pcbMoveNoParts');
    await finish(host, request, command, started, [...said, ...why]);
    return sayPinsWithoutPad(host, board.id, op.place.map(({ part }) => part));
  }

  if (op.op === 'route') {
    // §5.6 B5: a route, or a drag, as one step: its tracks and vias, and the tracks it shoved.
    if (op.tracks.length === 0 && op.vias.length === 0 && op.moved.length === 0) return nothing();
    const route = await routeEdit(host, documentOf(view), board, name, op.net, op.tracks, op.vias, op.moved);
    if (op.joins === undefined) return finish(host, request, route, started, said);
    // Command UI PRD D48: a track that makes two nets one joins them on the schematic too, in the same step.
    const join = await joinOnSheets(host, documentOf(view), design, board, name, op.joins);
    if (join === null) return finish(host, request, route, started, [...said, 'pcbRouteNotJoined']);
    return finish(host, request, joined(route, join.command), started, [...said, `pcbRouteJoined:${join.net}`]);
  }

  if (op.op === 'zone') {
    // §5.6 B6 (D12): a pour, filled by the worker from its outline and rules.
    if (!design.nets.some((net) => net.id === op.zone.net) && op.zone.net !== 0) return nothing('pcbNetMissing');
    return finish(host, request, zoneEdit(host, documentOf(view), board, name, op.vertices, op.zone), started, said);
  }

  if (op.op === 'flip') {
    // §5.6 B4 (D9): footprints to the other side.
    const { command, flipped, stay } = await flipEdit(host, documentOf(view), board, name, request.entities);
    if (stay.length > 0) said.push(`pcbConnectorSide:${stay.join(', ')}`);
    return flipped === 0 ? nothing(said[0] ?? 'pcbFlipNothing') : finish(host, request, command, started, said);
  }

  if (op.op === 'moveParts') {
    // Command UI PRD D43: parts moved with their tracks, as one step. A connector follows its cut-out while a sheet is shown too (D57).
    const { command, moved } = await movePartsEdit(host, documentOf(view), board, name, op);
    return moved === 0 ? nothing('pcbMoveNoParts') : finish(host, request, command, started, said);
  }

  if (op.op === 'ripup') {
    // Followups PRD D7 (#884): tracks and vias taken off, as one step.
    const { command, removed } = await ripupEdit(host, documentOf(view), board, name, op.scope, request.entities);
    return removed === 0 ? nothing('pcbRipupNothing') : finish(host, request, command, started, [...said, `pcbRipupDone:${removed}`]);
  }

  if (op.op === 'hole') {
    // §5.6 B8: a mounting hole.
    return finish(host, request, holeEdit(host, documentOf(view), board, name, op.at, op.drill), started, said);
  }

  if (op.op === 'outlineLink') {
    // §5.8 J6 (D22): the board's edge, cut-outs and holes from a drawing's shapes, and the link, as one step.
    const made = outlineLinkCommand(host, documentOf(view), board, name, op.source, op.shapes);
    if (made.operations.length === 0) return nothing('pcbOutlineLinkedAlready');
    return finish(host, request, joined(made, designCommand(name, header, design)), started, said);
  }

  if (op.op === 'outlineUpdate') {
    // §5.8 J6: the copies follow the drawing; one step of the board's own undo.
    const link = board.links.find((candidate) => candidate.sourceId === op.sourceId);
    if (link === undefined || link.frozen || link.modified === op.modified) return nothing();
    const moved = await outlineUpdateCommand(host, documentOf(view), board, name, op.sourceId, op.modified, op.shapes);
    said.push('pcbOutlineUpdated');
    return finish(host, request, joined(moved, designCommand(name, header, design)), started, said);
  }

  if (op.op === 'outlineFreeze' || op.op === 'outlineDetach') {
    // §5.8 J5, J7: the link frozen or taken up again, or let go with its copies left as the board's own.
    const link = board.links.find((candidate) => candidate.sourceId === op.sourceId);
    if (link === undefined) return nothing();
    if (op.op === 'outlineDetach') board.links = board.links.filter((candidate) => candidate !== link);
    else if (link.frozen === op.frozen) return nothing();
    else link.frozen = op.frozen;
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'rules') {
    // §5.6 B7 (D13): the sizes and the net classes, in the design's data.
    applyRules(design, board, op.rules);
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'maker') {
    // docs/mercator_pcb_capabilities_PRD.md C-D2: who makes the boards, all that follow in one step.
    if (op.choice === undefined && op.boards.length === 0) return nothing();
    const replated = applyMakers(design, op.choice ?? null, op.boards);
    let command = designCommand(name, header, design);
    for (const each of replated) command = joined(command, await leadsDrawnAgain(host, documentOf(view), each, name));
    return finish(host, request, command, started, said);
  }

  if (op.op === 'sizes') {
    // docs/mercator_pcb_quality_PRD.md Q-D21e: what the board's copper is drawn with from now on.
    if (JSON.stringify({ ...sizesOf(board.rules), ...op.sizes }) === JSON.stringify(sizesOf(board.rules))) return nothing();
    Object.assign(board.rules, op.sizes);
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'repair') {
    // docs/mercator_pcb_quality_PRD.md Q-D18, Q-D21d: what the Checks window offers beside an error.
    if (op.repair === 'viaSizes') {
      const sized = await viaSizesCommand(host, documentOf(view), design, board, name);
      return sized === null ? nothing() : finish(host, request, sized.command, started, [...said, `pcbViasSized:${sized.count}`]);
    }
    const [repaired, blocked] =
      op.repair === 'otherSide'
        ? [await otherSideCommand(host, documentOf(view), design, board, name, op.handles), 'pcbOtherSideBlocked']
        : op.repair === 'addVia'
          ? [await addViaCommand(host, documentOf(view), design, board, name, op.handles), 'pcbAddViaBlocked']
          : [await plateHolesCommand(host, documentOf(view), board, name, op.repair === 'plateAll' ? null : op.handles), undefined];
    return repaired === null ? nothing(blocked) : finish(host, request, repaired, started, said);
  }

  if (op.op === 'units') {
    // §5.6 B9 (D10): the board's grid and the design's display unit, each its own setting; a grid that is none is refused.
    if (!(op.grid > 0) || !Number.isFinite(op.grid)) return nothing();
    if (design.grid === op.grid && design.gridUnit === op.gridUnit && design.displayUnit === op.displayUnit) return nothing();
    const unitChanged = design.displayUnit !== op.displayUnit;
    design.grid = op.grid;
    design.gridUnit = op.gridUnit;
    design.displayUnit = op.displayUnit;
    const mark = view.history.last;
    await finish(host, request, designCommand(name, header, design), started, said);
    // §5.9 A8: the dimensions measure in the display unit; one undo takes back the unit and them.
    if (unitChanged) {
      await dimensionsInUnit(host, name, op.displayUnit);
      oneStep(host, mark);
    }
    return;
  }

  if (op.op === 'parameters') {
    // §5.7 F5 (D19): the BOM editor sets a parameter on every copy of a part (its gates on the sheets and its footprint on the board),
    // as one step; Value shows in the VALUE attribute too, which falls back to the component's when the part's is dropped.
    const byPart = new Map<number, { name: string; value: string }[]>();
    for (const change of op.changes) {
      const name = change.name.trim();
      if (name === '') continue;
      byPart.set(change.part, [...(byPart.get(change.part) ?? []), { name, value: change.value.trim() }]);
    }
    const changed: PlacedCopy[] = [];
    for (const copy of await placedParts(host)) {
      const part = copy.entity.pcb?.part;
      const wanted = part === null || part === undefined ? undefined : byPart.get(part.id);
      if (part === null || part === undefined || wanted === undefined) continue;
      let differs = false;
      for (const { name: key, value } of wanted) {
        const at = part.parameters.findIndex((parameter) => parameter.name.toLowerCase() === key.toLowerCase());
        const before = at < 0 ? '' : part.parameters[at].value;
        if (before === value) continue;
        differs = true;
        if (value === '') part.parameters.splice(at, 1);
        else if (at < 0) part.parameters.push(Object.assign(new PcbParameter(), { name: key, value }));
        else part.parameters[at].value = value;
        if (key.toLowerCase() === VALUE_PARAMETER.toLowerCase() && copy.entity instanceof Insert) {
          const component = componentOfPart(design, copy.entity);
          setValue(copy.entity, value !== '' ? value : component === undefined ? '' : componentValue(component));
        }
      }
      if (differs) changed.push(copy);
    }
    if (changed.length === 0) return nothing();
    return finish(host, request, replaceCommand(name, changed), started, said);
  }

  if (op.op === 'fab') {
    // §5.7 F4: the fab chosen and the turns per footprint stay in the design, for the next files, each fab with turns of its own; a turn of 0 counts,
    // in place of the one the fab's parts are known to need.
    const offsets = [
      ...design.rotationOffsets.filter(({ fab }) => fab !== op.fab),
      ...op.rotationOffsets
        .filter((offset) => offset.footprint !== '' && Number.isFinite(offset.degrees))
        .map((offset) => Object.assign(new PcbRotationOffset(), { fab: op.fab, footprint: offset.footprint, degrees: ((offset.degrees % 360) + 360) % 360 })),
    ];
    const made = design.boards.filter(({ id }) => op.boards.includes(id));
    // What the maker takes is no choice of the board's.
    const turned = ({ rules }: PcbBoard): string => (op.bottomParts === rules.bottomParts ? '' : op.bottomParts);
    const same =
      made.every((each) => each.fab === op.fab && each.bottomParts === turned(each)) &&
      design.rotationOffsets.length === offsets.length &&
      design.rotationOffsets.every((offset, at) => offset.fab === offsets[at].fab && offset.footprint === offsets[at].footprint && offset.degrees === offsets[at].degrees);
    // C-D3: from here on these boards are what was ordered, whatever is chosen above them.
    const pinned = pinBoards(made, new Date().toISOString().slice(0, 10));
    if (same && !pinned) return nothing();
    for (const each of made) Object.assign(each, { fab: op.fab, bottomParts: turned(each) });
    design.rotationOffsets = offsets;
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'boards') {
    // Multi-board PRD D2, D42, D43: the boards and the ways the design is built.
    const refusal = await boardsModify(host, request, op.change, board);
    if (refusal !== null) return nothing(refusal);
    return op.change.do === 'footprint' ? sayPinsWithoutPad(host, board.id, op.change.parts) : undefined;
  }

  if (op.op === 'boardSymbol') {
    // Multi-board PRD D44: the selected wires may lead to another board from here on.
    const { command, symbols, short } = await boardSymbolCommand(host, documentOf(view), design, name, new Set(request.entities.map(({ handle }) => handle)));
    if (short > 0) said.push(`pcbBoardSymbolShort:${short}`);
    if (symbols === 0) return nothing(said[0] ?? 'pcbBoardSymbolNoWires');
    await finish(host, request, command, started, said);
    return sayOpenSymbols(host);
  }

  if (op.op === 'completeSymbol') {
    const completed = await completeSymbolCommand(host, documentOf(view), design, name, op.handle);
    if (typeof completed === 'string') return nothing(completed);
    const { command, symbols, failed } = completed;
    if (failed.length > 0) said.push(`pcbSendNotCut:${[...new Set(failed)].join(', ')}`);
    if (symbols === 0) return nothing(said[0]);
    await finish(host, request, command, started, said);
    return sayOpenSymbols(host);
  }

  if (op.op === 'send') {
    // Multi-board PRD D8: parts to another board, or to one made for them, as one step.
    const mark = view.history.last;
    let target = op.board;
    if (typeof target !== 'number') {
      const before = new Set(design.boards.map(({ id }) => id));
      const refusal = (await sendRefusal(host, documentOf(view), design, board, op.parts, op.cut)) ?? await boardsModify(host, request, { do: 'new', board: target }, board);
      if (refusal !== null) return nothing(refusal);
      target = designOf(view)!.design.boards.find(({ id }) => !before.has(id))!.id;
    }
    const now = designOf(view)!;
    const from = now.design.boards.find(({ id }) => id === board.id)!;
    const sent = await sendCommand(host, documentOf(view), now.design, from, now.header, name, { parts: op.parts, board: target, cut: op.cut });
    if (typeof sent === 'string') await nothing(sent);
    else await finish(host, request, sent.command, started, [...said, `pcbSent:${sent.sent}`, ...sent.said]);
    if (typeof op.board !== 'number') oneStep(host, mark);
    return;
  }

  if (op.op === 'splitOutline') {
    // Multi-board PRD F1: a second outline beside the edge is a board of its own, with what stands in it, as one step.
    if (board.frozen) return nothing('pcbFrozen');
    const found = await partsBeside(host, documentOf(view), board);
    if (found === null) return nothing('pcbNoOutlineBeside');
    const mark = view.history.last;
    const before = new Set(design.boards.map(({ id }) => id));
    const refusal =
      (found.parts.length === 0 ? null : await sendRefusal(host, documentOf(view), design, board, found.parts, true)) ??
      (await boardsModify(host, request, { do: 'new', board: { name: op.name, copperLayers: board.copperLayers, copperBottom: board.copperBottom, like: board.id } }, board));
    if (refusal !== null) return nothing(refusal);
    const made = (now: PcbDesign): PcbBoard => now.boards.find(({ id }) => !before.has(id))!;
    const was = (now: PcbDesign): PcbBoard => now.boards.find(({ id }) => id === board.id)!;
    if (found.parts.length > 0) {
      const now = designOf(view)!;
      const sent = await sendCommand(host, documentOf(view), now.design, was(now.design), now.header, name, { parts: found.parts, board: made(now.design).id, cut: true });
      if (typeof sent === 'string') await nothing(sent);
      else await finish(host, request, sent.command, started, [...said, `pcbSent:${sent.sent}`, ...sent.said]);
    }
    const { design: now } = designOf(view)!;
    await finish(host, request, await shapesInside(host, documentOf(view), was(now), made(now), found.outline, name), started, []);
    oneStep(host, mark);
    return;
  }

  if (op.op === 'connection') {
    // Multi-board PRD D17: the boards' followers work out the rest of the change (D11, D37).
    const implementation = implementationOf(design, board);
    // Both connectors come in this step, so one undo takes both away, also when another tab is editing one of the boards.
    const { change: asked } = op;
    if (asked.do === 'new') view.parts.needBoards(design.boards.filter(({ id }) => asked.boards.includes(id)));
    // The window shows the plan, which the design has only when its last change could make it: the change starts from what is shown.
    const planned = planOf(await designPlan(host, documentOf(view), design), board)?.wiring?.plan;
    if (implementation !== null && planned !== undefined) Object.assign(implementation, { connections: [...planned.connections], stacks: [...planned.stacks] });
    const refusal = implementation === null ? 'unknown' : changeConnection(implementation, op.change, () => design.nextId++);
    if (refusal !== null) return nothing(`pcbConnection${refusal.charAt(0).toUpperCase()}${refusal.slice(1)}`);
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  if (op.op === 'netMarks') {
    // Multi-board PRD D44: a supply holds no parts together, and a net that is kept never leads to another board by a proposal.
    const marked = new Set(op.nets);
    const wanted = Object.fromEntries(Object.entries({ supply: op.supply, keep: op.keep, current: op.current }).filter(([, value]) => value !== undefined));
    const changed = design.nets.filter((net) => marked.has(net.name) && Object.entries(wanted).some(([key, value]) => net[key as 'supply' | 'keep' | 'current'] !== value));
    if (changed.length === 0) return nothing();
    for (const net of changed) Object.assign(net, wanted);
    return finish(host, request, designCommand(name, header, design), started, said);
  }

  // P6 (§5.9): advanced layout's own changes.
  if (op.op !== 'exclude') {
    const made = await advancedModify({ host, document: documentOf(view), design, board, owner: request.owner, name, said, designCommand: () => designCommand(name, header, design) }, op);
    return typeof made === 'string' ? nothing(made) : made === null ? nothing() : finish(host, request, made, started, said);
  }

  // C7: a check the user excluded, with the reason, kept in the design, or in the board it is about; a null reason takes the exclusion back.
  const checked = op.ofBoard ? board : design;
  const kept = checked.exclusions.filter((exclusion) => exclusion.key !== op.key);
  checked.exclusions = op.reason === null ? kept : [...kept, Object.assign(new PcbExclusion(), { key: op.key, reason: op.reason })];
  return finish(host, request, designCommand(name, header, design), started, said);
}

/** Says which symbols do not part the circuit yet, and what still joins their sides (multi-board PRD D44). */
async function sayOpenSymbols(host: StylesHost): Promise<void> {
  const document = documentOf(host.view);
  const read = await designSchematic(host, document);
  const designatorOf = (part: number): string => read.parts.get(part)?.designator ?? '';
  for (const { state } of openSymbols(circuitOf(read, document.header.pcb!), read.index).slice(0, 3)) {
    if (state.samePart !== null) host.post({ type: 'said', message: `pcbBoardSymbolSamePart:${designatorOf(state.samePart)}` });
    for (const { name, from, to } of state.joins.slice(0, 5)) host.post({ type: 'said', message: `pcbBoardSymbolOpen:${name.replaceAll(':', ' ')}:${designatorOf(from)}:${designatorOf(to)}` });
  }
}

/** Names the wired pins of these parts that have no pad on the footprint they have on a board now: a few, as the electrical check lists them all. */
async function sayPinsWithoutPad(host: StylesHost, board: number, parts: readonly number[]): Promise<void> {
  if (parts.length === 0) return;
  const document = documentOf(host.view);
  const design = document.header.pcb!;
  const shown = design.boards.find(({ id }) => id === board);
  const implementation = shown === undefined ? null : implementationOf(design, shown);
  const asked = new Set(parts);
  const clean = (text: string): string => text.replaceAll(':', ' ');
  for (const { designator, number, footprint } of offFootprint(document, design, await designSchematic(host, document), implementation).filter(({ part }) => asked.has(part)).slice(0, 5)) {
    host.post({ type: 'said', message: `pcbPinNoPad:${clean(designator)}:${clean(number)}:${clean(footprint)}` });
  }
}

/** A placed gate's or footprint's VALUE attribute shows `text` (§5.7 F5). */
function setValue(insert: Insert, text: string): void {
  for (const attribute of insert.attributes) if (attribute.tagName.toUpperCase() === VALUE_TAG) attribute.value = text;
}

/** A placed gate's DESIGNATOR attribute shows `text`. */
function setDesignator(insert: Insert, text: string): void {
  for (const attribute of insert.attributes) if (attribute.tagName.toUpperCase() === DESIGNATOR_TAG) attribute.value = text;
}

/** The component of a placed gate, for the panel and the netlist. */
export const componentOfPart = (design: PcbDesign, entity: Entity): PcbComponent | undefined => {
  const part = entity.pcb?.part;
  return part === null || part === undefined ? undefined : design.components.find((component) => component.id === part.component);
};
