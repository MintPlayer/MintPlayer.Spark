import type { CadRecords, RecordObject, RecordValue } from '@mintplayer/mercator-cad';
import { readCellRecords, type CellRecords } from '@mintplayer/mercator-render';

// The saved drawing as a conversion reads it (surveying PRD D26, M9): the viewer's worker writes it into the conversion's
// directory of the browser's private file system (OPFS), and the import's worker reads it there. One file holds the parts one
// after another, and a list beside it says where each lies: the head and the blocks' records as JSON, and each layout's cells as
// the server keeps them, gzip'd. So neither worker holds more than a cell of a layout at a time.

const PARTS = 'drawing';
const LIST = 'drawing.json';

type Span = readonly [at: number, bytes: number];

interface StoredDrawingList {
  head: Span;
  blocks: Span;
  cells: Span[];
  /** The entities of the layouts' cells, as the server counts them: the progress's total. */
  entities: number;
}

/** What the viewer's worker writes: its saved head, its blocks, and where a layout's cell is read. */
export interface StoredDrawingSource {
  head: CadRecords;
  blocks: CellRecords;
  /** The layouts' cells by the server's names, with the entities in each. */
  cells: readonly { name: string; entities: number }[];
  /** A cell's gzip'd bytes, as the server has it now. */
  bytes(name: string): Promise<ArrayBuffer>;
}

/** The cells read from the server at once. */
const AT_ONCE = 4;

/** Writes the drawing into `folder`. `progress` hears how many of its cells are in. */
export async function writeStoredDrawing(folder: FileSystemDirectoryHandle, source: StoredDrawingSource, progress: (done: number, total: number) => void): Promise<void> {
  const out = await (await folder.getFileHandle(PARTS, { create: true })).createWritable();
  let at = 0;
  const write = async (bytes: Uint8Array<ArrayBuffer>): Promise<Span> => {
    const span: Span = [at, bytes.length];
    await out.write(bytes);
    at += bytes.length;
    return span;
  };
  const text = (value: unknown): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(value));
  try {
    const head = await write(text({ schema: source.head.schema, document: source.head.document, records: [...source.head.records] }));
    const blocks = await write(text(source.blocks));
    const cells: Span[] = [];
    progress(0, source.cells.length);
    for (let from = 0; from < source.cells.length; from += AT_ONCE) {
      const read = await Promise.all(source.cells.slice(from, from + AT_ONCE).map(({ name }) => source.bytes(name)));
      for (const bytes of read) cells.push(await write(new Uint8Array(bytes)));
      progress(cells.length, source.cells.length);
    }
    await out.close();
    const list: StoredDrawingList = { head, blocks, cells, entities: source.cells.reduce((sum, { entities }) => sum + entities, 0) };
    const file = await (await folder.getFileHandle(LIST, { create: true })).createWritable();
    await file.write(JSON.stringify(list));
    await file.close();
  } catch (error) {
    await out.abort().catch(() => undefined);
    throw error;
  }
}

/** The drawing `writeStoredDrawing` left in a folder. */
export class StoredDrawing {
  private constructor(private readonly parts: Blob, private readonly list: StoredDrawingList) {}

  static async open(folder: FileSystemDirectoryHandle): Promise<StoredDrawing> {
    const read = async (name: string): Promise<File> => await (await folder.getFileHandle(name)).getFile();
    return new StoredDrawing(await read(PARTS), JSON.parse(await (await read(LIST)).text()) as StoredDrawingList);
  }

  /** The entities of the layouts. */
  get entities(): number {
    return this.list.entities;
  }

  async head(): Promise<CadRecords> {
    const { schema, document, records } = (await this.json(this.list.head)) as { schema: number; document: RecordObject; records: [string, RecordObject][] };
    return { schema, document, records: new Map(records) };
  }

  async blocks(): Promise<CellRecords> {
    return (await this.json(this.list.blocks)) as CellRecords;
  }

  /** The layouts' cells, one at a time. */
  async *cells(): AsyncGenerator<CellRecords> {
    for (const span of this.list.cells) yield await readCellRecords(this.slice(span));
  }

  private slice([at, bytes]: Span): Blob {
    return this.parts.slice(at, at + bytes);
  }

  private async json(span: Span): Promise<RecordValue | object> {
    return JSON.parse(await this.slice(span).text()) as object;
  }
}
