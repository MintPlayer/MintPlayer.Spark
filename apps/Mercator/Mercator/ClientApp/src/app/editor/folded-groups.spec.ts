import { describe, expect, it } from 'vitest';
import { foldedGroupsOf, isFolded, withFold } from './folded-groups';
import type { ToolNode } from './tool-presets';

const group = (over: Partial<ToolNode['data']> = {}): ToolNode => ({ id: 'draw/lines', data: { title: 'app.draw', folded: ['sheet', 'board'], ...over } });

describe('the groups a user folded (command UI PRD D10, D62)', () => {
  it('start as their set has them, per situation', () => {
    expect(isFolded({}, 'sheet', group())).toBe(true);
    expect(isFolded({}, 'drawing', group())).toBe(false);
    expect(isFolded({}, 'sheet', group({ folded: undefined }))).toBe(false);
  });

  it('never fold a group that shows no name', () => {
    expect(isFolded({ sheet: { 'draw/lines': true } }, 'sheet', group({ plain: true }))).toBeUndefined();
  });

  it('are kept for the situation they were folded in', () => {
    const opened = withFold({}, 'sheet', group(), false);
    expect(isFolded(opened, 'sheet', group())).toBe(false);
    expect(isFolded(opened, 'board', group())).toBe(true);
    const both = withFold(opened, 'drawing', group(), true);
    expect(both).toEqual({ sheet: { 'draw/lines': false }, drawing: { 'draw/lines': true } });
  });

  it('leave no trace once they are as their set has them, so they follow the set again', () => {
    expect(withFold(withFold({}, 'sheet', group(), false), 'sheet', group(), true)).toEqual({ sheet: {} });
  });

  it('are read from a browser whatever it kept', () => {
    for (const kept of [null, undefined, 'x', 7, []]) expect(foldedGroupsOf(kept), String(kept)).toEqual({});
    expect(foldedGroupsOf({ sheet: { 'draw/lines': true, 'modify/edges': 'yes' }, board: 3, elsewhere: { 'draw/lines': true } })).toEqual({ sheet: { 'draw/lines': true } });
    const kept = withFold({}, 'part', group(), true);
    expect(foldedGroupsOf(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });
});
