import {
  isDesignPiece,
  referenceKey,
  type BlockRecord,
  type CadDocument,
  type ClipboardPicture,
  type Command,
  type Entity,
  type HandleSeed,
  type Operation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import {
  addViewPlan,
  changeImagePlan,
  changeUnderlayPlan,
  changeViewPlan,
  copySheetWithContents,
  deleteSheetPlan,
  deleteViewPlan,
  imageFramePlan,
  imagesToBackPlan,
  isPcbDesign,
  moveSheetPlan,
  newSchematicSheetPlan,
  newSheetPlan,
  numberFrom,
  pageSetupPlan,
  placeImagePlan,
  placePicturesPlan,
  lookOf,
  placeUnderlayPlan,
  renameSheetPlan,
  sheetByName,
  sheetFromTemplatePlan,
  sheetScaleOf,
  sheetTemplateOf,
  sheetsOf,
  type Modification,
  type SheetTemplate,
  type SheetChange,
  type TemplateImage,
} from '@mintplayer/mercator-snap';
import { sheetFieldsCommand, sheetPlaces } from './sheet-fields';
import { remapCopiedFollowers, remapTemplateFollowers } from './annotations/copied-sheet';
import { HEAD_PLACE, joined, emptyCommand, type StylesHost } from '../styles/styles-host';
import type { ViewRequest } from '../view.protocol';

// The worker's handling of sheets, views, pictures and PDF underlays (annotation PRD D9, D10, D17, D24, D26; M5, M8, M9). The plans are
// in the snap library (`sheet-plans.ts`, `view-plans.ts`, `image-plans.ts`, `underlay-plans.ts`, `sheet-template.ts`): each is run on a
// document of its own that holds what its `*_NEEDS` names, and the command it returns is stored as one undoable edit.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

/** The four kinds that this file applies. */
export const isSheetChange = (change: Modification): change is SheetChange => change.kind === 'sheet' || change.kind === 'view' || change.kind === 'image' || change.kind === 'underlay';

/** Changes that name no shape: a sheet's, a new view's or picture's, and the picture frame. */
export function sheetChangeWithoutShapes(change: Modification): boolean {
  if (change.kind === 'sheet') return true;
  if (change.kind === 'view') return change.op.op === 'add';
  if (change.kind === 'image') return change.op.op === 'place' || change.op.op === 'frame';
  if (change.kind === 'underlay') return change.op.op === 'place';
  return false;
}

const hex = (handle: number): string => handle.toString(16).toUpperCase();
const refused = (plan: Command | { readonly refused: string }): plan is { readonly refused: string } => 'refused' in plan;

/** The block record a layout owner names (its handle), in a document. */
const blockOf = (document: CadDocument, owner: string): BlockRecord | null => document.blockRecords.entries().find((block) => hex(block.handle) === owner) ?? null;

/** The sheet whose paper block the owner is. */
function sheetOfOwner(document: CadDocument, owner: string): string | null {
  return sheetsOf(document).find((layout) => layout.associatedBlock !== null && hex(layout.associatedBlock.handle) === owner)?.name ?? null;
}

/**
 * Where the records of a command are saved: a new entity goes to the cell of the block it is in, what travels with it goes with it, and
 * every other new record is the head's. A record that exists is where it was (`seed` is the handle seed before the plan).
 */
export function placeOperations(host: StylesHost, operations: readonly Operation[], seed: number, document?: CadDocument): void {
  const { view } = host;
  const isFresh = freshSince(host, seed);
  const made = document === undefined || host.measure === undefined ? null : newEntitiesOf(document, operations, isFresh);
  let own = '';
  for (const operation of operations) {
    // A record removed needs a place too, or the save refuses: one of the cells was looked up first (`placeLoadedRecords`), so one
    // still unknown is the head's (a sheet's layout and its block, when the sheet goes).
    if (operation.op === 'remove' && !isFresh(operation.handle) && view.saves.cellOf(operation.handle) === undefined) view.saves.loaded(operation.handle, HEAD_PLACE);
    if (operation.op !== 'put') continue;
    const { handle, record } = operation;
    // A PCB design's nets, parts and boards have keys of their own, and no handle (`StylesHost.recorded` places them).
    if (isDesignPiece(handle)) continue;
    // Placed already (by what the plan was joined with, the fields of the inserts): it stays where it is.
    if (view.saves.cellOf(handle) !== undefined) continue;
    const entity = typeof record['$k'] === 'number';
    if (!isFresh(handle)) {
      // Not found in the cells (`placeLoadedRecords` looked them up): one that travels with an entity the session placed (an INSERT's
      // attribute) is saved with it, as `EditSaves.note` saves a new one; the rest is the head's.
      if (view.saves.cellOf(handle) === undefined) {
        const owner = referenceKey((record as RecordObject)['owner']);
        const cell = owner === undefined ? undefined : view.saves.cellOf(owner);
        view.saves.loaded(handle, typeof cell === 'string' ? { cell, entity: false, primitives: 0, box: null, with: owner } : HEAD_PLACE);
      }
      continue;
    }
    if (entity) {
      own = handle;
      const block = referenceKey((record as RecordObject)['owner']);
      // Measured as a save measures a new entity, so that a session that reads it later takes off what was counted (D41).
      const shape = made?.get(handle);
      const size = shape === undefined ? null : host.measure!(document!, shape);
      view.saves.placed(handle, { cell: block === undefined ? null : view.saves.cellFor(block, null), entity: true, primitives: size?.primitives ?? 1, box: size?.box ?? null });
    } else if (own !== '' && referenceKey((record as RecordObject)['owner']) === own) {
      view.saves.placed(handle, { cell: view.saves.cellOf(own) ?? null, entity: false, primitives: 0, box: null, with: own });
    } else {
      view.saves.placed(handle, HEAD_PLACE);
    }
  }
}

/**
 * Whether a record was made by the plan: its handle is at or above `seed`, the drawing's seed before it, and in this tab's own range. The handles above
 * that are another tab's (multi-board PRD §8.2 item 6).
 */
function freshSince(host: StylesHost, seed: number): (handle: string) => boolean {
  // The template store passes nothing but the saves: it is alone in its drawing.
  const end = (host.view.seed as HandleSeed | undefined)?.state.end ?? Infinity;
  return (handle) => {
    const number = Number.parseInt(handle, 16);
    return number >= seed && number < end;
  };
}

/** The entities of the plan's document that its operations make, by handle: one pass over the blocks. */
function newEntitiesOf(document: CadDocument, operations: readonly Operation[], isFresh: (handle: string) => boolean): Map<string, Entity> {
  const wanted = new Set<string>();
  for (const operation of operations) {
    if (operation.op === 'put' && isFresh(operation.handle) && typeof operation.record['$k'] === 'number') wanted.add(operation.handle);
  }
  const found = new Map<string, Entity>();
  if (wanted.size === 0) return found;
  for (const block of document.blockRecords.entries()) {
    for (const entity of block.entities) {
      const key = entity.handle.toString(16).toUpperCase();
      if (wanted.has(key)) found.set(key, entity);
    }
  }
  return found;
}

/**
 * The records a plan's command changes or removes, read from the cells (`freshDocument`), that the session had not placed: the cells of
 * their blocks are asked where each is (`placeLoaded`), before `placeOperations` takes what is left for the head's. Without this, a view
 * of a sheet changed after the drawing was opened went to the head as well as its cell, and the drawing no longer opened; a view or a
 * sheet removed so had no place, and the save refused (annotation PRD D38). The owner is the record's as it was, for a removed one its
 * inverse's.
 */
export async function placeLoadedRecords(host: StylesHost, command: Command, seed: number): Promise<void> {
  const isFresh = freshSince(host, seed);
  const before = new Map<string, RecordObject>();
  for (const operation of command.inverses) if (operation.op === 'put') before.set(operation.handle, operation.record);
  const owners = new Set<string>();
  const handles: string[] = [];
  for (const operation of command.operations) {
    if (operation.op === 'header' || isFresh(operation.handle) || host.view.saves.cellOf(operation.handle) !== undefined) continue;
    const record = before.get(operation.handle) ?? (operation.op === 'put' ? operation.record : undefined);
    const owner = record === undefined ? undefined : referenceKey(record['owner']);
    if (owner === undefined) continue;
    owners.add(owner);
    handles.push(operation.handle);
  }
  if (handles.length > 0) await host.placeLoaded?.([...owners], handles);
}

export interface Context {
  readonly host: StylesHost;
  readonly request: ModifyRequest;
  readonly started: number;
  readonly said: string[];
}

/**
 * The middle of what the model holds, from its cells' boxes as the index states them, or null for an empty model. A sheet from a
 * template looks there (annotation PRD D34): the template's own place is not the drawing's.
 */
export function middleOfModel(host: Pick<StylesHost, 'view'>): [number, number] | null {
  const model = host.view.layoutOwners[0];
  let box: [number, number, number, number] | null = null;
  for (const cell of host.view.cells) {
    if (cell.owner !== model || cell.box === null) continue;
    const [x0, y0, x1, y1] = cell.box;
    box = box === null ? [x0, y0, x1, y1] : [Math.min(box[0], x0), Math.min(box[1], y0), Math.max(box[2], x1), Math.max(box[3], y1)];
  }
  return box === null ? null : [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
}

/** Stores a plan's command: its records placed, its associates added, and applied as one edit. */
export async function store(context: Context, document: CadDocument, seed: number, command: Command): Promise<void> {
  const { host, request, started, said } = context;
  host.view.seed.passed(document.header.handleSeed);
  if (command.operations.length === 0) return host.applyEdit([], [], started, [], said);
  await placeLoadedRecords(host, command, seed);
  placeOperations(host, command.operations, seed, document);
  const recorded = host.recorded(await host.associated(request.owner, command));
  // Every layout the command touches, and the one the user is on.
  const owners = new Set<string>([request.owner]);
  for (const operation of recorded.operations) {
    if (operation.op !== 'put') continue;
    const block = referenceKey(operation.record['owner']);
    if (block !== undefined && host.view.layoutOwners.includes(block)) owners.add(block);
  }
  await host.applyEdit(recorded.operations, [...owners], started, [], said);
}

/** A document for the plan, whose new objects get this tab's next handles. */
export async function documentFor(context: Context, owner: string | readonly string[] | null, handles: readonly string[]): Promise<{ document: CadDocument; seed: number }> {
  const { host } = context;
  const document = (await host.freshDocument?.(owner, handles)) as CadDocument;
  numberFrom(document, host.view.seed.upcoming);
  return { document, seed: document.header.handleSeed };
}

/** The fields of every sheet's inserts for the sheets as the plan left them, in the plan's own undo step (annotation PRD D9, D11). */
async function withSheetFields(context: Context, document: CadDocument, command: Command): Promise<Command> {
  const { host } = context;
  // The plan numbered its new objects from the document's seed: what the fields take after them must not repeat a handle.
  host.view.seed.passed(document.header.handleSeed);
  const fields = await sheetFieldsCommand(host, command.name, sheetPlaces(document));
  numberFrom(document, host.view.seed.upcoming);
  return fields.operations.length === 0 ? command : joined(command, fields);
}

/**
 * What follows a paste into a new sheet's paper (annotation PRD D9, D11, D24): its pictures, which the paste leaves out, and the fields of
 * the title block that came with it (sheet number, name, count). Each is stored as a command of its own; `oneStep` joins them.
 */
async function afterPaste(context: Context, paperBlock: string, images: readonly TemplateImage[]): Promise<void> {
  const { host } = context;
  if (images.length > 0) {
    const { document, seed } = await documentFor(context, null, []);
    const block = blockOf(document, paperBlock);
    let command: Command = emptyCommand(context.request.name);
    if (block !== null) {
      for (const image of images) {
        const plan = placeImagePlan(document, image.file, { matrix: image.matrix }, block, (made) => lookOf(document, made, image));
        if (!refused(plan)) command = joined(command, plan);
      }
    }
    if (command.operations.length > 0) await store(context, document, seed, command);
  }
  // The new sheet's own view says the scale, and the drawing the coordinate system, for the title block's fields (annotation PRD D11, D24). The
  // date fills in now, and only now: a later change of the sheets leaves it (D43).
  const { document, seed } = await documentFor(context, paperBlock, []);
  const places = sheetPlaces(document);
  const place = places.get(paperBlock);
  const layout = sheetsOf(document).find((own) => own.associatedBlock !== null && hex(own.associatedBlock.handle) === paperBlock);
  if (place !== undefined && layout !== undefined) places.set(paperBlock, { ...place, scale: sheetScaleOf(document, layout), coordinateSystem: host.view.crs === '' ? null : host.view.crs, date: new Date() });
  const fields = await sheetFieldsCommand(host, context.request.name, places);
  if (fields.operations.length > 0) await store(context, document, seed, fields);
}

/**
 * The commands stored since `mark` become one command, so that one undo takes a whole new sheet back (annotation PRD D24). The history
 * only knows undo and record: the steps are taken off one by one and put back as the one they make.
 */
export function oneStep(host: StylesHost, mark: Command | null): void {
  const { history } = host.view;
  const taken: Command[] = [];
  while (history.canUndo && history.last !== mark) taken.unshift(history.undo()!);
  if (taken.length === 0) return;
  history.record(taken.reduce((first, next) => joined(first, next)));
}

/** The pictures and pages of a paste, placed in the owner's block as a command of their own (the caller joins it with the paste by `oneStep`). */
export async function pastePictures(
  host: StylesHost,
  at: { readonly name: string; readonly owner: string },
  pictures: readonly ClipboardPicture[],
  files: ReadonlyMap<string, { readonly id: string }>,
  by: readonly [number, number],
): Promise<void> {
  const request = { type: 'modify', name: at.name, owner: at.owner, entities: [] } as unknown as ModifyRequest;
  const context: Context = { host, request, started: performance.now(), said: [] };
  const { document, seed } = await documentFor(context, null, []);
  const { command, left } = placePicturesPlan(document, pictures, files, blockOf(document, at.owner) ?? document.modelSpace(), by);
  if (left > 0) context.said.push('pictureNotPasted');
  if (command.operations.length > 0) await store(context, document, seed, command);
}

/** What a refusal says: `sheet<Reason>`, `view<Reason>`, ... */
const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

export async function sheetModify(host: StylesHost, request: ModifyRequest, change: SheetChange): Promise<void> {
  const context: Context = { host, request, started: performance.now(), said: [] };
  const { said } = context;
  const refuse = (kind: string, reason: string): Promise<void> => {
    said.push(`${kind}${capital(reason)}`);
    return host.applyEdit([], [], context.started, [], said);
  };
  const handles = request.entities.map((entity) => entity.handle);
  const label = host.view.key;
  const crs = host.view.crs;

  if (change.kind === 'sheet') {
    const op = change.op;
    // Copying, deleting and saving as a template read the paper's entities too.
    const head = await documentFor(context, null, []);
    const found = op.op === 'new' || op.op === 'fromTemplate' ? null : 'name' in op ? sheetByName(head.document, op.name) : null;
    if (op.op !== 'new' && op.op !== 'fromTemplate' && found === null) return refuse('sheet', 'unknown');
    const owner = found?.associatedBlock === null || found === null ? null : hex(found.associatedBlock!.handle);
    const needsPaper = op.op === 'copy' || op.op === 'delete' || op.op === 'saveTemplate';
    const { document, seed } = needsPaper ? await documentFor(context, owner, []) : head;

    if (op.op === 'saveTemplate') {
      const template = sheetTemplateOf(document, op.name, op.templateName, crs, op.ticked);
      if ('refused' in template) return refuse('sheet', template.refused);
      // The style library keeps it (annotation PRD D24); the page does that.
      host.post({ type: 'sheetTemplate', template });
      return host.applyEdit([], [], context.started, [], said);
    }
    if (op.op === 'copy') {
      const copy = copySheetWithContents(document, op.name, op.to, label, crs);
      if (refused(copy as never)) return refuse('sheet', (copy as { refused: string }).refused);
      const made = copy as Exclude<typeof copy, { refused: string }>;
      const mark = host.view.history.last;
      await store(context, document, seed, await withSheetFields(context, document, made.command));
      if (made.payload !== null) await host.pasteInto?.(made.payload, made.paperBlock, request.name);
      await afterPaste(context, made.paperBlock, made.images);
      // The copy's north arrow and scale bar follow the copy's views, not the original's (sheets round).
      if (owner !== null) await remapCopiedFollowers(host, request, owner, made.paperBlock);
      oneStep(host, mark);
      return;
    }
    let command: Command | { readonly refused: string };
    switch (op.op) {
      case 'new':
        // PCB PRD §5.5 C2: a design's new sheet is a schematic sheet, with the frame and the design's title block (made with the design,
        // so its labels are in the language the design was made in).
        command = isPcbDesign(document) ? newSchematicSheetPlan(document, op.name, op.setup) : newSheetPlan(document, op.name, op.setup);
        break;
      case 'fromTemplate':
        command = sheetFromTemplatePlan(document, op.template, op.name, op.scale, { look: middleOfModel(context.host) });
        break;
      case 'rename':
        command = renameSheetPlan(document, op.name, op.to);
        break;
      case 'move':
        command = moveSheetPlan(document, op.name, op.index);
        break;
      case 'delete':
        command = deleteSheetPlan(document, op.name);
        break;
      case 'setup':
        command = pageSetupPlan(document, op.name, op.changes);
        break;
      default:
        return refuse('sheet', 'unknown');
    }
    if (refused(command)) return refuse('sheet', command.refused);
    const mark = host.view.history.last;
    await store(context, document, seed, op.op === 'setup' ? command : await withSheetFields(context, document, command));
    if (op.op === 'fromTemplate') {
      // Sheet, shapes, pictures and fields are one undo step (annotation PRD D24).
      const made = sheetByName(document, op.name)?.associatedBlock;
      if (made !== null && made !== undefined) {
        if (op.template.payload !== null) await host.pasteInto?.(op.template.payload, hex(made.handle), request.name);
        await afterPaste(context, hex(made.handle), op.template.images ?? []);
        // The template's north arrow and scale bar follow the new sheet's views, not the template's.
        await remapTemplateFollowers(host, request, hex(made.handle), op.template.views.map((view) => view.handle));
      }
      oneStep(host, mark);
    }
    return;
  }

  if (change.kind === 'view') {
    const { document, seed } = await documentFor(context, request.owner, handles);
    const sheet = change.op.op === 'add' && change.op.sheet !== null ? change.op.sheet : sheetOfOwner(document, request.owner);
    if (sheet === null) return refuse('sheet', 'unknown');
    let command: Command = emptyCommand(request.name);
    if (change.op.op === 'add') {
      const plan = addViewPlan(document, sheet, change.op.place, change.op.shows, change.op.turn);
      if (refused(plan)) return refuse('view', plan.refused);
      command = plan;
    } else {
      for (const handle of handles) {
        const plan = change.op.op === 'delete' ? deleteViewPlan(document, sheet, handle) : changeViewPlan(document, sheet, handle, change.op.change);
        if (refused(plan)) return refuse('view', plan.refused);
        command = joined(command, plan);
      }
    }
    return store(context, document, seed, command);
  }

  // Pictures and PDFs: model space, or the paper block of the sheet the user is on.
  const { document, seed } = await documentFor(context, null, handles);
  const block = blockOf(document, request.owner) ?? document.modelSpace();
  let command: Command = emptyCommand(request.name);
  if (change.kind === 'image') {
    const op = change.op;
    if (op.op === 'place') {
      const plan = placeImagePlan(document, op.file, op.place, block);
      if (refused(plan)) return refuse('image', plan.refused);
      command = plan;
    } else if (op.op === 'frame') {
      const plan = imageFramePlan(document, op.shown);
      if (refused(plan)) return refuse('image', plan.refused);
      command = plan;
    } else if (op.op === 'toBack') {
      const plan = imagesToBackPlan(document, handles);
      if (refused(plan)) return refuse('image', plan.refused);
      command = plan;
    } else {
      for (const handle of handles) {
        const plan = changeImagePlan(document, handle, op.change);
        if (refused(plan)) return refuse('image', plan.refused);
        command = joined(command, plan);
      }
    }
  } else {
    const op = change.op;
    if (op.op === 'place') {
      const plan = placeUnderlayPlan(document, op.pdf, op.place, block);
      if (refused(plan)) return refuse('underlay', plan.refused);
      command = plan;
    } else {
      for (const handle of handles) {
        const plan = changeUnderlayPlan(document, handle, op.change);
        if (refused(plan)) return refuse('underlay', plan.refused);
        command = joined(command, plan);
      }
    }
  }
  return store(context, document, seed, command);
}
