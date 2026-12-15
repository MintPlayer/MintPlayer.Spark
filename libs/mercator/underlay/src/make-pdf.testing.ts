// Builds small invented PDF files from plain strings for the tests (no file from a real drawing is used).

export interface TestPdfPage {
  /** The page's content stream. */
  readonly content: string;
  readonly mediaBox?: readonly [number, number, number, number];
  readonly cropBox?: readonly [number, number, number, number];
  readonly rotate?: number;
  /** Extra entries of the page's /Resources, e.g. `/Properties << /Oc1 6 0 R >>`. */
  readonly resources?: string;
}

export interface TestPdfObject {
  /** The object's number; the numbers 1 to 3 and 4 are taken by the catalog, the pages and the first page. */
  readonly number: number;
  /** The object's body without the `n 0 obj` and `endobj` lines. */
  readonly body: string;
  /** A stream's data; written after the body's dictionary. */
  readonly stream?: Uint8Array | string;
}

export interface TestPdfOptions {
  readonly pages: readonly TestPdfPage[];
  /** Objects with numbers from 100 up: layers, forms, images. */
  readonly objects?: readonly TestPdfObject[];
  /** Extra entries of the catalog, e.g. `/OCProperties << ... >>`. */
  readonly catalog?: string;
}

const encoder = new TextEncoder();

const bytesOf = (value: Uint8Array | string): Uint8Array => (typeof value === 'string' ? encoder.encode(value) : value);

/** Writes a PDF with a correct cross-reference table. Page `i` is object `10 + i`, its content `50 + i`. */
export function makePdf(options: TestPdfOptions): Uint8Array {
  const parts: Uint8Array[] = [];
  const offsets = new Map<number, number>();
  let length = 0;
  const push = (value: Uint8Array | string): void => {
    const bytes = bytesOf(value);
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (number: number, body: string, stream?: Uint8Array | string): void => {
    offsets.set(number, length);
    if (stream === undefined) {
      push(`${number} 0 obj\n${body}\nendobj\n`);
      return;
    }
    const data = bytesOf(stream);
    const dictionary = body.replace(/>>\s*$/, `/Length ${data.length} >>`);
    push(`${number} 0 obj\n${dictionary}\nstream\n`);
    push(data);
    push('\nendstream\nendobj\n');
  };

  push('%PDF-1.7\n');
  object(1, `<< /Type /Catalog /Pages 2 0 R ${options.catalog ?? ''} >>`);
  const kids = options.pages.map((_, i) => `${10 + i} 0 R`).join(' ');
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${options.pages.length} >>`);
  options.pages.forEach((page, i) => {
    const box = page.mediaBox ?? [0, 0, 595, 842];
    const crop = page.cropBox ? `/CropBox [${page.cropBox.join(' ')}]` : '';
    const rotate = page.rotate ? `/Rotate ${page.rotate}` : '';
    object(
      10 + i,
      `<< /Type /Page /Parent 2 0 R /MediaBox [${box.join(' ')}] ${crop} ${rotate} /Contents ${50 + i} 0 R /Resources << ${page.resources ?? ''} >> >>`,
    );
    object(50 + i, '<< >>', page.content);
  });
  for (const extra of options.objects ?? []) {
    object(extra.number, extra.body, extra.stream);
  }

  const size = Math.max(...offsets.keys()) + 1;
  const xref = length;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) {
    const at = offsets.get(n);
    table += at === undefined ? '0000000000 65535 f \n' : `${String(at).padStart(10, '0')} 00000 n \n`;
  }
  push(table);
  push(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** An 8-bit gray image object (number 100 + n) with flat data. */
export function grayImage(number: number, width: number, height: number, fill = 128): TestPdfObject {
  return {
    number,
    body: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 >>`,
    stream: new Uint8Array(width * height).fill(fill),
  };
}

/** A layer (optional content group) object. */
export const layerObject = (number: number, name: string): TestPdfObject => ({
  number,
  body: `<< /Type /OCG /Name (${name}) >>`,
});

/** The catalog entry for the layers; `off` lists the numbers of those that start hidden. */
export function layersCatalog(numbers: readonly number[], off: readonly number[] = []): string {
  const refs = numbers.map((n) => `${n} 0 R`).join(' ');
  const hidden = off.map((n) => `${n} 0 R`).join(' ');
  return `/OCProperties << /OCGs [${refs}] /D << /Order [${refs}] /OFF [${hidden}] >> >>`;
}
