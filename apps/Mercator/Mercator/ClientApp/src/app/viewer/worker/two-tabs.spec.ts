import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PcbConnectionKind, seededRandom } from '@mintplayer/mercator-cad';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { partOfBoard, SCHEMATIC } from '../drawing-parts';
import { NAMED, OpenDesign } from './pcb-design-test-kit';
import { allSettled, DesignTab, DrawingServer } from './two-tabs-test-kit';

// Two tabs at work on one design at the same time (docs/mercator_multi_board_PRD.md D40, §8.2, S11): one at the schematic, the other at a board.
// Whatever each of them does, both end up with the drawing the server has, and every board is in step with the schematic.

// An edit is saved a second after it, and most of these wait for several saves, one after the other.
describe('two tabs at work on one design', { timeout: 30_000 }, () => {
  let server: DrawingServer;
  let one: DesignTab;
  let two: DesignTab;

  /** The first tab has made a second board, Power, with R3 and R4 on it, and goes on at the schematic. The second one edits Power. */
  beforeEach(async () => {
    const [first, second] = [new OpenDesign(NAMED), new OpenDesign(NAMED)];
    const random = seededRandom(7);
    server = await DrawingServer.of(first, () => new Promise((resolve) => setTimeout(resolve, random() * 4)));
    const injector = TestBed.inject(EnvironmentInjector);
    one = new DesignTab(first, server, injector);
    await vi.waitFor(() => expect(one.session.editing).toBe(true));
    two = new DesignTab(second, server, injector);
    await one.run((design) => design.boards({ do: 'new', board: { name: 'Power', copperLayers: 2 } }));
    await one.run((design) => design.send(['R3', 'R4'], 'Power'));
    await one.run((design) => design.placeAll());
    await allSettled(one, two);
    two.look('Power');
    two.session.askToEdit();
    await vi.waitFor(() => expect(two.session.editing).toBe(true));
  });
  afterEach(() => {
    one.session.stop();
    two.session.stop();
  });

  /** Both have what the server has, and nothing went wrong on the way. */
  const same = async (): Promise<void> => {
    await allSettled(one, two);
    expect([one.failures, two.failures]).toEqual([[], []]);
    const stored = server.opened();
    expect(await one.records()).toEqual(stored);
    expect(await two.records()).toEqual(stored);
  };
  const power = (): string => partOfBoard(one.design.board('Power').id);

  it('share it: the one that came first has all but the board the other works on', () => {
    expect([one.session.lease(), one.session.leads()]).toEqual(['editing', true]);
    expect([two.session.lease(), two.session.leads()]).toEqual(['editing', false]);
    expect([...one.session.elsewhere()]).toEqual([power()]);
    expect([...two.session.elsewhere()].sort()).toEqual([partOfBoard(one.design.board('').id), SCHEMATIC].sort());
  });

  it('see what the other does, and take back only what they did themselves', async () => {
    await Promise.all([one.run((design) => design.relabel('SIG', 'DATA')), two.run((design) => design.moveBoard('Power', 5, 0))]);
    await same();
    expect(one.design.design.nets.map(({ name }) => name)).toContain('DATA');
    expect(two.design.design.nets.map(({ name }) => name)).toContain('DATA');
    const moved = (await one.design.read('Power')).footprints.map(({ x }) => x);

    await one.undo();
    await same();
    expect(two.design.design.nets.map(({ name }) => name)).toContain('SIG');
    expect((await two.design.read('Power')).footprints.map(({ x }) => x)).toEqual(moved);
  });

  it('go on when the connection of one was away: it fetches what the other did meanwhile, also before it is back', async () => {
    const back = two.line.away(2_500);
    await Promise.all([one.run((design) => design.relabel('SIG', 'DATA')), two.run((design) => design.moveBoard('Power', 5, 0))]);
    await back;
    await same();
    expect(two.design.design.nets.map(({ name }) => name)).toContain('DATA');
    expect([one.session.save(), two.session.save()]).toEqual(['saved', 'saved']);
  });

  it('hear what the other asked for while their connection was away', async () => {
    one.look('Power');
    const back = two.line.away(300);
    one.session.askToEdit();
    await back;
    await vi.waitFor(() => expect(two.session.handOverAsked()).toBe(power()));
    two.session.handOver();
    await vi.waitFor(() => expect(one.session.editing).toBe(true));
    await same();
  });

  it('make no save twice when its answer was lost', async () => {
    const patch = vi.spyOn(server, 'patch');
    one.unanswered = 1;
    await one.run((design) => design.relabel('SIG', 'DATA'));
    await same();
    expect(patch.mock.calls.filter(([{ origin }]) => origin === one.session.origin)).toHaveLength(1);
  });

  it('open the drawing again when the saves that one missed are not kept any more', async () => {
    const back = two.line.away(2_000);
    const { version } = server;
    await one.run((design) => design.relabel('SIG', 'DATA'));
    await vi.waitFor(() => expect(server.version).toBeGreaterThan(version), 1_900);
    server.forget();
    await back;
    await vi.waitFor(() => expect(two.session.restored()).toBe(1));
    expect(two.session.save()).toBe('saved');
  });

  it('lend each other a board for one command: a part sent to it is there, as one step of who sent it', async () => {
    expect(await one.run((design) => design.send(['R2'], 'Power', '', false))).toBe(true);
    expect(await one.run((design) => design.placeAll())).toBe(true);
    await same();
    expect((await two.design.partsOn())['Power']).toContain('R2');
    // The board is the second one's again.
    expect([...one.session.elsewhere()]).toEqual([power()]);
    expect(two.session.lease()).toBe('editing');
  });

  it('bring the board they have in step with a schematic that the other changes', async () => {
    const before = (await two.design.partsOn())['Power'];
    expect(before).toEqual(expect.arrayContaining(['R3', 'R4']));
    await one.run((design) => design.eraseGates('R3'));
    await same();
    expect((await one.design.partsOn())['Power']).not.toContain('R3');
    expect((await one.design.partsOn())['Power']).toContain('R4');
    // The footprint was the second one's to take away, and it is no step of its user's.
    expect(two.design.host.view.history.canUndo).toBe(false);
  });

  it('bring the footprints back to where they stood when the other takes back that it erased the symbols', async () => {
    const standing = async (): Promise<string[]> => (await two.design.read('Power')).footprints.map(({ part, x, y }) => `${part.designator} ${x} ${y}`).sort();
    await two.run((design) => design.moveBoard('Power', 3, 4));
    await same();
    const before = await standing();
    expect(before).toHaveLength(3);
    for (let i = 0; i < 2; i++) {
      await one.run((design) => design.eraseGates('R3', 'R4'));
      await same();
      expect(await standing()).toEqual([]);
      await one.undo();
      await same();
      expect(await standing()).toEqual(before);
    }
    // One that the board's own user takes off stays off.
    await two.run((design) => design.eraseFootprints('R3'));
    await one.run((design) => design.relabel('SIG', 'DATA'));
    await same();
    expect(await standing()).toEqual(before.filter((one) => !one.startsWith('R3')));
  });

  it('follow a connector to the same place again, after it was put back', async () => {
    const height = async (tab: DesignTab): Promise<number> => (await tab.design.read('Power')).footprints.find(({ part }) => part.designator.startsWith('J'))!.y;
    const before = await height(two);
    for (let i = 0; i < 3; i++) {
      await one.run((design) => design.moveBoard('', 0, 1));
      await same();
      expect([await height(one), await height(two)]).toEqual([before + 1, before + 1]);
      await two.run((design) => design.moveBoard('Power', 0, -1));
      await same();
      expect([await height(one), await height(two)]).toEqual([before, before]);
    }
  });

  it('go on without a board that one of them deletes', async () => {
    const { id } = one.design.board('Power');
    expect(await one.run((design) => design.boards({ do: 'delete', board: id }))).toBe(true);
    await same();
    expect(two.design.design.boards).toHaveLength(1);
    two.look('');
    // Each still lends the other what it has.
    expect(await two.run((design) => design.relabel('SIG', 'DATA'))).toBe(true);
    await same();
    await one.undo();
    await same();
    expect(two.design.design.boards.map(({ name }) => name)).toEqual(['', 'Power']);
  });

  it('forget a step on a board that the other one deleted since', async () => {
    await two.run((design) => design.eraseFootprints('R3'));
    await same();
    expect(two.design.host.view.history.canUndo).toBe(true);
    const { id } = one.design.board('Power');
    await one.run((design) => design.boards({ do: 'delete', board: id }));
    await same();
    // It would put the footprint on a board that is not there.
    expect(two.design.host.view.history.canUndo).toBe(false);
    await two.undo();
    await same();
  });

  it('take back a connection in one step, with the connector on the board the other one has, and keep its footprint for who may have placed it by now', async () => {
    const footprints = ({ design }: DesignTab): string[] =>
      design.host.view.builder.entities([]).document.blockRecords.entries().map(({ name }) => name).filter((name) => !name.startsWith('*'));
    const before = footprints(two);
    const boards = one.design.design.boards.map(({ id }) => id) as [number, number];
    await one.run((design) => design.connection({ do: 'new', kind: PcbConnectionKind.Stacked, nets: 2, boards }));
    await same();
    expect(Object.values(await two.design.partsOn()).flat()).toEqual(expect.arrayContaining(['J3', 'J4']));
    const after = footprints(two);
    expect(after.length).toBeGreaterThan(before.length);
    await one.undo();
    await same();
    expect([footprints(one), footprints(two)]).toEqual([after, after]);
    const left = Object.values(await two.design.partsOn()).flat();
    expect(left.filter((designator) => ['J3', 'J4'].includes(designator))).toEqual([]);
    await one.redo();
    await same();
    expect(footprints(two)).toEqual(after);
    expect(Object.values(await two.design.partsOn()).flat()).toEqual(expect.arrayContaining(['J3', 'J4']));
  });

  it('do what they were asked one after the other when each needs what the other has', async () => {
    const connection = { do: 'new', kind: PcbConnectionKind.Stacked, nets: 2 } as const;
    const boards = one.design.design.boards.map(({ id }) => id) as [number, number];
    const done = await Promise.all([one, two].map((tab) => tab.run((design) => design.connection({ ...connection, boards }))));
    expect(done).toEqual([true, true]);
    await same();
    expect(two.design.design.implementations[0].connections.filter(({ own }) => own)).toHaveLength(2);
  });

  /** One of the things a user does to a design, whatever the design is by now. */
  const anything = (tab: DesignTab, random: () => number, boardsCome: boolean): Promise<boolean> => {
    const pick = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)];
    // Picked once it is this tab's turn: until then the other one may delete a board.
    const board = (design: OpenDesign) => pick(design.design.boards);
    const placed = async (design: OpenDesign): Promise<string[]> => Object.values(await design.partsOn()).flat();
    const changes: (() => Promise<boolean>)[] = [
      () => tab.run((design) => design.moveBoard(board(design).name, Math.round(random() * 10), Math.round(random() * 10))),
      () => tab.run((design) => (random() < 0.5 ? design.relabel('SIG', 'DATA') : design.relabel('DATA', 'SIG'))),
      () =>
        tab.run(async (design) => {
          const parts = await placed(design);
          if (parts.length > 0) await design.send([pick(parts)], board(design).name, '', random() < 0.5);
        }),
      () =>
        tab.run(async (design) => {
          const parts = (await placed(design)).filter((designator) => designator.startsWith('R'));
          if (parts.length > 0) await design.eraseFootprints(pick(parts));
        }),
      () => tab.run((design) => design.placeAll()),
      () => tab.run((design) => design.boards({ do: 'color', board: board(design).id, color: pick(['#ff0000', '#00ff00', '#0000ff']) })),
      () =>
        tab.run(async (design) => {
          const [first, second] = design.design.boards;
          if (second !== undefined) await design.connection({ do: 'new', boards: [first.id, second.id], kind: PcbConnectionKind.Stacked, nets: 2 });
        }),
      () =>
        tab.run(async (design) => {
          const { connections } = design.design.implementations[0];
          if (connections.length > 0) await design.connection({ do: 'delete', connection: pick(connections).id });
        }),
      () => tab.undo(),
      () => tab.redo(),
    ];
    if (boardsCome) {
      const comes = (): Promise<boolean> => tab.run((design) => design.boards({ do: 'new', board: { name: `B${Math.floor(random() * 1e6)}`, copperLayers: 2 } }));
      const goes = (): Promise<boolean> =>
        tab.run(async (design) => {
          const all = design.design.boards.slice(1);
          if (all.length > 1) await design.boards({ do: 'delete', board: pick(all).id });
        });
      changes.push(comes, goes, goes);
    }
    return pick(changes)();
  };

  it.each([
    [11, false],
    [12, false],
    [13, true],
    [14, true],
  ])('end up with one and the same design after forty changes each, whatever they are (%i, boards that come and go: %s)', { timeout: 60_000 }, async (seed, boardsCome) => {
    const random = seededRandom(seed);
    const uncounted = server.entityCount! - server.entities;
    const work = async (tab: DesignTab): Promise<void> => {
      for (let i = 0; i < 40; i++) await anything(tab, random, boardsCome);
    };
    await Promise.all([work(one), work(two)]);
    await same();
    // What the saves said of the cells is what is in them.
    expect(server.entityCount! - server.entities).toBe(uncounted);
  });
});
