import { signal, type Type } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PcbPartsLibraryService } from '../../pcb/pcb-parts-library.service';
import type { PcbBlockFacts, PcbFabFacts, PcbSplitFacts } from '../annotate/annotation.protocol';
import { LibraryFootprints } from './library-footprints';
import { PcbBoardFormDialogComponent } from './pcb-board-form-dialog.component';
import type { BoardRow, SplitQuestion } from './pcb-boards-page';
import { PcbFabDialogComponent } from './pcb-fab-dialog.component';
import { PcbFootprintDialogComponent } from './pcb-footprint-dialog.component';
import { PcbSendDialogComponent } from './pcb-send-dialog.component';
import { PcbSplitDialogComponent } from './pcb-split-dialog.component';
import { PcbTakeLayoutDialogComponent } from './pcb-take-layout-dialog.component';

// The forms of a design with several boards (docs/mercator_multi_board_PRD.md D2, D8, D42, D43, D44).

const board = (id: number, name: string, over: Partial<BoardRow> = {}): BoardRow => ({
  id, name, owner: `${id}`, implementation: 1, color: '#1f77b4', copper: 2, copperBottom: false, count: 1, parts: 4, waiting: 0, frozen: false, pending: 0, active: false, ...over,
});
const BOARDS = [board(2, 'Main', { active: true, copper: 4 }), board(5, 'Display')];
const named = (...parts: number[]) => parts.map((part) => ({ part, designator: `R${part}` }));

let fixture: ComponentFixture<unknown>;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
  }
  fixture.detectChanges();
};
// A modal renders at the end of the body.
const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-pcb-${mark}]`);
const press = async (mark: string): Promise<void> => {
  find<HTMLButtonElement>(mark)!.click();
  await settle();
};
const type = async (mark: string, value: string): Promise<void> => {
  const field = find<HTMLInputElement>(mark)!;
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};
const optionsOf = (mark: string): string[] => [...find(mark)!.querySelectorAll('option')].map((option) => option.textContent!.trim());
const choose = async (mark: string, text: string): Promise<void> => {
  const select = find(mark)!.querySelector('select')!;
  select.value = [...select.options].find((option) => option.textContent?.trim() === text)!.value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
const selected = (mark: string): string => find(mark)!.querySelector('select')!.selectedOptions[0].textContent!.trim();

/** The dialog with these inputs, and what it answers. */
async function opened<T>(dialog: Type<T>, inputs: Record<string, unknown>): Promise<unknown[]> {
  fixture = TestBed.createComponent(dialog as Type<unknown>);
  for (const [name, value] of Object.entries({ open: true, ...inputs })) fixture.componentRef.setInput(name, value);
  const answers: unknown[] = [];
  (fixture.componentInstance as { submitted: { subscribe(next: (value: unknown) => void): void } }).submitted.subscribe((value) => answers.push(value));
  await settle();
  return answers;
}

beforeEach(() => {
  // jsdom has neither of them.
  HTMLDialogElement.prototype.showModal ??= vi.fn();
  HTMLDialogElement.prototype.close ??= vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } },
      { provide: SparkService, useValue: {} },
      { provide: PcbPartsLibraryService, useValue: {} },
    ],
  });
});
afterEach(() => {
  fixture.destroy();
  vi.restoreAllMocks();
});

describe("FAB's form", () => {
  const facts: PcbFabFacts = { fab: 'pcbway', rotationOffsets: [], turns: {}, footprints: ['SOT23'], parts: 2, below: 1, bottomParts: 'above', unplated: 0, outlined: true, layers: [] };

  // docs/mercator_pcb_quality_PRD.md Q-D25.
  it('turns the parts on the bottom as the chosen fab takes them, and says it when nobody checked that', async () => {
    const answers = await opened(PcbFabDialogComponent, { facts });
    expect([selected('fab-bottom'), find('fab-bottom-unchecked')]).toEqual(['app.pcbFabBottomAbove', null]);
    await choose('fab-house', 'JLCPCB');
    expect([selected('fab-bottom'), find('fab-bottom-unchecked')]).toEqual(['app.pcbFabBottomBelow', null]);
    await press('fab-make');
    await choose('fab-house', 'Eurocircuits');
    expect([selected('fab-bottom'), find('fab-bottom-unchecked')]).toEqual(['app.pcbFabBottomAbove', expect.anything()]);
    // Back at the board's own, what its maker said counts again.
    await choose('fab-house', 'PCBWay');
    await press('fab-make');
    expect(answers).toEqual([expect.objectContaining({ fab: 'jlcpcb', bottomParts: 'below' }), expect.objectContaining({ fab: 'pcbway', bottomParts: 'above' })]);
  });

  // docs/mercator_pcb_quality_PRD.md §4.7 Q-D34.
  it('shows the turns of the chosen fab\'s own parts, and sends those that somebody gave for that fab', async () => {
    const turns = { SOT23: { jlcpcb: 180, eurocircuits: 270 } };
    const rotationOffsets = [
      { fab: 'jlcpcb', footprint: 'HDR4', degrees: 0 },
      { fab: 'eurocircuits', footprint: 'SOT23', degrees: 90 },
    ];
    const answers = await opened(PcbFabDialogComponent, { facts: { ...facts, fab: 'jlcpcb', footprints: ['HDR4', 'SOT23'], turns, rotationOffsets } });
    const fields = () => [...document.querySelectorAll<HTMLInputElement>('[data-pcb-fab-offset] input')].map(({ placeholder, value }) => [placeholder, value]);
    expect(fields()).toEqual([['0', '0'], ['180', '']]);
    expect(find('fab-turns-known')).not.toBeNull();
    await press('fab-make');
    await choose('fab-house', 'Eurocircuits');
    expect(fields()).toEqual([['0', ''], ['270', '90']]);
    await press('fab-make');
    await choose('fab-house', 'PCBWay');
    expect(fields()).toEqual([['0', ''], ['0', '']]);
    expect(find('fab-turns-known')).toBeNull();
    await press('fab-make');
    expect(answers.map((answer) => (answer as { rotationOffsets: unknown }).rotationOffsets)).toEqual([{ HDR4: 0 }, { SOT23: 90 }, {}]);
  });

  // §4.7 Q-D37.
  it('offers the board as a KiCad project when AISLER is to place parts', async () => {
    await opened(PcbFabDialogComponent, { facts });
    let asked = 0;
    (fixture.componentInstance as PcbFabDialogComponent).kicad.subscribe(() => asked++);
    expect(find('fab-needs-kicad')).toBeNull();
    await choose('fab-house', 'AISLER');
    await press('fab-kicad');
    expect(asked).toBe(1);
    for (const list of ['fab-bom', 'fab-cpl']) {
      expect(find('fab-needs-kicad')).not.toBeNull();
      find(list)!.querySelector('input')!.click();
      await settle();
    }
    expect(find('fab-needs-kicad')).toBeNull();
  });

  // docs/mercator_multi_board_PRD.md D34.
  it('has the panel to choose, and makes no files while a board on it would be spoilt', async () => {
    await opened(PcbFabDialogComponent, { facts, boards: [{ id: 2, name: 'Main' }], board: 2 });
    expect(find('fab-board')).toBeNull();
    fixture.componentRef.setInput('panelled', true);
    await settle();
    expect(optionsOf('fab-board')).toEqual(['Main', 'app.pcbFabPanel']);
    const chosen: unknown[] = [];
    (fixture.componentInstance as PcbFabDialogComponent).boardChange.subscribe((target) => chosen.push(target));
    await choose('fab-board', 'app.pcbFabPanel');
    expect(chosen).toEqual(['panel']);
    const note = (stops: boolean) => ({ text: 'app.pcbPanelOverlap', about: 'Main', stops });
    for (const stops of [false, true]) {
      fixture.componentRef.setInput('notes', [note(stops)]);
      await settle();
      expect([find('fab-note')!.textContent!.trim(), find<HTMLButtonElement>('fab-make')!.disabled]).toEqual(['app.pcbPanelOverlap Main', stops]);
    }
  });
});

describe('"Suggest a split"', () => {
  const facts: PcbSplitFacts = {
    boards: [
      { parts: named(1, 2), width: 40, height: 30, full: 0.5 },
      { parts: named(3, 4), width: 25, height: 20, full: 1.2 },
    ],
    units: [[3, 4]],
    links: [{ kind: 'stacked', family: 'p254', rows: 1, pins: 4, used: 3, boards: [0, 1], signals: ['SDA', 'SCL'], supplies: ['GND'] }],
    waiting: [],
    kept: ['CLK'],
    together: ['XIN'],
    sheets: [{ name: 'Power', parts: [1] }, { name: 'Sensors', parts: [2, 3] }],
  };
  const implementations = [{ id: 1, name: 'app.pcbSplitProposal', active: true }];
  const texts = (selector: string): string[] => [...document.querySelectorAll(selector)].map((each) => each.textContent!.replace(/\s+/g, ' ').trim());

  /** The form with one board in view, what it asked and what it lights up. */
  async function splitting(inputs: Record<string, unknown> = {}) {
    const questions: SplitQuestion[] = [];
    const lit: (readonly number[])[] = [];
    const created = TestBed.createComponent(PcbSplitDialogComponent);
    fixture = created as ComponentFixture<unknown>;
    created.componentInstance.asked.subscribe((question) => questions.push(question));
    created.componentInstance.lit.subscribe((parts) => lit.push(parts));
    const answers: unknown[] = [];
    created.componentInstance.submitted.subscribe((answer) => answers.push(answer));
    for (const [name, value] of Object.entries({ open: true, facts, rows: [board(2, 'Main', { active: true })], implementations, ...inputs })) created.componentRef.setInput(name, value);
    await settle();
    return { questions, lit, answers };
  }
  const chip = async (designator: string): Promise<void> => {
    document.querySelector<HTMLButtonElement>(`[data-pcb-split-part="${designator}"]`)!.click();
    await settle();
  };

  it('asks for two boards of any size, and shows what is proposed for them', async () => {
    const { questions, answers } = await splitting();
    expect(questions).toEqual([{ boards: Array(2).fill({ width: 0, height: 0, closed: false }), balance: 'between', fixed: [], kept: null }]);
    expect(texts('[data-pcb-split-part]')).toEqual(['R1', 'R2', 'R3', 'R4']);
    // The second board is too small, and says so.
    expect([...document.querySelectorAll('[data-pcb-split-board]')].map((each) => each.querySelector('[data-pcb-split-over]') !== null)).toEqual([false, true]);
    expect(texts('[data-pcb-split-link] [data-pcb-split-net]')).toEqual(['SDA', 'SCL']);
    expect(find('split-supplies')!.textContent).toContain('GND');
    expect(find('split-together')!.textContent).toContain('XIN');
    expect(find('split-waiting')).toBeNull();
    // A name of its own beside the implementation that is there.
    expect(find<HTMLInputElement>('split-name')!.value).toBe('app.pcbSplitProposal 2');
    // The texts of this test have no numbers in them, so both boards have one name: that is refused.
    expect(find<HTMLButtonElement>('split-apply')!.disabled).toBe(true);
    await type('split-board-name', ' Base ');
    await press('split-apply');
    expect(answers).toEqual([
      {
        name: 'app.pcbSplitProposal 2',
        kept: ['CLK'],
        boards: [
          { name: 'Base', width: 40, height: 30, parts: [1, 2] },
          { name: 'app.pcbBoardNumber', width: 25, height: 20, parts: [3, 4] },
        ],
      },
    ]);
  });

  it('starts with the boards that are there when there are several, and wants a name for each', async () => {
    const { answers } = await splitting({ rows: BOARDS });
    expect([...document.querySelectorAll<HTMLInputElement>('[data-pcb-split-board-name]')].map(({ value }) => value)).toEqual(['Main', 'Display']);
    expect(find('split-names')).toBeNull();
    await type('split-board-name', 'display');
    expect([find<HTMLButtonElement>('split-apply')!.disabled, find('split-names') !== null]).toEqual([true, true]);
    await type('split-board-name', 'Base');
    expect(find('split-names')).toBeNull();
    await type('split-name', ' ');
    expect([find<HTMLButtonElement>('split-apply')!.disabled, find('split-names') !== null]).toEqual([true, true]);
    await type('split-name', 'Product');
    await press('split-apply');
    expect(answers).toEqual([expect.objectContaining({ boards: [expect.objectContaining({ name: 'Base', parts: [1, 2] }), expect.objectContaining({ name: 'Display', parts: [3, 4] })] })]);
  });

  it('puts a part on a board with what stays with it, and lights it up', async () => {
    const { questions, lit } = await splitting({ rows: BOARDS });
    await chip('R3');
    expect(lit.at(-1)).toEqual([3, 4]);
    expect(find('split-chosen')!.textContent).toContain('R3, R4');
    await choose('split-put', 'Main');
    expect(questions.at(-1)!.fixed).toEqual([{ part: 3, board: 0 }, { part: 4, board: 0 }]);
    // Taking the board away takes the choice away.
    await press('split-remove');
    expect(questions.at(-1)).toEqual({ boards: [{ width: 0, height: 0, closed: false }], balance: 'between', fixed: [], kept: null });
    await press('split-clear');
    expect([lit.at(-1), find('split-chosen')]).toEqual([[], null]);
  });

  it('takes a size, a board that takes no more, and what matters most', async () => {
    const { questions } = await splitting({ rows: BOARDS });
    const width = find<HTMLInputElement>('split-width')!;
    expect(width.placeholder).toBe('40');
    width.value = '60';
    width.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    find('split-closed')!.querySelector('input')!.click();
    await settle();
    await choose('split-balance', 'app.pcbSplitEven');
    expect(questions.at(-1)).toEqual({ boards: [{ width: 60, height: 0, closed: true }, { width: 0, height: 0, closed: false }], balance: 'even', fixed: [], kept: null });
    // A name is no part of the question.
    const asked = questions.length;
    await type('split-board-name', 'Base');
    expect(questions).toHaveLength(asked);
  });

  it('keeps a signal on one board, and lets one go', async () => {
    const { questions } = await splitting();
    document.querySelector<HTMLButtonElement>('[data-pcb-split-net="SDA"]')!.click();
    await settle();
    expect(questions.at(-1)!.kept).toEqual(['CLK', 'SDA']);
    document.querySelector<HTMLButtonElement>('[data-pcb-split-release="CLK"]')!.click();
    await settle();
    expect(questions.at(-1)!.kept).toEqual([]);
  });

  it('waits for the proposal before it can be accepted', async () => {
    await splitting({ rows: BOARDS, busy: true });
    expect([find<HTMLButtonElement>('split-apply')!.disabled, find('split-status')!.textContent]).toEqual([true, 'app.pcbSplitBusy']);
    fixture.componentRef.setInput('busy', false);
    await settle();
    expect([find<HTMLButtonElement>('split-apply')!.disabled, find('split-status')!.textContent]).toEqual([false, '']);
    // One more board: what is there says nothing about it.
    await press('split-add');
    expect([find<HTMLButtonElement>('split-apply')!.disabled, document.querySelectorAll('[data-pcb-split-part]').length]).toEqual([true, 0]);
  });
});

describe('"Send to board"', () => {
  const facts: PcbBlockFacts = { implementation: 1, selected: named(3), block: named(1, 2, 3, 4), divisions: [{ parts: named(3, 4), nets: ['B'] }], board: 2 };

  it('offers the whole block, the places to part it, and only what was selected; a block that is the whole board starts at the first division', async () => {
    const answers = await opened(PcbSendDialogComponent, { boards: BOARDS, facts });
    const ways = [...document.querySelectorAll('[data-pcb-send-way]')].map((way) => way.querySelector('[data-pcb-send-parts]')!.textContent);
    expect(ways).toEqual(['R1, R2, R3, R4', 'R3, R4', 'R3']);
    expect(find('send-nets')!.textContent).toContain('B');
    expect(optionsOf('send-target')).toEqual(['Display', 'app.pcbSendNewBoard', 'app.pcbSendNoBoardOption']);
    await press('send-apply');
    expect(answers).toEqual([{ parts: [3, 4], board: 5, cut: true }]);
  });

  it('starts at the whole block when the board keeps something, and lights up what would go', async () => {
    const lit: unknown[] = [];
    const answers = await opened(PcbSendDialogComponent, { boards: [board(2, 'Main', { active: true, parts: 9 }), BOARDS[1]], facts });
    (fixture.componentInstance as PcbSendDialogComponent).lit.subscribe((parts) => lit.push(parts));
    document.querySelector<HTMLInputElement>('[data-pcb-send-way="2"] input')!.click();
    await settle();
    expect(lit).toEqual([[3]]);
    document.querySelector<HTMLInputElement>('[data-pcb-send-way="0"] input')!.click();
    await settle();
    await press('send-apply');
    expect(answers).toEqual([{ parts: [1, 2, 3, 4], board: 5, cut: false }]);
  });

  it('makes a board first, with a name no other has and the settings of the one in view', async () => {
    const answers = await opened(PcbSendDialogComponent, { boards: BOARDS.slice(0, 1), facts });
    expect(selected('send-target')).toBe('app.pcbSendNewBoard');
    expect(find<HTMLButtonElement>('send-apply')!.disabled).toBe(true);
    await type('send-name', ' main ');
    expect(find<HTMLButtonElement>('send-apply')!.disabled).toBe(true);
    await type('send-name', ' Display ');
    await press('send-apply');
    expect(answers).toEqual([{ parts: [3, 4], board: { name: 'Display', copperLayers: 4, like: 2 }, cut: true }]);
  });

  it('waits for the worker', async () => {
    await opened(PcbSendDialogComponent, { boards: BOARDS });
    expect(find('send-reading')).not.toBeNull();
    expect(find<HTMLButtonElement>('send-apply')!.disabled).toBe(true);
  });
});

describe('the form of a board or an implementation', () => {
  const IMPLEMENTATIONS = [{ id: 1, name: 'Prototype', active: true }, { id: 7, name: 'Product', active: false }];
  const form = (about: unknown) => opened(PcbBoardFormDialogComponent, { boards: BOARDS, implementations: IMPLEMENTATIONS, about });

  it('makes a board like the one in view, or like none', async () => {
    const answers = await form({ form: 'newBoard' });
    expect([selected('board-form-copper'), selected('board-form-like')]).toEqual(['4 app.pcbBoardSetupLayers', 'Main']);
    await type('board-form-name', 'DISPLAY');
    expect(find<HTMLButtonElement>('board-form-apply')!.disabled).toBe(true);
    await type('board-form-name', 'Power');
    await press('board-form-apply');
    await choose('board-form-like', 'app.pcbBoardLikeNone');
    await press('board-form-apply');
    expect(answers).toEqual([[{ do: 'new', board: { name: 'Power', copperLayers: 4, like: 2 } }], [{ do: 'new', board: { name: 'Power', copperLayers: 4 } }]]);
  });

  it('asks on which side the copper of one layer is, the bottom at first', async () => {
    const answers = await form({ form: 'newBoard' });
    expect(find('copper-side')).toBeNull();
    const sides = [...find('board-form-copper')!.querySelectorAll('select')];
    expect(sides).toHaveLength(1);
    await choose('board-form-copper', '1 app.pcbBoardSetupLayer');
    expect(selected('copper-side')).toBe('app.pcbCopperBottom');
    await type('board-form-name', 'Power');
    await press('board-form-apply');
    await choose('copper-side', 'app.pcbCopperTop');
    await press('board-form-apply');
    const board = { name: 'Power', copperLayers: 1, like: 2 };
    expect(answers).toEqual([[{ do: 'new', board: { ...board, copperBottom: true } }], [{ do: 'new', board: { ...board, copperBottom: false } }]]);
  });

  it('answers only what changed of a board', async () => {
    const answers = await form({ form: 'board', board: 5 });
    expect(find<HTMLInputElement>('board-form-name')!.value).toBe('Display');
    await press('board-form-apply');
    await type('board-form-name', 'Front');
    await press('board-form-apply');
    expect(answers).toEqual([[], [{ do: 'rename', board: 5, name: 'Front' }]]);
  });

  it('says how many of a board are made, one at least', async () => {
    const answers = await form({ form: 'board', board: 5 });
    await type('board-form-count', '4');
    await press('board-form-apply');
    for (const wrong of ['0', '1.5', '']) {
      await type('board-form-count', wrong);
      expect([wrong, find<HTMLButtonElement>('board-form-apply')!.disabled]).toEqual([wrong, true]);
    }
    expect(answers).toEqual([[{ do: 'count', board: 5, count: 4 }]]);
  });

  it('copies an implementation, or starts one with an empty board', async () => {
    const answers = await form({ form: 'newImplementation' });
    expect(find('board-form-copper')).toBeNull();
    await type('board-form-name', 'Test rig');
    await press('board-form-apply');
    await choose('board-form-copy', 'app.pcbNewImplementationEmpty');
    expect(find('board-form-copper')).not.toBeNull();
    await press('board-form-apply');
    const start = { do: 'newImplementation', name: 'Test rig', board: { name: '', copperLayers: 4, like: 2 } };
    expect(answers).toEqual([[{ ...start, copyOf: 1 }], [start]]);
  });

  it('renames an implementation', async () => {
    const answers = await form({ form: 'implementation', implementation: 7 });
    await type('board-form-name', 'prototype');
    expect(find<HTMLButtonElement>('board-form-apply')!.disabled).toBe(true);
    await type('board-form-name', 'Series');
    await press('board-form-apply');
    expect(answers).toEqual([[{ do: 'renameImplementation', implementation: 7, name: 'Series' }]]);
  });
});

describe('TAKELAYOUT’s form', () => {
  const boards = [{ id: 8, name: 'Product: Main' }, { id: 9, name: 'Product: Display' }];

  it('starts at the board the worker found, says what moves and what stays, and asks about another', async () => {
    const answers = await opened(PcbTakeLayoutDialogComponent, { boards });
    expect(find<HTMLButtonElement>('take-layout-apply')!.disabled).toBe(true);
    fixture.componentRef.setInput('facts', { from: 9, moves: ['R1', 'R2'], same: 1, stays: ['J1'] });
    await settle();
    expect(selected('take-layout-from')).toBe('Product: Display');
    expect(find('take-layout-moves')!.textContent).toContain('R1, R2');
    expect(find('take-layout-stays')!.textContent).toContain('J1');
    const asked: number[] = [];
    (fixture.componentInstance as PcbTakeLayoutDialogComponent).asked.subscribe((id) => asked.push(id));
    await choose('take-layout-from', 'Product: Main');
    expect(asked).toEqual([8]);
    await press('take-layout-apply');
    // The facts are still those of the board before.
    expect(answers).toEqual([{ from: 9, copper: true, outline: false, rules: false }]);
  });

  it('says when nothing moves', async () => {
    await opened(PcbTakeLayoutDialogComponent, { boards, facts: { from: 8, moves: [], same: 3, stays: [] } });
    expect(find('take-layout-same')).not.toBeNull();
    fixture.componentRef.setInput('facts', { from: 8, moves: [], same: 0, stays: ['R1'] });
    await settle();
    expect(find('take-layout-nothing')).not.toBeNull();
  });
});

describe('CHOOSEFOOTPRINT’s form', () => {
  const facts = { of: named(1, 2), footprints: ['R_0805', 'R_1206'], libraryId: 'pcbcomponents/1', chosen: 'R_1206' };
  const axial = { index: 3, footprint: 'lib:R_Axial', device: '', label: 'R_Axial' };

  it('offers the component’s own footprints and the shipped ones it has not', async () => {
    vi.spyOn(LibraryFootprints.prototype, 'of').mockResolvedValue({ row: {} as never, variants: [{ index: 0, footprint: 'lib:R_0805', device: '', label: 'R_0805' }, axial] });
    vi.spyOn(LibraryFootprints.prototype, 'picture').mockResolvedValue(null);
    const take = vi.spyOn(LibraryFootprints.prototype, 'take').mockResolvedValue({ block: 'R_Axial' } as never);
    const answers = await opened(PcbFootprintDialogComponent, { facts, implementation: 'Prototype' });
    expect(find('footprint-parts')!.textContent).toBe('R1, R2');
    expect(selected('footprint-choice')).toBe('R_1206');
    expect(optionsOf('footprint-choice')).toEqual(['R_0805', 'R_1206', 'R_Axial']);
    await press('footprint-apply');
    await choose('footprint-choice', 'R_Axial');
    await press('footprint-apply');
    expect(take.mock.calls[0][1]).toBe(axial);
    expect(answers).toEqual([{ parts: [1, 2], footprint: 'R_1206' }, { parts: [1, 2], footprint: 'R_Axial', library: { block: 'R_Axial' } }]);
  });

  it('says what went wrong in the library, and still takes a footprint of the design', async () => {
    vi.spyOn(LibraryFootprints.prototype, 'of').mockRejectedValue(new Error('Offline'));
    const answers = await opened(PcbFootprintDialogComponent, { facts });
    expect(find('footprint-failed')!.textContent).toContain('Offline');
    await press('footprint-apply');
    expect(answers).toEqual([{ parts: [1, 2], footprint: 'R_1206' }]);
  });

  it('says that there is only one', async () => {
    vi.spyOn(LibraryFootprints.prototype, 'of').mockResolvedValue(null);
    await opened(PcbFootprintDialogComponent, { facts: { ...facts, footprints: ['R_0805'], chosen: '' } });
    expect(find('footprint-only')).not.toBeNull();
    expect(selected('footprint-choice')).toBe('R_0805');
  });
});
