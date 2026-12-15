import { allBlackPen, greyscalePen, readPenTable, type PenTable } from '@mintplayer/mercator-plot';
import type { PlotColorMode } from '../../plot/plot-types';

// The pens of a plot (annotation PRD D15): the pen table the user chose, with the colour choice put on top of it, or, without a table, the
// plain ready-made ones (grey, black) or none (the colours and weights of the screen).

/** A table whose every style prints grey, or black. The given table is not changed. */
export function withColorMode(table: PenTable, mode: PlotColorMode): PenTable {
  if (mode === 'color') return table;
  const styles = table.styles.map((style) => (mode === 'grey' ? { ...style, grayscale: true } : { ...style, color: [0, 0, 0] as [number, number, number], grayscale: false }));
  return { ...table, styles };
}

/**
 * The table a plot uses, or null for none. `bytes` is the file of a CTB or STB the user chose. A file that cannot be read throws a
 * `PenTableError`, which the caller words.
 */
export async function pensOf(bytes: Uint8Array | null, mode: PlotColorMode): Promise<PenTable | null> {
  if (bytes !== null) return withColorMode(await readPenTable(bytes), mode);
  if (mode === 'grey') return greyscalePen();
  if (mode === 'black') return allBlackPen();
  return null;
}
