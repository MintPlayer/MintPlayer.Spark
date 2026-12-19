import { transformDraft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { ChoiceRequest, CommandIo } from './command-session';
import { CommandSession } from './command-session';
import { inTheWay, PCB_ARRANGE_DIALOG, shownArrangement, turnedOver, type ArrangeFacts, type PartToArrange } from './pcb-arrange';
import type { PcbChange, PcbOp, RouteTrack } from './pcb-place';
import { PCB_ROUTE_DIALOG, type RouteBoard } from './pcb-route';
import { PCB_DESIGN_COMMANDS } from './pcb-schematic-commands';

// Place all and Autoroute show their result before they keep it (docs/mercator_command_ui_PRD.md D45, D49).

/**
 * Runs a command with the dialog's answer and the choices the user makes, and tells what it asked, said and did. The question that stands while it
 * works (`worked`) gets no answer but `stop`.
 */
async function run(id: string, { dialog, choices, selected = [], stop }: { dialog: unknown; choices: string[]; selected?: string[]; stop?: 'stop' | Error }) {
  const asked: ChoiceRequest[] = [];
  const worked: ChoiceRequest[] = [];
  const data: unknown[] = [];
  const ops: PcbOp[] = [];
  const said: string[] = [];
  const io = new Proxy({} as CommandIo, {
    get: (_target, key) => {
      if (key === 'then') return undefined;
      if (key === 'selected') return () => selected.map((handle) => ({ handle, cell: null }));
      if (key === 'dialog')
        return async (request: { dialog: string; data: unknown }) => {
          data.push([request.dialog, request.data]);
          return dialog;
        };
      if (key === 'choice')
        return (request: ChoiceRequest) => {
          if (request.prompt.endsWith('Running')) {
            worked.push(request);
            if (stop === undefined) return new Promise(() => undefined);
            return stop instanceof Error ? Promise.reject(stop) : Promise.resolve(stop);
          }
          asked.push(request);
          return Promise.resolve(choices.shift() ?? null);
        };
      if (key === 'say') return (message: string) => said.push(message);
      if (key === 'modify') return (_name: string, _entities: unknown, change: PcbChange) => ops.push(change.op);
      throw new Error(`asked ${String(key)}`);
    },
  });
  await PCB_DESIGN_COMMANDS.find((command) => command.id === id)!.run(io);
  return { asked, worked, data, ops, said };
}

const part = (id: number, net: number, on?: PartToArrange['on']): PartToArrange => ({
  id,
  box: [-1, -1, 1, 1],
  pads: [{ x: 0.5, y: 0, net }],
  outline: [{ kind: 'polyline', vertices: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], closed: true }],
  on,
});
const facts = (parts: readonly PartToArrange[], more: Partial<ArrangeFacts> = {}): ArrangeFacts => ({
  parts,
  fixed: [],
  outline: [0, 0, 20, 0, 20, 20, 0, 20],
  holes: [],
  edgeClearance: 0.5,
  grid: 0.5,
  beside: [0, 0, 20, 20],
  ...more,
});
type Arrange = Extract<PcbOp, { op: 'arrange' }>;

// Each run arranges for real, which CI's coverage makes ten times slower.
describe('PLACEALL', { timeout: 60_000 }, () => {
  it('arranges the parts that wait, shows them, and places them once they are kept', async () => {
    const { asked, data, ops } = await run('pcbPlaceAll', { dialog: facts([part(3, 1), part(4, 1)]), choices: ['keep'] });
    expect(data).toEqual([[PCB_ARRANGE_DIALOG, { selected: [] }]]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ prompt: 'pcbPlaceAllArranged', review: true, default: 'keep', unrouted: new Set([1]) });
    expect(asked[0].options.map(({ key }) => key)).toEqual(['keep', 'another', 'otherSide', 'beside', 'discard']);
    expect(asked[0].fills![0]).toBe('2');
    // The connection, and the two outlines.
    expect(asked[0].shown!.map(({ drafts, wires }) => [drafts.length, wires === true])).toEqual([
      [1, true],
      [2, false],
    ]);
    const [{ place, move }] = ops as Arrange[];
    expect(move).toEqual([]);
    expect(place.map((placed) => placed.part)).toEqual([3, 4]);
    for (const { at, bottom } of place) {
      expect(bottom).toBe(false);
      for (const value of at) expect(value).toBeGreaterThan(1);
    }
  });

  it('changes nothing when it is discarded, or when Enter finds nothing to keep', async () => {
    expect((await run('pcbPlaceAll', { dialog: facts([part(3, 1)]), choices: ['discard'] })).ops).toEqual([]);
    const full = facts([part(3, 1)], { outline: [0, 0, 1, 0, 1, 1, 0, 1] });
    const { asked, ops } = await run('pcbPlaceAll', { dialog: full, choices: ['keep'] });
    expect(asked[0]).toMatchObject({ prompt: 'pcbPlaceAllNoRoom', fills: ['0', '0', '1'] });
    expect(ops).toEqual([]);
  });

  it('says that it is at work; Stop shows the best it has, and Escape ends it', async () => {
    const parts = [part(3, 1), part(4, 1)];
    const { worked, asked, ops } = await run('pcbPlaceAll', { dialog: facts(parts), choices: ['keep'], stop: 'stop' });
    expect(worked).toEqual([{ prompt: 'pcbPlaceAllRunning', options: [{ key: 'stop', alias: 'S' }], default: 'stop', review: true }]);
    expect(asked[0].fills![0]).toBe('2');
    expect((ops[0] as Arrange).place).toHaveLength(2);
    const ended = await run('pcbPlaceAll', { dialog: facts(parts), choices: ['keep'], stop: new Error('escape') });
    expect([ended.asked, ended.ops]).toEqual([[], []]);
  });

  it('sets them out beside the board instead (D49), and back, or arranges them another way', async () => {
    const { asked, ops } = await run('pcbPlaceAll', { dialog: facts([part(3, 1), part(4, 1), part(5, 2)]), choices: ['another', 'beside', 'onBoard', 'beside', 'keep'] });
    expect(asked.map(({ prompt }) => prompt)).toEqual(['pcbPlaceAllArranged', 'pcbPlaceAllArranged', 'pcbPlaceAllBeside', 'pcbPlaceAllArranged', 'pcbPlaceAllBeside']);
    expect(asked[2].options.map(({ key }) => key)).toEqual(['keep', 'onBoard', 'otherSide', 'discard']);
    for (const { at } of (ops[0] as Arrange).place) expect(at[0]).toBeGreaterThan(20);
  });

  it('moves the selected parts of the board, each its own way', async () => {
    const parts = [part(3, 1, { handle: 'A', at: [100, 50] }), part(4, 1, { handle: 'B', at: [120, 50] })];
    const { data, asked, ops } = await run('pcbPlaceAll', { dialog: facts(parts), choices: ['keep'], selected: ['A', 'B'] });
    expect(data[0]).toEqual([PCB_ARRANGE_DIALOG, { selected: ['A', 'B'] }]);
    const [{ place, move }] = ops as Arrange[];
    expect(place).toEqual([]);
    expect(move.map(({ handle }) => handle)).toEqual(['A', 'B']);
    // What was shown is where the parts go: the outline where the part is now, moved.
    const shown = asked[0].shown![1].drafts;
    move.forEach(({ matrix }, i) => {
      const now = transformDraft(parts[i].outline[0], [1, 0, 0, 1, parts[i].on!.at[0], parts[i].on!.at[1]]);
      expect(transformDraft(now, matrix)).toEqual(shown[i]);
    });
  });

  // docs/mercator_pcb_quality_PRD.md Q-D23.
  describe('on the other side', () => {
    it('places the parts there, and says so; asked again, they are back', async () => {
      const { asked, ops, said } = await run('pcbPlaceAll', { dialog: facts([part(3, 1), part(4, 1)]), choices: ['otherSide', 'keep'] });
      expect(asked.map(({ prompt }) => prompt)).toEqual(['pcbPlaceAllArranged', 'pcbPlaceAllArranged']);
      expect(said).toEqual(['pcbPlaceAllBottom']);
      expect((ops[0] as Arrange).place.map(({ bottom }) => bottom)).toEqual([true, true]);
      const back = await run('pcbPlaceAll', { dialog: facts([part(3, 1)]), choices: ['otherSide', 'beside', 'otherSide', 'keep'] });
      expect(back.said).toEqual(['pcbPlaceAllBottom', 'pcbPlaceAllTop']);
      expect((back.ops[0] as Arrange).place.map(({ bottom }) => bottom)).toEqual([false]);
    });

    it('starts with each part on the side it goes on of itself, and turns each over', async () => {
      const parts = [{ ...part(3, 1), bottom: true }, part(4, 1)];
      expect(((await run('pcbPlaceAll', { dialog: facts(parts), choices: ['keep'] })).ops[0] as Arrange).place.map(({ bottom }) => bottom)).toEqual([true, false]);
      const { ops, said } = await run('pcbPlaceAll', { dialog: facts(parts), choices: ['otherSide', 'keep'] });
      expect(said).toEqual(['pcbPlaceAllOther']);
      expect((ops[0] as Arrange).place.map(({ bottom }) => bottom)).toEqual([false, true]);
    });

    it('moves a part of the board there by a move that mirrors it, to where it was shown', async () => {
      // A part that is no mirror of itself.
      const corner: PartToArrange = { ...part(3, 1, { handle: 'A', at: [100, 50] }), box: [-1, -1, 3, 1], outline: [{ kind: 'polyline', vertices: [[-1, -1, 0], [3, -1, 0], [-1, 1, 0]], closed: true }] };
      const { asked, ops } = await run('pcbPlaceAll', { dialog: facts([corner]), choices: ['otherSide', 'keep'], selected: ['A'] });
      const [{ handle, matrix }] = (ops[0] as Arrange).move;
      expect(handle).toBe('A');
      expect(matrix[0] * matrix[3] - matrix[1] * matrix[2]).toBeCloseTo(-1);
      const [shown] = asked[1].shown!.at(-1)!.drafts;
      const now = transformDraft(transformDraft(corner.outline[0], [1, 0, 0, 1, 100, 50]), matrix);
      if (shown.kind !== 'polyline' || now.kind !== 'polyline') throw new Error('An outline is a polyline.');
      now.vertices.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(shown.vertices[i][0], 9);
        expect(y).toBeCloseTo(shown.vertices[i][1], 9);
      });
    });

    it('is a mirror about the part\'s upright axis: its box, its pads and its outline', () => {
      const one: PartToArrange = { ...part(1, 7), box: [-1, -2, 3, 4], pads: [{ x: 2, y: 3, net: 7 }] };
      const over = turnedOver(one);
      expect([over.box, over.pads, over.bottom]).toEqual([[-3, -2, 1, 4], [{ x: -2, y: 3, net: 7 }], true]);
      const [line] = over.outline;
      if (line.kind !== 'polyline') throw new Error('An outline is a polyline.');
      expect(line.vertices.map(([x, y]) => [x, y])).toEqual([[1, -1], [-1, -1], [-1, 1], [1, 1]]);
      const twice = turnedOver(over);
      expect([twice.box, twice.pads, twice.bottom]).toEqual([one.box, one.pads, false]);
    });

    it('has nothing in its way that is on the one side alone, unless something comes through the board', () => {
      const pads = [{ x: 1, y: 1, net: 1 }];
      const fixed: ArrangeFacts['fixed'] = [{ box: [0, 0, 1, 1], pads, side: 'top' }, { box: [2, 0, 3, 1], pads, side: 'bottom' }, { box: [4, 0, 5, 1], pads }];
      const boxes = (parts: readonly PartToArrange[]) => inTheWay(parts, fixed).map(({ box }) => box?.[0] ?? null);
      const [above, below] = [part(1, 0), { ...part(2, 0), bottom: true }];
      expect(boxes([above])).toEqual([0, null, 4]);
      expect(boxes([below])).toEqual([null, 2, 4]);
      expect(boxes([above, below])).toEqual([0, 2, 4]);
      expect(boxes([above, { ...part(3, 0), through: true }])).toEqual([0, 2, 4]);
      // Its pads still count for the connections.
      expect(inTheWay([above], fixed).map((there) => there.pads)).toEqual([pads, pads, pads]);
    });
  });

  it('says why there is nothing to place', async () => {
    expect((await run('pcbPlaceAll', { dialog: facts([]), choices: [] })).said).toEqual(['pcbTrayEmpty']);
    expect((await run('pcbPlaceAll', { dialog: facts([], { frozen: true }), choices: [] })).said).toEqual(['pcbFrozen']);
  });

  it('draws the parts where the arrangement puts them', () => {
    const [, { drafts }] = shownArrangement([part(1, 0)], { placed: [{ id: 1, x: 10, y: 5, turns: 1 }], left: [], lines: [], length: 0 });
    expect(drafts).toHaveLength(1);
    const [draft] = drafts;
    if (draft.kind !== 'polyline') throw new Error('An outline is a polyline.');
    expect(draft.vertices.map(([x, y]) => [Math.round(x), Math.round(y)])).toEqual([
      [11, 4],
      [11, 6],
      [9, 6],
      [9, 4],
    ]);
  });
});

describe('AUTOROUTE', () => {
  const pad = (id: number, net: number, x: number, y: number, handle: string) => ({ id, net, x, y, w: 1, h: 1, round: true, polygon: [], layers: 1, handle });
  const board = {
    copperCount: 2,
    layer: 0,
    tracks: [],
    vias: [],
    pads: [pad(1, 1, 5, 5, 'A'), pad(2, 1, 15, 5, 'B'), pad(3, 2, 5, 10, 'C'), pad(4, 2, 15, 10, 'D')],
    nets: [1, 2].map((id) => ({ id, width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 })),
    rules: { width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 },
    outlines: [[0, 0, 20, 0, 20, 15, 0, 15]],
    keepOuts: [],
    edgeClearance: 0.3,
    ratsnest: [
      { net: 1, fromPad: 1, toPad: 2 },
      { net: 2, fromPad: 3, toPad: 4 },
    ],
    ratsnestLeft: [],
  } as unknown as RouteBoard;
  const netsOf = (op: PcbOp): number[] => [...new Set((op as Extract<PcbOp, { op: 'route' }>).tracks.map((track: RouteTrack) => track.net ?? 0))].sort();

  it('shows what it found, in the colours of the copper, and keeps it as one step', async () => {
    const { asked, worked, data, ops, said } = await run('pcbAutoroute', { dialog: board, choices: ['keep'] });
    expect(data).toEqual([[PCB_ROUTE_DIALOG, { ratsnest: true }]]);
    expect([...worked, ...asked].map(({ prompt, default: first, review }) => [prompt, first, review])).toEqual([
      ['pcbAutorouteRunning', 'stop', true],
      ['pcbAutorouteFound', 'keep', true],
    ]);
    expect(asked[0].fills).toEqual(['2', '2']);
    expect(asked[0].shown!.map(({ copper }) => copper)).toEqual([0]);
    expect(asked[0].unrouted).toEqual(new Set([1, 2]));
    expect(ops).toHaveLength(1);
    expect(netsOf(ops[0])).toEqual([1, 2]);
    expect(said[0]).toMatch(/^pcbAutoroutePass:/);
  });

  it('changes nothing when it is discarded, or when it is ended while it works', async () => {
    expect((await run('pcbAutoroute', { dialog: board, choices: ['discard'] })).ops).toEqual([]);
    const { asked, ops } = await run('pcbAutoroute', { dialog: board, choices: ['keep'], stop: new Error('escape') });
    expect(asked).toEqual([]);
    expect(ops).toEqual([]);
  });

  it('routes the nets of the selected parts alone', async () => {
    const { ops } = await run('pcbAutoroute', { dialog: board, choices: ['keep'], selected: ['C'] });
    expect(netsOf(ops[0])).toEqual([2]);
  });
});

describe('A question over the drawing', () => {
  it('is answered by its options\' letters, with no Enter', async () => {
    const answers: (string | null)[] = [];
    const session = new CommandSession(
      'test',
      async (io) => {
        answers.push(await io.choice({ prompt: 'a', options: [{ key: 'keep', alias: 'K' }, { key: 'discard', alias: 'D' }], default: 'keep', review: true }));
        answers.push(await io.choice({ prompt: 'b', options: [{ key: 'keep', alias: 'K' }], default: 'keep' }));
      },
      { changed: () => undefined, selection: { entities: () => [], size: 0, clear: () => undefined } } as never,
    );
    await Promise.resolve();
    expect(session.key('x')).toBe(false);
    expect(session.key('d')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answers).toEqual(['discard']);
    expect(session.request?.prompt).toBe('b');
    expect(session.key('k')).toBe(false);
  });
});
