import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { panelCuts, refitPanel, type Panel } from '@mintplayer/mercator-pcb';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PcbPanelFacts } from '../annotate/annotation.protocol';
import { panelNotes } from './panel-notes';
import type { BoardRow, PanelQuestion } from './pcb-boards-page';
import { PcbPanelDialogComponent } from './pcb-panel-dialog.component';

// PCBPANEL's form (docs/mercator_multi_board_PRD.md D34): what it asks for, what it shows, and what comes of dragging, the keyboard and the buttons.

const rect = (w: number, h: number): number[] => [0, 0, w, 0, w, h, 0, h];
const SIZES = new Map([[2, rect(50, 30)], [5, rect(20, 10)]]);
const row = (id: number, name: string, count = 1): BoardRow => ({
  id, name, count, owner: `${id}`, implementation: 1, color: '#1f77b4', copper: 2, copperBottom: false, parts: 4, waiting: 0, frozen: false, pending: 0, active: false,
});

/** What the worker answers: the panel as its engine lays it. */
function factsFor({ boards, places, ...ask }: PanelQuestion, over: Partial<PcbPanelFacts> = {}): PcbPanelFacts {
  const kinds = boards.filter(({ count }) => count > 0).map(({ board, count }) => ({ board, count, width: SIZES.get(board)![2], height: SIZES.get(board)![5] }));
  const layout = refitPanel(kinds, places ?? [], ask);
  const shapes = kinds.map(({ board }) => ({ board, outlines: [SIZES.get(board)!] }));
  const cuts = panelCuts(shapes.map(({ board, outlines }) => ({ id: board, outlines })), { ...ask, ...layout });
  return { ...layout, shapes, cuts, designs: 2, differs: [], ...over };
}

let fixture: ComponentFixture<PcbPanelDialogComponent>;
let questions: PanelQuestion[];
let answers: Panel[];
let over: Partial<PcbPanelFacts>;

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
  }
  fixture.detectChanges();
};
// A modal renders at the end of the body.
const find = <T extends Element = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-pcb-panel-${mark}]`);
const all = (mark: string): Element[] => [...document.querySelectorAll(`[data-pcb-panel-${mark}]`)];
const press = async (mark: string): Promise<void> => {
  find<HTMLButtonElement>(mark)!.click();
  await settle();
};
const type = async (field: HTMLInputElement, value: string): Promise<void> => {
  field.value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
const choose = async (mark: string, text: string): Promise<void> => {
  const select = find(mark)!.querySelector('select')!;
  select.value = [...select.options].find((option) => option.textContent?.trim() === text)!.value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
const selected = (mark: string): string => find(mark)!.querySelector('select')!.selectedOptions[0].textContent!.trim();
const at = (one: number) => questions.at(-1)!.places![one];
const boardsDrawn = (): (string | null)[] => all('board').map((board) => board.getAttribute('data-pcb-panel-board'));

async function opened(rows: BoardRow[], stored: Panel | null = null): Promise<void> {
  fixture = TestBed.createComponent(PcbPanelDialogComponent);
  fixture.componentRef.setInput('rows', rows);
  fixture.componentRef.setInput('stored', stored);
  fixture.componentInstance.asked.subscribe((question) => {
    questions.push(question);
    fixture.componentRef.setInput('facts', factsFor(question, over));
  });
  fixture.componentInstance.submitted.subscribe((panel) => answers.push(panel));
  fixture.componentRef.setInput('open', true);
  await settle();
}

beforeEach(() => {
  // jsdom has neither of them.
  HTMLDialogElement.prototype.showModal ??= vi.fn();
  HTMLDialogElement.prototype.close ??= vi.fn();
  [questions, answers, over] = [[], [], {}];
  TestBed.configureTestingModule({ providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => key } }] });
});

describe('the form of a panel', () => {
  it('starts with every board as often as it is made, as small as it fits, and keeps what Mercator laid', async () => {
    await opened([row(2, 'Main'), row(5, 'Sensor', 2)]);
    expect(questions).toEqual([{ width: 0, height: 0, parting: 'lines', gap: 2, rail: 0, boards: [{ board: 2, count: 1 }, { board: 5, count: 2 }], places: null }]);
    expect(boardsDrawn()).toEqual(['Main', 'Sensor', 'Sensor']);
    // Main turned, with the two sensors turned beside it: as small as the other way round, with the board as drawn on its side.
    expect(find('measures')!.textContent).toBe('42 × 50 mm');
    expect([find('clear'), find('designs')!.textContent]).toEqual([null, 'app.pcbPanelOneDesign']);
    await press('apply');
    expect(answers).toEqual([{ width: 0, height: 0, parting: 'lines', gap: 2, rail: 0, places: [{ board: 2, x: 0, y: 0, turns: 1 }, { board: 5, x: 32, y: 0, turns: 1 }, { board: 5, x: 32, y: 22, turns: 1 }] }]);
  });

  it('opens with the panel the design has, and can take it away', async () => {
    const places = [{ board: 2, x: 3, y: 4, turns: 0 }];
    await opened([row(2, 'Main'), row(5, 'Sensor')], { width: 160, height: 100, parting: 'tabs', gap: 2.4, rail: 5, places });
    expect(questions).toEqual([{ width: 160, height: 100, parting: 'tabs', gap: 2.4, rail: 5, boards: [{ board: 2, count: 1 }, { board: 5, count: 0 }], places }]);
    expect([selected('size'), selected('parting')]).toEqual(['app.pcbPanelEuro', 'app.pcbPanelTabs']);
    await press('clear');
    expect(answers.map(({ places: kept }) => kept)).toEqual([[]]);
  });

  it('lets the other boards lie when one more is wanted, and lays them anew for another size or way', async () => {
    await opened([row(2, 'Main'), row(5, 'Sensor')]);
    const [, sensor] = [...document.querySelectorAll<HTMLInputElement>('[data-pcb-panel-count]')];
    await type(sensor, '2');
    expect(questions.at(-1)).toMatchObject({ boards: [{ board: 2, count: 1 }, { board: 5, count: 2 }], places: [{ board: 2 }, { board: 5 }] });
    await choose('size', 'app.pcbPanelEuro');
    expect(questions.at(-1)).toMatchObject({ width: 160, height: 100, places: null });
    await choose('parting', 'app.pcbPanelVCuts');
    expect([questions.at(-1)!.parting, find('gap')]).toEqual(['vcuts', null]);
    await type(find<HTMLInputElement>('rail')!, '5');
    expect(questions.at(-1)!.rail).toBe(5);
    // A size of one's own starts with the size it had.
    await choose('size', 'app.pcbPanelOwn');
    expect(questions.at(-1)).toMatchObject({ width: 160, height: 100 });
    await type(find<HTMLInputElement>('width')!, '90');
    expect(questions.at(-1)).toMatchObject({ width: 90, height: 100 });
    const before = questions.length;
    await type(find<HTMLInputElement>('width')!, '');
    expect(questions).toHaveLength(before);
  });

  it('keeps at least the room that a milling cutter needs', async () => {
    await opened([row(2, 'Main'), row(5, 'Sensor')]);
    await type(find<HTMLInputElement>('gap')!, '0');
    expect(questions.at(-1)!.gap).toBe(0);
    await choose('parting', 'app.pcbPanelTabs');
    expect(questions.at(-1)!.gap).toBe(1.6);
    await type(find<HTMLInputElement>('gap')!, '1');
    expect([questions.at(-1)!.gap, find<HTMLInputElement>('gap')!.value]).toEqual([1.6, '1.6']);
  });

  it('moves a board with the arrow keys, turns it, and takes it off', async () => {
    await opened([row(2, 'Main'), row(5, 'Sensor')]);
    const buttons = () => ['turn', 'off'].map((mark) => find<HTMLButtonElement>(mark)!.disabled);
    expect(buttons()).toEqual([true, true]);
    const key = async (name: string): Promise<void> => {
      all('board')[1].dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
      await settle();
    };
    // Mercator lays Main turned and the sensor above it, at (0, 52): a panel of 30 × 62 mm.
    await key('ArrowRight');
    await key('ArrowUp');
    expect(at(1)).toEqual({ board: 5, x: 1, y: 53, turns: 0 });
    expect(buttons()).toEqual([false, false]);
    // About its middle: 20 × 10 becomes 10 × 20.
    await key('r');
    expect(at(1)).toEqual({ board: 5, x: 6, y: 48, turns: 1 });
    await press('turn');
    expect(at(1).turns).toBe(2);
    await press('off');
    expect([questions.at(-1)!.boards, boardsDrawn()]).toEqual([[{ board: 2, count: 1 }, { board: 5, count: 0 }], ['Main']]);
    await press('again');
    expect(questions.at(-1)!.places).toBeNull();
  });

  it('moves a board that is dragged, to where it fits beside another', async () => {
    await opened([row(2, 'Main'), row(5, 'Sensor')]);
    const board = all('board')[1] as SVGGraphicsElement;
    board.setPointerCapture = vi.fn();
    // Ten pixels are a millimetre: the picture is the panel of 30 × 62 mm and 3 mm round it.
    board.ownerSVGElement!.getBoundingClientRect = () => ({ width: 360, height: 680 }) as DOMRect;
    const pointer = async (name: string, x: number, y: number): Promise<void> => {
      board.dispatchEvent(Object.assign(new MouseEvent(name, { clientX: x, clientY: y, bubbles: true, button: 0 }), { pointerId: 1 }));
      await settle();
    };
    await pointer('pointerdown', 100, 100);
    await pointer('pointermove', 225, 103);
    const before = questions.length;
    await pointer('pointerup', 225, 103);
    // 12.5 mm to the right, and 0.3 down, which is within reach of where it was.
    expect([questions.length - before, at(1)]).toEqual([1, { board: 5, x: 12.5, y: 52, turns: 0 }]);
    // A click chooses a board and moves nothing.
    await pointer('pointerdown', 100, 100);
    await pointer('pointerup', 100, 100);
    expect([questions.length - before, board.getAttribute('aria-pressed')]).toEqual([1, 'true']);
  });

  it('says what is wrong, by the boards’ names', async () => {
    over = { designs: 12, left: [5], differs: [{ board: 5, differs: ['maskColor', 'thickness'] }] };
    await opened([row(2, 'Main'), row(5, 'Sensor')], { width: 160, height: 100, parting: 'lines', gap: 2, rail: 0, places: [{ board: 2, x: 0, y: 0, turns: 0 }, { board: 5, x: 10, y: 10, turns: 0 }] });
    const lines = all('note').map((line) => [line.getAttribute('data-pcb-panel-note'), line.textContent!.trim().replace(/\s+/g, ' ')]);
    expect(lines).toEqual([
      ['app.pcbPanelNoRoom', 'app.pcbPanelNoRoom Sensor'],
      ['app.pcbPanelDiffers', 'app.pcbPanelDiffers Sensor (app.pcbPanelMask, app.pcbPanelThickness)'],
      ['app.pcbPanelOverlap', 'app.pcbPanelOverlap Main, Sensor'],
    ]);
    expect(find('many')).not.toBeNull();
  });
});

describe('panelNotes', () => {
  const facts = (problems: PcbPanelFacts['cuts']['problems']): PcbPanelFacts => ({ width: 1, height: 1, places: [], left: [], shapes: [], designs: 1, differs: [], cuts: { outlines: [], vcuts: [], lines: [], holes: [], problems } });
  const notes = (problems: PcbPanelFacts['cuts']['problems']) => panelNotes(facts(problems), (board) => `B${board}`, (key) => key);

  it('is one line for each thing that is wrong, with every board it is about', () => {
    expect(notes([{ trouble: 'copper', boards: [1] }, { trouble: 'copper', boards: [2] }, { trouble: 'small', boards: [] }])).toEqual([
      { text: 'app.pcbPanelCopper', about: 'B1, B2', stops: false },
      { text: 'app.pcbPanelSmall', about: '', stops: false },
    ]);
  });

  it('names only the board that a V-cut would go through', () => {
    expect(notes([{ trouble: 'through', boards: [1, 2] }])).toEqual([{ text: 'app.pcbPanelThrough', about: 'B1', stops: true }]);
  });
});
