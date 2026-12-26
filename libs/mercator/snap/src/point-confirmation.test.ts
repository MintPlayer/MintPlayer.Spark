import type { Draft } from '@mintplayer/mercator-cad';
import type { Ucs, Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { cell, degrees, drive, near, settle, typed } from './command-drive.testing';
import { CommandSession, type CommandHost, type CommandRun } from './command-session';
import { DRAFTING_COMMANDS } from './drafting-commands';
import type { PlacedCorner } from './draft-heights';
import { MODIFY_COMMANDS } from './modify-commands';
import type { PanelField } from './point-panel';
import { SelectionSet } from './selection';

// Point confirmation (docs/mercator_point_confirmation_PRD.md): a click on a free spot holds the point and asks for its coordinates.

const run = (id: string) => DRAFTING_COMMANDS.find((c) => c.id === id)!.run;
const lineOf = (drafts: readonly Draft[]) => drafts[0] as Extract<Draft, { kind: 'line' }>;
const pointAt = (drafts: readonly Draft[]) => (drafts[0] as Extract<Draft, { kind: 'point' }>).at;

const ON = { coords: true } as const;
/** One line, far from the clicks. */
const free = (aids = {}) => cell([[100, 100, 110, 100]], [], { ...ON, ...aids });

const box = (field: PanelField, text: string) => (s: CommandSession) => expect(s.typePanel(field, text), `${field} ${text}`).toBe(true);
const place = (s: CommandSession) => expect(s.placeHeld()).toBe(true);
const escape = (s: CommandSession) => s.escape();
const values = (s: CommandSession) => Object.fromEntries(s.panel()!.fields.map((f) => [f.field, f.value])) as Record<PanelField, number>;

describe('a click on a free spot, with point confirmation on', () => {
  it('SC1: holds the point, and X and Y put it there, for both ends of a line', async () => {
    const c = free();
    const { drawn } = await drive(run('line'), [
      (s) => {
        s.pick([1.25, 2.5], c);
        const panel = s.panel()!;
        expect(panel).toMatchObject({ held: true, free: true, first: 'x', anchor: [1.25, 2.5] });
        // No last point yet, so no length.
        expect(values(s)).toEqual({ x: 1.25, y: 2.5 });
        box('x', '123')(s);
        box('y', '456')(s);
        expect(s.panel()).toMatchObject({ point: [123, 456], anchor: [1.25, 2.5] });
        place(s);
      },
      (s) => {
        s.pick([5, 5], c);
        box('x', '200')(s);
        box('y', '456')(s);
        place(s);
      },
      escape,
    ]);
    near(lineOf(drawn[0]).from, [123, 456]);
    near(lineOf(drawn[0]).to, [200, 456]);
  });

  it('SC2: placed as it is, the point is exactly where the click was', async () => {
    const c = free();
    const { drawn } = await drive(run('point'), [(s) => s.pick([1.23456789, 2.3456789], c), place, escape]);
    expect(pointAt(drawn[0])).toEqual([1.23456789, 2.3456789]);
  });

  it('SC5: an end point is placed at once, and a plain spot of a line asks for its distances', async () => {
    const c = free();
    const { drawn } = await drive(run('point'), [
      (s) => s.pick([100.01, 100.01], c),
      (s) => {
        s.pick([103, 100.01], c);
        expect(s.panel()!.free).toBeUndefined();
        expect(s.panel()!.fields.map((f) => f.field)).toEqual(['near', 'far']);
      },
      escape,
    ]);
    expect(drawn).toHaveLength(1);
    near(pointAt(drawn[0]), [100, 100]);
  });

  it('SC6: with the switch off, or no settings at all, the click places at once', async () => {
    for (const c of [free({ coords: false }), cell([[100, 100, 110, 100]])]) {
      const { drawn } = await drive(run('point'), [(s) => s.pick([1, 2], c), escape]);
      near(pointAt(drawn[0]), [1, 2]);
    }
  });

  it('SC7: letting the point go leaves the command at its prompt', async () => {
    const c = free();
    const { drawn } = await drive(run('line'), [
      typed('0,0'),
      (s) => {
        s.pick([5, 5], c);
        expect(s.releaseHeld()).toBe(true);
        expect(s.releaseHeld()).toBe(false);
        expect(s.request?.prompt).toBe('nextPoint');
      },
      typed('3,4'),
      escape,
    ]);
    near(lineOf(drawn[0]).to, [3, 4]);
  });

  it('SC8: X and Y are read in the active system, and a box that is not typed in keeps its value', async () => {
    const ucs: Ucs = { name: 'turned', origin: [10, 20], angle: Math.PI / 2 };
    const c = free();
    const { drawn } = await drive(
      run('point'),
      [
        (s) => {
          s.pick([7, 25], c);
          // Along the turned X axis (world Y) 5, along its Y axis (world -X) 3.
          near([values(s).x, values(s).y], [5, 3]);
          box('x', '8')(s);
          near([values(s).x, values(s).y], [8, 3]);
          place(s);
        },
        escape,
      ],
      ucs,
    );
    near(pointAt(drawn[0]), [7, 28]);
  });

  it('SC9: ortho moves the held point, and what is typed is exact all the same', async () => {
    const c = free({ ortho: true });
    const { drawn } = await drive(run('line'), [
      typed('0,0'),
      (s) => {
        s.pick([10, 1], c);
        near(s.panel()!.point, [10, 0]);
        box('x', '123')(s);
        box('y', '456')(s);
        place(s);
      },
      escape,
    ]);
    near(lineOf(drawn[0]).to, [123, 456]);
  });

  it('SC12: a double click holds one point and places none, and the second click asks again', async () => {
    const c = free();
    const { drawn } = await drive(run('polyline'), [
      (s) => {
        s.pick([1, 1], c);
        const first = s.panel()!.turn;
        s.pick([1, 1], c);
        expect(s.panel()!.turn).not.toBe(first);
        const second = s.panel()!.turn;
        s.pick([1, 1], c, { double: true });
        expect(s.panel()!.turn).toBe(second);
        expect(s.request?.prompt).toBe('startPoint');
      },
      escape,
    ]);
    expect(drawn).toHaveLength(0);
  });

  it('SC13: the switch counts from the next click on', async () => {
    const { drawn } = await drive(run('line'), [
      (s) => s.pick([0, 0], free({ coords: false })),
      (s) => {
        s.pick([5, 0], free());
        expect(s.panel()?.free).toBe(true);
        place(s);
      },
      escape,
    ]);
    near(lineOf(drawn[0]).to, [5, 0]);
  });

  it('D8: another free click asks anew, a named snap places, and a click off a held shape asks', async () => {
    const c = free();
    const { drawn } = await drive(run('point'), [
      (s) => {
        s.pick([1, 1], c);
        box('x', '50')(s);
        s.pick([2, 3], c);
        expect(s.panel()).toMatchObject({ point: [2, 3], fields: [{ field: 'x', typed: false }, { field: 'y', typed: false }] });
        s.pick([103, 100.01], c);
        expect(s.panel()!.free).toBeUndefined();
        s.pick([4, 5], c);
        expect(s.panel()).toMatchObject({ point: [4, 5], free: true });
        s.pick([100, 100], c);
      },
      escape,
    ]);
    expect(drawn).toHaveLength(1);
    near(pointAt(drawn[0]), [100, 100]);
  });

  it('does not ask at a release of a drag', async () => {
    const { drawn } = await drive(run('point'), [(s) => s.pick([1, 2], free(), { drag: true }), escape]);
    near(pointAt(drawn[0]), [1, 2]);
  });

  it('takes a decimal comma, and no text that is no number', async () => {
    await drive(run('point'), [
      (s) => {
        s.pick([1, 2], free());
        box('x', '12,5')(s);
        for (const text of ['', '-', '12a']) expect(s.typePanel('x', text), text).toBe(false);
        expect(s.panel()!.point).toEqual([12.5, 2]);
      },
      escape,
    ]);
  });
});

describe('the length box (D12)', () => {
  it('SC15: runs the line on in the direction of the point given', async () => {
    const c = free();
    const { drawn } = await drive(run('line'), [
      typed('0,0'),
      (s) => {
        s.pick([7, 7], c);
        expect(s.panel()!.fields.map((f) => f.field)).toEqual(['x', 'y', 'length']);
        box('x', '30')(s);
        box('y', '40')(s);
        expect(values(s).length).toBeCloseTo(50, 9);
        // The digits arrive one by one: the direction stays that of 30,40.
        for (const text of ['1', '10', '100']) box('length', text)(s);
        near([values(s).x, values(s).y], [60, 80]);
        expect(s.panel()!.fields.map((f) => f.typed)).toEqual([false, false, true]);
        place(s);
      },
      escape,
    ]);
    near(lineOf(drawn[0]).to, [60, 80]);
  });

  it('SC16: a coordinate typed after a length moves the point again, and the length follows', async () => {
    await drive(run('line'), [
      typed('0,0'),
      (s) => {
        s.pick([3, 4], free());
        box('length', '10')(s);
        box('y', '0')(s);
        near([values(s).x, values(s).y, values(s).length], [6, 0, 6]);
        expect(s.panel()!.fields.map((f) => f.typed)).toEqual([false, true, false]);
      },
      escape,
    ]);
  });

  it('takes no length of 0 or less, and none where the point is the last one', async () => {
    await drive(run('line'), [
      typed('0,0'),
      (s) => {
        s.pick([3, 4], free());
        expect(s.typePanel('length', '0')).toBe(false);
        expect(s.typePanel('length', '-5')).toBe(false);
        box('x', '0')(s);
        box('y', '0')(s);
        expect(s.panel()!.fields.at(-1)).toMatchObject({ field: 'length', enabled: false });
        expect(s.typePanel('length', '5')).toBe(false);
      },
      escape,
    ]);
  });
});

describe('prompts that never ask (SC11, D4, D5)', () => {
  /** Whether a click on a free spot at this prompt waits for coordinates. */
  const asks = async (command: CommandRun): Promise<boolean> => {
    let asked = false;
    await drive(command, [
      (s) => {
        s.pick([1, 2], free());
        asked = s.panel()?.free === true;
        s.escape();
      },
    ]);
    return asked;
  };

  it('asks at a point prompt, and not where the click only shows something or is put elsewhere', async () => {
    const at = (request: object): CommandRun => async (io) => void (await io.point({ prompt: 'x', ...request }));
    expect(await asks(at({}))).toBe(true);
    expect(await asks(at({ indicates: true }))).toBe(false);
    expect(await asks(at({ raw: true }))).toBe(false);
    expect(await asks(at({ constrain: (p: Vec2) => p }))).toBe(false);
    expect(await asks(at({ hold: () => null }))).toBe(false);
    expect(await asks(async (io) => void (await io.area({ prompt: 'x', area: () => 1 })))).toBe(false);
    expect(await asks(async (io) => void (await io.distance({ prompt: 'x', from: [0, 0] })))).toBe(false);
  });

  it("the side of an offset and the corners of a stretch's window are such prompts", async () => {
    const modify = (id: string) => MODIFY_COMMANDS.find((c) => c.id === id)!.run;
    const c = free();
    const { modified } = await drive(modify('offset'), [typed('2'), (s) => s.pick([105, 100], c), (s) => s.pick([105, 90], c), escape]);
    expect(modified).toHaveLength(1);
    expect(await asks(modify('stretch'))).toBe(false);
  });
});

describe('the height and the page', () => {
  it('SC4: Z is asked with X and Y, holds the height before it, and the page hears where the point went', async () => {
    const drawn: { drafts: readonly Draft[]; corners: readonly PlacedCorner[] }[] = [];
    const placed: Vec2[] = [];
    const host: CommandHost = {
      draw: (_, drafts, __, corners) => drawn.push({ drafts, corners: corners ?? [] }),
      modify: () => undefined,
      undo: () => undefined,
      changed: () => undefined,
      last: null,
      selection: new SelectionSet(),
      surveyPoints: () => true,
      placed: (point) => placed.push(point),
    };
    const s = new CommandSession('line', run('line'), host);
    await settle();
    s.pick([1, 1], free());
    expect(s.heightBox()).toEqual({ height: null, typed: false, several: false });
    box('x', '123')(s);
    box('y', '456')(s);
    expect(s.typeHeight('12,5')).toBe(true);
    place(s);
    await settle();
    // The next corner starts at the height of the one before it, and a typed command-line point tells the page nothing.
    s.pick([5, 5], free());
    expect(s.heightBox()?.height).toBe(12.5);
    s.releaseHeld();
    typed('200,456')(s);
    await settle();
    s.escape();
    await s.ended;
    expect(placed).toEqual([[123, 456]]);
    expect(drawn[0].corners[0]).toEqual([123, 456, 12.5]);
    expect(drawn[0].corners[1]).toEqual([200, 456, 12.5]);
    expect(degrees('90')).not.toBeNull();
  });
});
