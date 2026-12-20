import { PcbPanel, PcbPanelBoard, PcbParting, type PcbImplementation } from '@mintplayer/mercator-cad';
import type { Panel, PanelParting } from '@mintplayer/mercator-pcb';
import type { CommandRun } from './command-session';

// Several boards made as one (docs/mercator_multi_board_PRD.md D34, §8.6): PCBPANEL says which boards and where they lie. The implementation keeps only that; what the
// fab gets is made of the boards as they are when its files are made.

/** The form, as the page names it. */
export const PCB_PANEL_DIALOG = 'pcbPanel';

/** PCBPANEL (D34): the panel of the implementation in view; an answer without boards takes it away. */
export const panelRun: CommandRun = async (io) => {
  const answer = await io.dialog<Panel>({ prompt: 'pcbPanel', dialog: PCB_PANEL_DIALOG });
  if (answer !== null) io.modify('pcbPanel', [], { kind: 'pcb', op: { op: 'boards', change: { do: 'panel', panel: answer } } });
};

const PARTINGS: readonly (readonly [PcbParting, PanelParting])[] = [
  [PcbParting.Lines, 'lines'],
  [PcbParting.VCuts, 'vcuts'],
  [PcbParting.Tabs, 'tabs'],
];

/** The panel of an implementation; null without one. Its size is 0 where it is as small as the boards allow. */
export function panelOf({ panel }: PcbImplementation): Panel | null {
  if (panel === null || panel.boards.length === 0) return null;
  const { width, height, gap, rail } = panel;
  const parting = PARTINGS.find(([stored]) => stored === panel.parting)?.[1] ?? 'lines';
  return { width, height, parting, gap, rail, places: panel.boards.map(({ board, x, y, turns }) => ({ board, x, y, turns })) };
}

/** Keeps a panel with an implementation; one without boards is none. Boards of another implementation are left out. */
export function setPanel(implementation: PcbImplementation, panel: Panel): void {
  const boards = panel.places
    .filter(({ board }) => implementation.boards.includes(board))
    .map(({ board, x, y, turns }) => Object.assign(new PcbPanelBoard(), { board, x, y, turns: ((turns % 4) + 4) % 4 }));
  const { width, height, gap, rail } = panel;
  const parting = PARTINGS.find(([, name]) => name === panel.parting)?.[0] ?? PcbParting.Lines;
  implementation.panel = boards.length === 0 ? null : Object.assign(new PcbPanel(), { width, height, gap, rail, parting, boards });
}
