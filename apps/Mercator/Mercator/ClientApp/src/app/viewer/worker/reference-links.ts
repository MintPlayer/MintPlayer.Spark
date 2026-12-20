import {
  addEntitiesCommand,
  blockCreateCommand,
  boardSpace,
  currentLayer,
  DocumentAnchor,
  DocumentLink,
  drawingReferenceEntities,
  eraseCommand,
  fromRecords,
  Insert,
  linkedBoard,
  newEntitiesCommand,
  numberParts,
  recordValueOf,
  XYZ,
  type BlockRecord,
  type CadDocument,
  type CadRecords,
  type Command,
  type Entity,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { BOARD_PRESET, BOARD_REFERENCE_LAYERS, boardReference } from '@mintplayer/mercator-pcb';
import {
  besideOthers,
  buildInsert,
  insertSimilarity,
  insertSpec,
  unitsPerMetreOfDocument,
  type LinkAnchorChoice,
  type LinkChange,
  type LinkedBoard,
  type SelectedEntity,
  type StyleLookup,
  type TieBox,
} from '@mintplayer/mercator-snap';
import { newLayer } from '../points/survey-setup';
import { currentBlocks } from '../styles/block-records';
import { placeBlock } from '../styles/styles-apply';
import { emptyCommand, HEAD_PLACE, joined, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import type { ViewRequest } from '../view.protocol';
import { shapesOf } from './annotations/anonymous-blocks';
import { drawnBox, newTie, settleTies, shownInserts } from './reference-ties';

// The worker's side of a drawing's references (docs/mercator_pcb_PRD.md §5.8 J5, J7, D22): a block that shows another document's
// content read-only, as AutoCAD's XREF does. The page reads the source's records (the server never reads content, D32); the copy is
// made here, where the drawing is: J4's `drawingReferenceEntities` for a drawing, `boardReference` for a PCB design's board. Each op
// is one undoable command. The reference's insert is the user's to move and turn; its block's content is the source's.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

const documentOf = (view: Opened): CadDocument => view.builder.entities([]).document;
const stylesOf = (view: Opened): StyleLookup => (name) => documentOf(view).textStyles.get(name) ?? null;
const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The colours the board preset's layers get when the drawing lacks them: the edge green, the holes red, the connectors blue. */
const BOARD_LAYER_COLOURS: Readonly<Record<string, number>> = {
  [BOARD_REFERENCE_LAYERS.outline]: 3,
  [BOARD_REFERENCE_LAYERS.holes]: 1,
  [BOARD_REFERENCE_LAYERS.connectors]: 5,
};

/** A block name the table takes: AutoCAD refuses `<>/\":;?*|,=` and the backquote. */
const plainName = (name: string): string => name.replace(/[<>/\\":;?*|,=`]/g, '_').trim().slice(0, 200) || 'Reference';

/** A free block name for a reference of `source`. */
function referenceName(document: CadDocument, source: string): string {
  const base = plainName(source);
  let name = base;
  for (let n = 2; document.blockRecords.get(name) !== null; n++) name = `${base} (${n})`;
  return name;
}

/** The blocks of the drawing that are references of `sourceId`. */
export const referencesOf = (document: CadDocument, sourceId?: string): BlockRecord[] =>
  document.blockRecords.entries().filter((block) => block.link !== null && (sourceId === undefined || block.link.sourceId === sourceId));

/** FNV-1a over a text, as hex: a copy's digest. */
function fnv(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * The digest of a copy: its records with their own handles numbered in order and their places and owners left out, so the same
 * content copied again has the same digest whatever handles it took; and its anchors.
 */
export function copyDigest(shapes: readonly (readonly [string, RecordObject])[][], anchors: readonly DocumentAnchor[]): string {
  const order = new Map<string, number>();
  for (const shape of shapes) for (const [handle] of shape) order.set(handle, order.size);
  const text = JSON.stringify(
    shapes.map((shape) => shape.map(([, record]) => record)),
    (key, value: unknown) => {
      if (key === 'owner' || key === 'handle' || key === '$k') return undefined;
      if (value !== null && typeof value === 'object' && typeof (value as { $h?: unknown }).$h === 'string' && order.has((value as { $h: string }).$h)) {
        return { $h: `#${order.get((value as { $h: string }).$h)}` };
      }
      return value;
    },
  );
  return fnv(`${text}|${anchors.map((anchor) => `${anchor.name}@${anchor.x},${anchor.y}`).join(';')}`);
}

/** The layers a reference's copy is on that the drawing lacks, added: a drawing's take the source layer's colour and weight. */
function ensureLayers(host: StylesHost, name: string, source: CadDocument, layers: readonly string[], preset: string): Command {
  let command = emptyCommand(name);
  for (const layer of preset === BOARD_PRESET ? Object.values(BOARD_REFERENCE_LAYERS) : layers) {
    if (documentOf(host.view).layers.get(layer) != null) continue;
    const from = preset === BOARD_PRESET ? null : source.layers.get(layer);
    const colour = preset === BOARD_PRESET ? { $t: 'Color', value: BOARD_LAYER_COLOURS[layer] ?? 7 } : from == null ? null : recordValueOf(from.color);
    command = joined(
      command,
      newLayer(host, name, from?.name ?? layer, (record) => ({ ...record, ...(colour === null ? {} : { color: colour }), ...(from == null ? {} : { lineWeight: from.lineWeight }) })),
    );
  }
  return command;
}

/** The space a reference shows: model space, or of a design the one its board stands in. Null when the design has that board no longer. */
function shownSpace(source: CadDocument, preset: string, board: number): BlockRecord | null {
  if (preset !== BOARD_PRESET || source.header.pcb === null) return source.modelSpace();
  const shown = linkedBoard(source.header.pcb, board);
  return shown === null ? null : boardSpace(source, shown);
}

/** The copy a reference holds of its source now, with fresh handles, and its anchors and digest. */
function copyOf(host: StylesHost, source: CadDocument, layers: readonly string[], preset: string, space: BlockRecord | null): { entities: Entity[]; anchors: DocumentAnchor[]; digest: string } {
  const { view } = host;
  const target = documentOf(view);
  let entities: Entity[];
  let anchors: DocumentAnchor[] = [];
  if (preset === BOARD_PRESET) {
    const board = boardReference(source, space?.entities ?? [], target);
    entities = board.entities;
    anchors = board.connectors.map(({ designator, x, y }) => Object.assign(new DocumentAnchor(), { name: designator, x, y }));
  } else {
    entities = drawingReferenceEntities(source, layers, target).entities;
  }
  for (const entity of entities) {
    entity.handle = view.seed.take();
    numberParts(entity, view.seed);
  }
  return { entities, anchors, digest: copyDigest(shapesOf(entities), anchors) };
}

/** The block record put with its link as it now is (null: a plain block again). */
function linkRecordCommand(host: StylesHost, name: string, block: BlockRecord, link: DocumentLink | null): Command {
  const handle = hex(block.handle);
  const before = host.view.builder.record(handle);
  if (before === undefined) return emptyCommand(name);
  // A block of an earlier visit is the head's: without its place nothing of the drawing is saved any more.
  host.view.saves.loaded(handle, HEAD_PLACE);
  const after: RecordObject = { ...before, link: link === null ? null : recordValueOf(link) };
  return { name, operations: [{ op: 'put', handle, record: after }], inverses: [{ op: 'put', handle, record: before }] };
}

async function finish(host: StylesHost, request: ModifyRequest, command: Command, started: number, said: string[]): Promise<void> {
  const recorded = host.recorded(await host.associated(request.owner, command));
  // A tied shape that moves along is in model space, whatever sheet the user looks at.
  const model = documentOf(host.view).modelSpace();
  await host.applyEdit(recorded.operations, [...new Set([request.owner, ...(model === null ? [] : [hex(model.handle)])])], started, [], said);
}

/** How far apart two references are set, in millimetres. */
const REFERENCE_GAP = 10;

/** More copies of one board than this are the user's to place. */
const MOST_COPIES = 20;

/**
 * XREF (J5): a block per board of a design, or one of a drawing, each with its insert in the space the command ran in: at the drawing's
 * origin, or beside the references that are there (multi-board PRD D21). A board that is made several times for the design has as many inserts (D33).
 * One step.
 */
async function attach(host: StylesHost, request: ModifyRequest, op: Extract<LinkChange['op'], { op: 'attach' }>, started: number): Promise<void> {
  const { view } = host;
  const name = request.name;
  const source = fromRecords(op.records as CadRecords);
  const layer0 = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0')?.[0];
  const owner = documentOf(view).blockRecords.entries().find((record) => hex(record.handle) === request.owner);
  if (owner === undefined) throw new Error(`The space ${request.owner} of the reference is missing.`);
  const gap = (REFERENCE_GAP * unitsPerMetreOfDocument(documentOf(view))) / 1000;
  const boxOf = drawnBox(documentOf(view));
  const standing = await shownInserts(host, referencesOf(documentOf(view)).map((block) => hex(block.handle)));
  const boxes = standing.filter((insert) => insert.owner?.handle === owner.handle).map(boxOf).filter((box): box is TieBox => box !== null);

  let command = ensureLayers(host, name, source, op.layers, op.preset);
  let shapes = 0;
  const shown: readonly (LinkedBoard | null)[] = op.boards.length === 0 ? [null] : op.boards;
  for (const board of shown) {
    const copy = copyOf(host, source, op.layers, op.preset, shownSpace(source, op.preset, board?.id ?? 0));
    const document = documentOf(view);
    const table = view.styles.tables.get(view.styles.blockTable);
    if (layer0 === undefined || table === undefined) return host.applyEdit([], [], started, [], ['linkNotAttached']);
    const blockName = referenceName(document, board === null || board.name === '' ? op.source.name : `${op.source.name} - ${board.name}`);
    const link = Object.assign(new DocumentLink(), {
      sourceId: op.source.id,
      sourceName: op.source.name,
      sourceModified: op.source.modified,
      layers: [...op.layers],
      preset: op.preset,
      board: board?.id ?? 0,
      boardName: board?.name ?? '',
      digest: copy.digest,
      anchors: copy.anchors,
    });
    const created = blockCreateCommand(name, [view.styles.blockTable, table], { name: blockName, base: [0, 0], shapes: shapesOf(copy.entities), layer: layer0, keepLayers: true }, () => view.seed.take(), {}, view.styles.appIds);
    if ('refused' in created) return host.applyEdit([], [], started, [], ['linkNotAttached']);
    const made: Command = {
      ...created,
      operations: created.operations.map((operation) =>
        operation.op === 'put' && operation.record.$t === 'BlockRecord' && operation.record['name'] === blockName ? { ...operation, record: { ...operation.record, link: recordValueOf(link) } } : operation,
      ),
    };
    placeBlock(view, made);
    host.prepare(made);
    command = joined(command, made);

    const block = documentOf(view).blockRecords.get(blockName);
    if (block === null) throw new Error(`The reference ${blockName} is missing.`);
    const own = boxOf(buildInsert(block, insertSpec([0, 0]), stylesOf(view)));
    const count = op.preset === BOARD_PRESET && source.header.pcb !== null ? (linkedBoard(source.header.pcb, board?.id ?? 0)?.count ?? 1) : 1;
    const inserts = Array.from({ length: own === null ? 1 : Math.min(count, MOST_COPIES) }, () => {
      const at = own === null ? ([0, 0] as const) : besideOthers(own, boxes, gap);
      if (own !== null) boxes.push([own[0] + at[0], own[1] + at[1], own[2] + at[0], own[3] + at[1]]);
      return buildInsert(block, insertSpec(at), stylesOf(view));
    });
    addEntitiesCommand(name, inserts, owner, currentLayer(documentOf(view)), view.seed);
    const added = newEntitiesCommand(name, inserts);
    host.placeNew(request.owner, documentOf(view), inserts, added.operations);
    command = joined(command, added);
    shapes += copy.entities.length;
  }
  return finish(host, request, command, started, shapes === 0 ? ['linkEmpty'] : []);
}

/**
 * The references of a source copied again (J5): each one not frozen takes the source's content as it is now, and the shapes tied to a
 * connector that moved go along (command UI PRD D57). One that would copy the same again only takes the source's time (the settle rule), a head
 * record, which wakes no document that links to this one.
 */
async function update(host: StylesHost, request: ModifyRequest, op: Extract<LinkChange['op'], { op: 'update' }>, started: number): Promise<void> {
  const { view } = host;
  const name = request.name;
  const blocks = referencesOf(documentOf(view), op.sourceId).filter((block) => !block.link!.frozen);
  if (blocks.length === 0) return host.applyEdit([], [], started, [], []);
  const source = fromRecords(op.records as CadRecords);
  let command = emptyCommand(name);
  let changed = 0;
  const tied: string[] = [];
  for (const block of blocks) {
    const link = block.link!;
    const space = shownSpace(source, link.preset, link.board);
    link.sourceModified = op.modified;
    link.gone = space === null;
    if (space === null) {
      // The design has the board no longer: its copy stays, and the Links window says so.
      command = joined(command, linkRecordCommand(host, name, block, link));
      continue;
    }
    if (link.preset === BOARD_PRESET && source.header.pcb !== null) {
      link.board = linkedBoard(source.header.pcb, link.board)?.id ?? 0;
      link.boardName = op.boards.find(({ id }) => id === link.board)?.name ?? '';
    }
    command = joined(command, ensureLayers(host, name, source, link.layers, link.preset));
    const copy = copyOf(host, source, link.layers, link.preset, space);
    if (copy.digest !== link.digest) {
      changed++;
      link.digest = copy.digest;
      link.anchors = copy.anchors;
      const handle = hex(block.handle);
      const current = (await currentBlocks(host, [handle])).get(handle);
      if (current !== undefined && current.shapes.length > 0) command = joined(command, eraseCommand(name, current.shapes));
      for (const entity of copy.entities) entity.owner = block;
      const made = newEntitiesCommand(name, copy.entities);
      host.placeNew(handle, documentOf(view), copy.entities, made.operations);
      command = joined(command, made);
    }
    const settled = await settleTies(host, name, block, link, op.later);
    command = joined(joined(command, settled.command), linkRecordCommand(host, name, block, link));
    tied.push(...settled.moved);
  }
  return finish(host, request, command, started, [...(changed > 0 ? [`linkUpdated:${changed}`] : []), ...(tied.length > 0 ? [`linkTiedMoved:${tied.join(', ')}`] : [])]);
}

/** A reference's ops (J5, J7): attach, update, freeze, detach and tie, each one command. */
export async function linkModify(host: StylesHost, request: ModifyRequest, change: LinkChange): Promise<void> {
  const started = performance.now();
  const { view } = host;
  const op = change.op;
  const name = request.name;
  if (op.op === 'attach') return attach(host, request, op, started);
  if (op.op === 'update') return update(host, request, op, started);
  const document = documentOf(view);
  if (op.op === 'freeze' || op.op === 'detach') {
    const block = referencesOf(document).find((record) => hex(record.handle) === op.block);
    if (block === undefined) return host.applyEdit([], [], started, [], []);
    if (op.op === 'freeze') block.link!.frozen = op.frozen;
    return finish(host, request, linkRecordCommand(host, name, block, op.op === 'freeze' ? block.link : null), started, []);
  }
  // TIE (J7): the shape tied to the anchor where the anchor is in the copy now; tied again, it replaces the shape's tie.
  const block = referencesOf(document).find((record) => hex(record.handle) === op.block);
  const anchor = block?.link?.anchors.find((candidate) => candidate.name === op.anchor);
  if (block === undefined || anchor === undefined) return host.applyEdit([], [], started, [], ['linkTieNoAnchors']);
  const link = block.link!;
  link.ties = [...link.ties.filter((tie) => tie.shape !== op.shape), await newTie(host, op.shape, anchor)];
  return finish(host, request, linkRecordCommand(host, name, block, link), started, [`linkTied:${anchor.name}`]);
}

/** TIE's anchors (J7): the reference's named points, where the insert `entity` draws them now. None for any other shape. */
export async function referenceAnchors(host: StylesHost, entity: SelectedEntity): Promise<LinkAnchorChoice[]> {
  const [found] = await host.readShapes([entity], false);
  const insert = found?.entity;
  const block = insert instanceof Insert ? insert.block : null;
  if (!(insert instanceof Insert) || block === null || block.link === null) return [];
  const [a, b, c, d, e, f] = insertSimilarity(insert, block.begin?.basePoint ?? new XYZ(0, 0, 0));
  return block.link.anchors.map((anchor) => ({ block: hex(block.handle), name: anchor.name, at: [a * anchor.x + c * anchor.y + e, b * anchor.x + d * anchor.y + f] as const }));
}
