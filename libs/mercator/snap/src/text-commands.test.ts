import type { Ucs } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import type { InPlaceEdit } from './command-session';
import { drive, typed } from './command-drive.testing';
import { DRAFTING_COMMANDS } from './drafting-commands';

// TEXT and MTEXT (styles PRD D39, D11): their prompts, and the ops they hand the page.

const run = (id: string) => DRAFTING_COMMANDS.find((c) => c.id === id)!.run;
const quarter: Ucs = { name: 'Q', origin: [10, 20], angle: Math.PI / 2 };

describe('TEXT (D39)', () => {
  it('asks the start, the height, the rotation and the text', async () => {
    const { ops, session } = await drive(run('text'), [typed('1,2'), typed('2.5'), typed('90'), typed('Hello')]);
    expect(session.done).toBe(true);
    // A turn typed is counter-clockwise from the system's X axis: 90 is a quarter turn.
    expect(ops).toEqual([{ kind: 'text', at: [1, 2], end: null, height: 2.5, rotation: Math.PI / 2, justify: 'left', style: null, value: 'Hello' }]);
  });

  it('the rotation defaults to the active system\'s X axis', async () => {
    const { ops } = await drive(run('text'), [typed('0,0'), typed('1'), typed(''), typed('Hi')], quarter);
    expect((ops[0] as { rotation: number }).rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it('offers the text in place, with where it stands', async () => {
    let inPlace: InPlaceEdit | undefined;
    await drive(run('text'), [
      typed('1,2'),
      typed('2.5'),
      typed(''),
      (s) => {
        inPlace = s.request?.inPlace;
        s.escape();
      },
    ]);
    expect(inPlace).toEqual({ kind: 'text', at: [1, 2], height: 2.5, rotation: 0, justify: 'left', style: null });
  });

  it('takes Justify and Style before the point', async () => {
    const { ops } = await drive(run('text'), [typed('J'), typed('TC'), typed('S'), typed('Survey'), typed('0,0'), typed('1'), typed('0'), typed('Title')]);
    expect(ops[0]).toMatchObject({ justify: 'topCenter', style: 'Survey', value: 'Title' });
  });

  it('Aligned runs between two points, with no height or rotation to give', async () => {
    const { ops } = await drive(run('text'), [typed('J'), typed('A'), typed('0,0'), typed('0,4'), typed('Along')]);
    expect(ops[0]).toMatchObject({ justify: 'aligned', at: [0, 0], end: [0, 4], height: null, value: 'Along' });
    expect((ops[0] as { rotation: number }).rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it('Fit takes the two points and a height', async () => {
    const { ops } = await drive(run('text'), [typed('J'), typed('F'), typed('0,0'), typed('4,0'), typed('2'), typed('Fitted')]);
    expect(ops[0]).toMatchObject({ justify: 'fit', end: [4, 0], height: 2, rotation: 0 });
  });

  it('draws nothing for empty text', async () => {
    expect((await drive(run('text'), [typed('0,0'), typed('1'), typed(''), typed('')])).ops).toEqual([]);
  });
});

describe('MTEXT (D39, D11)', () => {
  it('takes two corners and the text from the in-place editor, as MTEXT codes', async () => {
    let inPlace: InPlaceEdit | undefined;
    const { ops } = await drive(run('mtext'), [
      typed('0,0'),
      typed('6,3'),
      (s) => {
        inPlace = s.request?.inPlace;
        s.type('one\\Ptwo', () => null);
      },
    ]);
    expect(inPlace).toEqual({ kind: 'mtext', at: [0, 3], width: 6, boxHeight: 3, rotation: 0, style: null });
    expect(ops).toEqual([{ kind: 'mtext', at: [0, 3], width: 6, rotation: 0, style: null, value: 'one\\Ptwo' }]);
  });

  it('its box follows the active system', async () => {
    // In the quarter system, (0,0) and (6,3) are world (10,20) and (7,26): the box's top-left, as the text sees it, is (0,3).
    const { ops } = await drive(run('mtext'), [typed('0,0'), typed('6,3'), typed('Turned')], quarter);
    const op = ops[0] as unknown as { at: number[]; width: number; rotation: number };
    expect(op.at[0]).toBeCloseTo(7, 9);
    expect(op.at[1]).toBeCloseTo(20, 9);
    expect(op.width).toBeCloseTo(6, 9);
    expect(op.rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it('a box with no area asks for nothing', async () => {
    const { ops, session } = await drive(run('mtext'), [typed('0,0'), typed('6,0')]);
    expect(ops).toEqual([]);
    expect(session.done).toBe(true);
  });
});
