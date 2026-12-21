// The XML of an E57 file. A worker has no DOMParser, and this needs little: elements, attributes and text.

export interface XmlElement {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  readonly text: string;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const plain = (text: string): string =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/giu, (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (name !== undefined) return ENTITIES[name] ?? whole;
    const code = parseInt(hex ?? decimal!, hex === undefined ? 10 : 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gu;
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;

/** The outermost element, or null when the text isn't well formed. */
export function readXml(text: string): XmlElement | null {
  type Open = { name: string; attributes: Map<string, string>; children: Open[]; text: string };
  const root: Open = { name: '', attributes: new Map(), children: [], text: '' };
  const open: Open[] = [root];
  let at = 0;
  for (const match of text.matchAll(TOKEN)) {
    // Something between two tokens that is none itself.
    if (match.index !== at) return null;
    at += match[0].length;
    const top = open[open.length - 1];
    const [, verbatim, closed, name, attributes, empty, words] = match;
    if (verbatim !== undefined) top.text += verbatim;
    else if (words !== undefined) top.text += plain(words);
    else if (closed !== undefined) {
      if (open.length === 1 || top.name !== closed) return null;
      open.pop();
    } else if (name !== undefined) {
      const element: Open = { name, attributes: new Map([...attributes.matchAll(ATTRIBUTE)].map(([, key, double, single]) => [key, plain(double ?? single ?? '')])), children: [], text: '' };
      top.children.push(element);
      if (empty === '') open.push(element);
    }
  }
  return at === text.length && open.length === 1 && root.children.length === 1 ? root.children[0] : null;
}

export const childOf = (element: XmlElement | undefined, name: string): XmlElement | undefined => element?.children.find((child) => child.name === name);

/** A number of an E57's element. An empty one is 0, as the standard says. */
export function numberIn(element: XmlElement | undefined): number | null {
  if (element === undefined) return null;
  const value = Number(element.text.trim() || 0);
  return Number.isFinite(value) ? value : null;
}
