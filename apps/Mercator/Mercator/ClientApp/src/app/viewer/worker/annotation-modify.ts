import {
  AttributeDefinition,
  addEntitiesCommand,
  boardAsked,
  currentLayer,
  Insert,
  newEntitiesCommand,
  PcbPin,
  ownersOf,
  recordKeyValues,
  referenceKey,
  replaceCommand,
  STYLE_APP,
  type BlockRecord,
  type CadDocument,
  type Command,
  type Entity,
  type PcbBoard,
  type RecordObject,
  toRecords,
} from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import {
  attributeDefinitionsOf,
  attributeSpecOf,
  attributeTable,
  baseShift,
  blockBaseCommand,
  blockInfoOf,
  blockRemovePlan,
  blockRenameCommand,
  buildInsert,
  changeAttributeDefinition,
  currentTextStyleCommand,
  defineAttribute,
  fieldOf,
  fieldValues,
  FIELD_APP,
  fillValues,
  holders,
  inCurrentStyle,
  insertSpec,
  pinsOffGrid,
  makeBlockPlan,
  rescalePaperText,
  setOwnValue,
  shiftShapes,
  pageSetupOf,
  sheetScaleOf,
  sheetsOf,
  sheetTemplateTexts,
  sheetTexts,
  syncInsert,
  textStyleChangeCommand,
  textStyleCreateCommand,
  textStyleRemovePlan,
  textStyleRenameCommand,
  textStyleSpecOf,
  titleBlockCandidates,
  titleBlockShapes,
  unitsPerMetreOf,
  VALUE_TAG,
  isPcbDesign,
  body3dSettings,
  type AnnotationChange,
  type AttributeSpec,
  type BlockOp,
  type Modification,
  type PropertyTables,
  type SelectedEntity,
  type StyleLookup,
  type TextStyleOp,
} from '@mintplayer/mercator-snap';
import { isAnnotationChange } from '../annotate/annotation-kinds';
import { editLayerFor } from '../layer-mode-edit';
import { currentBlocks } from '../styles/block-records';
import { placedCopies, type PlacedCopy } from '../styles/placed-copies';
import { appIdAdd, placeBlock } from '../styles/styles-apply';
import { HEAD_PLACE, joined, emptyCommand, type StylesHost } from '../styles/styles-host';
import type { AnnotationAnswer, AnnotationFacts, AnnotationRequest, InsertValue, LinkFacts, PcbBoardChecked } from '../annotate/annotation.protocol';
import type { Opened } from '../view.worker';
import type { ViewRequest } from '../view.protocol';
import { pcbCheck, pcbDangling } from './pcb-check';
import { exportComponent, exportSimulation, pcbComponents } from './pcb-library';
import { pcbBoardState, pcbTrayChoice } from './pcb-board';
import { boardStack } from './pcb-board-setup';
import { linkFacts } from './document-links';
import { referenceAnchors } from './reference-links';
import { waitingTies } from './reference-ties';
import { enclosureFacts } from './enclosure';
import { pcbBoardView, pcbDrc } from './pcb-board-view';
import { pcbFootprintCheck } from './pcb-footprint-check';
import { arrangeFacts } from './pcb-arrange';
import { pcbProbe, pcbRouteBoard, pcbRulesFacts } from './pcb-probe';
import { pcbAdvancedAnswer } from './pcb-advanced-query';
import { stripPoints } from './strip-points';

// The worker's handling of the blocks, attributes and text styles (annotation PRD D17, M2, M6). The planners are in the snap library
// (`block-plans.ts`, `attributes.ts`, `text-styles.ts`, `title-block.ts`); this file reads the records they need, over all the cells
// where a drawing is only partly in memory, and applies what they plan as one undoable command each.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

const hex = (handle: number): string => handle.toString(16).toUpperCase();
const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

const documentOf = (view: Opened) => view.builder.entities([]).document;

const stylesOf =
  (view: Opened): StyleLookup =>
  (name) =>
    documentOf(view).textStyles.get(name) ?? null;

/** The blocks a user inserts: no anonymous one (`*`), as AutoCAD's own list. */
// A reference's block (PCB PRD §5.8 J5) is not the user's to insert or edit: its content is another document's.
const userBlocks = (view: Opened): BlockRecord[] => documentOf(view).blockRecords.entries().filter((block) => !block.name.startsWith('*') && block.link === null);

export { isAnnotationChange };

// ---- What the page knows ----

/** The blocks and text styles for the commands and the dialogs; the worker posts them when they change. */
export function annotationFacts(view: Opened): AnnotationFacts {
  const document = documentOf(view);
  const textStyles = [...view.styleRecords.values()].filter((record) => record.$t === 'TextStyle').map((record) => textStyleSpecOf(record, view.styles.appIds));
  return {
    blocks: userBlocks(view).map((block) => blockInfoOf(block)),
    textStyles,
    currentTextStyle: document.header.currentTextStyleName || null,
  };
}

// ---- The questions of the dialogs ----

export async function answerAnnotation(host: StylesHost, request: AnnotationRequest): Promise<void> {
  const view = host.view;
  const { query } = request;
  // The board a question about one is about: the page's, or the design's first.
  const boardOf = (document: CadDocument): PcbBoard | null => (isPcbDesign(document) ? boardAsked(document, null, request.board) : null);
  const answer = async (): Promise<AnnotationAnswer> => {
    if (query.kind === 'definition') {
      const [found] = await host.readShapes(await locate(host, query.handle), false);
      const entity = found?.entity;
      return { kind: 'definition', spec: entity instanceof AttributeDefinition ? attributeSpecOf(entity) : null };
    }
    if (query.kind === 'insertValues') {
      const [found] = await host.readShapes(await locate(host, query.handle), false);
      const insert = found?.entity;
      if (!(insert instanceof Insert) || insert.block === null) return { kind: 'insertValues', block: null, values: [] };
      const definitions = attributeDefinitionsOf(insert.block);
      const values: InsertValue[] = insert.attributes.map((attribute) => ({
        tag: attribute.tagName,
        prompt: definitions.find((definition) => definition.tagName.toUpperCase() === attribute.tagName.toUpperCase())?.prompt ?? '',
        value: attribute.value,
      }));
      return { kind: 'insertValues', block: insert.block.name, values };
    }
    if (query.kind === 'attributeTable') {
      const block = userBlocks(view).find((candidate) => candidate.name.toUpperCase() === query.block.toUpperCase());
      if (block === undefined) return { kind: 'attributeTable', table: null };
      const handle = hex(block.handle);
      const copies = await insertsOf(host, handle);
      return { kind: 'attributeTable', table: attributeTable(block, copies.map((copy) => copy.entity as Insert)) };
    }
    if (query.kind === 'templateTexts') {
      const document = await host.freshDocument?.(query.owner, []);
      const layout = document === undefined ? undefined : sheetsOf(document).find((own) => own.associatedBlock !== null && hex(own.associatedBlock.handle) === query.owner);
      const listed = document === undefined || layout === undefined ? null : sheetTemplateTexts(document, layout.name);
      return { kind: 'templateTexts', sheet: layout?.name ?? null, texts: listed === null || 'refused' in listed ? [] : listed };
    }
    if (query.kind === 'pcbPins') {
      const document = await host.freshDocument?.(query.owner, []);
      const pins = (document?.modelSpace()?.entities ?? []).filter((entity): entity is PcbPin => entity instanceof PcbPin);
      return { kind: 'pcbPins', total: pins.length, off: pinsOffGrid(pins) };
    }
    if (query.kind === 'pcbErc') {
      // §5.6 B7: one check, ERC and DRC together, over every board; a board with nothing on it has no DRC markers.
      const document = host.view.builder.entities([]).document;
      // #896: a footprint drawing runs the footprint-level checks instead.
      if (document.header.pcb?.kind === 'Footprint') return { kind: 'pcbErc', markers: await pcbFootprintCheck(host, document), drc: [] };
      const design = isPcbDesign(document) ? document.header.pcb : null;
      const markers = await pcbCheck(host);
      const drc: PcbBoardChecked[] = [];
      for (const board of design?.boards ?? []) {
        const asked = query.boards === undefined || query.boards.includes(board.id);
        drc.push({ board: board.id, markers: asked ? await pcbDrc(host, document, design!, board) : null });
      }
      return { kind: 'pcbErc', markers, drc };
    }
    if (query.kind === 'pcbComponents') return { kind: 'pcbComponents', ...pcbComponents(host) };
    if (query.kind === 'pcbDangling') return { kind: 'pcbDangling', owner: query.owner, ...(await pcbDangling(host, query.owner)) };
    if (query.kind === 'pcbExport') return { kind: 'pcbExport', parts: await exportComponent(host, query.libraryId), simulation: exportSimulation(host, query.libraryId) };
    if (query.kind === 'pcbBoard') return { kind: 'pcbBoard', state: await pcbBoardState(host, boardOf(host.view.builder.entities([]).document)) };
    if (query.kind === 'pcbTray') return { kind: 'pcbTray', choice: await pcbTrayChoice(host, boardOf(host.view.builder.entities([]).document), query.part, query.placed) };
    if (query.kind === 'pcbArrange') {
      // Command UI PRD D45: Place all's parts and the board round them.
      const document = host.view.builder.entities([]).document;
      const board = boardOf(document);
      return { kind: 'pcbArrange', facts: board === null ? null : await arrangeFacts(host, document, document.header.pcb!, board, query.selected) };
    }
    if (query.kind === 'pcbAdvanced') return { kind: 'pcbAdvanced', answer: await pcbAdvancedAnswer(host, boardOf(host.view.builder.entities([]).document), query.ask) };
    // §5.10 T6: BODY3D's form opens with the footprint's body as it is.
    if (query.kind === 'pcbBody3d') {
      const pcb = host.view.builder.entities([]).document.header.pcb;
      return { kind: 'pcbBody3d', footprint: pcb?.kind === 'Footprint', body: body3dSettings(pcb?.part?.body) };
    }
    if (query.kind === 'pcbStack') {
      const document = host.view.builder.entities([]).document;
      const board = boardOf(document);
      return { kind: 'pcbStack', stack: board === null ? null : await boardStack(host, document, board) };
    }
    if (query.kind === 'pcbBoardView' || query.kind === 'pcbRouteBoard' || query.kind === 'pcbProbe' || query.kind === 'pcbRules') {
      const document = host.view.builder.entities([]).document;
      const design = isPcbDesign(document) ? document.header.pcb : null;
      const board = boardOf(document);
      if (query.kind === 'pcbBoardView') return { kind: 'pcbBoardView', view: await pcbBoardView(host, document, design, board, query.layer) };
      if (query.kind === 'pcbRouteBoard') return { kind: 'pcbRouteBoard', board: design === null || board === null ? null : await pcbRouteBoard(host, document, design, board, query.ratsnest === true, query.layer) };
      if (query.kind === 'pcbRules') return { kind: 'pcbRules', facts: design === null || board === null ? null : pcbRulesFacts(document, design, board, query.layer) };
      const probe = design === null ? { boards: [], sheets: [], parts: [], nets: [], about: null } : await pcbProbe(host, document, design, query.owner, query.handles, query, board);
      return { kind: 'pcbProbe', probe };
    }
    if (query.kind === 'pcbFabFacts' || query.kind === 'pcbFab' || query.kind === 'pcbTotalBom' || query.kind === 'pcbCable' || query.kind === 'pcbBom' || query.kind === 'pcbBoardExport' || query.kind === 'pcbBoard3d' || query.kind === 'pcbLitCopper' || query.kind === 'pcbKicad') {
      // §5.7 F4-F6: the worker's entry answers these through pcb-fab.ts, which this file must not import (see there).
      throw new Error(`${query.kind} is answered by answerPcbOutputs`);
    }
    if (query.kind === 'links') return { kind: 'links', links: await linksNow(host) };
    if (query.kind === 'enclosure') return { kind: 'enclosure', facts: await enclosureFacts(host, query.design, query.enclosure, query.records) };
    if (query.kind === 'wholeDrawing') {
      const document = await host.freshDocument?.(host.view.layoutOwners, []);
      if (document === undefined) throw new Error('The drawing cannot be read whole here.');
      return { kind: 'wholeDrawing', records: toRecords(document) };
    }
    if (query.kind === 'linkAnchors') return { kind: 'linkAnchors', anchors: await referenceAnchors(host, query.entity) };
    if (query.kind === 'stripPoints') return { kind: 'stripPoints', points: await stripPoints(host) };
    if (query.kind === 'pageSetups') {
      const document = await host.freshDocument?.(null, []);
      return { kind: 'pageSetups', setups: Object.fromEntries(document === undefined ? [] : sheetsOf(document).map((layout) => [layout.name, pageSetupOf(layout)])) };
    }
    const found = await host.readShapes(query.entities, false);
    const texts = sheetTexts(found.map(({ entity, records }) => ({ handle: records[0][0], entity })));
    return { kind: 'sheetTexts', candidates: titleBlockCandidates(texts) };
  };
  host.post({ type: 'annotationAnswer', seq: request.seq, answer: await answer() });
}

/** The links as the Links window lists them: what the drawing's head says, and the ties whose connector has not followed (command UI PRD D57). */
async function linksNow(host: StylesHost): Promise<LinkFacts[]> {
  const document = host.view.builder.entities([]).document;
  const blocks = new Map(document.blockRecords.entries().map((block) => [hex(block.handle), block]));
  return Promise.all(
    linkFacts(document).map(async (facts) => {
      const link = facts.block === null ? null : (blocks.get(facts.block)?.link ?? null);
      return link === null || link.ties.length === 0 ? facts : { ...facts, conflicts: [...facts.conflicts, ...(await waitingTies(host, link))] };
    }),
  );
}

/**
 * The entity of a handle the page only knows by name (a command's dialog opens after its pick let go of the selection): where this
 * session saved it, else the cell whose lines hold it, else the edit layer.
 */
async function locate(host: StylesHost, handle: string): Promise<SelectedEntity[]> {
  const { view } = host;
  const saved = view.saves.cellOf(handle);
  const known = saved === undefined || saved === null ? undefined : view.cellNumbers.get(saved);
  if (known !== undefined) return [{ handle, cell: known }];
  for (const [cell, { name }] of view.cells.entries()) {
    if ((await host.cellText(name)).includes(`["${handle}"`)) return [{ handle, cell }];
  }
  return view.builder.record(handle) === undefined ? [] : [{ handle, cell: null }];
}

/** The INSERTs of a block in every cell and in what this session changed. */
function insertsOf(host: StylesHost, blockHandle: string): Promise<PlacedCopy[]> {
  return placedCopies(host, [`"${blockHandle}"`], (record) => record.$t === 'Insert' && referenceKey(record['block']) === blockHandle);
}

/** Every INSERT of the drawing (a title block's fields are in the sheets' own inserts). */
export const allInserts = (host: StylesHost): Promise<PlacedCopy[]> => placedCopies(host, ['"Insert"'], (record) => record.$t === 'Insert');

// ---- Applying ----

interface Context {
  readonly host: StylesHost;
  readonly request: ModifyRequest;
  readonly started: number;
  readonly said: string[];
}

/**
 * Handles for what a changed or new insert has no handle for yet: its attributes and the end of them. Both are the insert's own, as
 * DXF's ATTRIB and SEQEND are: a record travels with its entity only when the entity owns it (`PartEncoder`), so an attribute owned by
 * the layout was never saved and came back blank after a reload (docs/mercator_pcb_PRD.md §5.7, the hand check).
 */
export function numberInsert(insert: Insert, take: () => number): void {
  for (const attribute of insert.attributes) {
    if (attribute.handle === 0) attribute.handle = take();
    if (attribute.layer === null) attribute.layer = insert.layer;
    attribute.owner = insert;
  }
  if (insert.seqend !== null && insert.seqend.handle === 0) {
    insert.seqend.handle = take();
    insert.seqend.layer = insert.layer;
  }
  if (insert.seqend !== null) insert.seqend.owner = insert;
}

/** Records a replaced insert made new: the saves need to know in which cell they are saved, beside their entity. */
export function placeAdded(host: StylesHost, pairs: readonly PlacedCopy[], command: Command): void {
  const { view } = host;
  for (const { records } of pairs) {
    const [parent] = records[0];
    const cell = view.saves.cellOf(parent);
    if (cell === undefined) continue;
    for (const operation of command.operations) {
      if (operation.op !== 'put' || view.saves.cellOf(operation.handle) !== undefined) continue;
      if (typeof operation.record['owner'] !== 'object' || referenceKey(operation.record['owner']) !== parent) continue;
      view.saves.placed(operation.handle, { cell, entity: false, primitives: 0, box: null, with: parent });
    }
  }
}

async function finish(context: Context, command: Command): Promise<void> {
  const { host, started, said } = context;
  const recorded = host.recorded(await host.associated(context.request.owner, command));
  await host.applyEdit(recorded.operations, ownersOf(recorded), started, [], said);
}

/** Texts are laid out with the style's font: a change of a style draws the cells that hold texts again. */
async function afterStyleChange(host: StylesHost): Promise<void> {
  await host.relayout?.();
}

export async function annotationModify(host: StylesHost, request: ModifyRequest, change: AnnotationChange): Promise<void> {
  const context: Context = { host, request, started: performance.now(), said: [] };
  if (change.kind === 'textStyle') await textStyleModify(context, change.ops);
  else if (change.kind === 'block') await blockModify(context, change.op);
  else await attributeModify(context, change.op);
}

// ---- Text styles ----

const NO_APP_IDS: ReadonlyMap<string, string> = new Map();

async function textStyleModify(context: Context, ops: readonly TextStyleOp[]): Promise<void> {
  const { host, request, said } = context;
  const { view } = host;
  const name = request.name;
  const appIds = view.styles.appIds ?? NO_APP_IDS;
  // The head's records as the ops before this one left them.
  const local = new Map(view.styleRecords);
  let command: Command = emptyCommand(name);
  let current = documentOf(view).header.currentTextStyleName;
  const table = (): [string, RecordObject] => [view.textStylesHandle, local.get(view.textStylesHandle) as RecordObject];
  const entryOf = (styleName: string): [string, RecordObject] | undefined => {
    const found = [...local].find(([, record]) => record.$t === 'TextStyle' && String(record['name'] ?? '').toUpperCase() === styleName.toUpperCase());
    return found === undefined ? undefined : [found[0], found[1]];
  };
  const take = (made: Command): void => {
    for (const operation of made.operations) {
      if (operation.op === 'put') local.set(operation.handle, operation.record);
      else if (operation.op === 'remove') local.delete(operation.handle);
      if (operation.op !== 'header') view.saves.loaded(operation.handle, HEAD_PLACE);
    }
    command = joined(command, made);
  };
  const refuse = (reason: string): void => {
    said.push(`textStyle${capital(reason)}`);
  };

  for (const op of ops) {
    if (op.op === 'create') {
      const template = entryOf('Standard') ?? [...local].find(([, record]) => record.$t === 'TextStyle');
      const handle = view.seed.take();
      const made = textStyleCreateCommand(name, table(), op.spec, handle, template?.[1] ?? null, appIds);
      if ('refused' in made) {
        refuse(`name${capital(made.refused)}`);
        continue;
      }
      take(made);
      view.saves.placed(hex(handle), HEAD_PLACE);
    } else if (op.op === 'change') {
      const entry = entryOf(op.name);
      if (entry === undefined) refuse('unknown');
      else take(textStyleChangeCommand(name, entry, op.changes, appIds));
    } else if (op.op === 'rename') {
      const entry = entryOf(op.name);
      if (entry === undefined) {
        refuse('unknown');
        continue;
      }
      const made = textStyleRenameCommand(name, table(), entry, op.to);
      if ('refused' in made) refuse(made.refused === 'standard' ? 'standard' : `name${capital(made.refused)}`);
      else {
        take(made);
        if (current.toUpperCase() === op.name.toUpperCase()) current = op.to;
      }
    } else if (op.op === 'remove') {
      const entry = entryOf(op.name);
      if (entry === undefined) {
        refuse('unknown');
        continue;
      }
      const uses = await styleUses(host, entry[0]);
      const made = textStyleRemovePlan(name, table(), entry, current, uses);
      if ('refused' in made) refuse(made.refused);
      else take(made);
    } else {
      const entry = entryOf(op.name);
      if (entry === undefined) {
        refuse('unknown');
        continue;
      }
      const header = view.contentHead.document['header'] as RecordObject | undefined;
      take(currentTextStyleCommand(name, header, String(entry[1]['name'])));
      current = String(entry[1]['name']);
    }
  }
  if (command.operations.length === 0) {
    await host.applyEdit([], [], context.started, [], said);
    return;
  }
  await finish(context, command);
  await afterStyleChange(host);
}

/** How many texts, attributes and dimension styles name a text style: over every cell, as a drawing is only partly in memory. */
async function styleUses(host: StylesHost, handle: string): Promise<number> {
  let uses = 0;
  for (const record of host.view.head.records.values()) if (record.$t === 'DimensionStyle' && referenceKey(record['textStyle']) === handle) uses++;
  const copies = await placedCopies(host, [`"${handle}"`], (record) => referenceKey(record['style']) === handle);
  uses += copies.length;
  // The attribute definitions of blocks have the style too: blocks are all in memory.
  for (const block of documentOf(host.view).blockRecords.entries()) for (const definition of attributeDefinitionsOf(block)) if (definition.style !== null && hex(definition.style.handle) === handle) uses++;
  return uses;
}

// ---- Blocks ----

const blockNamed = (view: Opened, name: string): BlockRecord | undefined => userBlocks(view).find((block) => block.name.toUpperCase() === name.toUpperCase());

async function blockModify(context: Context, op: BlockOp): Promise<void> {
  const { host, request, said } = context;
  const { view } = host;
  const name = request.name;
  const document = documentOf(view);
  const blockTable = (): [string, RecordObject] => [view.styles.blockTable, view.styles.tables.get(view.styles.blockTable) as RecordObject];
  const layerZero = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0')?.[0] ?? currentLayerHandle(view);

  if (op.op === 'make' || op.op === 'titleBlock') {
    const found = await host.readShapes(request.entities, true);
    if (found.length === 0) return host.applyEdit([], [], context.started, [], said);
    let shapes = found.map((item) => item.records);
    if (op.op === 'titleBlock') {
      const entities = titleBlockShapes(found.map(({ entity, records }) => ({ handle: records[0][0], entity })), op.fields, stylesOf(view));
      shapes = recordsOfShapes(name, entities);
    }
    const registered = op.op === 'titleBlock' && op.fields.some((field) => field.field !== null) ? appIdAdd(host, name, FIELD_APP) : null;
    if (registered !== null) host.prepare(registered.command);
    const plan = makeBlockPlan({
      name: op.name,
      base: op.base,
      shapes,
      mode: op.mode,
      table: blockTable(),
      existing: document.blockRecords.entries().map((block) => block.name),
      layer: layerZero,
      take: () => view.seed.take(),
    });
    if ('refused' in plan) {
      said.push(`blockName${capital(plan.refused)}`);
      return host.applyEdit([], [], context.started, [], said);
    }
    placeBlock(view, plan.command);
    let command = registered === null ? plan.command : joined(registered.command, plan.command);
    host.prepare(plan.command);
    if (plan.insert) {
      const block = blockNamed(view, op.name);
      const added = block === undefined ? null : addInsert(context, name, buildInsert(block, insertSpec(op.base), stylesOf(view)));
      if (added !== null) command = joined(command, added);
    }
    return finish(context, command);
  }

  if (op.op === 'insert') {
    const block = blockNamed(view, op.name);
    if (block === undefined) {
      said.push('blockUnknown');
      return host.applyEdit([], [], context.started, [], said);
    }
    const added = addInsert(context, name, buildInsert(block, op.spec, stylesOf(view)));
    if (added === null) return host.applyEdit([], [], context.started, [], said);
    return finish(context, added);
  }

  const record = blockNamed(view, op.name);
  if (record === undefined) {
    said.push('blockUnknown');
    return host.applyEdit([], [], context.started, [], said);
  }
  const handle = hex(record.handle);
  const blocks = await currentBlocks(host, [handle]);
  const current = blocks.get(handle);
  if (current === undefined) {
    said.push('blockUnknown');
    return host.applyEdit([], [], context.started, [], said);
  }

  if (op.op === 'rename') {
    const made = blockRenameCommand(name, blockTable(), current, op.to);
    if ('refused' in made) said.push(`blockName${capital(made.refused)}`);
    else return finish(context, made);
    return host.applyEdit([], [], context.started, [], said);
  }

  if (op.op === 'base') {
    const old = record.blockEntity.basePoint;
    let command = blockBaseCommand(name, current, op.base);
    if (op.keepLook) {
      const by = baseShift([old.x, old.y], op.base);
      const pairs: PlacedCopy[] = current.shapes.map((shape) => {
        const records = shape.map(([handle, own]): [string, RecordObject] => [handle, own]);
        return { records, entity: view.builder.detached(records)[0] as Entity };
      });
      const refused = shiftShapes(
        pairs.map((pair) => pair.entity),
        by,
      );
      if (refused.length > 0) said.push(`blockShiftRefused:${[...new Set(refused)].length}`);
      if (pairs.length > 0) command = joined(command, replaceCommand(name, pairs));
    }
    return finish(context, command);
  }

  // Remove: refused while an insert in any cell, or another block, holds it.
  const uses = (await insertsOf(host, handle)).length;
  const infos = userBlocks(view).map((block) => blockInfoOf(block));
  const made = blockRemovePlan(name, blockTable(), current, { uses }, holders(op.name, infos));
  if ('refused' in made) {
    said.push(`block${capital(made.refused)}`);
    return host.applyEdit([], [], context.started, [], said);
  }
  return finish(context, made);
}

const currentLayerHandle = (view: Opened): string => {
  const layer = currentLayer(documentOf(view));
  return layer === null ? '' : hex(layer.handle);
};

/** The records of detached shapes as a block takes them: each shape's records, its own first. */
function recordsOfShapes(name: string, entities: readonly Entity[]): [string, RecordObject][][] {
  const shapes: [string, RecordObject][][] = [];
  for (const [handle, record] of newEntitiesCommand(name, entities).operations.flatMap((operation) => (operation.op === 'put' ? [[operation.handle, operation.record] as [string, RecordObject]] : []))) {
    if (typeof record['$k'] === 'number' || shapes.length === 0) shapes.push([[handle, record]]);
    else shapes[shapes.length - 1].push([handle, record]);
  }
  return shapes;
}

/** A new INSERT on the layout's current layer, or on the first Edit layer; null with a message when there is none. */
function addInsert(context: Context, name: string, insert: Insert): Command | null {
  const { host, request, said } = context;
  const { view } = host;
  const document = documentOf(view);
  const owner = document.blockRecords.entries().find((record) => hex(record.handle) === request.owner);
  if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
  const tables: PropertyTables = { layer: (layer) => document.layers.get(layer), lineType: (lineType) => document.lineTypes.get(lineType) };
  const layer = editLayerFor(inCurrentStyle([], request.current ?? [], tables, currentLayer(document)), new DrawContext(document).layers);
  if (layer === undefined) {
    said.push('noEditLayer');
    return null;
  }
  inCurrentStyle([insert], request.current ?? [], tables, layer);
  addEntitiesCommand(name, [insert], owner, layer, view.seed);
  numberInsert(insert, () => view.seed.take());
  // Numbered after the entity took its handle: the command is made again with the attributes' handles in it.
  const command = newEntitiesCommand(name, [insert]);
  host.placeNew(request.owner, document, [insert], command.operations);
  return command;
}

// ---- Attributes ----

async function attributeModify(context: Context, op: Extract<AnnotationChange, { kind: 'attribute' }>['op']): Promise<void> {
  const { host, request, said } = context;
  const { view } = host;
  const name = request.name;
  const document = documentOf(view);
  const styles = stylesOf(view);
  const none = (): Promise<void> => host.applyEdit([], [], context.started, [], said);

  // MERCATOR_FIELD is registered in the same command, or a file drops the field.
  const fieldApp = (command: Command, wanted: boolean): Command => {
    if (!wanted) return command;
    const registered = appIdAdd(host, name, FIELD_APP);
    if (registered === null) return command;
    host.prepare(registered.command);
    return joined(registered.command, command);
  };

  if (op.op === 'define') {
    const definition = defineAttribute(op.spec, styles);
    const owner = document.blockRecords.entries().find((record) => hex(record.handle) === request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${request.owner}.`);
    const tables: PropertyTables = { layer: (layer) => document.layers.get(layer), lineType: (lineType) => document.lineTypes.get(lineType) };
    const layer = editLayerFor(inCurrentStyle([], request.current ?? [], tables, currentLayer(document)), new DrawContext(document).layers);
    if (layer === undefined) {
      said.push('noEditLayer');
      return none();
    }
    inCurrentStyle([definition], request.current ?? [], tables, layer);
    const added = addEntitiesCommand(name, [definition], owner, layer, view.seed);
    host.placeNew(request.owner, document, [definition], added.operations);
    return finish(context, fieldApp(added, op.spec.field !== null));
  }

  if (op.op === 'change') {
    const found = await host.readShapes(request.entities, true);
    const pairs: PlacedCopy[] = [];
    for (const { records } of found) {
      const entity = view.builder.detached(records)[0] as Entity;
      if (!(entity instanceof AttributeDefinition)) continue;
      const block = document.blockRecords.entries().find((record) => record.entities.some((own) => own.handle === entity.handle));
      const others = block === undefined ? [] : attributeDefinitionsOf(block).filter((own) => own.handle !== entity.handle).map((own) => own.tagName);
      const problems = changeAttributeDefinition(entity, op.changes as Partial<AttributeSpec>, styles, others);
      if (problems.length > 0) said.push(`attribute${capital(problems[0])}`);
      else pairs.push({ records, entity });
    }
    if (pairs.length === 0) return none();
    return finish(context, fieldApp(replaceCommand(name, pairs), op.changes.field !== undefined && op.changes.field !== null));
  }

  // Sync, fill and the fields work on inserts, which are anywhere in the drawing.
  let inserts: PlacedCopy[];
  if (op.op === 'sync') {
    let block: string | null = op.block;
    if (block === null) {
      const [first] = await host.readShapes(request.entities.slice(0, 1), false);
      block = first?.entity instanceof Insert && first.entity.block !== null ? first.entity.block.name : null;
    }
    const record = block === null ? undefined : blockNamed(view, block);
    inserts = record === undefined ? [] : await insertsOf(host, hex(record.handle));
  } else if (request.entities.length > 0) {
    const found = await host.readShapes(request.entities, true);
    inserts = found.filter((item) => item.entity instanceof Insert).map((item) => ({ records: item.records, entity: view.builder.detached(item.records)[0] as Entity }));
  } else {
    // Without a selection, the fields of every insert on the sheet.
    inserts = (await allInserts(host)).filter((copy) => hex((copy.entity.owner?.handle ?? 0) as number) === request.owner);
  }
  // Annotation PRD D42: on a sheet the scale is the sheet's own, its first view's, as when the sheet was made; the page knows only the drawing's.
  const sheetScales = new Map<string, number | null>();
  if (op.op === 'updateFields') {
    for (const copy of inserts) {
      const owner = hex((copy.entity.owner?.handle ?? 0) as number);
      if (!sheetScales.has(owner)) sheetScales.set(owner, await sheetScaleOfOwner(host, owner));
    }
  }
  const pairs: PlacedCopy[] = [];
  for (const copy of inserts) {
    const insert = copy.entity as Insert;
    if (insert.block === null) continue;
    if (op.op === 'sync') syncInsert(insert, styles);
    else if (op.op === 'fill') {
      const { changed } = fillValues(insert, op.values);
      // A placed part's value is the part's own, not only its text (#944).
      const part = insert.pcb?.part ?? null;
      const value = insert.attributes.find(({ tagName }) => tagName.toUpperCase() === VALUE_TAG);
      if (part !== null && value !== undefined && changed.includes(value.tagName)) setOwnValue(part, value.value);
    }
    else {
      const fields = attributeDefinitionsOf(insert.block).map((definition) => ({ tag: definition.tagName, field: fieldOf(definition) }));
      const scale = sheetScales.get(hex((insert.owner?.handle ?? 0) as number)) ?? null;
      fillValues(insert, fieldValues(fields, scale === null ? op.context : { ...op.context, scale }));
    }
    numberInsert(insert, () => view.seed.take());
    pairs.push(copy);
  }
  if (pairs.length === 0) return none();
  const command = replaceCommand(name, pairs);
  placeAdded(host, pairs, command);
  return finish(context, command);
}

// ---- The scale ----

/**
 * The drawing's scale became 1:`scale` (D1): the texts kept on paper take the height their size has there. Called by the scale
 * change, which joins what it returns to its own command.
 */
export async function rescaledTexts(host: StylesHost, scale: number): Promise<PlacedCopy[]> {
  const unitsPerMetre = unitsPerMetreOf(host.view.styles.insUnits);
  const { appIds } = host.view.styles;
  const kept = (record: RecordObject): boolean => (record.$t === 'TextEntity' || record.$t === 'MText') && recordKeepsPaperHeight(record, appIds);
  const copies = await placedCopies(host, ['"TextEntity"', '"MText"'], kept);
  // Sheets round: a text on a sheet already has its size on paper (mm / mmPerUnit, whatever the drawing's scale): only the model's texts follow.
  const onModel = inModelSpace(host);
  return copies.filter((copy) => onModel(copy) && rescalePaperText(copy.entity as Parameters<typeof rescalePaperText>[0], scale, unitsPerMetre));
}

/**
 * The scale of the sheet whose paper block is `owner`: its first view's (`sheetScaleOf`), which a sheet made from a template writes in its title
 * block (annotation PRD D42). Null for model space, a block, or a sheet without a view. Read as `sheetContextsOf` reads a sheet.
 */
async function sheetScaleOfOwner(host: StylesHost, owner: string): Promise<number | null> {
  const document = ((await host.freshDocument?.(owner, [])) as CadDocument | undefined) ?? host.view.builder.entities([]).document;
  const layout = sheetsOf(document).find((own) => own.associatedBlock !== null && hex(own.associatedBlock.handle) === owner);
  return layout === undefined ? null : sheetScaleOf(document, layout);
}

/**
 * Tells the model's shapes from a sheet's (print spaces round): a shape whose cell is the model's, or that this session put in the
 * model. A scale change follows only the model's; what stands on a sheet is already sized on that sheet's paper.
 */
export function inModelSpace(host: StylesHost): (copy: PlacedCopy) => boolean {
  const model = host.view.layoutOwners[0];
  const inModel = new Set(host.view.builder.placesOf(model, null).map(({ handle }) => handle));
  return ({ records }) => {
    const cell = host.view.saves.cellOf(records[0][0]);
    return typeof cell === 'string' ? cell.split(':')[0] === model : inModel.has(records[0][0]);
  };
}

const recordKeepsPaperHeight = (record: RecordObject, appIds: ReadonlyMap<string, string>): boolean => recordKeyValues(record, STYLE_APP, appIds).get('size') === 'print';
