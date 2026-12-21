import { describe, expect, it } from 'vitest';
import type { ToolState } from './tool-modes';
import { situationOf, toolCommands, toolShown } from './tool-commands';

const t = (key: string): string => key;
const state = (over: Partial<ToolState> = {}): ToolState => ({ ready: true, editing: true, active: null, pointer: 'select', groups: true, touchSelect: null, ...over });
const of = (id: string, tool: ToolState | null = state()) => toolCommands(tool ?? undefined, t).find((command) => command.id === id)!;

describe('situationOf (command UI PRD D8, D62)', () => {
  it('is a design’s tab, a part, or a drawing', () => {
    expect(situationOf('PcbDesign', 'sheet')).toBe('sheet');
    expect(situationOf('PcbDesign', 'board')).toBe('board');
    for (const kind of ['PcbSymbol', 'PcbFootprint'] as const) expect(situationOf(kind, 'drawing'), kind).toBe('part');
    expect(situationOf('Drawing', 'drawing')).toBe('drawing');
    expect(situationOf('Drawing', undefined)).toBe('drawing');
  });
});

describe('toolCommands', () => {
  it('names a tool with what can be typed for it, and its category as the keyboard page does', () => {
    expect(of('line')).toMatchObject({ label: 'app.cmdLine (L)', title: 'app.cmdLineTitle (L)', icon: 'tool-line', category: 'app.shortcutsGroupDraw' });
  });

  it('presses the running tool, and gives a mode its state either way (lasso PRD D12)', () => {
    expect(of('line').pressed).toBeNull();
    expect(of('line', state({ active: 'line', pointer: null })).pressed).toBe(true);
    expect(of('select').pressed).toBe(true);
    expect(of('lasso').pressed).toBe(false);
    expect(of('toggleGroups', state({ groups: false })).pressed).toBe(false);
  });

  it('waits for the drawing, and for the lease when the tool edits (§5.36)', () => {
    for (const id of ['line', 'zoomIn', 'measureDistance']) {
      expect(of(id, null).disabled).toBe(true);
      expect(of(id, state({ ready: false })).disabled).toBe(true);
      expect(of(id).disabled).toBe(false);
    }
    const looking = state({ editing: false, pointer: 'pan' });
    expect(of('line', looking).disabled).toBe(true);
    expect(of('select', looking).disabled).toBe(true);
    expect(of('zoomIn', looking).disabled).toBe(false);
    expect(of('pan', looking).disabled).toBe(false);
  });

  it('greys out in a PCB drawing what it refuses, and only there (PCB PRD F7)', () => {
    const pcb = state({ pcb: true });
    for (const id of ['scale', 'divide', 'measure', 'overkill', 'extrude', 'face3d']) {
      expect(of(id, pcb).disabled, id).toBe(true);
      expect(of(id).disabled, id).toBe(false);
    }
    // Guarded commands run, and the CAD library guards each PCB shape.
    for (const id of ['move', 'line', 'trim', 'mirror', 'fillet']) expect(of(id, pcb).disabled, id).toBe(false);
  });

  it('offers every command once, and only those with an icon (tool windows PRD D10)', () => {
    const ids = toolCommands(state(), t).map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['trim', 'connectTrim', 'cycleSize']));
    expect(ids).not.toContain('undo');
  });
});

describe('toolShown (tool windows PRD D12)', () => {
  it('leaves out the style drawing’s tools, the finger’s, and what this version does not know', () => {
    expect(toolShown('line', false, false)).toBe(true);
    expect([toolShown('hotspot', false, false), toolShown('hotspot', true, false)]).toEqual([false, true]);
    expect([toolShown('selectAdd', false, false), toolShown('selectAdd', false, true)]).toEqual([false, true]);
    expect(toolShown('somethingNewer', true, true)).toBe(false);
  });

  it('shows a symbol’s and a footprint’s tools in their own kind only, and hides the survey tools there (PCB PRD §5.4 L6)', () => {
    expect([toolShown('pcbPin', false, false), toolShown('pcbPin', false, false, 'PcbSymbol'), toolShown('pcbPin', false, false, 'PcbFootprint')]).toEqual([false, true, false]);
    expect([toolShown('pcbPad', false, false), toolShown('pcbPad', false, false, 'PcbSymbol'), toolShown('pcbPad', false, false, 'PcbFootprint')]).toEqual([false, false, true]);
    expect([toolShown('pcbPlaceholder', false, false, 'PcbSymbol'), toolShown('pcbPlaceholder', false, false, 'PcbFootprint'), toolShown('pcbPlaceholder', false, false, 'PcbDesign')]).toEqual([true, true, false]);
    expect([toolShown('pcbPinsOnGrid', false, false, 'PcbSymbol'), toolShown('pcbPinsOnGrid', false, false, 'PcbFootprint')]).toEqual([true, false]);
    expect([toolShown('pcbPin1', false, false, 'PcbFootprint'), toolShown('surveyPolar', false, false), toolShown('surveyPolar', false, false, 'PcbFootprint')]).toEqual([true, true, false]);
    // The line, circle and text tools stay.
    expect(toolShown('line', false, false, 'PcbFootprint')).toBe(true);
  });

  it('shows a design’s schematic, check and library tools in a design only (PCB PRD §5.5 C2, C7, C9)', () => {
    for (const tool of ['pcbPlace', 'pcbWire', 'pcbPower', 'pcbAnnotate', 'pcbErc', 'pcbUpdate', 'pcbSaveLibrary']) {
      expect([tool, toolShown(tool, false, false), toolShown(tool, false, false, 'PcbSymbol'), toolShown(tool, false, false, 'PcbDesign')]).toEqual([tool, false, false, true]);
    }
    expect([toolShown('pcbPin', false, false, 'PcbDesign'), toolShown('surveyPolar', false, false, 'PcbDesign'), toolShown('line', false, false, 'PcbDesign')]).toEqual([false, false, true]);
  });

  it('follows the tab of a design: the schematic’s tools on a sheet, the board’s on the board (command UI PRD D8)', () => {
    const on = (tool: string) => (['sheet', 'board'] as const).filter((space) => toolShown(tool, false, false, 'PcbDesign', space));
    for (const tool of ['pcbWire', 'pcbPower', 'pcbGateSwap', 'pcbAnnotate', 'pcbErc', 'pcbBoardSymbol', 'pcbCompleteSymbol']) expect([tool, on(tool)]).toEqual([tool, ['sheet']]);
    for (const tool of ['pcbOutline', 'pcbRoute', 'pcbVia', 'pcbPlaceBoard', 'pcbRules', 'pcbDrc', 'pcbStackup', 'pcbTakeLayout']) expect([tool, on(tool)]).toEqual([tool, ['board']]);
    // Of use on both: placing a part, swapping its pins, the outputs, and what every drawing has.
    for (const tool of ['pcbPlace', 'pcbPinSwap', 'pcbBom', 'pcbBoard3d', 'pcbUpdate', 'pcbSend', 'pcbNewBoard', 'pcbNewImplementation', 'pcbSplit', 'pcbConnections', 'pcbPanel', 'line', 'move', 'text']) expect([tool, on(tool)]).toEqual([tool, ['sheet', 'board']]);
    // A plain drawing has no tabs of that kind, and a tab brings no tools of another kind.
    expect([toolShown('line', false, false, 'Drawing', 'drawing'), toolShown('pcbRoute', false, false, 'Drawing', 'board')]).toEqual([true, false]);
  });

  it('leaves no tool of a design without a tab that shows it', () => {
    const ids = toolCommands(state(), t).map((command) => command.id);
    const lost = ids.filter((id) => toolShown(id, false, true, 'PcbDesign') && !toolShown(id, false, true, 'PcbDesign', 'sheet') && !toolShown(id, false, true, 'PcbDesign', 'board'));
    expect(lost).toEqual([]);
  });
});
