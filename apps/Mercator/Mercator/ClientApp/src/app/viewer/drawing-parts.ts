// The parts of a drawing that tabs edit at the same time (docs/mercator_multi_board_PRD.md D40, §8.2). A PCB design has one for its schematic
// (the sheets, the nets, the components, the implementations) and one for each board; any other drawing is one part. To the server they are
// names without a meaning.

/** The whole drawing: every drawing that is no design. Who holds it holds every part. */
export const WHOLE = '';
/** A design's schematic, with what belongs to no board. */
export const SCHEMATIC = 's';

export const partOfBoard = (board: number): string => `b${board}`;

/** The board of a part; null for the others. */
export const boardOfPart = (part: string): number | null => (/^b\d+$/.test(part) ? Number(part.slice(1)) : null);

/** A design's parts. */
export const partsOfDesign = (boards: readonly { readonly id: number }[]): string[] => [SCHEMATIC, ...boards.map(({ id }) => partOfBoard(id))];
