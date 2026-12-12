import { describe, expect, it } from 'vitest';
import { isMode, modeDisabled, modePressed, type ToolState } from './tool-modes';

const state = (over: Partial<ToolState> = {}): ToolState => ({
  ready: true,
  editing: true,
  active: null,
  pointer: 'select',
  groups: true,
  touchSelect: null,
  ...over,
});

describe('isMode', () => {
  it('holds for what is on or off, and not for what runs', () => {
    expect(['select', 'lasso', 'pan', 'toggleGroups', 'selectAdd', 'selectRemove', 'cycleSize'].every(isMode)).toBe(true);
    expect(['line', 'zoomIn', 'quickSelect'].some(isMode)).toBe(false);
  });
});

/** docs/mercator_lasso_select_PRD.md D12: the palette shows the armed pointer tool and the modes pressed. */
describe('modePressed', () => {
  it('presses the armed pointer tool, groups while they select whole, and Add or Remove while on', () => {
    expect(modePressed('select', state())).toBe(true);
    expect(modePressed('lasso', state())).toBe(false);
    expect(modePressed('pan', state())).toBe(false);
    expect(modePressed('lasso', state({ pointer: 'lasso' }))).toBe(true);
    expect(modePressed('pan', state({ pointer: 'pan' }))).toBe(true);
    expect(modePressed('toggleGroups', state())).toBe(true);
    expect(modePressed('toggleGroups', state({ groups: false }))).toBe(false);
    expect(modePressed('selectAdd', state({ touchSelect: 'add' }))).toBe(true);
    expect(modePressed('selectRemove', state({ touchSelect: 'add' }))).toBe(false);
    expect(modePressed('selectRemove', state({ touchSelect: 'remove' }))).toBe(true);
  });

  it('presses no pointer tool while another tool runs, and leaves other tools to the running one', () => {
    expect(modePressed('select', state({ pointer: null, active: 'line' }))).toBe(false);
    expect(modePressed('line', state({ pointer: null, active: 'line' }))).toBe(true);
    expect(modePressed('zoomIn', state())).toBe(false);
  });
});

/** D10, D2: what is disabled. */
describe('modeDisabled', () => {
  it('disables Select, Lasso, groups, Add and Remove in a tab that only views, and leaves Pan', () => {
    const viewing = state({ editing: false, pointer: 'pan' });
    for (const id of ['select', 'lasso', 'toggleGroups', 'selectAdd', 'selectRemove']) expect(modeDisabled(id, viewing)).toBe(true);
    expect(modeDisabled('pan', viewing)).toBe(false);
  });

  it('disables groups, Add and Remove unless Select or Lasso is armed', () => {
    for (const id of ['toggleGroups', 'selectAdd', 'selectRemove']) {
      expect(modeDisabled(id, state({ pointer: 'select' }))).toBe(false);
      expect(modeDisabled(id, state({ pointer: 'lasso' }))).toBe(false);
      expect(modeDisabled(id, state({ pointer: 'pan' }))).toBe(true);
      expect(modeDisabled(id, state({ pointer: null, active: 'line' }))).toBe(true);
    }
    expect(modeDisabled('select', state({ pointer: 'pan' }))).toBe(false);
    expect(modeDisabled('zoomIn', state({ pointer: 'pan' }))).toBe(false);
  });
});

/** Styles PRD D30: the size toggle is pressed once it is not "as each item says". */
describe('modePressed for the size toggle', () => {
  it('presses cycleSize for the three overrides, not for "as each item says" or before the viewer has a state', () => {
    expect(modePressed('cycleSize', state())).toBe(false);
    expect(modePressed('cycleSize', state({ sizeMode: 'item' }))).toBe(false);
    for (const sizeMode of ['printed', 'fixed', 'printedMin']) expect(modePressed('cycleSize', state({ sizeMode }))).toBe(true);
  });
});
