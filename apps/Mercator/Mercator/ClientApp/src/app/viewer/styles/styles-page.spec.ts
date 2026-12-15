import { signal } from '@angular/core';
import type { Renderer } from '@mintplayer/mercator-render';
import { describe, expect, it, vi } from 'vitest';
import type { ViewRequest } from '../view.protocol';
import { drawingOf, entriesOf, libraryOf, line, lineStyle, symbol } from './library.testing';
import type { LibraryDrawing, LibraryEntry, StyleLibraryService } from './style-library.service';
import { StylesPage, type StylesPageHost } from './styles-page';
import type { SymbolBlockInfo, SymbolInstanceData } from './styles-protocol';

// The page's side of styles in drawings (styles PRD D21, D27, D29–D31), against a fake renderer, host and library.

const block = (id: string): SymbolBlockInfo => ({ id, geometry: { lines: [0, 0, 1, 1], triangles: [] }, style: { display: 'printed', rotatable: true, north: false } });
const instance = (handle: string, blockId: string, x = 0): SymbolInstanceData => ({ handle, block: blockId, x, y: 0, rotation: 0, scale: 1, rgb: [255, 255, 255], byLayer: true, layer: 0 });

const entries = (name: string, items: Parameters<typeof libraryOf>[1]): LibraryEntry[] => entriesOf(drawingOf(libraryOf({ id: `styles/${name}`, name }, items)));
const FENCE = entries('Starter', { Fence: lineStyle([line(0, 0, 5, 0)]) });

function setup(selected: string[] = []) {
  const renderer = {
    setSizing: vi.fn(),
    setDrawingScale: vi.fn(),
    setSymbolDisplay: vi.fn(),
    setSymbol: vi.fn(),
    setSymbolInstances: vi.fn(),
  };
  const sent: ViewRequest[] = [];
  const said: string[] = [];
  const modified: unknown[] = [];
  let editing = true;
  const [chosen] = entries('Survey', { Pole: symbol([line(0, 0, 0, 1)], { size: 'print', rotatable: true }) });
  // The library's lists are signals, as the service's are: the page's lists follow them (#811 D7).
  const lineStyles = signal<LibraryEntry[]>(FENCE);
  const patterns = signal<LibraryEntry[]>([]);
  const refresh = vi.fn(() => Promise.resolve());
  const library = {
    lineStyles,
    patterns,
    symbols: () => [chosen],
    library: signal({ drawings: [] as LibraryDrawing[], complete: true }),
    refresh,
    remember: vi.fn(),
    symbolChoice: (entry: LibraryEntry, printScale: number) => ({ item: entry.id, printScale }),
    insertScaleOf: () => 0.5,
    usesOf: (keys: readonly string[], builtIn: readonly string[] = []) => ({ builtIn, library: keys.length === 0 ? [] : [{ items: keys }] }),
  } as unknown as StyleLibraryService;
  const host: StylesPageHost = {
    renderer: () => renderer as unknown as Renderer,
    send: (message) => sent.push(message),
    redraw: vi.fn(),
    selected: () => new Set(selected),
    mayEdit: () => editing,
    say: (key) => said.push(key),
    translate: (key) => key,
    drawing: () => 'drawings/1',
    modify: (...args) => modified.push(args),
    printScale: () => 500,
  };
  return { page: new StylesPage(host, library), renderer, sent, said, modified, chosen, library, lineStyles, patterns, refresh, noEdit: () => (editing = false) };
}

const instancesOf = (call: unknown[]): { count: number; flags: number[] } => {
  const packed = call[1] as { count: number; data: ArrayBuffer };
  const bytes = new Uint8Array(packed.data);
  return { count: packed.count, flags: Array.from({ length: packed.count }, (_, i) => bytes[i * 28 + 24]) };
};

describe('the drawing\'s own unit (line tools PRD D23)', () => {
  it('takes the worker\'s $INSUNITS, and asks for a different one only with the lease', () => {
    const { page, sent, noEdit } = setup();
    expect(page.insUnits()).toBe(0);
    page.receive({ type: 'drawingUnit', insUnits: 6 });
    expect(page.insUnits()).toBe(6);
    page.setDrawingUnit(6);
    expect(sent).toEqual([]);
    page.setDrawingUnit(4);
    expect(sent).toEqual([{ type: 'drawingUnit', name: 'app.drawingUnit', insUnits: 4 }]);
    noEdit();
    page.setDrawingUnit(1);
    expect(sent).toHaveLength(1);
  });
});

describe('the drawing\'s scale and the size toggle (D29, D30)', () => {
  it('gives the renderer the scale and the mode', () => {
    const { page, renderer } = setup();
    page.receive({ type: 'scale', scale: 1000 });
    expect(page.scale()).toBe(1000);
    expect(renderer.setSizing).toHaveBeenLastCalledWith(1000, 'item');
    expect(renderer.setDrawingScale).toHaveBeenLastCalledWith(1000);
  });

  it('cycles the four states and names each by its translation key', () => {
    const { page, renderer, said } = setup();
    const keys = [page.cycleSize(), page.cycleSize(), page.cycleSize(), page.cycleSize()];
    expect(keys).toEqual(['app.sizeModePrinted', 'app.sizeModeFixed', 'app.sizeModePrintedMin', 'app.sizeModeItem']);
    expect(renderer.setSymbolDisplay).toHaveBeenCalledWith('printedMin');
    expect(page.run('cycleSize', () => undefined)).toBe(true);
    expect(said).toEqual(['app.sizeModePrinted']);
  });

  it('asks the worker for a new scale only with the lease, and only for a different one', () => {
    const { page, sent, noEdit } = setup();
    page.setScale(500);
    page.setScale(0);
    expect(sent).toEqual([]);
    page.setScale(1000);
    expect(sent).toEqual([{ type: 'drawingScale', name: 'app.drawingScale', scale: 1000 }]);
    noEdit();
    page.setScale(2000);
    expect(sent).toHaveLength(1);
  });
});

describe('print-size symbols as instances (D31)', () => {
  it('sets a block, then puts its instances in one upload', () => {
    const { page, renderer } = setup();
    page.receive({ type: 'symbols', blocks: [block('B1')], put: [instance('A', 'B1'), instance('B', 'B1', 5)], removed: [] });
    expect(renderer.setSymbol).toHaveBeenCalledWith('B1', expect.anything(), expect.anything());
    expect(renderer.setSymbolInstances).toHaveBeenCalledTimes(1);
    expect(instancesOf(renderer.setSymbolInstances.mock.calls[0]).count).toBe(2);
  });

  it('drops an instance that was removed and moves one to another block', () => {
    const { page, renderer } = setup();
    page.receive({ type: 'symbols', blocks: [block('B1'), block('B2')], put: [instance('A', 'B1'), instance('B', 'B1')], removed: [] });
    renderer.setSymbolInstances.mockClear();
    page.receive({ type: 'symbols', blocks: [], put: [instance('B', 'B2')], removed: ['A'] });
    const counts = Object.fromEntries(renderer.setSymbolInstances.mock.calls.map((call) => [call[0], instancesOf(call).count]));
    expect(counts).toEqual({ B1: 0, B2: 1 });
  });

  it('puts a block\'s instances again when its geometry is sent again', () => {
    const { page, renderer } = setup();
    page.receive({ type: 'symbols', blocks: [block('B1')], put: [instance('A', 'B1')], removed: [] });
    renderer.setSymbolInstances.mockClear();
    page.receive({ type: 'symbols', blocks: [block('B1')], put: [], removed: [] });
    expect(instancesOf(renderer.setSymbolInstances.mock.calls[0]).count).toBe(1);
  });

  it('flags the selected instances, and only uploads the blocks whose selection changed', () => {
    const selected = new Set<string>();
    const setupSelected = setup();
    (setupSelected.page as unknown as { host: StylesPageHost }).host.selected = () => selected;
    const { page, renderer } = setupSelected;
    page.receive({ type: 'symbols', blocks: [block('B1'), block('B2')], put: [instance('A', 'B1'), instance('B', 'B2')], removed: [] });
    renderer.setSymbolInstances.mockClear();
    selected.add('a');
    page.selectionChanged();
    expect(renderer.setSymbolInstances).toHaveBeenCalledTimes(1);
    const call = renderer.setSymbolInstances.mock.calls[0];
    expect(call[0]).toBe('B1');
    expect(instancesOf(call).flags).toEqual([1]);
  });
});

describe('the linetype list and what a change needs (D21)', () => {
  it('lists the built-in and library linetypes after the drawing\'s own', () => {
    const { page } = setup();
    page.ownLinetypes.set(['ByLayer', 'Continuous']);
    const names = page.linetypeNames();
    expect(names.slice(0, 2)).toEqual(['ByLayer', 'Continuous']);
    expect(names).toContain('ISO02W100');
    expect(names.at(-1)).toBe('Starter$Fence');
  });

  it('follows the library: a line style read after the list was made joins it (#811 D7)', () => {
    const { page, lineStyles } = setup();
    page.ownLinetypes.set(['ByLayer', 'Continuous']);
    expect(page.linetypeNames()).not.toContain('Survey$Hedge');
    lineStyles.set([...FENCE, ...entries('Survey', { Hedge: lineStyle([line(0, 0, 5, 0)]) })]);
    expect(page.linetypeNames()).toContain('Survey$Hedge');
    // A change that picks it now asks for the library item.
    expect(page.usesOf({ kind: 'properties', changes: [{ key: 'linetype', value: 'Survey$Hedge' }] } as never)?.library).toHaveLength(1);
  });

  it('reads the library when a drawing opens, so the lists hold it from the start (#811 D7)', () => {
    const { page, refresh } = setup();
    page.attach();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('asks for a built-in linetype the drawing lacks, and for nothing when the drawing has it', () => {
    const { page } = setup();
    page.ownLinetypes.set(['ByLayer', 'ISO12W100']);
    const set = (value: string) => ({ kind: 'properties', changes: [{ key: 'linetype', value }] });
    expect(page.usesOf(set('ISO02W100'))?.builtIn).toEqual(['ISO02W100']);
    expect(page.usesOf(set('ISO12W100'))).toBeUndefined();
    expect(page.usesOf({ kind: 'erase' })).toBeUndefined();
  });

  it('asks for the library item a symbol insert places', () => {
    const { page } = setup();
    const uses = page.usesOf({ kind: 'symbol', op: { op: 'insert', item: 'Survey$Pole', at: [0, 0], rotation: 0, scale: 0.5 } } as never);
    expect(uses?.library).toHaveLength(1);
    expect(page.usesOf({ kind: 'symbol', op: { op: 'toPoint' } } as never)).toBeUndefined();
  });
});

describe('Insert symbol and the Point tab\'s Symbol (D27, D28)', () => {
  it('opens the picker and starts the command once a symbol is chosen, which it keeps for the session\'s host', () => {
    const { page, chosen, library } = setup();
    const start = vi.fn();
    expect(page.run('insertSymbol', start)).toBe(true);
    expect(page.pickerOpen()).toBe(true);
    expect(page.choice()).toBeNull();
    page.choose(chosen);
    expect(start).toHaveBeenCalledTimes(1);
    expect(page.pickerOpen()).toBe(false);
    expect(page.choice()).toEqual({ item: chosen.id, printScale: 500 });
    expect(library.remember).toHaveBeenCalledWith('Survey$Pole');
  });

  it('starts nothing when the picker is dismissed', () => {
    const { page } = setup();
    const start = vi.fn();
    page.run('insertSymbol', start);
    page.dismissPicker();
    expect(start).not.toHaveBeenCalled();
  });

  it('turns the selected points into the chosen symbol, or back into points', () => {
    const { page, chosen, modified } = setup();
    const points = [{ handle: 'A', cell: 0 }];
    page.chooseForPoints(points);
    page.choose(chosen);
    page.chooseForPoints(points);
    page.choose(null);
    expect(modified).toEqual([
      ['app.pointSymbol', points, { kind: 'symbol', op: { op: 'toSymbol', item: chosen.id, rotation: 0, scale: 0.5 } }],
      ['app.pointSymbol', points, { kind: 'symbol', op: { op: 'toPoint' } }],
    ]);
  });

  it('does not take other commands', () => {
    expect(setup().page.run('line', () => undefined)).toBe(false);
  });
});

// What "Update from library" lists, ticks and sends has specs of its own (`library-updates.spec.ts`).
describe('update from library (D25)', () => {
  it('reads the library, asks the worker for the older planes, and says so when nothing changed', async () => {
    const { page, said, sent, refresh } = setup();
    expect(page.run('updateFromLibrary', () => undefined)).toBe(true);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(refresh).toHaveBeenCalledTimes(1);
    const { type, seq } = sent[0] as Extract<ViewRequest, { type: 'planeCopies' }>;
    expect(type).toBe('planeCopies');
    page.receive({ type: 'planeCopies', seq, copies: [] });
    expect(said.at(-1)).toBe('app.updateFromLibraryNone');
  });

  it('the picker gives a row its symbol, and starts no command', () => {
    const { page, chosen, modified } = setup();
    const choose = vi.spyOn(page.updates, 'choose');
    page.chooseForUpdate('symbol:Survey$Lamp');
    expect(page.pickerOpen()).toBe(true);
    page.choose(chosen);
    expect(choose).toHaveBeenCalledWith('symbol:Survey$Lamp', chosen.id);
    expect([page.pickerOpen(), modified]).toEqual([false, []]);
  });
});
