import { ON_NO_BOARD, PcbPowerStyle } from '@mintplayer/mercator-cad';
import type { SplitAnswer } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PcbSplitAsk, PcbSplitFacts } from '../annotate/annotation.protocol';
import { pcbCheck } from './pcb-check';
import { CHAIN, NAMED, OpenDesign } from './pcb-design-test-kit';
import { splitFacts } from './pcb-split';

// "Suggest a split" (docs/mercator_multi_board_PRD.md D18, D19, M6): what is proposed for four resistors in a row, and the implementation that comes of
// it, with its connectors, its symbols and its parts in their places.

const OPEN = { width: 0, height: 0, closed: false };

const propose = (open: OpenDesign, ask: Partial<Omit<PcbSplitAsk, 'q'>> = {}): Promise<PcbSplitFacts | null> =>
  splitFacts(open.host, open.document, open.design, open.design.boards[0], { boards: [OPEN, OPEN], balance: 'between', fixed: [], kept: null, ...ask });

const crossing = (facts: PcbSplitFacts | null): string[] => facts!.links.flatMap(({ signals }) => signals);
const on = (facts: PcbSplitFacts | null): string[][] => facts!.boards.map(({ parts }) => parts.map(({ designator }) => designator));

/** What the form answers when the user accepts a proposal as it is. */
const accepted = ({ boards, kept }: PcbSplitFacts): SplitAnswer => ({
  name: 'Two boards',
  kept,
  boards: boards.map(({ parts, width, height }, at) => ({ name: `Board ${at + 1}`, width, height, parts: parts.map(({ part }) => part) })),
});

afterEach(() => vi.unstubAllGlobals());

describe('a proposal', () => {
  it('has the parts per board, the connection between them, and what it carries', async () => {
    const facts = await propose(new OpenDesign(CHAIN));
    expect(on(facts)).toEqual([['R1', 'R2'], ['R3', 'R4']]);
    expect(facts!.links).toEqual([expect.objectContaining({ kind: 'stacked', rows: 1, used: 1, boards: [0, 1], signals: ['B'], supplies: [] })]);
    expect([facts!.waiting, facts!.kept, facts!.together]).toEqual([[], [], []]);
    for (const { width, height, full } of facts!.boards) expect([width > 0, height > 0, full > 0 && full <= 1]).toEqual([true, true, true]);
  });

  it('follows what the user says: a part put on a board, a net that is not cut, a board that takes no more', async () => {
    const open = new OpenDesign(CHAIN);
    const [r1, r4] = await open.ids('R1', 'R4');
    expect(on(await propose(open, { fixed: [{ part: r1, board: 1 }] }))).toEqual([['R3', 'R4'], ['R1', 'R2']]);
    const kept = await propose(open, { kept: ['B'] });
    expect(kept!.kept).toEqual(['B']);
    expect(crossing(kept)).not.toContain('B');
    expect(on(await propose(open, { boards: [{ ...OPEN, closed: true }, OPEN], fixed: [{ part: r4, board: 0 }] }))).toEqual([['R4'], ['R1', 'R2', 'R3']]);
  });

  it('keeps a size that was given, and says how full it makes the board', async () => {
    const open = new OpenDesign(CHAIN);
    const facts = await propose(open, { boards: [{ width: 50, height: 40, closed: false }, { ...OPEN, width: 30 }] });
    expect([facts!.boards[0].width, facts!.boards[0].height, facts!.boards[1].width]).toEqual([50, 40, 30]);
    expect(facts!.boards[0].full).toBeLessThan(0.2);
    // Two boards of 3 × 3 mm, each with a resistor and the connector between them: neither has room for that.
    const [r1, r4] = await open.ids('R1', 'R4');
    const tiny = { width: 3, height: 3, closed: false };
    const small = await propose(open, { boards: [tiny, tiny], fixed: [{ part: r1, board: 0 }, { part: r4, board: 1 }] });
    expect(small!.boards.map(({ full }) => full > 1)).toEqual([true, true]);
  });

  it('starts from the nets the design has marked, and leaves out what is for no board', async () => {
    const open = new OpenDesign(CHAIN);
    // A design has a record for each net once its board has followed the schematic, as it always has in the app before a net can be marked.
    await open.placeAll();
    await open.change({ op: 'netMarks', nets: ['B'], keep: true });
    expect(open.design.nets.find(({ name }) => name === 'B')).toMatchObject({ keep: true });
    const facts = await propose(open);
    expect(facts!.kept).toEqual(['B']);
    expect(crossing(facts)).not.toContain('B');
    // The form's own answer counts from then on.
    expect((await propose(open, { kept: [] }))!.kept).toEqual([]);
    await open.change({ op: 'send', parts: await open.ids('R4'), board: ON_NO_BOARD, cut: true });
    expect(on(await propose(open)).flat().sort()).toEqual(['R1', 'R2', 'R3']);
  });

  it('is none for a design without boards to divide it over', async () => {
    expect(await propose(new OpenDesign(CHAIN), { boards: [] })).toBeNull();
  });
});

describe('an accepted proposal', () => {
  it('is a new implementation with its parts placed, a connector on each board, and a symbol for what crosses', async () => {
    const open = new OpenDesign(CHAIN);
    const facts = (await propose(open))!;
    const said = await open.boards({ do: 'split', ...accepted(facts) });
    expect(said).toEqual(['pcbSplitMade:2']);
    const { implementations, boards } = open.design;
    expect(implementations.map(({ name, boards: own }) => [name, own.length])).toEqual([['', 1], ['Two boards', 2]]);
    expect(await open.partsOn(1)).toEqual({ 'Board 1': ['J1', 'R1', 'R2'], 'Board 2': ['J2', 'R3', 'R4'] });
    expect(await open.partsOn(0)).toEqual({ '': [] });
    expect(await open.signalNames()).toEqual(['B']);
    expect(boards.filter(({ id }) => implementations[1].boards.includes(id)).map(({ name }) => name)).toEqual(['Board 1', 'Board 2']);
    // Nothing the check would name: no net goes across by itself, and every symbol parts what it says it parts.
    const codes = (await pcbCheck(open.host)).map(({ code }) => code);
    for (const code of ['netAcrossBoards', 'boardSymbolOpen', 'connectorMissing', 'connectionFull']) expect(codes).not.toContain(code);
  });

  it.each([
    ['a supply', PcbPowerStyle.Bar, false],
    ['the ground', PcbPowerStyle.Ground, true],
  ])('keeps the glyph of %s that it cuts, so a supply never becomes ground', async (_what, style, ground) => {
    const open = new OpenDesign(NAMED);
    await open.makePorts('SIG', style);
    await open.boards({ do: 'split', ...accepted((await propose(open))!) });
    const ports = await open.ports();
    expect(new Set(ports.map(({ name }) => name))).toEqual(new Set(['SIG', 'SIG_2']));
    // Two on the resistors, and two at the symbol that joins the boards.
    expect(ports.map((port) => [port.style, port.ground])).toEqual(Array.from({ length: 4 }, () => [style, ground]));
  });

  it('has the edges that the proposal said', async () => {
    const open = new OpenDesign(CHAIN);
    const facts = (await propose(open, { boards: [{ width: 40, height: 30, closed: false }, OPEN] }))!;
    await open.boards({ do: 'split', ...accepted(facts) });
    const sizes: number[][] = [];
    for (const name of ['Board 1', 'Board 2']) {
      const [{ points }, ...more] = (await open.read(name)).outlines;
      const side = (from: number): number => Math.max(...points.filter((_, at) => at % 2 === from)) - Math.min(...points.filter((_, at) => at % 2 === from));
      sizes.push([side(0), side(1), more.length].map((value) => Math.round(value * 1000) / 1000));
    }
    expect(sizes).toEqual([[40, 30, 0], [facts.boards[1].width, facts.boards[1].height, 0]]);
  });

  it('is one step, which one undo takes back', async () => {
    const open = new OpenDesign(NAMED);
    const before = await open.records();
    await open.boards({ do: 'split', ...accepted((await propose(open))!) });
    expect(open.design.implementations).toHaveLength(2);
    await open.undo();
    expect(JSON.stringify(await open.records())).toBe(JSON.stringify(before));
    await open.redo();
    expect(await open.partsOn(1)).toEqual({ 'Board 1': ['J1', 'R1', 'R2'], 'Board 2': ['J2', 'R3', 'R4'] });
  });

  it('marks the nets that were kept on one board, and takes the mark off the others', async () => {
    const open = new OpenDesign(CHAIN);
    await open.change({ op: 'netMarks', nets: ['A'], keep: true });
    const facts = (await propose(open, { kept: ['C'] }))!;
    await open.boards({ do: 'split', ...accepted(facts) });
    expect(open.design.nets.filter(({ keep }) => keep).map(({ name }) => name)).toEqual(['C']);
  });

  it('is refused when the schematic got another part meanwhile, or has lost one', async () => {
    const open = new OpenDesign(CHAIN);
    const answer = accepted((await propose(open))!);
    const missing = { ...answer, boards: answer.boards.map((board, at) => (at === 0 ? { ...board, parts: board.parts.slice(1) } : board)) };
    expect(await open.boards({ do: 'split', ...missing })).toEqual(['pcbSplitStale']);
    await open.eraseGates('R1');
    expect(await open.boards({ do: 'split', ...answer })).toEqual(['pcbSplitStale']);
    expect(open.design.implementations).toHaveLength(1);
  });

  it('is refused under a name that another implementation has', async () => {
    const open = new OpenDesign(CHAIN);
    const answer = accepted((await propose(open))!);
    await open.boards({ do: 'split', ...answer });
    const steps = open.design.implementations.length;
    const said = await open.boards({ do: 'split', ...answer });
    expect([said.length, open.design.implementations.length]).toEqual([1, steps]);
  });
});
