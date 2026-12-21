import { PcbImplementation, PcbPanel, PcbPanelBoard, PcbParting } from '@mintplayer/mercator-cad';
import type { Panel } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import { panelOf, setPanel } from './pcb-panel';

// What an implementation keeps of its panel (docs/mercator_multi_board_PRD.md D34).

const implementation = (...boards: number[]): PcbImplementation => Object.assign(new PcbImplementation(), { id: 1, boards });
const panel = (over: Partial<Panel> = {}): Panel => ({ width: 160, height: 100, parting: 'tabs', gap: 2.4, rail: 5, places: [{ board: 2, x: 7, y: 8, turns: 1 }], ...over });

describe('the panel an implementation keeps', () => {
  it('is what its form said, in each way to part the boards', () => {
    for (const parting of ['lines', 'vcuts', 'tabs'] as const) {
      const one = implementation(2, 5);
      expect(panelOf(one)).toBeNull();
      setPanel(one, panel({ parting }));
      expect(panelOf(one)).toEqual(panel({ parting }));
    }
  });

  it('is stored as a class of its own, with a turn of 0 to 3 quarters', () => {
    const one = implementation(2);
    setPanel(one, panel({ places: [{ board: 2, x: 0, y: 0, turns: -1 }, { board: 2, x: 60, y: 0, turns: 6 }] }));
    expect(one.panel).toBeInstanceOf(PcbPanel);
    expect(one.panel!.parting).toBe(PcbParting.Tabs);
    expect(one.panel!.boards.every((board) => board instanceof PcbPanelBoard)).toBe(true);
    expect(one.panel!.boards.map(({ turns }) => turns)).toEqual([3, 2]);
  });

  it('has only boards of the implementation, and is none without any', () => {
    const one = implementation(2);
    setPanel(one, panel({ places: [{ board: 2, x: 0, y: 0, turns: 0 }, { board: 9, x: 60, y: 0, turns: 0 }] }));
    expect(panelOf(one)!.places.map(({ board }) => board)).toEqual([2]);
    setPanel(one, panel({ places: [{ board: 9, x: 0, y: 0, turns: 0 }] }));
    expect(one.panel).toBeNull();
  });
});
