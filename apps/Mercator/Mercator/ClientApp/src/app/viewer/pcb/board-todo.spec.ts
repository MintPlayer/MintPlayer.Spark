import { describe, expect, it } from 'vitest';
import type { PcbBoardState, PcbMarker } from '../annotate/annotation.protocol';
import { boardTodo, type BoardFacts } from './board-todo';

// What a board still needs (docs/mercator_command_ui_PRD.md D45).

const board = (over: Partial<PcbBoardState> = {}): PcbBoardState => ({ frozen: false, pending: 0, unplaced: [], grid: 1.27, gridUnit: 'mm', displayUnit: 'mm', ...over });
const waiting = (count: number) => Array.from({ length: count }, (_, part) => ({ part })) as unknown as PcbBoardState['unplaced'];
const parts = (count: number) => Array.from({ length: count }, () => ({})) as unknown as NonNullable<BoardFacts['view']>['parts'];
const facts = (over: Partial<BoardFacts> = {}): BoardFacts => ({ board: board(), view: { outlined: true, openEnds: [], parts: parts(2), ratsnest: [] }, markers: null, changedSince: false, ...over });
const said = (of: BoardFacts) => boardTodo(of).map(({ id, done, text, count, button }) => [id, done, text.replace('app.pcbTodo', ''), count, button?.text.replace('app.pcbTodo', '') ?? null]);

describe('boardTodo', () => {
  it('says nothing before the board is read', () => {
    expect(boardTodo(facts({ view: null }))).toEqual([]);
  });

  it('sends an empty design to the schematic, where parts begin', () => {
    expect(said(facts({ view: { outlined: false, openEnds: [], parts: [], ratsnest: [] } }))).toEqual([
      ['parts', false, 'NoParts', 0, 'SchematicButton'],
      ['outline', false, 'Outline', 0, 'DrawButton'],
    ]);
  });

  it('counts the parts to place and the connections, and takes no connection for made while parts wait', () => {
    expect(said(facts({ board: board({ unplaced: waiting(4) }) })).map(([id, , , count]) => [id, count])).toEqual([['parts', 4], ['outline', 0], ['check', 0]]);
    expect(said(facts({ view: { outlined: true, openEnds: [], parts: parts(2), ratsnest: [0, 0, 1, 1, 2, 2, 3, 3] } }))[2]).toEqual(['connections', false, 'Connections', 2, 'RouteButton']);
  });

  it('shows where an outline that does not close is open', () => {
    expect(said(facts({ view: { outlined: false, openEnds: [[0, 0], [1, 0]], parts: parts(1), ratsnest: [] } }))[1]).toEqual(['outline', false, 'OutlineOpen', 2, 'ShowButton']);
  });

  it('is done when all is placed, closed, joined and checked', () => {
    expect(boardTodo(facts({ markers: [] })).map(({ id, done, button }) => [id, done, button])).toEqual([
      ['parts', true, null],
      ['outline', true, null],
      ['connections', true, null],
      ['check', true, null],
    ]);
  });

  it('asks for the check again after a change, and counts what it found', () => {
    expect(said(facts({ markers: [], changedSince: true })).at(-1)).toEqual(['check', false, 'CheckOld', 0, 'CheckButton']);
    const marker = (severity: string) => ({ severity, excluded: null }) as unknown as PcbMarker;
    expect(boardTodo(facts({ markers: [marker('error'), marker('warning'), marker('warning')] })).at(-1)).toMatchObject({ done: false, text: 'app.pcbTodoCheckFound', count: 1, more: 2 });
  });

  it('leaves the parts out while the board is frozen, whose tray is empty', () => {
    expect(said(facts({ board: board({ frozen: true }) })).map(([id]) => id)).toEqual(['outline', 'connections', 'check']);
  });
});
