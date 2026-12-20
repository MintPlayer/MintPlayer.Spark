import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { partOfBoard, SCHEMATIC, WHOLE } from './drawing-parts';
import { PartLeases, type LeaseAnswer, type LeaseCall, type PartsNews } from './part-leases';

// Who may change which part of a drawing (docs/mercator_multi_board_PRD.md D40, §8.2): two tabs, and a server that does what `DrawingLeases` does.

const LEASE_MS = 120_000;
const [MAIN, POWER] = [partOfBoard(1), partOfBoard(2)];
const PARTS = [SCHEMATIC, MAIN, POWER];

class Server {
  readonly tabs: Tab[] = [];
  readonly leases = new Map<string, { origin: string; until: number }>();
  version = 1;
  down = false;

  call(origin: string, path: string, { parts = [], for: purpose, recipient }: LeaseCall): LeaseAnswer | null {
    if (this.down) throw new Error('The server is away.');
    const now = Date.now();
    for (const [part, { until }] of this.leases) if (until <= now) this.leases.delete(part);
    const holder = (part: string): string | undefined => this.leases.get(part)?.origin;
    if (path === 'lease/release') {
      const mine = parts.filter((part) => holder(part) === origin);
      for (const part of mine) this.leases.delete(part);
      if (mine.length > 0) this.tell('released', mine, origin, purpose ?? null, recipient ?? null);
      return null;
    }
    const gained = parts.filter((part) => holder(part) === undefined);
    for (const part of parts) if (holder(part) === undefined || holder(part) === origin) this.leases.set(part, { origin, until: now + LEASE_MS });
    const others = parts.filter((part) => holder(part) !== origin);
    if (gained.length > 0) this.tell('taken', gained, origin, null, null);
    if (path === 'lease/request' && others.length > 0) this.tell('request', others, origin, purpose ?? null, null);
    return {
      held: parts.filter((part) => holder(part) === origin),
      elsewhere: others.map((part) => ({ part, expires: new Date(this.leases.get(part)!.until).toISOString() })),
      expires: new Date(now + LEASE_MS).toISOString(),
      handles: { from: 1, end: null },
      version: gained.length > 0 ? this.version : null,
    };
  }

  /** The live channel: every tab but the one it is about hears it, a moment later. */
  private tell(news: 'request' | 'released' | 'taken', parts: readonly string[], origin: string, purpose: string | null, recipient: string | null): void {
    for (const tab of this.tabs) if (tab.name !== origin) setTimeout(() => tab.leases.heard(news, parts, origin, purpose, recipient), 5);
  }
}

class Tab {
  readonly told: PartsNews[] = [];
  /** How long a save takes, and whether it goes through. */
  saving = 10;
  saves = true;
  onScreen = true;
  readonly leases: PartLeases;

  constructor(
    readonly name: string,
    private readonly server: Server,
  ) {
    server.tabs.push(this);
    this.leases = new PartLeases({
      origin: name,
      call: async (path, call) => {
        await wait(5);
        return server.call(name, path, call);
      },
      tell: (news) => void this.told.push(news),
      saveAll: async () => {
        await wait(this.saving);
        if (this.saves) server.version++;
        return this.saves;
      },
      onScreen: () => this.onScreen,
      changed: () => undefined,
    });
  }

  get held(): string[] {
    return PARTS.filter((part) => this.leases.holds(part));
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const passes = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe('the parts of a drawing two tabs work on', () => {
  let server: Server;
  let first: Tab;
  let second: Tab;

  /** The first tab has the whole design and looks at the schematic; the second looks at a board, or at what is said. */
  const open = async (inView = POWER): Promise<void> => {
    first.leases.start(PARTS, SCHEMATIC);
    await passes(50);
    second.leases.start(PARTS, inView);
    await passes(50);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    server = new Server();
    [first, second] = [new Tab('first', server), new Tab('second', server)];
  });
  afterEach(() => {
    first.leases.stop();
    second.leases.stop();
    vi.useRealTimers();
  });

  it('are all the first one\'s, and the second one\'s when that one closes', async () => {
    expect(first.leases.status()).toBe('pending');
    await open();
    expect([first.held, second.held]).toEqual([PARTS, []]);
    expect([first.leases.status(), second.leases.status()]).toEqual(['editing', 'elsewhere']);
    expect([first.leases.leads(), second.leases.leads()]).toEqual([true, false]);
    expect([...second.leases.elsewhere()].sort()).toEqual([...PARTS].sort());

    // It goes on renewing, for as long as it is open. (No renewal is on its way when it closes.)
    await passes(5 * LEASE_MS + 1_000);
    expect([first.held, second.held]).toEqual([PARTS, []]);

    first.leases.stop();
    server.call('first', 'lease/release', { parts: PARTS });
    await passes(50);
    expect([second.held, second.leases.status(), second.leases.leads()]).toEqual([PARTS, 'editing', true]);
  });

  it('are not taken by a tab that is closing too, unless the browser shows its page again', async () => {
    await open();
    first.leases.stop();
    second.leases.leave();
    server.call('first', 'lease/release', { parts: PARTS });
    await passes(200);
    expect([second.held, server.leases.size]).toEqual([[], 0]);
    second.leases.comeBack();
    await passes(50);
    expect(second.held).toEqual(PARTS);
  });

  it('come free when the tab that had them is gone without a word', async () => {
    await open();
    first.leases.stop();
    await passes(LEASE_MS + 1_000);
    expect(second.held).toEqual(PARTS);
  });

  it('go by themselves when nobody looks at them, once what was changed is saved', async () => {
    await open();
    first.saving = 400;
    void second.leases.ask();
    await passes(300);
    expect([second.leases.status(), second.held]).toEqual(['asking', []]);
    // The worker heard first that it may no longer change the board.
    expect(first.told.at(-1)).toEqual({ held: [], lost: [POWER] });
    await passes(300);
    expect([first.held, second.held]).toEqual([[SCHEMATIC, MAIN], [POWER]]);
    expect([second.leases.status(), first.leases.status()]).toEqual(['editing', 'editing']);
    expect([...first.leases.elsewhere()]).toEqual([POWER]);
    // What the first one saved has to be seen before the board is changed.
    expect(second.told.some(({ held, version }) => held.includes(POWER) && version === 2)).toBe(true);
  });

  it('stay when they could not be saved', async () => {
    await open();
    first.saves = false;
    void second.leases.ask();
    await passes(200);
    expect([first.held, second.held]).toEqual([PARTS, []]);
    expect(first.told.at(-1)).toEqual({ held: [POWER], lost: [] });
  });

  it('are the user\'s to give while they are on screen', async () => {
    await open(SCHEMATIC);
    void second.leases.ask();
    await passes(100);
    expect(first.leases.asked()).toEqual({ origin: 'second', part: SCHEMATIC });
    first.leases.keep();
    await passes(100);
    expect([first.leases.asked(), first.held]).toEqual([null, PARTS]);

    void second.leases.ask();
    await passes(100);
    first.leases.handOver();
    await passes(100);
    expect([first.leases.status(), second.leases.status()]).toEqual(['elsewhere', 'editing']);
    expect([first.leases.leads(), second.leases.leads()]).toEqual([false, true]);
    // The tab that gave it away does not take it back at its next renewal.
    await passes(60_000);
    expect([first.held, second.held]).toEqual([[MAIN, POWER], [SCHEMATIC]]);
  });

  it('go by themselves once the user leaves what another tab asked for', async () => {
    await open();
    first.leases.show(POWER, []);
    void second.leases.ask();
    await passes(100);
    expect(first.leases.asked()).toEqual({ origin: 'second', part: POWER });
    first.leases.show(SCHEMATIC, []);
    await passes(100);
    expect([first.leases.asked(), first.held, second.held]).toEqual([null, [SCHEMATIC, MAIN], [POWER]]);
  });

  it('go by themselves from a tab that is behind another one: nobody sees what it asks', async () => {
    await open(SCHEMATIC);
    first.onScreen = false;
    void second.leases.ask();
    await passes(100);
    expect([first.leases.asked(), second.held]).toEqual([null, [SCHEMATIC]]);
  });

  it('are on screen beside the one in view too, in a sketch of their own', async () => {
    await open();
    first.leases.show(SCHEMATIC, [POWER]);
    void second.leases.ask();
    await passes(100);
    expect(first.leases.asked()).toEqual({ origin: 'second', part: POWER });
    expect(second.held).toEqual([]);
  });

  it('are borrowed for one command, also when they are on screen, and come back', async () => {
    await open();
    void second.leases.ask();
    await passes(100);
    const answer = second.leases.borrow([SCHEMATIC, POWER]);
    await passes(100);
    expect(await answer).toMatchObject({ held: [SCHEMATIC, POWER], lost: [] });
    expect([first.leases.asked(), first.held]).toEqual([null, [MAIN]]);
    // To its user the schematic is still there: it is back in a moment.
    expect([first.leases.status(), first.leases.leads()]).toEqual(['editing', true]);
    expect(first.leases.elsewhere().has(SCHEMATIC)).toBe(false);

    second.leases.commandDone();
    await passes(100);
    expect([first.held, second.held]).toEqual([[SCHEMATIC, MAIN], [POWER]]);
  });

  it('come back too when a renewal took them before the news of the loan', async () => {
    await open();
    const answer = second.leases.borrow([SCHEMATIC]);
    // The server has let it go for the second tab, which hears of that a moment later.
    await passes(21);
    void second.leases.take();
    await passes(100);
    expect((await answer).held).toEqual([SCHEMATIC]);
    second.leases.commandDone();
    await passes(100);
    expect([first.held, second.held]).toEqual([PARTS, []]);
  });

  it('come back when the tab that borrowed them is gone', async () => {
    await open();
    const answer = second.leases.borrow([SCHEMATIC]);
    await passes(100);
    expect((await answer).held).toEqual([SCHEMATIC]);
    second.leases.stop();
    await passes(LEASE_MS + 20_000);
    expect(first.held).toEqual(PARTS);
  });

  it('are busy when the other tab does not give them in time, and stay that one\'s when they come too late', async () => {
    await open();
    first.saving = 9_000;
    const answer = second.leases.borrow([SCHEMATIC]);
    await passes(8_500);
    expect(await answer).toEqual({ held: [], lost: [] });
    await passes(60_000);
    expect([first.held, second.held]).toEqual([PARTS, []]);
  });

  it('are nobody\'s to borrow when it is the whole drawing', async () => {
    first.leases.start([WHOLE], WHOLE);
    await passes(50);
    second.leases.start([WHOLE], WHOLE);
    await passes(50);
    expect(await second.leases.borrow([WHOLE])).toEqual({ held: [], lost: [] });
    expect([first.leases.status(), first.leases.leads(), second.leases.status()]).toEqual(['editing', true, 'elsewhere']);
  });

  it('are asked for by both at once, each the other\'s: one command goes after the other', async () => {
    await open();
    void second.leases.ask();
    await passes(100);
    const done: string[] = [];
    const command = async (tab: Tab, parts: readonly string[]): Promise<void> => {
      const { held } = await tab.leases.borrow(parts);
      if (held.length === parts.length) {
        await wait(50);
        done.push(tab.name);
      }
      tab.leases.commandDone();
    };
    void command(second, [SCHEMATIC, POWER]);
    void command(first, [POWER, SCHEMATIC]);
    await passes(1_000);
    expect(done).toEqual(['first', 'second']);
    // Each has its own again.
    expect([first.held, second.held]).toEqual([[SCHEMATIC, MAIN], [POWER]]);
  });

  it('are waited for while another tab\'s command has them, also when that one gives up', async () => {
    await open();
    void second.leases.ask();
    await passes(100);
    // The second one has the schematic, and waits for a part that nobody gives it.
    server.leases.set('b9', { origin: 'third', until: Date.now() + 10 * LEASE_MS });
    const slow = second.leases.borrow([SCHEMATIC, MAIN, 'b9']);
    await passes(100);
    expect(second.held).toEqual(PARTS);
    await passes(1_000);
    const next = first.leases.borrow([POWER, SCHEMATIC]);
    await passes(8_000);
    expect((await slow).held).toEqual([]);
    expect((await next).held).toEqual([POWER, SCHEMATIC]);
    first.leases.commandDone();
    await passes(1_000);
    expect([first.held, second.held]).toEqual([[SCHEMATIC, MAIN], [POWER]]);
  });

  it('grow by a new board, which is the tab\'s that made it, and lose one that is deleted', async () => {
    await open();
    const THIRD = partOfBoard(3);
    first.leases.change([...PARTS, THIRD]);
    expect(first.leases.holds(THIRD)).toBe(true);
    second.leases.change([...PARTS, THIRD]);
    await passes(5_000);
    expect([first.leases.holds(THIRD), second.leases.holds(THIRD)]).toEqual([true, false]);
    expect(second.leases.elsewhere().has(THIRD)).toBe(true);

    // It is nobody else's until that is saved: the save names it.
    first.saving = 400;
    first.leases.change(PARTS);
    expect([first.leases.holds(THIRD), first.told.at(-1)]).toEqual([false, { held: [], lost: [THIRD] }]);
    await passes(300);
    expect(server.leases.get(THIRD)?.origin).toBe('first');
    second.leases.change(PARTS);
    await passes(200);
    expect(server.leases.has(THIRD)).toBe(false);
    expect(second.leases.elsewhere().has(THIRD)).toBe(false);
  });

  it('stay the tab\'s that deleted a board while that can\'t be saved, and when an undo brings the board back', async () => {
    await open();
    const without = PARTS.filter((part) => part !== MAIN);
    first.saves = false;
    first.leases.change(without);
    await passes(LEASE_MS + 30_000);
    expect(server.leases.get(MAIN)?.origin).toBe('first');
    first.leases.change(PARTS);
    first.saves = true;
    await passes(10_000);
    expect([first.held, server.leases.get(MAIN)?.origin]).toEqual([PARTS, 'first']);
  });

  it('are lent no more when the board is gone that was lent', async () => {
    await open();
    expect((await Promise.all([second.leases.borrow([MAIN]), passes(100)]))[0].held).toEqual([MAIN]);
    const without = PARTS.filter((part) => part !== MAIN);
    second.leases.change(without);
    first.leases.change(without);
    second.leases.commandDone();
    await passes(1_000);
    expect(server.leases.has(MAIN)).toBe(false);
    // The first one's next command waits for nothing.
    void second.leases.ask();
    await passes(100);
    expect((await Promise.all([first.leases.borrow([POWER]), passes(100)]))[0].held).toEqual([POWER]);
  });

  it('are kept while the server is away, and asked for again', async () => {
    second.leases.stop();
    first.leases.start(PARTS, SCHEMATIC);
    await passes(50);
    server.down = true;
    await passes(40_000);
    expect([first.held, first.leases.any]).toEqual([PARTS, true]);
    server.down = false;
    await passes(LEASE_MS * 2);
    expect(server.leases.size).toBe(3);
  });

  it('are lost to whoever took them while this tab slept', async () => {
    await open();
    server.leases.clear();
    server.call('second', 'lease', { parts: [MAIN] });
    await passes(10);
    expect(first.held).toEqual([SCHEMATIC, POWER]);
    expect(first.told.at(-1)).toEqual({ held: [], lost: [MAIN] });
    expect(first.leases.elsewhere().has(MAIN)).toBe(true);
  });
});
