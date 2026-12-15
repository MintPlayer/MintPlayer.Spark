import { collectLegendItems, type AnnotColor, type LegendItem } from '@mintplayer/mercator-annotate';
import { Hatch, Insert, type Color } from '@mintplayer/mercator-cad';
import { blockBounds, DrawContext, IDENTITY } from '@mintplayer/mercator-render';
import { placedCopies } from '../../styles/placed-copies';
import type { StylesHost } from '../../styles/styles-host';
import { inModelSpace } from '../annotation-modify';

// What the drawing really uses, for a legend (annotation PRD D8): the symbols placed, the line styles its layers draw with, and the
// hatch patterns of its planes. Read from the drawing, never from the libraries, so a legend lists what a plan shows. That is what the
// model holds: a symbol or a hatch on a sheet's own paper (its title block, north arrow, a logo) belongs to the sheet, and a legend does not
// explain it (found by hand 2026-12-15: a legend listed the template's "North arrow A3" and "Title block A3").

const colorOf = (color: Color): AnnotColor | undefined => (color.isTrueColor ? { rgb: color.value & 0xffffff } : color.index >= 1 && color.index <= 255 ? color.index : undefined);

/** Not a line style a legend shows: it is how every plain line looks. */
const PLAIN = new Set(['continuous', 'bylayer', 'byblock']);

/** The symbols, line styles and hatch patterns the drawing uses, each once, symbols first (`collectLegendItems`). */
export async function legendItemsOf(host: StylesHost): Promise<LegendItem[]> {
  const document = host.view.builder.entities([]).document;
  const used: LegendItem[] = [];
  const copies = await placedCopies(host, ['"Insert"', '"Hatch"'], (record) => record.$t === 'Insert' || record.$t === 'Hatch');
  const onModel = inModelSpace(host);
  const context = new DrawContext(document);
  const boxes = new Map<string, [number, number, number, number] | null>();
  for (const copy of copies) {
    const { entity } = copy;
    if (!onModel(copy)) continue;
    if (entity instanceof Insert) {
      const name = entity.block?.name ?? '';
      // Anonymous blocks (`*D1`, `*U2`) are dimensions, tables and groups, not symbols.
      if (name === '' || name.startsWith('*') || entity.block === null) continue;
      // Its drawn box, so that its swatch fits it whatever its size (`buildLegend`); once per block, as a drawing has thousands of copies.
      if (!boxes.has(name)) boxes.set(name, blockBounds(entity.block, IDENTITY, context));
      const box = boxes.get(name) ?? null;
      used.push({ kind: 'symbol', name, ref: name, ...(box === null ? {} : { box }) });
    } else if (entity instanceof Hatch) {
      const name = entity.pattern.name;
      if (name !== '' && name.toUpperCase() !== 'SOLID') used.push({ kind: 'hatch', name, ref: name });
    }
  }
  for (const layer of document.layers.entries()) {
    const lineType = layer.lineType?.name ?? '';
    if (lineType === '' || PLAIN.has(lineType.toLowerCase()) || layer.name.startsWith('*')) continue;
    const color = colorOf(layer.color);
    used.push({ kind: 'line', name: layer.name, ref: lineType, ...(color === undefined ? {} : { color }) });
  }
  return collectLegendItems(used);
}
