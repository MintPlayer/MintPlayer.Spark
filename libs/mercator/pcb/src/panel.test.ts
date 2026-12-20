import { describe, expect, it } from 'vitest';
import {
  arrangePanel,
  copyName,
  fabFiles,
  moved,
  panelCuts,
  panelDesigns,
  panelDifferences,
  panelFabBoard,
  panelMotion,
  refitPanel,
  snapPlace,
  stopsPanel,
  type FabBoard,
  type FabOptions,
  type Panel,
  type PanelAsk,
  type PanelBoard,
  type PanelKind,
  type PanelMake,
  type PanelPlace,
} from './index';

// Several boards made as one (docs/mercator_multi_board_PRD.md D34, §8.6): where they lie, what parts them, what is wrong with it, and the board the fab gets.

const ask = (over: Partial<PanelAsk> = {}): PanelAsk => ({ width: 0, height: 0, parting: 'lines', gap: 2, rail: 0, ...over });
const kind = (board: number, width: number, height: number, count = 1): PanelKind => ({ board, width, height, count });
const place = (board: number, x: number, y: number, turns = 0): PanelPlace => ({ board, x, y, turns });
const rect = (w: number, h: number, x = 0, y = 0): number[] => [x, y, x + w, y, x + w, y + h, x, y + h];

describe('the boards of a panel', () => {
  it('are laid with the room between them that was asked, on the size that was asked', () => {
    expect(arrangePanel([kind(1, 50, 30), kind(2, 50, 20)], ask({ width: 60, height: 60 }))).toEqual({ width: 60, height: 60, places: [place(1, 0, 0), place(2, 0, 32)], left: [] });
    // Three boards that only just share a eurocard.
    const euro = arrangePanel([kind(1, 78, 100), kind(2, 80, 49), kind(3, 80, 49)], ask({ width: 160, height: 100 }));
    expect([euro.places, euro.left]).toEqual([[place(1, 0, 0), place(2, 80, 0), place(3, 80, 51)], []]);
  });

  it('say which find no room', () => {
    expect(arrangePanel([kind(1, 50, 30), kind(2, 90, 90)], ask({ width: 60, height: 60 }))).toMatchObject({ places: [place(1, 0, 0)], left: [2] });
    expect(arrangePanel([kind(1, 50, 30, 0)], ask())).toEqual({ width: 0, height: 0, places: [], left: [] });
  });

  it('keep off the strip round it', () => {
    const { width, height, places } = arrangePanel([kind(1, 50, 30)], ask({ rail: 5, parting: 'tabs' }));
    expect([[width, height].sort(), places[0].x, places[0].y]).toEqual([[44, 64], 7, 7]);
  });

  it('stand against each other for V-cuts: in a row where they share a side, and else at each other’s corner, so that no cut goes through one', () => {
    expect(arrangePanel([kind(1, 50, 40, 2), kind(2, 30, 40)], ask({ parting: 'vcuts' }))).toEqual({ width: 130, height: 40, places: [place(1, 0, 0), place(1, 50, 0), place(2, 100, 0)], left: [] });
    expect(arrangePanel([kind(1, 50, 40), kind(2, 33, 21)], ask({ parting: 'vcuts' }))).toMatchObject({ width: 83, height: 61, places: [place(1, 0, 0), place(2, 50, 40)] });
  });

  it('stay where they are when one comes or goes', () => {
    expect(refitPanel([kind(1, 50, 30, 2)], [place(1, 0, 0)], ask())).toEqual({ width: 50, height: 62, places: [place(1, 0, 0), place(1, 0, 32)], left: [] });
    expect(refitPanel([kind(1, 50, 30)], [place(1, 0, 0), place(1, 0, 32)], ask())).toEqual({ width: 50, height: 30, places: [place(1, 0, 0)], left: [] });
    // The panel is as small as what is left on it.
    expect(refitPanel([kind(2, 10, 10)], [place(1, 0, 0), place(2, 60, 40)], ask())).toEqual({ width: 10, height: 10, places: [place(2, 0, 0)], left: [] });
  });

  it('move the edge of a panel that has no size of its own, and go past that of one that has', () => {
    expect(refitPanel([kind(1, 50, 30)], [place(1, -8, 3)], ask({ rail: 5 }))).toEqual({ width: 64, height: 44, places: [place(1, 7, 7)], left: [] });
    expect(refitPanel([kind(1, 50, 30)], [place(1, -8, 3)], ask({ width: 60, height: 60 })).places).toEqual([place(1, -8, 3)]);
  });

  it('go where they fit while one is dragged near it', () => {
    const other = { x: 0, y: 0, w: 50, h: 30 };
    const small = (x: number, y: number) => ({ x, y, w: 50, h: 20 });
    expect(snapPlace(small(1, 33), [other], ask({ width: 60, height: 60 }), 3)).toEqual([0, 32]);
    expect(snapPlace(small(53.4, 0.5), [other], ask({ width: 160, height: 100 }), 2)).toEqual([52, 0]);
    expect(snapPlace(small(70.123, 41.07), [other], ask({ width: 160, height: 100 }), 2)).toEqual([70.1, 41.1]);
    expect(snapPlace(small(109, 79), [], ask({ width: 160, height: 100, rail: 5, parting: 'vcuts' }), 8)).toEqual([105, 75]);
  });

  it('turn about the corner they lie with', () => {
    const motion = panelMotion(rect(20, 10, 100, 100), place(1, 5, 5, 1));
    expect([moved(motion, 100, 100), moved(motion, 120, 100), moved(motion, 100, 110)]).toEqual([[15, 5], [15, 25], [5, 5]]);
  });
});

const BOARDS: PanelBoard[] = [{ id: 1, outlines: [rect(50, 30)] }, { id: 2, outlines: [rect(50, 20)] }];
const TWO = [place(1, 0, 0), place(2, 0, 32)];
const panel = (over: Partial<Panel> = {}): Panel => ({ ...ask({ width: 50, height: 52 }), places: TWO, ...over });

describe('what parts them', () => {
  it('is a line just outside each board, but not where the panel ends anyway', () => {
    expect(panelCuts(BOARDS, panel())).toEqual({ outlines: [rect(50, 52)], vcuts: [], lines: [[50, 30.1, 0, 30.1], [0, 31.9, 50, 31.9]], holes: [], problems: [] });
  });

  it('is a V-cut across the whole panel', () => {
    const cuts = panelCuts(BOARDS, panel({ parting: 'vcuts', width: 100, height: 100, places: [place(1, 0, 0), place(2, 0, 30)] }));
    expect([cuts.vcuts, cuts.problems]).toEqual([[[50, 0, 50, 100], [0, 30, 100, 30], [0, 50, 100, 50]], []]);
  });

  it('is a milled slot with a tab in it, that has a row of holes on both edges', () => {
    const { outlines, holes, problems } = panelCuts(BOARDS, panel({ parting: 'tabs' }));
    expect([outlines.length, holes.length, problems]).toEqual([1, 12, []]);
    expect([...new Set(holes.map(({ y }) => y))]).toEqual([30, 32]);
    expect([...new Set(holes.map(({ drill }) => drill))]).toEqual([0.6]);
    // No hole comes where copper is: the tab stands further on.
    const moved = panelCuts([{ ...BOARDS[0], copperNear: (x, y) => y > 29 && x < 28 }, BOARDS[1]], panel({ parting: 'tabs' }));
    expect([moved.holes.length, Math.min(...moved.holes.map(({ x }) => x)) >= 28]).toEqual([12, true]);
  });

  it('leaves a board’s own cut-outs', () => {
    const { outlines } = panelCuts([{ id: 1, outlines: [rect(50, 30), rect(10, 10, 20, 10)] }], panel({ height: 30, places: [place(1, 0, 0)] }));
    expect(outlines).toEqual([rect(50, 30), rect(10, 10, 20, 10)]);
  });
});

describe('what is wrong with a panel', () => {
  const said = (boards: readonly PanelBoard[], over: Partial<Panel>): string[] => panelCuts(boards, panel(over)).problems.map(({ trouble, boards: about }) => `${trouble} ${about.join(',')}`.trim());
  const large = { width: 100, height: 100 };

  it('is named with the boards it is about', () => {
    expect(said(BOARDS, { places: [place(1, 0, 0), place(2, 0, 20)] })).toEqual(['overlap 1,2']);
    expect(said(BOARDS, { places: [place(1, 0, 0), place(2, 0, 31)] })).toEqual(['close 1,2']);
    expect(said(BOARDS, { places: [place(1, 0, 0), place(2, 0, 40)] })).toEqual(['outside 2']);
    expect(said([BOARDS[0], { id: 2, outlines: [] }], {})).toEqual(['edge 2']);
  });

  it('is what V-cuts can’t do', () => {
    const round = Array.from({ length: 72 }, (_, i) => [15 + 15 * Math.cos((i * Math.PI) / 36), 15 + 15 * Math.sin((i * Math.PI) / 36)]).flat();
    expect(said([{ id: 1, outlines: [round] }], { parting: 'vcuts', ...large, places: [place(1, 0, 0)] })).toEqual(['shape 1']);
    // The first is the board that a cut for the other goes through.
    expect(said(BOARDS, { parting: 'vcuts', width: 110, height: 100, places: [place(1, 0, 0), place(2, 60, 10)] })).toEqual(['through 1,2']);
    expect(said(BOARDS, { parting: 'vcuts', ...large, places: [place(1, 0, 0), place(2, 0, 31)] })).toEqual(['narrow 2,1']);
    expect(said([{ ...BOARDS[0], copperToEdge: 0.2, thickness: 0.4 }], { parting: 'vcuts', ...large, places: [place(1, 0, 0)] })).toEqual(['copper 1', 'thin 1']);
    expect(said([BOARDS[0]], { parting: 'vcuts', height: 30, places: [place(1, 0, 0)] })).toEqual(['small']);
  });

  it('is a board without a place for a tab', () => {
    expect(said([{ ...BOARDS[0], copperNear: () => true }, BOARDS[1]], { parting: 'tabs' })).toContain('loose 1');
  });

  it('stops the files where a board would be spoilt', () => {
    const troubles = ['edge', 'overlap', 'outside', 'close', 'shape', 'through', 'narrow', 'copper', 'thin', 'small', 'loose'] as const;
    expect(troubles.filter((trouble) => stopsPanel({ trouble }))).toEqual(['edge', 'overlap', 'outside', 'shape', 'through', 'loose']);
  });

  it('is a board that is made in another way than the first', () => {
    const make = (id: number, over: Partial<PanelMake> = {}): PanelMake => ({ id, layers: 2, copperBottom: false, thickness: 1.6, copper: [0.035, 0.035], finish: 'hasl', maskColor: 'green', silkColor: 'white', ...over });
    expect(panelDifferences([make(1), make(2), make(3, { maskColor: 'red' }), make(4, { layers: 4, copper: [0.035, 0.0175, 0.0175, 0.035] })])).toEqual([
      { board: 3, differs: ['maskColor'] },
      { board: 4, differs: ['layers'] },
    ]);
  });

  it('counts the designs as a fab does: printed lines part nothing, and the same board twice is one', () => {
    expect([panelDesigns('lines', TWO), panelDesigns('tabs', TWO), panelDesigns('tabs', [...TWO, place(1, 60, 0)])]).toEqual([1, 2, 2]);
  });
});

/** A board with one part, a track from it to a via, and a net called GND, drawn at (x, y). */
const fabBoard = (part: string, x = 0, y = 0): FabBoard => ({
  name: part, copperCount: 2, thickness: 1.6, outerCopperOz: 1, innerCopperOz: 0.5, finish: 'hasl', clearance: 0.2, trackWidth: 0.2,
  outlines: [rect(50, 40, x, y)],
  pads: [{ designator: part, number: '1', net: 'GND', x: x + 10, y: y + 5, shape: 'rect', w: 2, h: 1, rotation: 30, polygon: [], layers: 1, drill: 0, plated: false, maskExpansion: 0.05, pasteExpansion: 0 }],
  tracks: [{ net: 'GND', layer: 0, width: 0.3, points: [x + 10, y + 5, x + 20, y + 5] }],
  vias: [{ net: 'GND', x: x + 20, y: y + 5, diameter: 0.8, drill: 0.4, from: 0, to: 1, tented: true }],
  regions: [], strokes: [], fills: [],
  parts: [{ designator: part, component: 'Resistor', value: '10k', footprint: 'R_0603', x: x + 10, y: y + 5, rotation: 30, side: 0, parameters: {}, dnp: false }],
});

describe('the board the fab gets', () => {
  const boards = new Map([[1, fabBoard('R1', 100, 100)], [2, fabBoard('R2')]]);
  const places = [place(1, 0, 0), place(1, 50, 0, 2), place(2, 0, 40)];
  const cut = (parting: Panel['parting']) => panelCuts([...boards].map(([id, { outlines }]) => ({ id, outlines })), { width: 100, height: 80, parting, gap: 2, rail: 0, places });
  const options = (fab: FabOptions['fab']): FabOptions => ({ fab, date: '2026-12-20T00:00:00Z', software: 'Mercator', version: '1', job: false, bom: true, cpl: true, ipcD356: false, gerberX3: false, ipc2581: false, rotationOffsets: {} });

  it('has every board where it lies, and each copy’s parts and nets under names of their own', () => {
    const made = panelFabBoard('Panel', boards, places, cut('vcuts'))!;
    expect(made.parts.map(({ designator, x, y, rotation }) => [designator, x, y, rotation])).toEqual([['R1', 10, 5, 30], ['R1_2', 90, 35, 210], ['R2', 10, 45, 30]]);
    expect(made.pads.map(({ net }) => net)).toEqual(['GND', 'GND_2', 'GND_3']);
    expect([made.outlines, made.vcuts]).toEqual([[rect(100, 80)], [[50, 0, 50, 80], [0, 40, 100, 40]]]);
    expect([copyName('R1', 1), copyName('R1', 3), copyName('', 2)]).toEqual(['R1', 'R1_3', '']);
  });

  it('has the lines to saw along on both silk layers, and the tabs’ holes without copper', () => {
    const lines = panelFabBoard('Panel', boards, [place(1, 0, 0), place(2, 0, 42)], { outlines: [rect(50, 82)], vcuts: [], lines: [[0, 41, 50, 41]], holes: [{ x: 25, y: 41, drill: 0.6 }], problems: [] })!;
    expect(lines.strokes.map(({ layer, side, x0, y0, x1, y1 }) => [layer, side, x0, y0, x1, y1])).toEqual([['silk', 0, 0, 41, 50, 41], ['silk', 1, 0, 41, 50, 41]]);
    expect(lines.pads.filter(({ drill }) => drill === 0.6).map(({ x, y, plated }) => [x, y, plated])).toEqual([[25, 41, false]]);
  });

  it('says the V-cuts on the outline for JLCPCB and PCBWay, and in a file of their own for the others', () => {
    const made = panelFabBoard('Panel', boards, places, cut('vcuts'))!;
    for (const fab of ['jlcpcb', 'pcbway'] as const) {
      const files = fabFiles(made, options(fab));
      expect(files.some(({ text }) => text.includes('TF.FileFunction,Vcut'))).toBe(false);
      // From 3 mm before the panel to 3 mm past it.
      expect(files.find(({ name }) => name.endsWith('.GKO'))!.text).toMatch(/X50000000Y-3000000D02\*\s+X50000000Y83000000D01\*/);
    }
    const files = fabFiles(made, options('generic'));
    const own = files.find(({ text }) => text.includes('TF.FileFunction,Vcut'))!;
    expect(own.name).toBe('Panel-V_Cut.gbr');
    expect(own.text).toContain('X-3000000Y40000000D02*');
    expect(files.find(({ name }) => name === 'Panel-Edge_Cuts.gbr')!.text).not.toContain('V-CUT');
    // A board without V-cuts has no such file.
    expect(fabFiles(fabBoard('R1'), options('generic')).some(({ name }) => name.includes('V_Cut'))).toBe(false);
  });
});
