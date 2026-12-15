/** Helpers for the tests: a small fake text engine, a context, and a readable dump of entities for the golden files. */
import type { RichTextInput, TextEngine, TextLayout } from '@mintplayer/mercator-text';
import { defaultDimStyle, dimensionData, type DimensionData, type DimStyle } from './dim-style';
import type { AnnotContext, AnnotEntity, BuildResult } from './types';

/** Every character is 0.6 text heights wide, a line is one text height tall; codes in `\X...;` and braces take no room. */
export const fakeEngine: TextEngine = {
  line: () => {
    throw new Error('not used');
  },
  rich: (input: RichTextInput): TextLayout => {
    const plain = input.value.replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '');
    const lines = plain.split(/\\P|\n/);
    const width = Math.max(...lines.map((l) => l.length)) * input.height * 0.6 * (input.style.width || 1);
    const wrapped = input.boxWidth > 0 ? Math.max(1, Math.ceil(width / input.boxWidth)) : 1;
    const count = Math.max(lines.length, wrapped);
    return {
      glyphs: [],
      rules: [],
      box: [0, 0, width, count * input.height],
      width: input.boxWidth > 0 ? Math.min(width, input.boxWidth) : width,
      height: count * input.height,
      lines: count,
    };
  },
};

export function fakeContext(extra: Partial<AnnotContext> = {}): AnnotContext {
  return {
    text: fakeEngine,
    textStyle: (name) => ({ name, height: 0, info: { font: { name: 'arial.ttf' }, width: 1, oblique: 0, backward: false, upsideDown: false } }),
    hasBlock: () => false,
    ...extra,
  };
}

/** A style in millimetres on paper: text 2.5, arrows 2.5, drawn at a scale. */
export function paperStyle(scale: number, extra: Partial<DimStyle> = {}): DimStyle {
  return {
    ...defaultDimStyle,
    name: 'Plan',
    dimscale: scale,
    dimtxt: 2.5,
    dimasz: 2.5,
    dimexo: 1,
    dimexe: 1.5,
    dimgap: 1,
    dimdec: 2,
    dimzin: 0,
    dimtad: 1,
    dimtih: false,
    dimtoh: false,
    dimblk: '',
    ...extra,
  };
}

export function linearData(init: Partial<DimensionData> = {}): DimensionData {
  return dimensionData({
    kind: 'linear',
    style: paperStyle(1),
    firstPoint: [0, 0, 0],
    secondPoint: [10, 0, 0],
    definitionPoint: [10, 3, 0],
    textMiddlePoint: [5, 3, 0],
    ...init,
  });
}

const r = (x: number): string => {
  const v = Math.round(x * 1e4) / 1e4;
  return String(Object.is(v, -0) ? 0 : v);
};
const pt = (p: readonly number[]): string => `(${p.map(r).join(', ')})`;

/** One line per entity, numbers rounded to 4 places: the text of a golden file. */
export function dump(entities: readonly AnnotEntity[], blocks?: ReadonlyMap<string, AnnotEntity[]>): string {
  const lines: string[] = [];
  const one = (e: AnnotEntity, indent = ''): void => {
    const tag = e.part ? ` [${e.part}]` : '';
    switch (e.kind) {
      case 'line':
        lines.push(`${indent}LINE ${pt(e.a)} ${pt(e.b)}${tag}`);
        break;
      case 'solid':
        lines.push(`${indent}SOLID ${e.corners.map(pt).join(' ')}${tag}`);
        break;
      case 'insert':
        lines.push(`${indent}INSERT ${e.block || '(none)'} ${pt(e.at)} rot=${r(e.rotation)} scale=${r(e.scale)}${tag}`);
        break;
      case 'mtext':
        lines.push(`${indent}MTEXT "${e.value}" ${pt(e.at)} h=${r(e.height)} rot=${r(e.rotation)} att=${e.attachment}${tag}`);
        break;
      case 'text':
        lines.push(`${indent}TEXT "${e.value}" ${pt(e.at)} h=${r(e.height)} rot=${r(e.rotation)}${tag}`);
        break;
      case 'point':
        lines.push(`${indent}POINT ${pt(e.at)}${e.layer ? ` layer=${e.layer}` : ''}${tag}`);
        break;
      case 'arc':
        lines.push(`${indent}ARC ${pt(e.center)} r=${r(e.radius)} ${r(e.start)}..${r(e.end)}${tag}`);
        break;
      case 'circle':
        lines.push(`${indent}CIRCLE ${pt(e.center)} r=${r(e.radius)}${tag}`);
        break;
      case 'polyline':
        lines.push(`${indent}POLYLINE ${e.closed ? 'closed' : 'open'}${e.width ? ` w=${r(e.width)}` : ''} ${e.points.map(pt).join(' ')}${e.bulges ? ` bulges=${e.bulges.map(r).join(',')}` : ''}${tag}`);
        break;
      case 'fill':
        lines.push(`${indent}FILL ${e.points.map(pt).join(' ')}${tag}`);
        break;
    }
  };
  entities.forEach((e) => one(e));
  if (blocks) {
    for (const [name, list] of [...blocks].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push(`BLOCK ${name}`);
      list.forEach((e) => one(e, '  '));
    }
  }
  return `${lines.join('\n')}\n`;
}

export const dumpResult = (b: BuildResult): string => dump(b.entities, b.blocks);
