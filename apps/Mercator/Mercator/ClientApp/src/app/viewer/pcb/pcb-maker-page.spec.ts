import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PcbRules } from '@mintplayer/mercator-cad';
import { makerOf, sizesOf, type BoardMaker, type MakerChoice, type Modification, type PcbMakerCopy, type PcbMakerFacts, type PcbSizes } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PcbBoardRow, PcbBoardState, PcbImplementationRow } from '../annotate/annotation.protocol';
import { makerChoices, MYSELF } from './pcb-maker-choices';
import { PcbMakerCardComponent } from './pcb-maker-card.component';
import { PcbMakerPage } from './pcb-maker-page';
import { abilitiesOf, makerFacts, type MakerAbilities, type MakerRow, type PcbMakersService } from './pcb-makers.service';

// Who makes the boards (docs/mercator_pcb_capabilities_PRD.md C-D1 to C-D5, C-D25 to C-D28): a board's own maker, else its implementation's, else the
// account's, else nobody.

const sizes = (clearance: number, trackWidth: number, viaDiameter: number, viaDrill: number): PcbSizes => ({ clearance, trackWidth, viaDiameter, viaDrill });
const NONE = makerOf(new PcbRules());
const facts = (id: string, over: Partial<PcbMakerFacts> = {}): PcbMakerFacts => ({ ...NONE, id, name: id.toUpperCase(), checked: '2026-12-01', start: sizes(0.4, 0.6, 3, 1), ...over });
const copyOf = ({ start: _, ...copy }: PcbMakerFacts): PcbMakerCopy => copy;
const row = (id: number, over: Partial<PcbBoardRow> = {}): PcbBoardRow => ({
  id, owner: 'M', name: '', layout: '', color: '', layers: ['Top', 'Bottom'], copperBottom: false, count: 1, maker: NONE, sizes: sizesOf(new PcbRules()), frozen: false, pending: 0, parts: 0, waiting: 0,
  makerFrom: 'above', pinned: '', unplated: 0, ...over,
});
const own = (id: number, maker: PcbMakerFacts): PcbBoardRow => row(id, { maker: copyOf(maker), makerFrom: 'board' });

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

interface MakerOp {
  readonly op: string;
  readonly repair?: string;
  readonly choice?: MakerChoice;
  readonly boards: readonly BoardMaker[];
}

let known: Map<string, PcbMakerFacts>;
let account: ReturnType<typeof signal<string | null | undefined>>;
let last: Map<string, PcbSizes>;
let state: ReturnType<typeof signal<PcbBoardState | null>>;
let board: ReturnType<typeof signal<number | null>>;
let editing: ReturnType<typeof signal<boolean>>;
let said: string[];
let ops: MakerOp[];
let checks: number;
let saves: boolean;
let page: PcbMakerPage;

/** Boards of one implementation, 50. */
const boards = (...rows: PcbBoardRow[]): void => {
  const implementation: PcbImplementationRow = { id: 50, name: '', boards: rows.map(({ id }) => id), sheets: [], panel: null, maker: '', makerName: '' };
  state.set({ board: rows[0].id, boards: rows, implementations: [implementation] } as unknown as PcbBoardState);
};
const makersNow = (): string[] => state()!.boards.map(({ maker }) => maker.id);
/** What each step gave to which boards. */
const given = (): [number, string][][] => ops.map((op) => op.boards.map(({ board: id, maker }) => [id, maker.id]));
/** What the viewer's effect does, and what it starts. */
const follow = async (): Promise<void> => {
  page.follow();
  await settle();
  page.follow();
  await settle();
};

beforeEach(() => {
  known = new Map([['hand', facts('hand')], ['fab', facts('fab', { platesHoles: true, start: sizes(0.2, 0.25, 0.6, 0.3) })]]);
  account = signal<string | null | undefined>(null);
  last = new Map();
  state = signal<PcbBoardState | null>(null);
  board = signal<number | null>(1);
  editing = signal(true);
  said = [];
  ops = [];
  checks = 0;
  saves = true;
  const list = signal<readonly MakerRow[] | null>(null);
  const load = async (): Promise<void> => list.set([...known.values()].map(({ id, name }) => ({ id, name })));
  const makers = {
    list,
    signedIn: computed(() => account() !== undefined),
    account,
    myself: computed(() => (account() === undefined ? null : 'me')),
    fresh: computed(() => list() !== null),
    load,
    facts: async (id: string) => known.get(id) ?? null,
    lastSizes: (maker: string) => last.get(maker) ?? null,
    setAccount: async (id: string) => {
      if (!saves) throw new Error('503');
      account.set(id);
    },
    setMyself: async ({ vias, platesHoles, viasUnderParts }: MakerAbilities) => {
      if (!saves) throw new Error('503');
      known.set('me', facts('me', { platesHoles, viasUnderParts, maxCopper: vias === 'none' ? 1 : 2, viaDrills: vias === 'rivets' ? [0.6, 1] : [] }));
      await load();
      return 'me';
    },
    remember: async (maker: string, drawn: PcbSizes) => void last.set(maker, drawn),
  } as unknown as PcbMakersService;
  page = new PcbMakerPage({
    makers,
    state,
    board,
    drawing: signal('drawing'),
    editing,
    nameOf: (id) => `Board ${id}`,
    say: (key, ...values) => said.push([key, ...values].join(':')),
    modify: (_, __, change: Modification) => {
      const { op } = change as unknown as { op: MakerOp };
      ops.push(op);
      if (op.op !== 'maker') return;
      // What the worker makes of it.
      const now = state()!;
      const { choice } = op;
      state.set({
        ...now,
        implementations: now.implementations.map((one) => (choice?.level === 'implementation' && choice.implementation === one.id ? { ...one, maker: choice.maker?.id ?? '', makerName: choice.maker?.name ?? '' } : one)),
        boards: now.boards.map((one) => {
          const chosen = choice?.level === 'board' && choice.board === one.id ? { ...one, makerFrom: choice.own ? ('board' as const) : ('above' as const), pinned: '' } : one;
          const change = op.boards.find((each) => each.board === one.id);
          return change === undefined ? chosen : { ...chosen, maker: change.maker, sizes: change.sizes ?? chosen.sizes };
        }),
      });
    },
    check: () => checks++,
  });
  boards(row(1));
});

describe('the maker of the boards', () => {
  it("is nobody's while the user said nothing, and nothing changes by itself", async () => {
    await follow();
    expect([ops, said, page.source(), page.list().map(({ id }) => id)]).toEqual([[], [], 'none', ['hand', 'fab']]);
  });

  it('that is chosen makes every board of the implementation, as one step with its check; the account stays', async () => {
    boards(row(1), row(2), own(3, known.get('fab')!));
    await page.choose('hand');
    const taken = { maker: copyOf(known.get('hand')!), sizes: sizes(0.4, 0.6, 3, 1) };
    expect(ops).toEqual([{ op: 'maker', choice: { level: 'implementation', implementation: 50, maker: { id: 'hand', name: 'HAND' } }, boards: [{ board: 1, ...taken }, { board: 2, ...taken }] }]);
    expect([makersNow(), page.source(), account(), said, checks]).toEqual([['hand', 'hand', 'fab'], 'implementation', null, ['pcbMakerTaken:HAND'], 1]);
  });

  it('is another for one board, until that follows again', async () => {
    boards(row(1), row(2));
    await page.choose('hand');
    await page.chooseBoard('fab');
    expect([makersNow(), page.source(), page.above()]).toEqual([['fab', 'hand'], 'board', 'HAND']);
    await page.chooseBoard('');
    expect([makersNow(), page.source()]).toEqual([['hand', 'hand'], 'implementation']);
  });

  it("is the account's where nobody chose, as one step, and only where the drawing can be changed", async () => {
    boards(row(1), row(2), own(3, known.get('fab')!));
    account.set('hand');
    editing.set(false);
    await follow();
    expect(ops).toEqual([]);
    editing.set(true);
    await follow();
    // Without the check, whose window would stand over a design that was only opened.
    expect([given(), said, checks, page.source()]).toEqual([[[[1, 'hand'], [2, 'hand']]], ['pcbMakerFollowed:HAND'], 0, 'account']);
    // Taken back with undo: it is not pressed on the user again.
    boards(row(1), row(2));
    await follow();
    expect(ops).toHaveLength(1);
  });

  it("changes with the account's, and with what that maker can do", async () => {
    account.set('hand');
    await follow();
    account.set('fab');
    await follow();
    known.set('fab', { ...known.get('fab')!, viaDrills: [0.3] });
    page.left();
    page.back();
    await settle();
    await follow();
    expect(given()).toEqual([[[1, 'hand']], [[1, 'fab']], [[1, 'fab']]]);
    expect(page.row()!.maker.viaDrills).toEqual([0.3]);
  });

  it('stays on a board whose files are made, which says so, until it follows again', async () => {
    account.set('hand');
    boards(row(1, { maker: copyOf(known.get('fab')!), pinned: '2026-12-20' }), row(2));
    await follow();
    expect([given(), page.source()]).toEqual([[[[2, 'hand']]], 'pinned']);
    said = [];
    await page.choose('hand');
    expect([makersNow(), said]).toEqual([['fab', 'hand'], ['pcbMakerTaken:HAND', 'pcbMakerPinnedStay:Board 1']]);
    await page.followAgain();
    expect([makersNow(), page.source()]).toEqual([['hand', 'hand'], 'implementation']);
  });

  it("is left alone for a visitor's own choice, and before the account is read", async () => {
    account.set(undefined);
    boards(row(1, { maker: copyOf(known.get('fab')!) }));
    await follow();
    expect(ops).toEqual([]);
    await page.choose('hand');
    expect([makersNow(), account(), page.myself()]).toEqual([['hand'], undefined, null]);
  });

  it('starts with the sizes that were drawn with last for them, and keeps those of a change', async () => {
    last.set('hand', sizes(0.5, 0.8, 2.4, 1));
    await page.choose('hand');
    expect(ops[0].boards[0].sizes).toEqual(sizes(0.5, 0.8, 2.4, 1));
    page.remember({ op: 'sizes', sizes: { trackWidth: 1 } });
    expect(last.get('hand')).toEqual(sizes(0.5, 1, 2.4, 1));
    page.remember({ op: 'rules', rules: { sizes: sizes(0.6, 1, 2.4, 1), classes: [], netClass: {} } });
    expect([last.get('hand'), last.has('fab')]).toEqual([sizes(0.6, 1, 2.4, 1), false]);
  });

  it('that is gone changes nothing, and the board keeps its numbers', async () => {
    boards(own(1, facts('gone')));
    await follow();
    expect([ops, page.differs(), page.row()!.maker.name]).toEqual([[], false, 'GONE']);
    await page.chooseBoard('gone');
    expect([ops, said]).toEqual([[], ['pcbMakerGone']]);
  });

  it('cannot be changed by who may not edit', async () => {
    editing.set(false);
    await page.choose('hand');
    expect([ops, said, page.asks()]).toEqual([[], ['pcbLibraryNotEditing'], false]);
  });
});

describe('the question who makes the boards', () => {
  it('is asked once, and its answer is for all the boards of the account', async () => {
    await follow();
    expect(page.asks()).toBe(true);
    await page.answer('hand');
    await follow();
    expect([page.asks(), account(), makersNow(), said, checks]).toEqual([false, 'hand', ['hand'], ['pcbMakerTaken:HAND'], 1]);
  });

  it('is not asked again after "I don\'t know yet", and comes back when the user wants to choose', async () => {
    await page.unknown();
    await follow();
    expect([page.asks(), account(), ops]).toEqual([false, '', []]);
    page.ask();
    expect(page.asks()).toBe(true);
    page.later();
    expect(page.asks()).toBe(false);
  });

  it('is not asked of a visitor, nor without a design; put away, it waits for the next visit', () => {
    account.set(undefined);
    expect(page.asks()).toBe(false);
    account.set(null);
    page.later();
    expect([page.asks(), account()]).toEqual([false, null]);
  });

  it('has its answer in the design when the account could not keep it, which is said', async () => {
    saves = false;
    await page.answer('hand');
    expect([makersNow(), said]).toEqual([['hand'], ['pcbMakerNotSaved', 'pcbMakerTaken:HAND']]);
  });

  it('is answered with "Myself" by what the user can do', async () => {
    const id = await page.sayMyself({ vias: 'wires', platesHoles: false, viasUnderParts: false });
    await page.answer(id!);
    await follow();
    expect([account(), makersNow(), page.row()!.maker.viasUnderParts]).toEqual(['me', ['me'], false]);
    // Another answer later is another maker for every board that follows them.
    await page.sayMyself({ vias: 'rivets', platesHoles: false, viasUnderParts: true });
    await follow();
    expect([page.row()!.maker.viasUnderParts, page.row()!.maker.viaDrills]).toEqual([true, [0.6, 1]]);
  });
});

describe('the makers to choose from', () => {
  it('have the user first, whether they said what they can do or not, and one that is gone while a board has it', () => {
    const list = [{ id: 'fab', name: 'Fab' }, { id: 'me', name: 'Myself' }];
    expect(makerChoices(list, 'me').map(({ id }) => id)).toEqual(['me', 'fab']);
    expect(makerChoices([list[0]], 'me').map(({ id }) => id)).toEqual([MYSELF, 'fab']);
    expect(makerChoices([list[0]], null, { id: 'gone', name: 'Gone' }).map(({ id }) => id)).toEqual(['gone', 'fab']);
  });

  it('that the user is say again what they answered', () => {
    const answers: MakerAbilities[] = [
      { vias: 'rivets', platesHoles: false, viasUnderParts: true },
      { vias: 'wires', platesHoles: true, viasUnderParts: false },
      { vias: 'none', platesHoles: false, viasUnderParts: true },
    ];
    expect(abilitiesOf({ ...NONE, viaDrills: [0.6], platesHoles: false })).toEqual(answers[0]);
    expect(abilitiesOf({ ...NONE, viaDrills: [], maxCopper: 2, platesHoles: true, viasUnderParts: false })).toEqual(answers[1]);
    expect(abilitiesOf({ ...NONE, viaDrills: [], maxCopper: 1, platesHoles: false })).toEqual(answers[2]);
  });
});

describe('the card', () => {
  let fixture: ComponentFixture<PcbMakerCardComponent>;
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-pcb-${mark}]`);
  const shown = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      page.follow();
      fixture.detectChanges();
      await fixture.whenStable();
      await settle();
    }
    fixture.detectChanges();
  };
  const select = (mark: string): HTMLSelectElement => find(mark)!.querySelector('select')!;
  const pick = async (mark: string, text: string): Promise<void> => {
    const box = select(mark);
    box.value = [...box.options].find((option) => option.textContent!.trim() === text)!.value;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await shown();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
    account.set('');
    await follow();
    fixture = TestBed.createComponent(PcbMakerCardComponent);
    fixture.componentRef.setInput('page', page);
    await shown();
  });

  it('has one choice for a design with one board, and says what the maker can do', async () => {
    expect([find('maker-none')!.textContent, find('maker-board')]).toEqual(['app.pcbMakerNone', null]);
    expect([...select('maker-choice').options].map((option) => option.textContent!.trim())).toEqual(['app.pcbMakerChoose', 'app.pcbMakerMyself', 'HAND', 'FAB']);
    await pick('maker-choice', 'HAND');
    expect([makersNow(), find('maker-plates')!.textContent, find('maker-source')!.textContent]).toEqual([['hand'], 'app.pcbMakerPlatesNot', 'app.pcbMakerFromImplementation']);
  });

  it('has another choice for this board where there are more', async () => {
    boards(row(1), row(2));
    await shown();
    await pick('maker-board', 'FAB');
    expect([makersNow(), find('maker-source')]).toEqual([['fab', ''], null]);
  });

  it('asks what the user can do when they make their boards themselves, and takes that', async () => {
    await pick('maker-choice', 'app.pcbMakerMyself');
    expect([ops.length, find('maker-choice') !== null]).toEqual([0, true]);
    find<HTMLButtonElement>('myself-save')!.click();
    await shown();
    expect([makersNow(), page.row()!.maker.viaDrills, find('myself') !== null, find('maker-plates')]).toEqual([['me'], [0.6, 1], true, null]);
  });

  it('offers to plate the holes that are not, and this maker for all the boards', async () => {
    boards(row(1, { maker: copyOf(known.get('fab')!), makerFrom: 'board', unplated: 4 }));
    await shown();
    find<HTMLButtonElement>('maker-plate-all')!.click();
    expect(ops.at(-1)).toMatchObject({ op: 'repair', repair: 'plateAll' });
    find<HTMLButtonElement>('maker-for-new')!.click();
    await shown();
    expect([account(), find('maker-for-new')]).toEqual(['fab', null]);
  });

  it('has the shared makers for a visitor, and no links to a list of theirs', async () => {
    account.set(undefined);
    await shown();
    expect([...select('maker-choice').options].map((option) => option.textContent!.trim())).toEqual(['app.pcbMakerChoose', 'HAND', 'FAB']);
    expect(find('maker-manage')).toBeNull();
  });
});

describe("a maker's document", () => {
  it('is read by the names of its attributes', () => {
    const attributes = Object.entries({
      Name: 'Hand-made, rivets', CheckedOn: '2026-12-01T00:00:00', MinClearance: 0.3, MinViaAnnularRing: 0.5, CopperToHole: 0.4, PlatesHoles: false, ViasUnderParts: false, ViaDrills: '0.6 1', MaxBoardThickness: 3.2, MaxCopperLayers: 2,
      FileNames: 'Generic', BottomParts: 'SeenFromBelow', StartClearance: 0.4, StartTrackWidth: 0.6, StartViaDiameter: 3, StartViaDrill: 1,
    }).map(([name, value]) => ({ name, value }));
    const read = makerFacts({ id: 'pcbmakers/1', attributes } as unknown as Parameters<typeof makerFacts>[0]);
    expect(read).toMatchObject({ id: 'pcbmakers/1', name: 'Hand-made, rivets', checked: '2026-12-01', platesHoles: false, viasUnderParts: false, viaDrills: [0.6, 1], maxThickness: 3.2, maxCopper: 2, fileNames: 'generic', bottomParts: 'below', start: sizes(0.4, 0.6, 3, 1) });
    expect([read.minimums.minClearance, read.minimums.minViaAnnularRing, read.minimums.copperToHole]).toEqual([0.3, 0.5, 0.4]);
  });
});
