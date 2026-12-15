import {
  appIdCommand,
  deleteLayout,
  headTargetsOf,
  layerCopyCommand,
  lineTypeAddCommand,
  missingHeads,
  newPlace,
  shapeRemapper,
  skipUnsupported,
  textStyleAddCommand,
  toRecords,
  Insert,
  Viewport,
  withoutPlacement,
  type CadDocument,
  type ClipboardPayload,
  type ClipboardRow,
  type Command,
  type HeadTargets,
  type Operation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import {
  editDocument,
  isRefusal,
  keyOf,
  pageSetupOf,
  paperSides,
  placeImagePlan,
  lookOf,
  renameSheetPlan,
  sheetByName,
  sheetFromTemplatePlan,
  sheetsOf,
  sheetTemplateOf,
  viewsOf,
  type PlanRefusal,
  type SheetTemplate,
} from '@mintplayer/mercator-snap';
import { blockTableRecord, createBlocks } from '../../worker/paste-blocks';

// A sheet template is a paper layout of the user's own style drawing (annotation PRD D9, D11, D24). These are the pure parts: which layouts
// of a style drawing are templates, the picture the list draws of one, a template written into a style drawing's document as one command,
// and a template renamed or deleted. The page's service (`sheet-template.service.ts`) reads and saves the drawing around them.

/** The place a template has in the list: the drawing it is in, its name, its paper and the frames to draw it small. */
export interface TemplateListing {
  readonly drawingKey: string;
  readonly drawingName: string;
  /** The read-only starter: its templates are used, never changed. */
  readonly starter: boolean;
  readonly name: string;
  /** The paper's name (A3) and its sides in mm, as it lies. */
  readonly paper: string;
  readonly size: readonly [number, number];
  /** The frames of the views on the paper, `[x1, y1, x2, y2]` in mm. */
  readonly views: readonly (readonly [number, number, number, number])[];
  /** The box round the title block (the inserts that hold attributes), or null when the paper has none. */
  readonly titleBlock: readonly [number, number, number, number] | null;
}

/** The templates of a style drawing: its paper layouts that hold shapes or views (the empty `Layout1` of a new drawing is none). */
export function templateListings(document: CadDocument, drawing: { readonly key: string; readonly name: string; readonly starter: boolean }): TemplateListing[] {
  const found: TemplateListing[] = [];
  for (const layout of sheetsOf(document)) {
    const paper = layout.associatedBlock;
    if (paper === null) continue;
    const views = viewsOf(layout);
    const shapes = paper.entities.filter((entity) => !(entity instanceof Viewport));
    if (views.length === 0 && shapes.length === 0) continue;
    const setup = pageSetupOf(layout);
    const sides = paperSides(setup.paper) ?? [setup.paper.width, setup.paper.height];
    const frames = views.map((view): [number, number, number, number] => [view.center.x - view.width / 2, view.center.y - view.height / 2, view.center.x + view.width / 2, view.center.y + view.height / 2]);
    found.push({ drawingKey: drawing.key, drawingName: drawing.name, starter: drawing.starter, name: layout.name, paper: setup.paper.size ?? '', size: [sides[0], sides[1]], views: frames, titleBlock: titleBox(shapes.filter((shape): shape is Insert => shape instanceof Insert)) });
  }
  return found;
}

/** The box round the inserts that carry attributes: their places and their attributes' places (a block's own size is not read here). */
function titleBox(inserts: readonly Insert[]): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  for (const insert of inserts) {
    if (insert.attributes.length === 0) continue;
    const points = [[insert.insertPoint.x, insert.insertPoint.y], ...insert.attributes.map((attribute) => [attribute.insertPoint.x, attribute.insertPoint.y])];
    for (const [x, y] of points) box = box === null ? [x, y, x, y] : [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  }
  return box;
}

/** The SVG's parts for a listing: the paper's outline, the view frames and the title block, in a viewBox of the paper's own millimetres, y up. */
export function templatePicture(listing: TemplateListing): { viewBox: string; rects: { x: number; y: number; width: number; height: number; kind: 'paper' | 'view' | 'title' }[] } {
  const [w, h] = listing.size;
  // The paper's y runs up, an SVG's down.
  const rect = (box: readonly [number, number, number, number], kind: 'view' | 'title') => ({ x: box[0], y: h - box[3], width: box[2] - box[0], height: box[3] - box[1], kind });
  return {
    viewBox: `-2 -2 ${w + 4} ${h + 4}`,
    rects: [{ x: 0, y: 0, width: w, height: h, kind: 'paper' }, ...listing.views.map((view) => rect(view, 'view')), ...(listing.titleBlock === null ? [] : [rect(listing.titleBlock, 'title')])],
  };
}

/** The template of a layout of a style drawing, as a new sheet takes it (nothing is emptied: it was emptied when it was saved). */
export function templateOfLayout(document: CadDocument, name: string, label: string, crs: string): SheetTemplate | PlanRefusal {
  return sheetTemplateOf(document, name, label, crs, []);
}

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * A template written into a style drawing's document as one command (D24): the layout with its page setup and its views, the pictures
 * (their files are the style drawing's own by now: `template.images` holds the copied ids), and the shapes of the payload with the blocks,
 * layers, linetypes and text styles they use that the drawing lacks. The document is changed; the command is what to save.
 */
export function templateIntoDocument(document: CadDocument, template: SheetTemplate, name: string): Command | PlanRefusal {
  const plan = sheetFromTemplatePlan(document, template, name, null);
  if (isRefusal(plan)) return plan;
  let command: Command = plan;
  const paper = sheetByName(document, name)?.associatedBlock;
  if (paper === null || paper === undefined) return { refused: 'unknown' };
  for (const image of template.images ?? []) {
    const placed = placeImagePlan(document, image.file, { matrix: image.matrix }, paper, (made) => lookOf(document, made, image));
    if (!isRefusal(placed)) command = after(command, placed);
  }
  if (template.payload !== null) command = after(command, pastePayloadRecords(document, template.payload, keyOf(paper), name));
  return command;
}

/** One command after another. */
const after = (first: Command, second: Command): Command => ({ name: first.name, operations: [...first.operations, ...second.operations], inverses: [...second.inverses, ...first.inverses] });

/** The key of each row of the given classes, by upper-cased name. */
function rowsOf(records: ReadonlyMap<string, RecordObject>, types: readonly string[]): [string, string][] {
  return [...records].filter(([, record]) => types.includes(record.$t) && typeof record['name'] === 'string').map(([handle, record]) => [record['name'] as string, handle]);
}

/**
 * The clipboard's paste of a payload into a paper block, on the records of a document that is not open (the worker's `pastePayload` does
 * the same on the open drawing, with the edit layer and the saves). A shape keeps its place in the order it had. The handles come from the
 * document's seed, which is raised over what was taken.
 */
export function pastePayloadRecords(document: CadDocument, payload: ClipboardPayload, ownerKey: string, name: string): Command {
  const records = new Map(toRecords(document).records);
  let seed = document.header.handleSeed;
  for (const key of records.keys()) seed = Math.max(seed, (Number.parseInt(key, 16) || 0) + 1);
  const take = (): number => seed++;
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  const put = (operation: Operation): void => {
    if (operation.op !== 'put') return;
    const was = records.get(operation.handle);
    records.set(operation.handle, operation.record);
    operations.push(operation);
    inverses.unshift(was === undefined ? { op: 'remove', handle: operation.handle } : { op: 'put', handle: operation.handle, record: was });
  };
  const run = (command: Command | { refused: unknown } | null): boolean => {
    if (command === null || 'refused' in command) return false;
    for (const operation of command.operations) put(operation);
    return true;
  };

  const handles = {
    layers: hex(document.layers.handle),
    lineTypes: hex(document.lineTypes.handle),
    textStyles: hex(document.textStyles.handle),
    appIds: hex(document.appIds.handle),
    blocks: hex(document.blockRecords.handle),
  };
  const targets = {
    layers: headTargetsOf(rowsOf(records, ['Layer'])),
    lineTypes: headTargetsOf(rowsOf(records, ['LineType'])),
    textStyles: headTargetsOf(rowsOf(records, ['TextStyle'])),
    dimStyles: headTargetsOf(rowsOf(records, ['DimensionStyle'])),
    blocks: headTargetsOf(document.blockRecords.entries().map((block): [string, string] => [block.name, hex(block.handle)])),
    appIds: headTargetsOf(rowsOf(records, ['AppId'])),
  };
  const missing = missingHeads(payload.heads, { layers: targets.layers.keys(), lineTypes: targets.lineTypes.keys(), textStyles: targets.textStyles.keys(), dimStyles: targets.dimStyles.keys(), blocks: targets.blocks.keys(), appIds: targets.appIds.keys() });

  const upper = (text: string): string => text.toUpperCase();
  for (const row of missing.appIds) {
    const table = records.get(handles.appIds);
    const handle = take();
    if (table !== undefined && run(appIdCommand(name, [handles.appIds, table], handle, row.name))) targets.appIds.set(upper(row.name), hex(handle));
  }
  const remapRow = shapeRemapper(payload.heads, targets as HeadTargets, (key) => `~${key}`);
  const addRow = (kind: 'lineTypes' | 'textStyles' | 'layers', tableHandle: string, row: ClipboardRow, make: (table: readonly [string, RecordObject], source: RecordObject, handle: number) => Command | { refused: unknown }): void => {
    const table = records.get(tableHandle);
    if (table === undefined) return;
    const [[, source]] = remapRow([[row.handle, row.record]]);
    const handle = take();
    if (run(make([tableHandle, table], source, handle))) (targets[kind] as Map<string, string>).set(upper(row.name), hex(handle));
  };
  for (const row of missing.lineTypes) addRow('lineTypes', handles.lineTypes, row, (table, source, handle) => lineTypeAddCommand(name, table, source, handle));
  for (const row of missing.textStyles) addRow('textStyles', handles.textStyles, row, (table, source, handle) => textStyleAddCommand(name, table, source, handle));
  for (const row of missing.layers) {
    const lineTypeName = payload.heads.lineTypes.find((lineType) => lineType.handle === refKey(row.record['lineType']))?.name;
    const lineType = lineTypeName === undefined ? null : (targets.lineTypes.get(upper(lineTypeName)) ?? null);
    addRow('layers', handles.layers, row, (table, source, handle) => layerCopyCommand(name, table, source, lineType, handle));
  }
  // The blocks the shapes insert, from their definitions.
  const layerZero = targets.layers.get('0');
  const blockTable = records.get(handles.blocks);
  if (layerZero !== undefined && blockTable !== undefined && missing.blocks.length > 0) {
    const entries = document.blockRecords.entries().map((block) => ({ handle: block.handle, name: block.name }));
    const made = createBlocks({
      payload,
      missing: missing.blocks,
      targets,
      commandName: name,
      table: [handles.blocks, blockTableRecord(blockTable, entries)],
      layerZero,
      take,
      loadedHead: () => undefined,
      placedHead: () => undefined,
      placedEntity: () => undefined,
    });
    run(made);
  }

  // The shapes, under new handles, on the paper block.
  const { shapes } = skipUnsupported(payload, document.blockRecords.entries().map((block) => block.name).concat(missing.blocks.map((block) => block.name)));
  const newKeys = new Map<string, string>();
  for (const shape of shapes) for (const [key] of shape) newKeys.set(key, hex(take()));
  const remap = shapeRemapper(payload.heads, targets as HeadTargets, (key) => newKeys.get(key)!);
  for (const shape of shapes) {
    const parts = remap(withoutPlacement(shape));
    parts.forEach(([key, record], index) => {
      const own: RecordObject = { ...record };
      if (index === 0) {
        own['owner'] = { $h: ownerKey };
        own['$k'] = newPlace(Number.parseInt(key, 16));
      }
      put({ op: 'put', handle: key, record: own });
    });
  }
  document.header.handleSeed = Math.max(document.header.handleSeed, seed);
  return { name, operations, inverses };
}

const refKey = (value: unknown): string | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && typeof (value as { $h?: unknown }).$h === 'string' ? (value as { $h: string }).$h : undefined;

/** A template given another name (D24): the sheet is renamed in its drawing. */
export function renameTemplatePlan(document: CadDocument, name: string, to: string): Command | PlanRefusal {
  return renameSheetPlan(document, name, to);
}

/** A template deleted: its layout and everything on it. Unlike a sheet of a drawing, the last one may go. */
export function deleteTemplatePlan(document: CadDocument, name: string): Command | PlanRefusal {
  const layout = sheetByName(document, name);
  if (layout === null) return { refused: 'unknown' };
  return editDocument('DeleteTemplate', document, () => (deleteLayout(document, layout) ? null : { refused: 'unknown' }));
}
