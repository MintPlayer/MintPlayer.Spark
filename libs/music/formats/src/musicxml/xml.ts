import { XMLParser } from 'fast-xml-parser';
import { unzipSync } from 'fflate';
import { FormatError, within } from '../errors';
import { LIMITS } from '../limits';

// From bytes to a tree of elements, with the limits applied before anything is built (spike S6).

export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
  readonly text: string;
}

export const child = (element: XmlElement, name: string): XmlElement | undefined => element.children.find((c) => c.name === name);
export const children = (element: XmlElement, name: string): readonly XmlElement[] => element.children.filter((c) => c.name === name);
export const textOf = (element: XmlElement, name: string): string | undefined => child(element, name)?.text;

export function numberOf(element: XmlElement, name: string): number | undefined {
  const text = textOf(element, name);
  if (text === undefined || text === '') return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/** One file of an archive, and never more than the limit, also when the archive lies about its sizes. */
export function fileOf(archive: Uint8Array, wanted: string): Uint8Array | undefined {
  let count = 0;
  try {
    return unzipSync(archive, {
      filter: (file) => {
        within('zipEntries', ++count);
        if (file.name !== wanted) return false;
        within('xmlBytes', file.originalSize);
        return true;
      },
    })[wanted];
  } catch (error) {
    if (error instanceof FormatError) throw error;
    throw new FormatError('truncated');
  }
}

/** Reads container.xml and the one root file only. */
function unzip(bytes: Uint8Array): Uint8Array {
  const container = fileOf(bytes, 'META-INF/container.xml');
  const root = container === undefined ? undefined : /full-path="([^"]+)"/.exec(new TextDecoder().decode(container))?.[1];
  if (root === undefined) throw new FormatError('invalid');
  const data = fileOf(bytes, root);
  if (data === undefined) throw new FormatError('invalid');
  return data;
}

function decode(input: Uint8Array | string): string {
  if (typeof input === 'string') {
    within('xmlBytes', input.length);
    return input;
  }
  within('xmlBytes', input.length);
  const bytes = input[0] === 0x50 && input[1] === 0x4b ? unzip(input) : input;
  within('xmlBytes', bytes.length);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}

type Node = Readonly<Record<string, unknown>>;

function toElement(node: Node): XmlElement | null {
  const name = Object.keys(node).find((k) => k !== ':@');
  if (name === undefined || name === '#text' || name.startsWith('?')) return null;
  const content = node[name] as readonly Node[];
  const elements: XmlElement[] = [];
  let text = '';
  for (const part of content) {
    if ('#text' in part) text += String(part['#text']);
    else {
      const element = toElement(part);
      if (element !== null) elements.push(element);
    }
  }
  return { name, attributes: (node[':@'] ?? {}) as Record<string, string>, children: elements, text };
}

/** The root element of a .musicxml, .xml or .mxl file. */
export function parseXml(input: Uint8Array | string): XmlElement {
  const text = decode(input);
  // MusicXML never needs entities of its own, so a DTD that declares some is refused, not expanded.
  if (text.includes('<!ENTITY')) throw new FormatError('entityDeclaration');
  // The parser's memory and time go with the number of elements, not with the bytes.
  let tags = 0;
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at + 1)) within('xmlTags', ++tags);

  // preserveOrder: backup and forward only mean something in document order.
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    htmlEntities: true,
    maxNestedTags: LIMITS.xmlDepth,
  });
  let document: readonly Node[];
  try {
    // True validates first, so that a file that is cut off fails instead of giving a short score.
    document = parser.parse(text, true) as readonly Node[];
  } catch (error) {
    if (error instanceof Error && /nest/i.test(error.message)) throw new FormatError('limit', 'xmlDepth');
    throw new FormatError('truncated');
  }
  const root = document.map(toElement).find((e) => e !== null);
  if (root === undefined || root === null) throw new FormatError('invalid');
  return root;
}
