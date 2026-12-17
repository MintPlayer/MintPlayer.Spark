// The board's grid (docs/mercator_pcb_PRD.md D10, §5.6 B9): 50 mil by default, with the presets KiCad and Eagle users know. A grid is
// named by the unit it was chosen in, which is apart from the unit the design shows its lengths in. Pads snap by their centres and
// edges whatever the grid is: an object snap comes before the grid's.

/** A grid the board offers: its step in mm (the design's drawing unit), and the unit and number it is named by. */
export interface BoardGrid {
  readonly mm: number;
  readonly unit: 'mil' | 'mm';
  readonly value: number;
}

export const BOARD_GRIDS: readonly BoardGrid[] = [
  { mm: 1.27, unit: 'mil', value: 50 },
  { mm: 0.635, unit: 'mil', value: 25 },
  { mm: 0.254, unit: 'mil', value: 10 },
  { mm: 0.127, unit: 'mil', value: 5 },
  { mm: 0.0254, unit: 'mil', value: 1 },
  { mm: 0.1, unit: 'mm', value: 0.1 },
  { mm: 0.05, unit: 'mm', value: 0.05 },
];

/** The board's default grid, 50 mil (D10). */
export const BOARD_GRID: BoardGrid = BOARD_GRIDS[0];

/** The preset a design's grid is, matched within a nanometre (the document keeps 1 nm); null for none of them. */
export const boardGridOf = (mm: number): BoardGrid | null => BOARD_GRIDS.find((grid) => Math.abs(grid.mm - mm) < 1e-6) ?? null;

/** A grid's name as the status bar and the Board window show it: `50 mil`, `0.1 mm`. */
export const boardGridLabel = (grid: BoardGrid): string => `${grid.value} ${grid.unit}`;
