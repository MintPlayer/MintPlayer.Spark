import { CaseSide } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { boardNames, problemText, sideKey, SIDES, tenths } from './case-texts';

// A case's problems in words (docs/mercator_multi_board_PRD.md D24).

const texts: Record<string, string> = {
  'app.caseProblemLid': '{part} goes {amount} mm into the lid.',
  'app.caseProblemBoard': '{part} and {other} go {amount} mm into each other.',
  'app.caseProblemLidScrew': 'No room for {count} screws.',
};
const text = (key: string): string => texts[key] ?? key;
const main = { design: 'drawings/amp', board: 1 };
const front = { design: 'drawings/amp', board: 2 };
const named = boardNames([{ ...main, label: 'Main' }, { ...front, label: 'Front' }]);

describe('a problem of a case', () => {
  it('names the part and its board, or the board itself, and how much in tenths', () => {
    expect(problemText(text, 'en', { kind: 'touches-lid', board: main, part: 'C1', amount: 2.4631 }, named)).toBe('C1 (Main) goes 2.5 mm into the lid.');
    expect(problemText(text, 'nl', { kind: 'touches-lid', board: main, part: '', amount: 2.4631 }, named)).toBe('Main goes 2,5 mm into the lid.');
    expect(problemText(text, 'en', { kind: 'touches-board', board: main, part: 'U1', other: { ...front, part: '' }, amount: 1 }, named)).toBe('U1 (Main) and Front go 1 mm into each other.');
    expect(problemText(text, 'en', { kind: 'lid-screw', count: 3 }, named)).toBe('No room for 3 screws.');
  });

  it('leaves a board without a name out when nobody named it', () => {
    expect(named({ design: 'drawings/other', board: 1 })).toBe('');
    expect(tenths(12, 'en')).toBe('12');
  });

  it('has a name for every side a connector can come out', () => {
    const sides = Object.values(CaseSide).filter((side) => typeof side === 'number');
    expect(SIDES.map(({ side }) => side).sort()).toEqual([...sides].sort());
    expect(new Set(sides.map(sideKey)).size).toBe(sides.length);
  });
});
