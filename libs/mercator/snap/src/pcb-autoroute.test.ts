import { AutoProgress, AutoResult, AutoTrackOut, AutoUnrouted, AutoViaOut, type AutoInput, type AutorouteNews, type AutorouteStarter } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import type { ChoiceRequest, ChoiceUpdate, CommandIo } from './command-session';
import { autoInput, autorouteCommand, PCB_AUTOROUTE_DIALOG } from './pcb-autoroute';
import type { PcbChange, PcbOp, RouteTrack } from './pcb-place';
import { PCB_ROUTE_DIALOG, type AutorouteSettings, type RouteBoard } from './pcb-route';

// AUTOROUTE shows its best board while it works, and what it found before it keeps it (docs/mercator_command_ui_PRD.md D45;
// docs/mercator_pcb_quality_PRD.md Q-D31).

const pad = (id: number, net: number, x: number, y: number, handle: string) => ({ id, net, x, y, w: 1, h: 1, round: true, polygon: [], layers: 1, handle });
const board = {
  copperCount: 2,
  layer: 0,
  tracks: [],
  vias: [],
  pads: [pad(1, 1, 5, 5, 'A'), pad(2, 1, 15, 5, 'B'), pad(3, 2, 5, 10, 'C'), pad(4, 2, 15, 10, 'D')],
  nets: [1, 2].map((id) => ({ id, name: id === 1 ? 'GND' : 'V:5', width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 })),
  rules: { width: 0.25, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 },
  outlines: [[0, 0, 20, 0, 20, 15, 0, 15]],
  keepOuts: [],
  edgeClearance: 0.3,
  layerNames: ['Top', 'Bottom'],
  ratsnest: [
    { net: 1, fromPad: 1, toPad: 2 },
    { net: 2, fromPad: 3, toPad: 4 },
  ],
  ratsnestLeft: [],
} as unknown as RouteBoard;

type Answer = string | null | Error | 'waits';

/**
 * Runs AUTOROUTE with what the user answers to each question in turn, and tells what it asked, said and did. While it works its question waits,
 * unless `working` says otherwise.
 */
async function run({ on = board, answers, working = [], chosen = [], selected = [], autoroute }: { on?: RouteBoard; answers: Answer[]; working?: Answer[]; chosen?: (AutorouteSettings | null)[]; selected?: string[]; autoroute?: AutorouteStarter }) {
  const asked: ChoiceRequest[] = [];
  const worked: ChoiceRequest[] = [];
  const dialogs: [string, unknown][] = [];
  const updates: ChoiceUpdate[] = [];
  const ops: PcbOp[] = [];
  const said: string[] = [];
  const answer = (given: Answer): Promise<string | null> => (given === 'waits' ? new Promise(() => undefined) : given instanceof Error ? Promise.reject(given) : Promise.resolve(given));
  const io = {
    selected: () => selected.map((handle) => ({ handle, cell: null })),
    dialog: async ({ dialog, data }: { dialog: string; data: unknown }) => {
      dialogs.push([dialog, data]);
      return dialog === PCB_ROUTE_DIALOG ? on : chosen.shift();
    },
    choice: (request: ChoiceRequest) => {
      const during = request.prompt === 'pcbAutorouteRunning';
      (during ? worked : asked).push(request);
      return answer((during ? working.shift() : answers.shift()) ?? 'waits');
    },
    update: (change: ChoiceUpdate) => updates.push(change),
    say: (message: string) => said.push(message),
    modify: (_name: string, _entities: unknown, change: PcbChange) => ops.push(change.op),
    autoroute,
  } as unknown as CommandIo;
  await autorouteCommand(io);
  return { asked, worked, dialogs, updates, ops, said };
}

const netsOf = (op: PcbOp): number[] => [...new Set((op as Extract<PcbOp, { op: 'route' }>).tracks.map((track: RouteTrack) => track.net ?? 0))].sort();

/** A board with net 1 routed, and net 2 open for the reason given. */
function result(open: { reason?: string; inWay?: number[] } | null = { reason: 'no room', inWay: [1] }): AutoResult {
  const made = Object.assign(new AutoResult(), { routed: open === null ? 2 : 1, total: 2, cost: 10 });
  made.tracks.push(Object.assign(new AutoTrackOut(), { net: 1, layer: 0, width: 0.25, points: [5, 5, 15, 5] }));
  made.vias.push(Object.assign(new AutoViaOut(), { net: 1, x: 15, y: 5, diameter: 0.6, drill: 0.3, fromLayer: 0, toLayer: 1 }));
  if (open !== null) made.unrouted.push(Object.assign(new AutoUnrouted(), { net: 2, fromPad: 3, toPad: 4, ...open }));
  return made;
}

/** A router that gives the news and the result it is told to: the result at once, or only once it is stopped. */
function router({ news = [], ends = result(), goesOn = false }: { news?: AutorouteNews[]; ends?: AutoResult; goesOn?: boolean } = {}) {
  const runs: { input: AutoInput; did: string[] }[] = [];
  const autoroute: AutorouteStarter = (input, tell) => {
    const did: string[] = [];
    runs.push({ input, did });
    news.forEach(tell);
    let stop = (): void => undefined;
    const stopped = new Promise<AutoResult>((resolve) => (stop = () => resolve(ends)));
    return {
      result: goesOn ? stopped : Promise.resolve(ends),
      stop: () => {
        did.push('stop');
        stop();
      },
      drop: () => did.push('drop'),
    };
  };
  return { runs, autoroute };
}

const newsOf = (progress: Partial<AutoProgress>, best: AutoResult | null = null): AutorouteNews => ({ progress: Object.assign(new AutoProgress(), progress), board: best });

// The first ones route for real, which CI's coverage makes ten times slower.
describe('AUTOROUTE', { timeout: 60_000 }, () => {
  it('shows what it found, in the colours of the copper, and keeps it as one step', async () => {
    const { asked, worked, dialogs, ops, said } = await run({ answers: ['keep'] });
    expect(dialogs).toEqual([[PCB_ROUTE_DIALOG, { ratsnest: true }]]);
    expect([...worked, ...asked].map(({ prompt, options, default: first, review }) => [prompt, options.map(({ key }) => key), first, review])).toEqual([
      ['pcbAutorouteRunning', ['stop', 'settings'], 'stop', true],
      ['pcbAutorouteFound', ['keep', 'settings', 'discard'], 'keep', true],
    ]);
    expect(asked[0].fills).toEqual(['2', '2', '0', '20']);
    expect(asked[0].shown!.map(({ copper }) => copper)).toEqual([0]);
    expect(asked[0].unrouted).toEqual(new Set([1, 2]));
    expect(ops).toHaveLength(1);
    expect(netsOf(ops[0])).toEqual([1, 2]);
    expect(said).toEqual([]);
  });

  it('changes nothing when it is discarded, or when it is ended while it works', async () => {
    expect((await run({ answers: ['discard'] })).ops).toEqual([]);
    const { runs, autoroute } = router({ goesOn: true });
    const { asked, ops } = await run({ answers: [], working: [new Error('escape')], autoroute });
    expect(asked).toEqual([]);
    expect(ops).toEqual([]);
    expect(runs[0].did).toEqual(['drop']);
  });

  it('routes the nets of the selected parts alone', async () => {
    const { ops } = await run({ answers: ['keep'], selected: ['C'] });
    expect(netsOf(ops[0])).toEqual([2]);
  });

  it('says how far it is, and shows its best board while it works', async () => {
    const { autoroute } = router({ news: [newsOf({ phase: 0, pass: 3, conflicts: 12 }), newsOf({ phase: 4 }, result())] });
    const { updates } = await run({ answers: ['discard'], autoroute });
    expect(updates.map(({ prompt, fills }) => [prompt, fills])).toEqual([
      ['pcbAutorouteNegotiating', ['3', '12']],
      ['pcbAutorouteBetter', ['1', '2', '1', '10']],
    ]);
    expect(updates[1].shown!.map(({ copper }) => copper)).toEqual([0, undefined]);
    expect(updates[1].unrouted).toEqual(new Set([1]));
  });

  it('asks about the best board there is when it is stopped', async () => {
    const { runs, autoroute } = router({ goesOn: true });
    const { asked, ops } = await run({ answers: ['keep'], working: ['stop'], autoroute });
    expect(runs[0].did).toEqual(['stop']);
    expect(asked[0].fills).toEqual(['1', '2', '1', '10']);
    expect(ops).toHaveLength(1);
  });

  it('says which nets stay open, each once, and what is in their way', async () => {
    const inWay = await run({ answers: ['discard'], autoroute: router().autoroute });
    expect(inWay.said).toEqual(['pcbAutorouteInWay:V 5:GND']);
    const ends = result();
    for (const net of [1, 1, 2]) ends.unrouted.push(Object.assign(new AutoUnrouted(), { net, fromPad: 1, toPad: 2, reason: 'no path' }));
    const both = await run({ answers: ['discard'], autoroute: router({ ends }).autoroute });
    expect(both.said).toEqual(['pcbAutorouteNoWay:GND, V 5', 'pcbAutorouteInWay:V 5:GND']);
  });

  it('names the nets whose line no connection stands for', async () => {
    const { asked, said } = await run({ on: { ...board, ratsnestLeft: [2] }, answers: ['discard'], autoroute: router({ ends: result(null) }).autoroute });
    expect(asked[0].fills).toEqual(['2', '3', '1', '10']);
    expect(said).toEqual(['pcbAutorouteNoWay:V 5']);
  });

  it('names the first eight of many', async () => {
    const ends = result({ reason: 'no path', inWay: [] });
    for (let net = 10; net < 20; net++) ends.unrouted.push(Object.assign(new AutoUnrouted(), { net, fromPad: 1, toPad: 2, reason: 'no path' }));
    const { said } = await run({ answers: ['discard'], autoroute: router({ ends }).autoroute });
    expect(said).toEqual(['pcbAutorouteNoWay:V 5, 10, 11, 12, 13, 14, 15, 16, …']);
  });

  it('says so when it could route nothing at all', async () => {
    const none = result();
    none.tracks.length = none.vias.length = 0;
    none.routed = 0;
    const { asked, said } = await run({ answers: [], autoroute: router({ ends: none }).autoroute });
    expect(asked).toEqual([]);
    expect(said).toEqual(['pcbAutorouteDone:0:2', 'pcbAutorouteInWay:V 5:GND']);
  });

  it('says why there is nothing to route', async () => {
    expect((await run({ on: { ...board, ratsnest: [] }, answers: [] })).said).toEqual(['pcbAutorouteNothing']);
    expect((await run({ on: { ...board, ratsnest: [], ratsnestLeft: [1, 2] }, answers: [] })).said).toEqual(['pcbAutorouteDone:0:2']);
  });

  describe('its settings', () => {
    it('are asked while it works, and start it again', async () => {
      const { runs, autoroute } = router({ goesOn: true });
      const { dialogs, ops } = await run({ answers: ['keep'], working: ['settings', 'stop'], chosen: [{ aim: 'vias', layers: 2 }], autoroute });
      expect(dialogs[1]).toEqual([PCB_AUTOROUTE_DIALOG, { settings: { aim: 'balanced', layers: 3 }, copperCount: 2, layerNames: ['Top', 'Bottom'] }]);
      expect(runs.map(({ did }) => did)).toEqual([['stop'], ['stop']]);
      expect(runs[1].input.finalViaCost).toBeGreaterThan(runs[0].input.finalViaCost);
      expect(runs.map(({ input }) => input.keepouts.map(({ layers, noTracks, noVias }) => [layers, noTracks, noVias]))).toEqual([[], [[1, true, false]]]);
      expect(ops).toHaveLength(1);
    });

    it('leave the best board so far when they are asked while it works and dismissed', async () => {
      const { runs, autoroute } = router({ goesOn: true });
      const { asked, ops } = await run({ answers: ['keep'], working: ['settings'], chosen: [null], autoroute });
      expect(runs.map(({ did }) => did)).toEqual([['stop']]);
      expect(asked.map(({ fills }) => fills)).toEqual([['1', '2', '1', '10']]);
      expect(ops).toHaveLength(1);
    });

    it('leave the board that was found as it is when the form is dismissed', async () => {
      const { runs, autoroute } = router();
      const { asked, ops } = await run({ answers: ['settings', 'keep'], chosen: [null], autoroute });
      expect(asked.map(({ prompt }) => prompt)).toEqual(['pcbAutorouteFound', 'pcbAutorouteFound']);
      expect(runs).toHaveLength(1);
      expect(ops).toHaveLength(1);
    });

    it('are those of last time when the page has them', async () => {
      const { runs, autoroute } = router();
      await run({ on: { ...board, autoroute: { aim: 'length', layers: 3 } }, answers: ['discard'], autoroute });
      expect(runs[0].input.finalViaCost).toBeLessThan(25);
    });
  });
});

describe('the autorouter\'s input', () => {
  it('has the holes of the pads and the vias, and how far holes keep from each other', () => {
    const drilled = {
      ...board,
      pads: [{ ...board.pads[0], layers: 3, drill: 0.8, plated: true }, board.pads[1]],
      vias: [{ id: 9, net: 1, x: 10, y: 5, diameter: 0.6, drill: 0.3, from: 0, to: 1 }],
      holeToHole: 0.25,
    } as RouteBoard;
    const input = autoInput(drilled, []);
    expect(input.pads.map(({ drill }) => drill)).toEqual([0.8, 0]);
    expect(input.vias.map(({ drill }) => drill)).toEqual([0.3]);
    expect(input.holeToHole).toBe(0.25);
  });

  it('has a pad where a connection begins or ends on a loose track', () => {
    const { pads, connections } = autoInput(board, [{ net: 1, fromPad: 1, toPad: 70, spots: [{ id: 70, x: 12, y: 5, size: 0.25, layers: 2 }] }]);
    expect(pads.at(-1)).toMatchObject({ id: 70, net: 1, x: 12, y: 5, size: 0.25, layers: 2, drill: 0 });
    expect(connections.map(({ fromPad, toPad }) => [fromPad, toPad])).toEqual([[1, 70]]);
  });

  it('keeps tracks off the layers that are left out, over the whole board and round it', () => {
    const [shut] = autoInput(board, [], { aim: 'balanced', layers: 1 }).keepouts;
    expect([shut.layers, shut.noTracks, shut.noVias]).toEqual([2, true, false]);
    const xs = shut.points.filter((_, i) => i % 2 === 0);
    expect([Math.min(...xs) < 0, Math.max(...xs) > 20]).toEqual([true, true]);
  });
});
