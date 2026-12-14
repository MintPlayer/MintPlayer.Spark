// The parts of the document that are not drawing: document info, XMP, outline (bookmarks), page labels and the layers' configuration.

import { isoDate, pdfDate, pdfText, utf8, xmlEscape } from './format';
import type { PdfLayer } from './handles';

/** What the document says about itself. Dates are passed in, never read from the clock, so the same input gives the same file. */
export interface DocumentInfo {
  readonly title?: string;
  readonly author?: string;
  readonly subject?: string;
  /** Keywords, as one string. */
  readonly keywords?: string;
  /** The program that made the drawing (the info's Creator, XMP's CreatorTool). */
  readonly creator?: string;
  /** The program that wrote the file. */
  readonly producer?: string;
  readonly creationDate?: Date;
  readonly modificationDate?: Date;
  /** The language of the text, as in `nl-BE`. */
  readonly language?: string;
}

export const DEFAULT_PRODUCER = 'MintPlayer Mercator PDF';

/** The body of the /Info dictionary. */
export function infoDictionary(info: DocumentInfo): string {
  let out = '<< ';
  const text = (key: string, value: string | undefined): void => {
    if (value) {
      out += `/${key} ${pdfText(value)} `;
    }
  };
  text('Title', info.title);
  text('Author', info.author);
  text('Subject', info.subject);
  text('Keywords', info.keywords);
  text('Creator', info.creator);
  text('Producer', info.producer ?? DEFAULT_PRODUCER);
  if (info.creationDate) {
    out += `/CreationDate (${pdfDate(info.creationDate)}) `;
  }
  if (info.modificationDate ?? info.creationDate) {
    out += `/ModDate (${pdfDate((info.modificationDate ?? info.creationDate) as Date)}) `;
  }
  return out + '>>';
}

/** The XMP packet (plain, with room for the viewers that edit it in place). */
export function xmpPacket(info: DocumentInfo): Uint8Array {
  const modified = info.modificationDate ?? info.creationDate;
  const lines: string[] = [];
  const alt = (tag: string, value: string | undefined): void => {
    if (value) {
      lines.push(`   <${tag}><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(value)}</rdf:li></rdf:Alt></${tag}>`);
    }
  };
  alt('dc:title', info.title);
  alt('dc:description', info.subject);
  if (info.author) {
    lines.push(`   <dc:creator><rdf:Seq><rdf:li>${xmlEscape(info.author)}</rdf:li></rdf:Seq></dc:creator>`);
  }
  if (info.language) {
    lines.push(`   <dc:language><rdf:Bag><rdf:li>${xmlEscape(info.language)}</rdf:li></rdf:Bag></dc:language>`);
  }
  lines.push('   <dc:format>application/pdf</dc:format>');
  if (info.keywords) {
    lines.push(`   <pdf:Keywords>${xmlEscape(info.keywords)}</pdf:Keywords>`);
  }
  lines.push(`   <pdf:Producer>${xmlEscape(info.producer ?? DEFAULT_PRODUCER)}</pdf:Producer>`);
  if (info.creator) {
    lines.push(`   <xmp:CreatorTool>${xmlEscape(info.creator)}</xmp:CreatorTool>`);
  }
  if (info.creationDate) {
    lines.push(`   <xmp:CreateDate>${isoDate(info.creationDate)}</xmp:CreateDate>`);
  }
  if (modified) {
    lines.push(`   <xmp:ModifyDate>${isoDate(modified)}</xmp:ModifyDate>`, `   <xmp:MetadataDate>${isoDate(modified)}</xmp:MetadataDate>`);
  }
  const xml =
    '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n' +
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n' +
    '  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">\n' +
    lines.join('\n') +
    '\n  </rdf:Description>\n </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="r"?>';
  return utf8(xml);
}

// ------------------------------------------------------------------ outline

/** An entry of the outline (bookmarks). */
export interface OutlineItem {
  readonly title: string;
  /** The page it leads to: the page's index (from 0) in the order the pages were begun, or the page. */
  readonly page: number | { readonly index: number };
  /** Where on the page to land, in the page's units. Without it the whole page is shown. */
  readonly left?: number;
  readonly top?: number;
  readonly children?: readonly OutlineItem[];
  /** Whether the children are shown when the file opens. */
  readonly open?: boolean;
}

export interface OutlineHost {
  alloc(): number;
  object(num: number, body: string): void;
  pageNumber(index: number): number;
  format(value: number): string;
}

/** Writes the outline objects and returns the root's number. */
export function writeOutline(host: OutlineHost, items: readonly OutlineItem[]): number {
  const root = host.alloc();
  const total = writeLevel(host, items, root);
  host.object(root, `<< /Type /Outlines /First ${total.first} 0 R /Last ${total.last} 0 R /Count ${total.count} >>`);
  return root;
}

function writeLevel(host: OutlineHost, items: readonly OutlineItem[], parent: number): { first: number; last: number; count: number } {
  const nums = items.map(() => host.alloc());
  let count = 0;
  items.forEach((item, i) => {
    const num = nums[i] as number;
    const index = typeof item.page === 'number' ? item.page : item.page.index;
    const destination =
      item.left !== undefined || item.top !== undefined
        ? `[${host.pageNumber(index)} 0 R /XYZ ${item.left === undefined ? 'null' : host.format(item.left)} ${item.top === undefined ? 'null' : host.format(item.top)} null]`
        : `[${host.pageNumber(index)} 0 R /Fit]`;
    let body = `<< /Title ${pdfText(item.title)} /Parent ${parent} 0 R /Dest ${destination}`;
    if (i > 0) {
      body += ` /Prev ${nums[i - 1]} 0 R`;
    }
    if (i < items.length - 1) {
      body += ` /Next ${nums[i + 1]} 0 R`;
    }
    count += 1;
    if (item.children && item.children.length > 0) {
      const inner = writeLevel(host, item.children, num);
      body += ` /First ${inner.first} 0 R /Last ${inner.last} 0 R /Count ${item.open ? inner.count : -inner.count}`;
      if (item.open) {
        count += inner.count;
      }
    }
    host.object(num, body + ' >>');
  });
  return { first: nums[0] as number, last: nums[nums.length - 1] as number, count };
}

// ------------------------------------------------------------------ page labels

/** How the page numbers are written. */
export type PageLabelStyle = 'decimal' | 'upperRoman' | 'lowerRoman' | 'upperAlpha' | 'lowerAlpha' | 'none';

/** From page `fromPage` (index from 0) on, until the next entry. */
export interface PageLabelRange {
  readonly fromPage: number;
  readonly style?: PageLabelStyle;
  readonly prefix?: string;
  /** The number the first page of the range gets. Default 1. */
  readonly start?: number;
}

const STYLE_CODES: Record<Exclude<PageLabelStyle, 'none'>, string> = { decimal: 'D', upperRoman: 'R', lowerRoman: 'r', upperAlpha: 'A', lowerAlpha: 'a' };

export function pageLabelsDictionary(ranges: readonly PageLabelRange[]): string {
  const sorted = [...ranges].sort((a, b) => a.fromPage - b.fromPage);
  if (sorted.length === 0 || (sorted[0] as PageLabelRange).fromPage !== 0) {
    throw new Error('PDF: the page labels must start with a range from page 0');
  }
  let nums = '';
  for (const range of sorted) {
    let dict = '<< ';
    const style = range.style ?? 'decimal';
    if (style !== 'none') {
      dict += `/S /${STYLE_CODES[style]} `;
    }
    if (range.prefix) {
      dict += `/P ${pdfText(range.prefix)} `;
    }
    if (range.start !== undefined && range.start !== 1) {
      dict += `/St ${Math.max(1, Math.floor(range.start))} `;
    }
    nums += `${range.fromPage} ${dict}>> `;
  }
  return `<< /Nums [${nums}] >>`;
}

// ------------------------------------------------------------------ layers

/** Layers that came from another PDF file, shown together under a label in the layers panel. */
export interface LayerGroup {
  readonly label: string;
  readonly layers: readonly PdfLayer[];
}

/** The body of the catalog's /OCProperties: the layers, their default state, Print and View usage, locks and the panel order. */
export function ocProperties(layers: readonly PdfLayer[], groups: readonly LayerGroup[]): string {
  const ref = (l: PdfLayer): string => `${l.num} 0 R`;
  const all = layers.map(ref).join(' ');
  const off = layers.filter((l) => !l.visible).map(ref).join(' ');
  const locked = layers.filter((l) => l.locked).map(ref).join(' ');
  const grouped = new Set<PdfLayer>();
  for (const g of groups) {
    for (const l of g.layers) {
      grouped.add(l);
    }
  }
  const orderOf = (parent: PdfLayer | null): string[] => {
    const out: string[] = [];
    for (const layer of layers) {
      if (layer.parent === parent && !grouped.has(layer)) {
        out.push(ref(layer));
        const kids = orderOf(layer);
        if (kids.length > 0) {
          out.push(`[${kids.join(' ')}]`);
        }
      }
    }
    return out;
  };
  const order = orderOf(null);
  for (const g of groups) {
    order.push(`[${pdfText(g.label)} ${g.layers.map(ref).join(' ')}]`);
  }
  // The Print and View usage only apply when an AS entry says so (PDF 32000, 8.11.4.4), and Acrobat needs both events listed.
  const usageUsed = layers.some((l) => !l.imported && (!l.printable || !l.visible));
  const apply = usageUsed ? ` /AS [<< /Event /View /Category [/View] /OCGs [${all}] >> << /Event /Print /Category [/Print] /OCGs [${all}] >> << /Event /Export /Category [/Export] /OCGs [${all}] >>]` : '';
  return (
    `<< /OCGs [${all}] /D << /BaseState /ON` +
    (off ? ` /OFF [${off}]` : '') +
    (locked ? ` /Locked [${locked}]` : '') +
    ` /Order [${order.join(' ')}] /ListMode /AllPages${apply} >> >>`
  );
}

/** The body of an OCG object for one of our own layers. */
export function layerDictionary(layer: PdfLayer): string {
  let usage = '';
  if (!layer.visible || !layer.printable) {
    usage = ` /Usage << /View << /ViewState /${layer.visible ? 'ON' : 'OFF'} >> /Print << /Subtype /Print /PrintState /${layer.printable ? 'ON' : 'OFF'} >> >>`;
  }
  return `<< /Type /OCG /Name ${pdfText(layer.name)} /Intent /View${usage} >>`;
}
