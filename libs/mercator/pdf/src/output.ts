import { utf8 } from './format';

/** What the writer hands back: the file as a list of pieces. Concatenate them with `new Blob(parts)`. */
export type PdfParts = (Blob | Uint8Array)[];

/** The size in bytes of a list of pieces. */
export function partsSize(parts: PdfParts): number {
  let size = 0;
  for (const part of parts) {
    size += part instanceof Blob ? part.size : part.byteLength;
  }
  return size;
}

/** The pieces as one Blob. */
export function partsToBlob(parts: PdfParts): Blob {
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}

/** The pieces as one byte array (for tests and for small files; a big file should stay a Blob). */
export async function partsToBytes(parts: PdfParts): Promise<Uint8Array> {
  return new Uint8Array(await partsToBlob(parts).arrayBuffer());
}

/**
 * Where the bytes of the file go. Small pieces are kept in the heap; once `spillBytes` of them are there they move into a
 * Blob, which the browser holds outside the JavaScript heap and may keep on disk (annotation PRD S1: 16 MB of output peaked at
 * 174 MB of memory this way, against 860 MB for PDFKit).
 */
export class OutputSink {
  private parts: PdfParts = [];
  private heapBytes = 0;
  /** The position the next byte will have in the file. */
  public offset = 0;

  public constructor(private readonly spillBytes: number) {}

  public push(data: Uint8Array | Blob): void {
    if (data instanceof Blob) {
      this.parts.push(data);
      this.offset += data.size;
      return;
    }
    this.parts.push(data);
    this.offset += data.byteLength;
    this.heapBytes += data.byteLength;
    if (this.heapBytes > this.spillBytes) {
      this.parts = [new Blob(this.parts as BlobPart[])];
      this.heapBytes = 0;
    }
  }

  /** Writes ASCII or UTF-8 text. */
  public text(text: string): void {
    this.push(utf8(text));
  }

  public result(): PdfParts {
    return this.parts;
  }
}
