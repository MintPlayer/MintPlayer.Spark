import { fromRecords, headWithSeed, readCadFile, recordsFromContent, toRecords, type CadDocument, type Command, type RecordObject } from '@mintplayer/mercator-cad';
import { EditSaves, type SaveBatch } from '@mintplayer/mercator-render';
import { isRefusal, sheetsOf, type PlanRefusal, type SheetTemplate, type TemplateImage } from '@mintplayer/mercator-snap';
import type { DrawingIndex } from '../../view.protocol';
import { HEAD_PLACE } from '../../styles/styles-host';
import { placeOperations } from '../../worker/sheet-modify';
import { addPlainTemplates } from './plain-templates';
import { deleteTemplatePlan, renameTemplatePlan, templateIntoDocument, templateOfLayout, type TemplateListing } from './template-graft';

// Where the templates live (annotation PRD D24): paper layouts of the user's own style drawings. A template is saved, renamed and deleted in a
// drawing that is not open, with the saves an open drawing's edits go by: the editing lease, then `PATCH drawings/{key}/content` at the
// version that was read, in the batches `EditSaves` makes. Another tab that edits the drawing holds the lease, so its work is never written
// over; a version that moved since the read is read again, once.

/** What a call can fail with: the HTTP status and the API's code (`lease`, `content.version`, `quota.drawings` ...). */
export class TransportError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`The server answered ${status}${code === null ? '' : ` (${code})`}.`);
  }
}

/** The server's calls this part needs: the page implements them over `fetch`, a spec over a drawing in memory. */
export interface DrawingTransport {
  index(key: string): Promise<DrawingIndex>;
  cell(key: string, index: DrawingIndex, cell: string): Promise<[string, RecordObject][]>;
  takeLease(key: string, origin: string): Promise<void>;
  releaseLease(key: string, origin: string): Promise<void>;
  patch(key: string, body: { version: number; ops: SaveBatch['ops']; cells: SaveBatch['cells']; entityCount: number; origin: string }): Promise<{ version: number }>;
  /** `POST drawings/{to}/files/copy`: the id the copy has in `to`. */
  copyFile(to: string, from: string, fileId: string): Promise<string>;
  /** The starter's DXF, which is no stored drawing. */
  starterSource(): Promise<Uint8Array>;
}

/** A style drawing as it is stored: its document, the cell of every record (null for the head's), and the index it was read at. */
export interface StoredDrawing {
  readonly document: CadDocument;
  readonly cellOf: ReadonlyMap<string, string | null>;
  /** Every record as stored, by handle. */
  readonly records: ReadonlyMap<string, RecordObject>;
  readonly index: DrawingIndex;
}

export async function readStored(transport: DrawingTransport, key: string): Promise<StoredDrawing> {
  const index = await transport.index(key);
  const content = recordsFromContent(index);
  const cellOf = new Map<string, string | null>();
  for (const handle of content.records.keys()) cellOf.set(handle, null);
  const cells = await Promise.all(index.cells.map(async ({ cell }) => ({ cell, records: await transport.cell(key, index, cell) })));
  for (const { cell, records } of cells) {
    for (const [handle, record] of records) {
      content.records.set(handle, record);
      cellOf.set(handle, cell);
    }
  }
  return { document: fromRecords(content), cellOf, records: content.records, index };
}

/**
 * The saves of a command on a stored drawing: what exists is saved where it is (a record of a cell in that cell, a head record in the
 * head), the new records are placed as a new sheet's are (`placeOperations`), and the command is noted. `saves.take` then gives the batches.
 */
export function savesOf(stored: StoredDrawing, command: Command, seedBefore: number, seedAfter: number): EditSaves {
  const { index } = stored;
  const saves = new EditSaves({ version: index.version, cells: index.cells.map((c) => ({ cell: c.cell, entities: c.entities, primitives: c.primitives, box: c.box })) }, seedBefore);
  for (const operation of command.operations) {
    if (operation.op === 'header' || !stored.cellOf.has(operation.handle)) continue;
    const cell = stored.cellOf.get(operation.handle)!;
    saves.loaded(operation.handle, cell === null ? HEAD_PLACE : { cell, entity: typeof stored.records.get(operation.handle)?.['$k'] === 'number', primitives: 0, box: null });
  }
  placeOperations({ view: { saves } } as never, command.operations, seedBefore);
  saves.note(command.operations, seedAfter);
  return saves;
}

/** Why a change of a style drawing was not made, or the version it was saved at. */
export type Changed = { readonly version: number } | { readonly refused: string };

/**
 * Changes a stored style drawing: takes the lease (refused with `open` while another tab holds it), reads the drawing, lets `make` write
 * the change into the document as a command, and saves it. A version that moved meanwhile is read again, once.
 */
export async function changeStyleDrawing(transport: DrawingTransport, key: string, origin: string, make: (document: CadDocument) => Command | PlanRefusal): Promise<Changed> {
  try {
    await transport.takeLease(key, origin);
  } catch (error) {
    if (error instanceof TransportError && error.code === 'lease') return { refused: 'open' };
    throw error;
  }
  try {
    for (let attempt = 0; ; attempt++) {
      const stored = await readStored(transport, key);
      const before = toRecords(stored.document).records;
      let seedBefore = stored.document.header.handleSeed;
      for (const handle of before.keys()) seedBefore = Math.max(seedBefore, (Number.parseInt(handle, 16) || 0) + 1);
      stored.document.header.handleSeed = seedBefore;
      const command = make(stored.document);
      if (isRefusal(command)) return { refused: command.refused };
      if (command.operations.length === 0) return { version: stored.index.version };
      const saves = savesOf(stored, command, seedBefore, Math.max(stored.document.header.handleSeed, seedBefore));
      const head = (seed: number) => headWithSeed(stored.index.head, seed);
      try {
        let version = stored.index.version;
        for (let batch = saves.take(head); batch !== null; batch = saves.take(head)) {
          version = (await transport.patch(key, { version: batch.version, ops: batch.ops, cells: batch.cells, entityCount: batch.entityCount, origin })).version;
          saves.saved(version);
        }
        return { version };
      } catch (error) {
        if (error instanceof TransportError && error.code === 'content.version' && attempt === 0) continue;
        if (error instanceof TransportError && error.code === 'content.version') return { refused: 'changed' };
        throw error;
      }
    }
  } finally {
    await transport.releaseLease(key, origin).catch(() => undefined);
  }
}

/** The name a template takes in a style drawing: the one asked for, or the first " (n)" after it that no sheet of the drawing has. */
export function freeTemplateName(wanted: string, taken: readonly string[]): string {
  const names = new Set(taken.map((name) => name.toUpperCase()));
  let free = wanted;
  for (let n = 2; names.has(free.toUpperCase()); n++) free = `${wanted} (${n})`;
  return free;
}

/**
 * Saves a template into a style drawing as a new paper layout (D24). Its pictures' files are copied into the style drawing first, and
 * the layout's pictures point at the copies. Answers the name it was saved under.
 */
export async function saveTemplate(transport: DrawingTransport, style: string, from: string, template: SheetTemplate, origin: string): Promise<{ name: string } | { refused: string }> {
  const images: TemplateImage[] = [];
  for (const image of template.images ?? []) images.push({ ...image, file: { ...image.file, id: await transport.copyFile(style, from, image.file.id) } });
  let name = template.name;
  const changed = await changeStyleDrawing(transport, style, origin, (document) => {
    name = freeTemplateName(template.name, templateNamesIn(document));
    return templateIntoDocument(document, { ...template, images }, name);
  });
  return 'refused' in changed ? changed : { name };
}

/** The names of all sheets of a document, which a template's name must not repeat. */
const templateNamesIn = (document: CadDocument): string[] => sheetsOf(document).map((layout) => layout.name);

export async function renameStoredTemplate(transport: DrawingTransport, style: string, name: string, to: string, origin: string): Promise<Changed> {
  return changeStyleDrawing(transport, style, origin, (document) => renameTemplatePlan(document, name, to));
}

export async function deleteStoredTemplate(transport: DrawingTransport, style: string, name: string, origin: string): Promise<Changed> {
  return changeStyleDrawing(transport, style, origin, (document) => deleteTemplatePlan(document, name));
}

/** The documents of the user's style drawings and of the starter, read as they are now, and the templates in each. */
export async function documentOf(transport: DrawingTransport, listing: Pick<TemplateListing, 'drawingKey' | 'starter'>, text: (key: string) => string = (key) => key): Promise<CadDocument> {
  if (listing.starter) {
    // The starter's plain templates (D24) are made as it is read; `text` is the language of the labels in their title blocks.
    const document = readCadFile(await transport.starterSource()).document;
    addPlainTemplates(document, text);
    return document;
  }
  return (await readStored(transport, listing.drawingKey)).document;
}

/**
 * A template ready to make a sheet of in the drawing `into`: read from its style drawing as it is now, with its pictures' files copied into
 * `into`. The payload's coordinate system is left empty, so no paste is refused for it.
 */
export async function resolveTemplate(transport: DrawingTransport, listing: TemplateListing, into: string, text: (key: string) => string = (key) => key): Promise<SheetTemplate | PlanRefusal> {
  const document = await documentOf(transport, listing, text);
  const template = templateOfLayout(document, listing.name, listing.drawingName, '');
  if (isRefusal(template)) return template;
  const images: TemplateImage[] = [];
  for (const image of template.images ?? []) images.push({ ...image, file: { ...image.file, id: await transport.copyFile(into, listing.drawingKey, image.file.id) } });
  return { ...template, images };
}
