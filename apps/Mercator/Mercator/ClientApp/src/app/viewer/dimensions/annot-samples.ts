import {
  buildDimension,
  buildLeader,
  dimensionData,
  formatLength,
  orderedRows,
  type AnnotContext,
  type BoundaryLine,
  type CoordinateColumn,
  type CoordinateRow,
  type CoordinateTableOptions,
  type DimStyle,
  type LeaderStyle,
} from '@mintplayer/mercator-annotate';
import { defaultLabelForm, labelsOfForm, type LabelFormOptions } from '@mintplayer/mercator-snap';
import type { TextEngine } from '@mintplayer/mercator-text';
import { partsOf, pictureOf, type Picture, type PicturePart } from './annot-picture';

// The small pictures of the forms, made by the real builders (annotation PRD D4, D7, D8): a sample dimension in the style being edited, a
// sample leader, a sample parcel with its labels. A form shows them live; they never reach the drawing.

/** The text engine of a picture when the page has no fonts yet: a character is 0.6 of a text height wide. The picture shows the text where it goes, not its shape. */
const estimateEngine: TextEngine = {
  line: (input) => {
    const width = input.value.length * input.height * 0.6;
    return { glyphs: [], rules: [], box: [0, 0, width, input.height], width, height: input.height, lines: 1 };
  },
  rich: (input) => {
    const plain = input.value.replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '');
    const lines = plain.split(/\\P|\n/);
    const width = Math.max(...lines.map((l) => l.length)) * input.height * 0.6;
    const height = lines.length * input.height;
    return { glyphs: [], rules: [], box: [0, 0, width, height], width, height, lines: lines.length };
  },
};

/** A context for a picture: the page's own when it has one, else the estimate. */
export const pictureContext = (context: AnnotContext | null): AnnotContext =>
  context ?? {
    text: estimateEngine,
    textStyle: (name) => ({ name, height: 0, info: { font: { name: '' }, width: 1, oblique: 0, backward: false, upsideDown: false } }),
    hasBlock: () => false,
  };

/** The length of the sample on paper, in mm. */
const SAMPLE_MM = 60;
/** How far the dimension line stands from the points, in mm on paper. */
const SAMPLE_OFFSET_MM = 12;

/** A sample linear dimension of 60 mm on paper in a style, as a picture; null for a style the builder cannot draw. */
export function dimensionPicture(style: DimStyle, unitsPerMetre: number, context: AnnotContext | null = null, drawingScale: number | null = null): Picture | null {
  // The sample is 60 mm on paper at the drawing's scale (D1); without one, at the style's DIMSCALE. A style of another program with
  // DIMSCALE 1 in a drawing at 1:500 sampled 0.06 m, and read "0,06" (found by hand, 2026-12-15).
  const scale = drawingScale !== null && drawingScale > 0 ? drawingScale : style.dimscale > 0 ? style.dimscale : 1;
  const length = (SAMPLE_MM * scale * unitsPerMetre) / 1000;
  const offset = (SAMPLE_OFFSET_MM * scale * unitsPerMetre) / 1000;
  const data = dimensionData({
    kind: 'linear',
    style,
    firstPoint: [0, 0, 0],
    secondPoint: [length, 0, 0],
    definitionPoint: [length, offset, 0],
    textMiddlePoint: [length / 2, offset, 0],
    measurement: length,
  });
  const built = buildDimension(data, pictureContext(context));
  const sample: PicturePart[] = [
    // The two points the dimension is about.
    ...partsOf(
      [
        { kind: 'circle', center: [0, 0, 0], radius: length * 0.01 },
        { kind: 'circle', center: [length, 0, 0], radius: length * 0.01 },
      ],
      new Map(),
    ),
    ...partsOf(built.entities, built.blocks),
  ];
  return pictureOf(sample);
}

/** A sample leader with a text, in sizes mm on paper at a scale. */
export function leaderPicture(style: Partial<LeaderStyle>, scale: number, unitsPerMetre: number, context: AnnotContext | null = null): Picture | null {
  const k = (scale * unitsPerMetre) / 1000;
  const built = buildLeader(
    {
      points: [
        [0, 0, 0],
        [14 * k, 10 * k, 0],
      ],
      text: 'Text',
      style,
    },
    pictureContext(context),
  );
  return pictureOf(partsOf(built.entities, built.blocks));
}

/** A sample parcel of 40 by 25 metres with its corners named, for the boundary labels' form. */
export function sampleParcel(unitsPerMetre = 1): BoundaryLine {
  const m = unitsPerMetre;
  return {
    key: 'sample',
    closed: true,
    vertices: [
      { at: [0, 0], name: '1' },
      { at: [40 * m, 0], name: '2' },
      { at: [40 * m, 25 * m], name: '3' },
      { at: [0, 25 * m], name: '4' },
    ],
  };
}

/** The labels a form gives, drawn over the sample parcel. */
export function labelsPicture(form: LabelFormOptions, scale: number | null, unitsPerMetre: number): Picture | null {
  const line = sampleParcel(unitsPerMetre);
  const labels = labelsOfForm(line, form, scale ?? 500, unitsPerMetre);
  const outline = partsOf([
    {
      kind: 'polyline',
      closed: true,
      points: line.vertices.map((v) => [v.at[0], v.at[1], 0] as const),
    },
  ]);
  return pictureOf([...outline, ...partsOf(labels.map((l) => l.entity))]);
}

export { defaultLabelForm };

/** The header names of the columns, as the table has them by default. */
export const COLUMN_HEADERS: Readonly<Record<CoordinateColumn, string>> = { name: 'Point', x: 'X', y: 'Y', z: 'Z', code: 'Code' };

/** The cells of the first rows of a table of coordinates, as the table writes them (its decimals, its decimal sign, its order). */
export function coordinateCells(rows: readonly CoordinateRow[], options: Pick<CoordinateTableOptions, 'columns' | 'decimals' | 'decimalSeparator' | 'order'>, count: number, base: DimStyle): string[][] {
  const style = (decimals: number): DimStyle => ({ ...base, dimdec: decimals, dimdsep: options.decimalSeparator ?? '.', dimzin: 0 });
  const cell = (r: CoordinateRow, c: CoordinateColumn): string => {
    switch (c) {
      case 'name':
        return r.name;
      case 'x':
        return formatLength(r.x, style(options.decimals.x));
      case 'y':
        return formatLength(r.y, style(options.decimals.y));
      case 'z':
        return r.z === undefined ? '' : formatLength(r.z, style(options.decimals.z ?? 2));
      case 'code':
        return r.code ?? '';
    }
  };
  return orderedRows(rows, options.order)
    .slice(0, count)
    .map((r) => options.columns.map((c) => cell(r, c)));
}
