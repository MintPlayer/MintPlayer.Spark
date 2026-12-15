import { EditHistory, fromRecords, readDxf, TextEntity, toRecords, XYZ, type CadDocument, type Command, type RecordObject } from '@mintplayer/mercator-cad';
import {
  addViewPlan,
  isRefusal,
  keyOf,
  newSheetPlan,
  pageSetup,
  placeImagePlan,
  sheetByName,
  sheetsOf,
  sheetTemplateOf,
  viewsOf,
  type SheetTemplate,
} from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import type { StylesHost } from '../../styles/styles-host';
import type { DrawingIndex } from '../../view.protocol';
import { oneStep } from '../../worker/sheet-modify';
import { templateIntoDocument, templateListings, templatePicture } from './template-graft';
import { changeStyleDrawing, deleteStoredTemplate, readStored, renameStoredTemplate, resolveTemplate, saveTemplate, TransportError, type DrawingTransport } from './template-store';
import { newDrawingBytes } from '../../../repo-files-test-kit';

// The chain of annotation PRD D24 on invented drawings: a sheet is saved as a template into a style drawing, the style drawing is read again
// as a page reload would, and a sheet is made from the template in another drawing. The server is a drawing kept in memory.

const fresh = (): CadDocument => readDxf(newDrawingBytes()).document;

/** A plan's result, or the test fails with its refusal: what is left of the result once a refusal is taken out. */
const must = <T>(result: T): Exclude<T, { readonly refused: string }> => {
  if (isRefusal(result)) throw new Error(`refused: ${result.refused}`);
  return result as Exclude<T, { readonly refused: string }>;
};

function stored(before: CadDocument, command: Command): CadDocument {
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

/** An invented drawing with a sheet 'Plan': a view, a loose text that differs per plan and one that does not, and a logo of file `logo`. */
function planDrawing(withLogo: boolean): CadDocument {
  let document = fromRecords(toRecords(fresh()));
  document = stored(document, must(newSheetPlan(document, 'Plan', pageSetup())));
  document = stored(document, must(addViewPlan(document, 'Plan', { kind: 'corners', a: [10, 10], b: [200, 150] }, { kind: 'window', min: [0, 0], max: [100, 100], scale: 500 }, undefined)));
  const paper = sheetByName(document, 'Plan')!.associatedBlock!;
  for (const [value, x, y] of [['Surveyor Example', 20, 5], ['Project 7', 20, 8]] as const) {
    const text = new TextEntity();
    text.handle = document.header.handleSeed;
    document.header.handleSeed = text.handle + 1;
    text.value = value;
    text.insertPoint = new XYZ(x, y, 0);
    text.height = 2.5;
    text.layer = document.layers.get('0');
    text.owner = paper;
    paper.entities.push(text);
  }
  document = fromRecords(toRecords(document));
  if (withLogo) {
    const made = must(placeImagePlan(document, { id: 'logo', name: 'logo.png', pixelsWide: 100, pixelsHigh: 50 }, { matrix: [0.1, 0, 0, 0.1, 5, 5] }, sheetByName(document, 'Plan')!.associatedBlock!));
    document = stored(document, made);
  }
  return document;
}

/** The server: one drawing's records, in the head and in cells, with its version and its lease. */
class MemoryServer implements DrawingTransport {
  readonly drawings = new Map<string, { head: unknown; records: Map<string, { record: RecordObject; cell: string | null }>; version: number; lease: string | null; seed: number }>();
  readonly copies: string[] = [];
  readonly patches: { key: string; version: number }[] = [];
  /** A save that fails once with a version conflict: another tab saved first. */
  conflictOnce = false;

  put(key: string, document: CadDocument): void {
    const content = toRecords(document);
    const records = new Map([...content.records].map(([handle, record]) => [handle, { record, cell: null as string | null }]));
    this.drawings.set(key, { head: { schema: content.schema, document: content.document }, records, version: 1, lease: null, seed: document.header.handleSeed });
  }

  async index(key: string): Promise<DrawingIndex> {
    const drawing = this.drawings.get(key)!;
    const cells = new Map<string, number>();
    const chunk: Record<string, RecordObject> = {};
    for (const [handle, { record, cell }] of drawing.records) {
      if (cell === null) chunk[handle] = record;
      else cells.set(cell, (cells.get(cell) ?? 0) + (typeof record['$k'] === 'number' ? 1 : 0));
    }
    return {
      key,
      name: key,
      crs: '',
      verticalDatum: null,
      version: drawing.version,
      generation: 'g1',
      complete: true,
      head: drawing.head as never,
      chunks: { head: chunk },
      cells: [...cells].map(([cell, entities]) => ({ cell, entities, primitives: entities, records: entities, bytes: 0, gzipBytes: 0, version: drawing.version, box: null })),
      rasters: [],
    } as unknown as DrawingIndex;
  }

  async cell(key: string, _index: DrawingIndex, cell: string): Promise<[string, RecordObject][]> {
    return [...this.drawings.get(key)!.records].filter(([, own]) => own.cell === cell).map(([handle, own]) => [handle, own.record]);
  }

  async takeLease(key: string, origin: string): Promise<void> {
    const drawing = this.drawings.get(key)!;
    if (drawing.lease !== null && drawing.lease !== origin) throw new TransportError(409, 'lease');
    drawing.lease = origin;
  }

  async releaseLease(key: string, origin: string): Promise<void> {
    const drawing = this.drawings.get(key)!;
    if (drawing.lease === origin) drawing.lease = null;
  }

  async patch(key: string, body: { version: number; ops: { op: string; handle?: string; cell?: string | null; value?: unknown }[]; origin: string }): Promise<{ version: number }> {
    const drawing = this.drawings.get(key)!;
    if (drawing.lease !== body.origin) throw new TransportError(409, 'lease');
    if (this.conflictOnce) {
      this.conflictOnce = false;
      drawing.version++;
      throw new TransportError(409, 'content.version');
    }
    if (body.version !== drawing.version) throw new TransportError(409, 'content.version');
    this.patches.push({ key, version: body.version });
    for (const op of body.ops) {
      if (op.op === 'head') drawing.head = op.value as RecordObject;
      else if (op.op === 'upsert') drawing.records.set(op.handle!, { record: op.value as RecordObject, cell: op.cell ?? null });
      else drawing.records.delete(op.handle!);
    }
    return { version: ++drawing.version };
  }

  async copyFile(to: string, from: string, fileId: string): Promise<string> {
    const id = `${to}-${fileId}`;
    this.copies.push(`${from}:${fileId}->${to}:${id}`);
    return id;
  }

  async starterSource(): Promise<Uint8Array> {
    return new Uint8Array();
  }
}

/** The template of the sheet 'Plan' of a drawing, with the first text ticked as differing per plan. */
function templateOf(document: CadDocument): SheetTemplate {
  const texts = paperTexts(document);
  return must(sheetTemplateOf(document, 'Plan', 'Plan', 'EPSG:31370', [{ handle: texts[0], name: 'Surveyor' }]));
}

const paperTexts = (document: CadDocument): string[] => sheetByName(document, 'Plan')!.associatedBlock!.entities.filter((entity) => entity instanceof TextEntity).map((entity) => keyOf(entity));

describe('a sheet template in the user\'s style drawing (annotation PRD D24)', () => {
  it('is saved, found again after a reload, and makes a sheet in another drawing', async () => {
    const server = new MemoryServer();
    server.put('style', fresh());
    const source = planDrawing(true);
    const template = templateOf(source);

    const saved = await saveTemplate(server, 'style', 'source', template, 'tab-1');
    expect(saved).toEqual({ name: 'Plan' });
    // The logo's file is copied into the style drawing, and the layout's picture points at the copy.
    expect(server.copies).toEqual(['source:logo->style:style-logo']);
    // The lease is let go again.
    expect(server.drawings.get('style')!.lease).toBeNull();

    // A reload: everything is read again from the server.
    const reread = await readStored(server, 'style');
    const [listing] = templateListings(reread.document, { key: 'style', name: 'Style', starter: false });
    expect(listing.name).toBe('Plan');
    expect(listing.paper).toBe('A3');
    expect(listing.views).toHaveLength(1);
    expect(templatePicture(listing).rects.map((rect) => rect.kind)).toEqual(['paper', 'view']);
    // The paper's entities are in a cell of their own, which the index lists.
    expect(reread.index.cells.length).toBeGreaterThan(0);

    // Another drawing makes a sheet of it: the shapes and the logo come along, the client's text is empty.
    const read = must(await resolveTemplate(server, listing, 'other'));
    expect(read.images).toEqual([expect.objectContaining({ file: expect.objectContaining({ id: 'other-style-logo' }) })]);
    expect(server.copies.at(-1)).toBe('style:style-logo->other:other-style-logo');
    const other = fromRecords(toRecords(fresh()));
    const command = must(templateIntoDocument(other, read, 'Plan 2'));
    expect(command.operations.length).toBeGreaterThan(0);
    const made = stored(other, command);
    const sheet = sheetByName(made, 'Plan 2')!;
    expect(viewsOf(sheet)).toHaveLength(1);
    const values = sheet.associatedBlock!.entities.filter((entity): entity is TextEntity => entity instanceof TextEntity).map((entity) => entity.value);
    expect(values.sort()).toEqual(['', 'Project 7']);
  });

  it('writes nothing over somebody else\'s work: an open drawing is refused, a moved version is read again once', async () => {
    const server = new MemoryServer();
    server.put('style', fresh());
    server.drawings.get('style')!.lease = 'somebody-else';
    const template = templateOf(planDrawing(false));
    expect(await saveTemplate(server, 'style', 'source', template, 'tab-1')).toEqual({ refused: 'open' });
    expect(server.patches).toHaveLength(0);

    server.drawings.get('style')!.lease = null;
    server.conflictOnce = true;
    expect(await saveTemplate(server, 'style', 'source', template, 'tab-1')).toEqual({ name: 'Plan' });
    expect(server.patches).toHaveLength(1);
    // The second save started from the version the other tab left.
    expect(server.patches[0].version).toBe(2);
  });

  it('keeps the name free: a second template of the same name is numbered', async () => {
    const server = new MemoryServer();
    server.put('style', fresh());
    const template = templateOf(planDrawing(false));
    await saveTemplate(server, 'style', 'source', template, 'tab-1');
    expect(await saveTemplate(server, 'style', 'source', template, 'tab-1')).toEqual({ name: 'Plan (2)' });
    const { document } = await readStored(server, 'style');
    expect(sheetsOf(document).map((layout) => layout.name).sort()).toEqual(['Layout1', 'Plan', 'Plan (2)']);
  });

  it('renames and deletes a template, the last one too', async () => {
    const server = new MemoryServer();
    server.put('style', fresh());
    await saveTemplate(server, 'style', 'source', templateOf(planDrawing(false)), 'tab-1');
    expect(await renameStoredTemplate(server, 'style', 'Plan', 'Boundary plan', 'tab-1')).toEqual(expect.objectContaining({ version: expect.any(Number) }));
    let { document } = await readStored(server, 'style');
    expect(templateListings(document, { key: 'style', name: 'Style', starter: false }).map((listing) => listing.name)).toEqual(['Boundary plan']);

    expect(await deleteStoredTemplate(server, 'style', 'Boundary plan', 'tab-1')).toEqual(expect.objectContaining({ version: expect.any(Number) }));
    ({ document } = await readStored(server, 'style'));
    expect(templateListings(document, { key: 'style', name: 'Style', starter: false })).toEqual([]);
    // Nothing of the layout is left in the stored records.
    expect([...server.drawings.get('style')!.records.values()].filter((own) => own.cell !== null)).toEqual([]);
  });

  it('refuses a change that makes no record, and lets the lease go', async () => {
    const server = new MemoryServer();
    server.put('style', fresh());
    expect(await changeStyleDrawing(server, 'style', 'tab-1', () => ({ refused: 'unknown' }))).toEqual({ refused: 'unknown' });
    expect(server.drawings.get('style')!.lease).toBeNull();
  });
});

describe('a new sheet is one undo step (annotation PRD D24)', () => {
  const host = (history: EditHistory): StylesHost => ({ view: { history } }) as unknown as StylesHost;
  const step = (name: string): Command => ({ name, operations: [{ op: 'remove', handle: name }], inverses: [{ op: 'remove', handle: `~${name}` }] });

  it('joins what was stored since the mark', () => {
    const history = new EditHistory();
    history.record(step('earlier'));
    const mark = history.last;
    history.record(step('sheet'));
    history.record(step('paste'));
    history.record(step('fields'));
    oneStep(host(history), mark);
    expect(history.last?.operations.map((op) => op.handle)).toEqual(['sheet', 'paste', 'fields']);
    // One undo takes the sheet back, the next the earlier command.
    expect(history.undo()?.name).toBe('sheet');
    expect(history.undo()?.name).toBe('earlier');
    expect(history.canUndo).toBe(false);
  });

  it('leaves a history alone when nothing was stored', () => {
    const history = new EditHistory();
    history.record(step('earlier'));
    oneStep(host(history), history.last);
    expect(history.names.undo).toBe('earlier');
  });
});
