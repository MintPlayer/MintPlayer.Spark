import type { PlayNote } from '@mintplayer/music-model';
import type { Description } from '@mintplayer/music-notation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorService } from './editor.service';
import { keyOf } from './midi-keyboard';
import type { PlayerService } from './player.service';
import { soundingAt } from './player.service';
import { isElsewhere, press, pressAnywhere } from './shortcuts';
import { fill, inWords } from './words';

const key = (name: string, more: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: name, bubbles: true, ...more });

describe('the keyboard', () => {
  afterEach(() => document.body.replaceChildren());
  const onStaff = { string: () => null };

  it('types frets on a string, and plays with letters there', () => {
    const editor = {
      string: () => 2, digit: vi.fn(), letter: vi.fn(), chooseLength: vi.fn(), walkString: vi.fn(), moveString: vi.fn(), raise: vi.fn(), toggleTechnique: vi.fn(),
      stepLength: vi.fn(), walk: vi.fn(),
    };
    const does = (event: KeyboardEvent) => press(event, editor as unknown as EditorService, {} as PlayerService);
    for (const digit of ['7', '0']) expect(does(key(digit))).toBe(true);
    does(key('ArrowUp'));
    does(key('ArrowDown', { shiftKey: true }));
    does(key('ArrowUp', { shiftKey: true, altKey: true }));
    does(key('+'));
    does(key('ArrowRight'));
    for (const [name, shiftKey] of [['h', false], ['S', true], ['b', false], ['p', false]] as const) does(key(name, { shiftKey }));
    expect(does(key('c'))).toBe(false);
    expect(editor.digit.mock.calls).toEqual([[7], [0]]);
    expect(editor.walkString.mock.calls).toEqual([[-1]]);
    expect(editor.raise.mock.calls).toEqual([[-1, 'semitone']]);
    expect(editor.moveString.mock.calls).toEqual([[-1]]);
    expect(editor.stepLength.mock.calls).toEqual([[1]]);
    expect(editor.walk).toHaveBeenCalledOnce();
    expect(editor.toggleTechnique.mock.calls).toEqual([['hammer'], ['shift'], ['bend'], ['mute']]);
    expect([editor.letter.mock.calls, editor.chooseLength.mock.calls]).toEqual([[], []]);
  });

  it('writes letters, and adds to the chord with Shift', () => {
    const editor = { ...onStaff, letter: vi.fn() };
    expect(press(key('c'), editor as unknown as EditorService, {} as PlayerService)).toBe(true);
    press(key('A', { shiftKey: true }), editor as unknown as EditorService, {} as PlayerService);
    expect(editor.letter.mock.calls).toEqual([
      [0, false],
      [5, true],
    ]);
  });

  it('leaves the browser its own shortcuts', () => {
    const editor = { ...onStaff, letter: vi.fn(), undo: vi.fn() };
    expect(press(key('c', { ctrlKey: true }), editor as unknown as EditorService, {} as PlayerService)).toBe(false);
    expect(press(key('F5'), editor as unknown as EditorService, {} as PlayerService)).toBe(false);
    expect(press(key('z', { ctrlKey: true }), editor as unknown as EditorService, {} as PlayerService)).toBe(true);
    expect(editor.letter).not.toHaveBeenCalled();
    expect(editor.undo).toHaveBeenCalledOnce();
  });

  it('writes no letters outside the staff, but plays and undoes there', () => {
    const editor = { letter: vi.fn(), undo: vi.fn(), playFromCaret: vi.fn() };
    const player = { isPlaying: () => false, state: () => 'stopped' };
    const does = (event: KeyboardEvent) => pressAnywhere(event, editor as unknown as EditorService, player as unknown as PlayerService);
    expect([does(key('c')), does(key('z', { ctrlKey: true })), does(key(' '))]).toEqual([false, true, true]);
    expect(editor.letter).not.toHaveBeenCalled();
    expect(editor.playFromCaret).toHaveBeenCalledOnce();
  });

  it('stays out of fields, and lets Space press the button that has the focus', () => {
    const [field, button] = [document.createElement('input'), document.createElement('button')];
    document.body.append(field, button);
    const seen: boolean[] = [];
    document.body.addEventListener('keydown', (event) => seen.push(isElsewhere(event)));
    field.dispatchEvent(key('c'));
    button.dispatchEvent(key(' '));
    button.dispatchEvent(key('c'));
    expect(seen).toEqual([true, true, false]);
  });
});

describe('a MIDI keyboard', () => {
  it('says which key goes down or up, on any channel', () => {
    expect(keyOf([0x93, 60, 100])).toEqual({ key: 60, isDown: true, velocity: 100 });
    expect(keyOf([0x80, 60, 0])).toEqual({ key: 60, isDown: false, velocity: 0 });
  });

  it('may say that a key is let go as a note without velocity', () => {
    expect(keyOf([0x90, 60, 0])).toEqual({ key: 60, isDown: false, velocity: 0 });
  });

  it('is not listened to for anything else', () => {
    expect(keyOf([0xb0, 64, 127])).toBeNull();
    expect(keyOf([0xf8])).toBeNull();
    expect(keyOf(null)).toBeNull();
  });
});

describe('what sounds', () => {
  const note = (event: string, at: number, length: number): PlayNote => ({ track: 't', event, midi: 60, at, length, velocity: 80 });
  const notes = [note('long', 0, 4), note('a', 0, 1), note('b', 1, 1), note('c', 2, 1)];

  it('is every note that has begun and has not ended, long ones too', () => {
    expect([...soundingAt(notes, 1, 4)]).toEqual(['long', 'b']);
    expect([...soundingAt(notes, 2.5, 4)]).toEqual(['long', 'c']);
    expect([...soundingAt(notes, 4, 4)]).toEqual([]);
  });
});

describe('the staff in words', () => {
  // The key itself stands for its text, but for those that take values.
  const texts: Record<string, string> = { 'app.say.place': 'bar {bar}, beat {beat}', 'app.say.staff': 'staff {staff}', 'app.say.bar': 'bar {bar}' };
  const t = (name: string): string => texts[name] ?? name.split('.').slice(1).join('.');
  const where = { track: 't', trackName: 'Piano', staff: 1, staves: 2, bar: 3 };

  it('fills in values, and leaves what it does not know', () => {
    expect(fill('{a} and {b}', { a: 1 })).toBe('1 and {b}');
  });

  it('says a note with its length and place', () => {
    const pitch = { step: 3, alter: 1, octave: 4 };
    const description: Description = {
      ...where,
      kind: 'note',
      event: 'e',
      voice: 0,
      beat: 7 / 3,
      pitches: [{ written: pitch, sounding: pitch }],
      value: 4,
      dots: 1,
      wholeBar: false,
      tied: { from: false, to: true },
      tuplet: null,
    };
    expect(inWords(description, t)).toBe('pitch.3 alter.sharp 4, value.4 say.dotted, say.tied, bar 3, beat 2.33, staff 2');
  });

  it('says the staff only where there are more', () => {
    const pitch = { step: 0, alter: 0, octave: 4 };
    const description: Description = { ...where, staff: 0, staves: 1, kind: 'empty', voice: 0, beat: 1, pitch: { written: pitch, sounding: pitch } };
    expect(inWords(description, t)).toBe('bar 3, beat 1');
  });
});
