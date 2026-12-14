// A structural check of our own, apart from any PDF reader (annotation PRD F4): the cross-reference stream's offsets, stream lengths,
// references that lead nowhere, and balanced q/Q, BT/ET and BDC/EMC in every page's content.

import { inflateSync } from 'node:zlib';

export interface StructureReport {
  /** Objects found through the cross-reference stream. */
  readonly objects: number;
  readonly pages: readonly { readonly contentStreams: number; readonly contentBytes: number; readonly content: string }[];
  readonly problems: string[];
}

interface Located {
  readonly num: number;
  readonly offset: number;
}

/** Checks a file's structure. Returns the problems found; an empty list means it is sound. */
export function checkStructure(bytes: Uint8Array): StructureReport {
  const problems: string[] = [];
  const text = Buffer.from(bytes).toString('latin1');
  const pages: { contentStreams: number; contentBytes: number; content: string }[] = [];
  if (!text.startsWith('%PDF-1.')) {
    problems.push('no %PDF- header');
  }
  if (!text.endsWith('%%EOF\n')) {
    problems.push('does not end with %%EOF');
  }
  const startMatch = /startxref\n(\d+)\n%%EOF\n$/.exec(text);
  if (!startMatch) {
    problems.push('no startxref');
    return { objects: 0, pages, problems };
  }
  const xrefOffset = Number(startMatch[1]);
  const xrefObject = readObject(text, bytes, xrefOffset, problems);
  if (!xrefObject || !/\/Type \/XRef/.test(xrefObject.dictionary)) {
    problems.push('startxref does not point at a cross-reference stream');
    return { objects: 0, pages, problems };
  }
  const size = Number(/\/Size (\d+)/.exec(xrefObject.dictionary)?.[1]);
  const w = /\/W \[(\d+) (\d+) (\d+)\]/.exec(xrefObject.dictionary);
  if (!w || !xrefObject.data) {
    problems.push('cross-reference stream has no /W or data');
    return { objects: 0, pages, problems };
  }
  const widths = [Number(w[1]), Number(w[2]), Number(w[3])];
  const table = inflateSync(xrefObject.data);
  const row = widths[0]! + widths[1]! + widths[2]!;
  if (table.length !== size * row) {
    problems.push(`cross-reference stream has ${table.length} bytes, expected ${size * row}`);
  }
  const located = new Map<number, Located>();
  for (let num = 0; num < size; num++) {
    const at = num * row;
    const type = table[at] as number;
    let offset = 0;
    for (let k = 0; k < widths[1]!; k++) {
      offset = offset * 256 + (table[at + widths[0]! + k] as number);
    }
    if (type === 1) {
      located.set(num, { num, offset });
    }
  }
  // Every object: header at its offset, a direct /Length that is right, endobj.
  const objects = new Map<number, ReturnType<typeof readObject>>();
  for (const { num, offset } of located.values()) {
    const object = readObject(text, bytes, offset, problems);
    if (!object) {
      continue;
    }
    if (object.num !== num) {
      problems.push(`object ${num} is at an offset that holds object ${object.num}`);
    }
    objects.set(num, object);
  }
  // Every reference points at an object that exists.
  for (const object of objects.values()) {
    if (!object) {
      continue;
    }
    for (const match of object.dictionary.matchAll(/(\d+) 0 R/g)) {
      const target = Number(match[1]);
      if (!located.has(target)) {
        problems.push(`object ${object.num} refers to ${target}, which is not in the file`);
      }
    }
  }
  const trailerRoot = Number(/\/Root (\d+) 0 R/.exec(xrefObject.dictionary)?.[1]);
  const catalog = objects.get(trailerRoot);
  if (!catalog || !/\/Type \/Catalog/.test(catalog.dictionary)) {
    problems.push('the trailer\'s /Root is not a catalog');
  }
  // Pages and their content.
  for (const object of objects.values()) {
    if (!object || !/\/Type \/Page /.test(object.dictionary + ' ')) {
      continue;
    }
    const contents = /\/Contents \[([^\]]*)\]/.exec(object.dictionary)?.[1] ?? '';
    const refs = [...contents.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
    let all = '';
    let size2 = 0;
    for (const ref of refs) {
      const stream = objects.get(ref);
      if (!stream?.data) {
        problems.push(`page ${object.num}: content ${ref} has no stream`);
        continue;
      }
      const content = /\/Filter \/FlateDecode/.test(stream.dictionary) ? inflateSync(stream.data) : stream.data;
      size2 += content.length;
      all += Buffer.from(content).toString('latin1') + '\n';
    }
    balance(all, `page ${object.num}`, problems);
    pages.push({ contentStreams: refs.length, contentBytes: size2, content: all });
  }
  return { objects: located.size, pages, problems };
}

/** The tokens of a content stream that must pair up. */
function balance(content: string, label: string, problems: string[]): void {
  const counts: Record<string, number> = { q: 0, Q: 0, BT: 0, ET: 0, BDC: 0, EMC: 0 };
  let depthQ = 0;
  let depthMc = 0;
  for (const token of content.split(/\s+/)) {
    if (token in counts) {
      counts[token] = (counts[token] as number) + 1;
      if (token === 'q') {
        depthQ++;
      } else if (token === 'Q') {
        depthQ--;
        if (depthQ < 0) {
          problems.push(`${label}: Q without q`);
          depthQ = 0;
        }
      } else if (token === 'BDC') {
        depthMc++;
      } else if (token === 'EMC') {
        depthMc--;
        if (depthMc < 0) {
          problems.push(`${label}: EMC without BDC`);
          depthMc = 0;
        }
      }
    }
  }
  if (counts['q'] !== counts['Q']) {
    problems.push(`${label}: q ${counts['q']} and Q ${counts['Q']} do not balance`);
  }
  if (counts['BT'] !== counts['ET']) {
    problems.push(`${label}: BT ${counts['BT']} and ET ${counts['ET']} do not balance`);
  }
  if (counts['BDC'] !== counts['EMC']) {
    problems.push(`${label}: BDC ${counts['BDC']} and EMC ${counts['EMC']} do not balance`);
  }
}

interface ParsedObject {
  readonly num: number;
  readonly dictionary: string;
  readonly data: Uint8Array | null;
}

function readObject(text: string, bytes: Uint8Array, offset: number, problems: string[]): ParsedObject | null {
  const header = /^(\d+) 0 obj\n/.exec(text.substring(offset, offset + 24));
  if (!header) {
    problems.push(`no object header at offset ${offset}`);
    return null;
  }
  const num = Number(header[1]);
  const bodyAt = offset + header[0].length;
  const streamAt = text.indexOf('stream\n', bodyAt);
  const endAt = text.indexOf('endobj\n', bodyAt);
  const hasStream = streamAt >= 0 && (endAt < 0 || streamAt < endAt) && /^<<[\s\S]*>>\nstream\n/.test(text.substring(bodyAt, streamAt + 7)) && text.substring(bodyAt, streamAt).trimEnd().endsWith('>>');
  if (!hasStream) {
    if (endAt < 0) {
      problems.push(`object ${num}: no endobj`);
      return null;
    }
    return { num, dictionary: text.substring(bodyAt, endAt), data: null };
  }
  const dictionary = text.substring(bodyAt, streamAt);
  const length = /\/Length (\d+)/.exec(dictionary);
  if (!length) {
    problems.push(`object ${num}: stream without a direct /Length`);
    return null;
  }
  const start = streamAt + 7;
  const end = start + Number(length[1]);
  if (text.substring(end, end + 18) !== '\nendstream\nendobj\n') {
    problems.push(`object ${num}: /Length ${length[1]} does not end the stream`);
    return null;
  }
  return { num, dictionary, data: bytes.subarray(start, end) };
}
