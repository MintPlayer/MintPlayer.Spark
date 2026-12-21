import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PcbRules } from '@mintplayer/mercator-cad';
import { makerOf, sizesOf, type Modification, type PcbMakerCopy, type PcbMakerFacts, type PcbSizes } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PcbBoardRow, PcbBoardState } from '../annotate/annotation.protocol';
import { PcbMakerCardComponent } from './pcb-maker-card.component';
import { PcbMakerPage } from './pcb-maker-page';
import { makerFacts, type MakerRow, type PcbMakersService } from './pcb-makers.service';

// Who makes the board in view (docs/mercator_pcb_quality_PRD.md Q-D21d to Q-D21g): the board's own maker, else the account's, else none.

const sizes = (clearance: number, trackWidth: number, viaDiameter: number, viaDrill: number): PcbSizes => ({ clearance, trackWidth, viaDiameter, viaDrill });
const NONE = makerOf(new PcbRules());
const facts = (id: string, over: Partial<PcbMakerFacts> = {}): PcbMakerFacts => ({ ...NONE, id, name: id.toUpperCase(), checked: '2026-12-01', start: sizes(0.4, 0.6, 3, 1), ...over });
const row = (id: number, maker: PcbMakerCopy = NONE): PcbBoardRow => ({
  id, owner: 'M', name: '', layout: '', color: '', layers: ['Top', 'Bottom'], copperBottom: false, count: 1, maker, sizes: sizesOf(new PcbRules()), frozen: false, pending: 0, parts: 0, waiting: 0,
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

let known: Map<string, PcbMakerFacts>;
let account: ReturnType<typeof signal<string | null | undefined>>;
let last: Map<string, PcbSizes>;
let state: ReturnType<typeof signal<PcbBoardState | null>>;
let board: ReturnType<typeof signal<number | null>>;
let editing: ReturnType<typeof signal<boolean>>;
let said: string[];
let ops: [board: number | undefined, op: { op: string; maker: PcbMakerFacts; sizes: PcbSizes }][];
let checks: number;
let saves: boolean;
let page: PcbMakerPage;

const boards = (...rows: PcbBoardRow[]): void => state.set({ board: rows[0].id, boards: rows } as unknown as PcbBoardState);
/** What the viewer's effect does, and what it starts. */
const follow = async (): Promise<void> => {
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
  const makers = {
    list,
    signedIn: signal(true),
    account,
    load: async () => list.set([...known.values()].map(({ id, name }) => ({ id, name }))),
    facts: async (id: string) => known.get(id) ?? null,
    lastSizes: (maker: string) => last.get(maker) ?? null,
    setAccount: async (id: string) => {
      if (!saves) throw new Error('503');
      account.set(id);
      // As the component does when the account's maker changes.
      page.follow();
    },
    remember: async (maker: string, drawn: PcbSizes) => void last.set(maker, drawn),
  } as unknown as PcbMakersService;
  page = new PcbMakerPage({
    makers,
    state,
    board,
    drawing: signal('drawing'),
    editing,
    say: (key, ...values) => said.push([key, ...values].join(':')),
    modify: (_, __, change: Modification) => {
      const { board: on, op } = change as unknown as { board?: number; op: (typeof ops)[number][1] };
      ops.push([on, op]);
      // What the worker makes of it.
      const now = state()!;
      state.set({ ...now, boards: now.boards.map((one) => (one.id === on ? { ...one, maker: op.maker, sizes: op.sizes } : one)) });
    },
    check: () => checks++,
  });
  boards(row(1));
});

describe('the maker of the board in view', () => {
  it("is nobody's while the user said nothing, and nothing changes by itself", async () => {
    await follow();
    expect([ops, said, page.list().map(({ id }) => id)]).toEqual([[], [], ['hand', 'fab']]);
  });

  it('that is chosen first is the one of the next boards too; the check runs at once', async () => {
    await page.choose('hand');
    expect(ops).toEqual([[1, { op: 'maker', maker: known.get('hand'), sizes: sizes(0.4, 0.6, 3, 1) }]]);
    expect([account(), said, checks]).toEqual(['hand', ['pcbMakerTaken:HAND'], 1]);
    // Another one for this board leaves the account's as it is, until the user says so.
    await page.choose('fab');
    expect([account(), checks]).toEqual(['hand', 2]);
    await page.useForNew('fab');
    expect(account()).toBe('fab');
  });

  it("is the account's on a board that has none, once, and only where the drawing can be changed", async () => {
    account.set('hand');
    editing.set(false);
    await follow();
    expect(ops).toEqual([]);
    editing.set(true);
    await follow();
    // Without the check, whose window would stand over a design that was only opened.
    expect([ops.map(([on, op]) => [on, op.maker.id]), said, checks]).toEqual([[[1, 'hand']], ['pcbMakerFromAccount:HAND'], 0]);
    // Taken back with undo: it is not pressed on the user again.
    boards(row(1));
    await follow();
    expect(ops).toHaveLength(1);
    // Another board gets it as well.
    boards(row(1, known.get('hand')), row(2));
    board.set(2);
    await follow();
    expect(ops.map(([on]) => on)).toEqual([1, 2]);
  });

  it("stays when the account's changes later", async () => {
    account.set('hand');
    boards(row(1, known.get('fab')));
    await follow();
    expect(ops).toEqual([]);
  });

  it('is not asked again after "I don\'t know yet"', async () => {
    await page.unknown();
    expect(account()).toBe('');
    await follow();
    expect(ops).toEqual([]);
  });

  it('starts with the sizes that were drawn with last for them, and keeps those of a change', async () => {
    last.set('hand', sizes(0.5, 0.8, 2.4, 1));
    await page.choose('hand');
    expect(ops[0][1].sizes).toEqual(sizes(0.5, 0.8, 2.4, 1));
    page.remember({ op: 'sizes', sizes: { trackWidth: 1 } });
    expect(last.get('hand')).toEqual(sizes(0.5, 1, 2.4, 1));
    expect(last.has('fab')).toBe(false);
  });

  it('has newer numbers, which the board takes over when the user wants that', async () => {
    const before = known.get('hand')!;
    boards(row(1, before));
    await follow();
    expect(page.differs()).toBe(false);
    known.set('hand', { ...before, viaDrills: [0.6, 1] });
    page.left();
    page.back();
    await settle();
    expect([page.differs(), ops]).toEqual([true, []]);
    await page.takeOver();
    expect([page.differs(), ops[0][1].maker.viaDrills]).toEqual([false, [0.6, 1]]);
  });

  it('that is gone changes nothing, and the board keeps its numbers', async () => {
    boards(row(1, facts('gone')));
    await follow();
    expect([page.differs(), page.row()!.maker.name]).toEqual([false, 'GONE']);
    await page.takeOver();
    expect([ops, said]).toEqual([[], ['pcbMakerGone']]);
  });

  it('is taken although the account could not be saved, which is said', async () => {
    saves = false;
    await page.choose('hand');
    expect([ops.length, said]).toEqual([1, ['pcbMakerNotSaved', 'pcbMakerTaken:HAND']]);
  });

  it('cannot be changed by who may not edit', async () => {
    editing.set(false);
    await page.choose('hand');
    expect([ops, said]).toEqual([[], ['pcbLibraryNotEditing']]);
  });
});

describe('the card', () => {
  let fixture: ComponentFixture<PcbMakerCardComponent>;
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-pcb-maker-${mark}]`);
  const shown = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await settle();
    }
    fixture.detectChanges();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
    await follow();
    fixture = TestBed.createComponent(PcbMakerCardComponent);
    fixture.componentRef.setInput('page', page);
    await shown();
  });

  it('asks until there is an answer, and then says what the maker can do', async () => {
    expect(find('asks')).not.toBeNull();
    const select = find('choice')!.querySelector('select')!;
    expect([...select.options].map((option) => option.textContent!.trim())).toEqual(['app.pcbMakerChoose', 'HAND', 'FAB']);
    select.value = [...select.options].find((option) => option.textContent!.trim() === 'HAND')!.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await shown();
    expect([find('asks'), find('unknown'), find('plates')!.textContent]).toEqual([null, null, 'app.pcbMakerPlatesNot']);
  });

  it('says that nobody is chosen after "I don\'t know yet"', async () => {
    find<HTMLButtonElement>('unknown')!.click();
    await shown();
    expect([find('asks'), find('none')!.textContent]).toEqual([null, 'app.pcbMakerNone']);
  });

  it('offers newer numbers, and this maker for the next boards', async () => {
    account.set('fab');
    boards(row(1, { ...known.get('hand')!, viaDrills: [0.6] }));
    await follow();
    await shown();
    find<HTMLButtonElement>('take')!.click();
    await shown();
    expect([ops.length, find('differs')]).toEqual([1, null]);
    find<HTMLButtonElement>('for-new')!.click();
    await shown();
    expect([account(), find('for-new')]).toEqual(['hand', null]);
  });
});

describe("a maker's document", () => {
  it('is read by the names of its attributes', () => {
    const attributes = Object.entries({
      Name: 'Hand-made, rivets', CheckedOn: '2026-12-01T00:00:00', MinClearance: 0.3, MinViaAnnularRing: 0.5, CopperToHole: 0.4, PlatesHoles: false, ViaDrills: '0.6 1', MaxBoardThickness: 3.2, MaxCopperLayers: 2,
      FileNames: 'Generic', BottomParts: 'SeenFromBelow', StartClearance: 0.4, StartTrackWidth: 0.6, StartViaDiameter: 3, StartViaDrill: 1,
    }).map(([name, value]) => ({ name, value }));
    const read = makerFacts({ id: 'pcbmakers/1', attributes } as unknown as Parameters<typeof makerFacts>[0]);
    expect(read).toMatchObject({ id: 'pcbmakers/1', name: 'Hand-made, rivets', checked: '2026-12-01', platesHoles: false, viaDrills: [0.6, 1], maxThickness: 3.2, maxCopper: 2, fileNames: 'generic', bottomParts: 'below', start: sizes(0.4, 0.6, 3, 1) });
    expect([read.minimums.minClearance, read.minimums.minViaAnnularRing, read.minimums.copperToHole]).toEqual([0.3, 0.5, 0.4]);
  });
});
