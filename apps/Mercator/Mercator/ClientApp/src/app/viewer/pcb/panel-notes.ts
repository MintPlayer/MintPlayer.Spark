import { stopsPanel, type PanelDifference, type PanelTrouble } from '@mintplayer/mercator-pcb';
import type { PcbPanelFacts } from '../annotate/annotation.protocol';

// What is wrong with a panel (docs/mercator_multi_board_PRD.md D34), as its form and the one for the fab's files say it.

/** A sentence about some boards: its text's key, and the boards by name. `stops`: no files are made while it is so. */
export interface PanelNote {
  readonly text: string;
  readonly about: string;
  readonly stops: boolean;
}

const TROUBLES: Readonly<Record<PanelTrouble, string>> = {
  edge: 'app.pcbPanelEdge',
  overlap: 'app.pcbPanelOverlap',
  outside: 'app.pcbPanelOutside',
  close: 'app.pcbPanelClose',
  shape: 'app.pcbPanelShape',
  through: 'app.pcbPanelThrough',
  narrow: 'app.pcbPanelNarrow',
  copper: 'app.pcbPanelCopper',
  thin: 'app.pcbPanelThin',
  small: 'app.pcbPanelSmall',
  loose: 'app.pcbPanelLoose',
};

const DIFFERENCES: Readonly<Record<PanelDifference, string>> = {
  layers: 'app.pcbPanelLayers',
  thickness: 'app.pcbPanelThickness',
  copper: 'app.pcbPanelCopperThickness',
  finish: 'app.pcbPanelFinish',
  maskColor: 'app.pcbPanelMask',
  silkColor: 'app.pcbPanelSilk',
};

/** One sentence for each thing that is wrong, with every board it is about. */
export function panelNotes({ left, differs, cuts }: PcbPanelFacts, nameOf: (board: number) => string, textOf: (key: string) => string): PanelNote[] {
  const names = (boards: Iterable<number>): string => [...new Set(boards)].map(nameOf).join(', ');
  const notes: PanelNote[] = [];
  if (left.length > 0) notes.push({ text: 'app.pcbPanelNoRoom', about: names(left), stops: true });
  if (differs.length > 0) {
    const about = differs.map(({ board, differs: what }) => `${nameOf(board)} (${what.map((one) => textOf(DIFFERENCES[one])).join(', ')})`).join(', ');
    notes.push({ text: 'app.pcbPanelDiffers', about, stops: true });
  }
  for (const trouble of Object.keys(TROUBLES) as PanelTrouble[]) {
    const found = cuts.problems.filter((problem) => problem.trouble === trouble);
    if (found.length === 0) continue;
    // Of a V-cut that goes through a board, the first is the board it goes through.
    const boards = found.flatMap((problem) => (trouble === 'through' ? problem.boards.slice(0, 1) : problem.boards));
    notes.push({ text: TROUBLES[trouble], about: names(boards), stops: stopsPanel({ trouble }) });
  }
  return notes;
}
