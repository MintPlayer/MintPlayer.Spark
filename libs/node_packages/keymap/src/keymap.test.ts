import { describe, expect, it } from 'vitest';
import {
  clashes,
  detectPlatform,
  formatBinding,
  label,
  parseBinding,
  refusal,
  resolve,
  strokeOf,
  strokeOfDoubleClick,
  type Binding,
  type Change,
  type KeyEventLike,
  type Platform,
} from './index';
import { keymapOf, RULES } from './testing/drawing-app';

const event = (key: string, code: string, modifiers: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key,
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...modifiers,
});

const idle = { typing: false, prompting: false, modal: false };

describe('the stored form', () => {
  it.each([
    ['key', 'Mod+Shift+M'],
    ['key', 'Mod++'],
    ['key', '>'],
    ['key', 'F3'],
    ['key', 'Delete'],
    ['key', 'Mod+Digit1'],
    ['gesture', 'Mod+Shift+Alt+DoubleClick'],
    ['gesture', 'DoubleClick'],
    ['alias', 'PL'],
  ] as const)('accepts %s %s and writes it back unchanged', (kind, value) => {
    const parsed = parseBinding(kind, value);
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.stroke) expect(formatBinding(parsed.stroke)).toBe(value);
  });

  it.each([
    ['key', 'A'],
    ['key', 'Shift+A'],
    ['key', 'Digit1'],
    ['key', 'Mod+1'],
    ['key', 'Escape'],
    ['key', 'Mod+Enter'],
    ['key', 'Mod+Space'],
    ['key', 'Shift+>'],
    ['key', 'Shift+Mod+A'],
    ['key', 'F13'],
    ['key', ''],
    ['alias', '3D'],
    ['alias', 'pl'],
    ['gesture', 'Click'],
    ['gesture', 'Shift+Mod+DoubleClick'],
  ] as const)('refuses %s %s with a reason', (kind, value) => {
    const parsed = parseBinding(kind, value);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason.length).toBeGreaterThan(0);
  });

  it('stores a letter in capitals', () => {
    expect(parseBinding('key', 'Mod+m')).toMatchObject({ ok: true, value: 'Mod+M' });
  });
});

describe('strokeOf', () => {
  const stroke = (e: KeyEventLike, platform: Platform = 'windows') => {
    const s = strokeOf(e, platform);
    return s === null ? null : formatBinding(s);
  };

  it('US QWERTY: letters by key, digits by code, punctuation by character', () => {
    expect(stroke(event('z', 'KeyZ', { ctrlKey: true }))).toBe('Mod+Z');
    expect(stroke(event('Z', 'KeyZ', { ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+Z');
    expect(stroke(event('1', 'Digit1', { ctrlKey: true }))).toBe('Mod+Digit1');
    expect(stroke(event('>', 'Period', { shiftKey: true }))).toBe('>');
    expect(stroke(event('-', 'Minus'))).toBe('-');
    expect(stroke(event('F3', 'F3'))).toBe('F3');
    expect(stroke(event('Delete', 'Delete'))).toBe('Delete');
    expect(stroke(event('+', 'Equal', { ctrlKey: true, shiftKey: true }))).toBe('Mod++');
  });

  it('Belgian AZERTY: Ctrl on the & key is Digit1, the letter is the one printed, > is on the ISO key', () => {
    expect(stroke(event('&', 'Digit1', { ctrlKey: true }))).toBe('Mod+Digit1');
    expect(stroke(event('z', 'KeyW', { ctrlKey: true }))).toBe('Mod+Z');
    expect(stroke(event('>', 'IntlBackslash', { shiftKey: true }))).toBe('>');
    expect(stroke(event('<', 'IntlBackslash'))).toBe('<');
  });

  it('counts the keypad digits as the row digits', () => {
    expect(stroke(event('3', 'Numpad3', { ctrlKey: true }))).toBe('Mod+Digit3');
    expect(stroke(event('End', 'Numpad1'))).toBe('End');
  });

  it('a layout with no Latin letters matches a letter by code', () => {
    expect(stroke(event('я', 'KeyZ', { ctrlKey: true }))).toBe('Mod+Z');
    expect(stroke(event('ù', 'Quote', { ctrlKey: true }))).toBeNull();
  });

  it('AltGr is typing: Chrome (ctrl + alt + AltGraph state), Firefox (AltGraph only), Windows without the state', () => {
    const state = (on: boolean) => (name: string) => on && name === 'AltGraph';
    expect(strokeOf({ ...event('@', 'Digit2', { ctrlKey: true, altKey: true }), getModifierState: state(true) }, 'windows')).toBeNull();
    expect(strokeOf({ ...event('@', 'Digit2'), getModifierState: state(true) }, 'windows')).toBeNull();
    expect(strokeOf(event('€', 'KeyE', { ctrlKey: true, altKey: true }), 'windows')).toBeNull();
    expect(strokeOf(event('{', 'Digit7', { ctrlKey: true, altKey: true }), 'windows')).toBeNull();
    // Ctrl+Alt+letter on its own is still a chord.
    expect(stroke(event('m', 'KeyM', { ctrlKey: true, altKey: true }))).toBe('Mod+Alt+M');
  });

  it('a Mac: Mod is the command key, Control is no chord, Option is matched by code', () => {
    expect(stroke(event('z', 'KeyZ', { metaKey: true }), 'mac')).toBe('Mod+Z');
    expect(stroke(event('z', 'KeyZ', { ctrlKey: true }), 'mac')).toBeNull();
    expect(stroke(event('Ω', 'KeyZ', { metaKey: true, altKey: true }), 'mac')).toBe('Mod+Alt+Z');
    expect(stroke(event('≠', 'Equal', { altKey: true }), 'mac')).toBe('Alt+=');
    expect(stroke(event('1', 'Digit1', { metaKey: true }), 'mac')).toBe('Mod+Digit1');
  });

  it('Windows and Linux: the Windows/Super key is no Mod', () => {
    expect(stroke(event('z', 'KeyZ', { metaKey: true }))).toBeNull();
    expect(stroke(event('z', 'KeyZ', { ctrlKey: true }), 'linux')).toBe('Mod+Z');
  });

  it('never makes a stroke of Escape, Enter, Space, Tab or a modifier alone', () => {
    for (const [key, code] of [['Escape', 'Escape'], ['Enter', 'Enter'], [' ', 'Space'], ['Tab', 'Tab'], ['Control', 'ControlLeft'], ['Shift', 'ShiftLeft']]) {
      expect(strokeOf(event(key, code, { ctrlKey: true }), 'windows')).toBeNull();
    }
  });
});

describe('strokeOfDoubleClick', () => {
  it('takes the platform primary modifier as Mod', () => {
    const event = { ctrlKey: true, metaKey: false, shiftKey: true, altKey: false };
    expect(strokeOfDoubleClick(event, 'windows')).toEqual({ mod: true, shift: true, alt: false, key: 'doubleclick' });
    expect(strokeOfDoubleClick(event, 'mac')).toEqual({ mod: false, shift: true, alt: false, key: 'doubleclick' });
    expect(strokeOfDoubleClick({ ...event, ctrlKey: false, metaKey: true }, 'mac').mod).toBe(true);
  });
});

describe('detectPlatform', () => {
  it('reads userAgentData first, then navigator.platform', () => {
    expect(detectPlatform({ userAgentData: { platform: 'macOS' }, platform: 'Win32' })).toBe('mac');
    expect(detectPlatform({ platform: 'Win32' })).toBe('windows');
    expect(detectPlatform({ platform: 'MacIntel' })).toBe('mac');
    expect(detectPlatform({ platform: 'Linux x86_64' })).toBe('linux');
    expect(detectPlatform({})).toBe('linux');
  });
});

describe('the layers', () => {
  it('a preset wins a clash with the base, which keeps its other bindings', () => {
    const keymap = keymapOf();
    expect(keymap.of('properties').keys).toEqual(['Mod+K']);
    expect(keymap.of('palette').keys).toEqual(['Mod+Shift+K']);
    expect(keymap.of('move')).toEqual({ keys: ['Mod+M'], aliases: ['M'], gestures: [] });
    expect(clashes(keymap.bindings, [], RULES)).toEqual([]);
  });

  it('needs no more than commands and a preset', () => {
    const keymap = resolve({ commands: [{ id: 'save', aliases: ['s'] }], preset: { id: 'p', bindings: [{ command: 'save', kind: 'key', value: 'Mod+S' }] }, platform: 'linux' });
    expect(keymap.of('save')).toEqual({ keys: ['Mod+S'], aliases: ['S'], gestures: [] });
  });
});

describe("a user's diff", () => {
  const changes: Change[] = [
    { op: 'add', command: 'move', kind: 'key', value: 'Mod+Shift+M' },
    { op: 'remove', command: 'move', kind: 'key', value: 'Mod+M' },
    { op: 'remove', command: 'move', kind: 'alias', value: 'M' },
    { op: 'add', command: 'move', kind: 'alias', value: 'MV' },
    { op: 'add', command: 'pasteStyle', kind: 'gesture', value: 'Mod+DoubleClick' },
    { op: 'add', command: 'move', kind: 'key', value: 'A' }, // refused: ignored
  ];
  const keymap = keymapOf({ changes });

  it('adds and removes keys, aliases and gestures', () => {
    expect(keymap.of('move')).toEqual({ keys: ['Mod+Shift+M'], aliases: ['MV'], gestures: [] });
    expect(keymap.of('pasteStyle').gestures).toEqual(['Mod+DoubleClick']);
  });

  it('a removal of something absent does nothing', () => {
    const same = keymapOf({ changes: [{ op: 'remove', command: 'move', kind: 'key', value: 'Mod+Q' }] });
    expect(same.of('move').keys).toEqual(['Mod+M']);
  });
});

describe('clashes', () => {
  it('finds one key on two commands, and a gesture on one target', () => {
    const bindings: Binding[] = [
      { command: 'move', kind: 'key', value: 'Mod+M' },
      { command: 'repeat', kind: 'key', value: 'Mod+M' },
      { command: 'copyStyle', kind: 'gesture', value: 'Shift+DoubleClick' },
      { command: 'applyCurrentProperties', kind: 'gesture', value: 'Shift+DoubleClick' },
      { command: 'zoomExtents', kind: 'gesture', value: 'DoubleClick' },
      { command: 'select', kind: 'gesture', value: 'DoubleClick' },
    ];
    const both = [
      { kind: 'key', value: 'Mod+M', commands: ['move', 'repeat'] },
      { kind: 'gesture', value: 'Shift+DoubleClick', commands: ['copyStyle', 'applyCurrentProperties'] },
    ];
    expect(clashes(bindings, [], RULES)).toEqual(both);
    // An app without targets has one double click.
    expect(clashes(bindings)).toEqual([...both, { kind: 'gesture', value: 'DoubleClick', commands: ['zoomExtents', 'select'] }]);
  });

  it('finds an alias that equals another command id or alias, and not one that repeats its own id', () => {
    const bindings: Binding[] = [
      { command: 'move', kind: 'alias', value: 'COPY' },
      { command: 'rotate', kind: 'alias', value: 'RO' },
      { command: 'scale', kind: 'alias', value: 'RO' },
      { command: 'line', kind: 'alias', value: 'LINE' },
    ];
    const found = clashes(bindings, ['copy', 'line']);
    expect(found).toEqual([
      { kind: 'alias', value: 'COPY', commands: ['move', 'copy'] },
      { kind: 'alias', value: 'RO', commands: ['rotate', 'scale'] },
    ]);
  });

  it('shows a user clash in the resolved bindings', () => {
    const keymap = keymapOf({ changes: [{ op: 'add', command: 'rotate', kind: 'key', value: 'Mod+M' }] });
    expect(clashes(keymap.bindings)).toEqual([{ kind: 'key', value: 'Mod+M', commands: ['move', 'rotate'] }]);
    // The later layer is the one that runs.
    expect(keymap.match({ mod: true, shift: false, alt: false, key: 'm' }, idle)).toBe('rotate');
  });
});

describe('reserved keys', () => {
  it.each([
    ['windows', 'Mod+N'],
    ['windows', 'Mod+Shift+T'],
    ['windows', 'Mod+PageDown'],
    ['windows', 'Alt+F4'],
    ['windows', 'Mod+Shift+Q'],
    ['linux', 'Mod+Q'],
    ['mac', 'Mod+Q'],
    ['mac', 'Mod+Shift+N'],
    ['mac', 'Mod+{'],
    ['mac', 'Mod+Shift+Digit4'],
  ] as const)('%s refuses %s', (platform, value) => {
    expect(refusal({ kind: 'key', value }, platform)).not.toBeNull();
  });

  it.each([
    ['windows', 'Mod+H'],
    ['windows', 'Mod+M'],
    ['windows', 'Mod+Shift+K'],
    ['linux', 'Mod+Shift+Q'],
    ['mac', 'Mod+Shift+H'],
    ['mac', 'Mod+Digit1'],
  ] as const)('%s accepts %s', (platform, value) => {
    expect(refusal({ kind: 'key', value }, platform)).toBeNull();
  });

  it("a Mac's Mod+M is judged as the ⌘⇧M it becomes", () => {
    expect(refusal({ kind: 'key', value: 'Mod+M' }, 'mac')).toBeNull();
  });

  it('gives the grammar reason for an invalid binding, and lets aliases and gestures through', () => {
    expect(refusal({ kind: 'key', value: 'A' }, 'windows')).toMatch(/letter/i);
    expect(refusal({ kind: 'alias', value: 'PL' }, 'windows')).toBeNull();
    expect(refusal({ kind: 'gesture', value: 'Alt+DoubleClick' }, 'linux')).toBeNull();
  });

});

describe('the Mac mapping', () => {
  it('Mod+H and Mod+M become ⌘⇧H and ⌘⇧M, and a Mac stroke finds them', () => {
    const keymap = keymapOf({ platform: 'mac' });
    expect(keymap.of('pan').keys).toEqual(['Mod+Shift+H']);
    expect(keymap.of('move').keys).toEqual(['Mod+Shift+M']);
    expect(keymap.of('rotate').keys).toEqual(['Mod+R']);
    const pressed = strokeOf(event('H', 'KeyH', { metaKey: true, shiftKey: true }), 'mac');
    expect(pressed && keymap.match(pressed, idle)).toBe('pan');
  });

  it('is not applied on Windows', () => {
    expect(keymapOf().of('pan').keys).toEqual(['Mod+H']);
  });

  it('a removal made on a Mac, of the ⌘⇧H it showed, removes the preset key it stands for', () => {
    const changes = [{ op: 'remove', kind: 'key', command: 'pan', value: 'Mod+Shift+H' }] as const;
    expect(keymapOf({ changes, platform: 'mac' }).of('pan').keys).toEqual([]);
  });
});

describe('match', () => {
  const keymap = keymapOf();
  const press = (e: KeyEventLike, context = idle) => {
    const s = strokeOf(e, 'windows');
    return s === null ? null : keymap.match(s, context);
  };

  it('runs a chord while idle', () => {
    expect(press(event('c', 'KeyC', { ctrlKey: true }))).toBe('clipboardCopy');
    expect(press(event('1', 'Digit1', { ctrlKey: true }))).toBe('toggleProperties');
  });

  it('in a text field only the commands that say so and the function keys act', () => {
    const typing = { ...idle, typing: true };
    expect(press(event('K', 'KeyK', { ctrlKey: true, shiftKey: true }), typing)).toBe('palette');
    expect(press(event('&', 'Digit1', { ctrlKey: true }), typing)).toBe('toggleProperties');
    expect(press(event('c', 'KeyC', { ctrlKey: true }), typing)).toBeNull();
    expect(press(event('z', 'KeyZ', { ctrlKey: true }), typing)).toBeNull();
  });

  it('a function key acts while the command line has the focus, as F8 does in AutoCAD (a field has no use for it)', () => {
    expect(press(event('F8', 'F8'), { ...idle, typing: true, prompting: true })).toBe('toggleOrtho');
    expect(press(event('F3', 'F3'), { ...idle, typing: true })).toBe('toggleOsnap');
  });

  it('while a modal is open nothing acts', () => {
    expect(press(event('K', 'KeyK', { ctrlKey: true, shiftKey: true }), { ...idle, modal: true })).toBeNull();
  });

  it('bare punctuation acts only when idle: it types during a prompt', () => {
    expect(press(event('-', 'Minus'))).toBe('zoomExtents');
    expect(press(event('>', 'Period', { shiftKey: true }))).toBe('zoomIn');
    expect(press(event('-', 'Minus'), { ...idle, prompting: true })).toBeNull();
    expect(press(event('<', 'Comma', { shiftKey: true }), { ...idle, prompting: true })).toBeNull();
  });

  it('pan and the clipboard need idle; undo and the drafting toggles act during a command', () => {
    const prompting = { ...idle, prompting: true };
    expect(press(event('h', 'KeyH', { ctrlKey: true }), prompting)).toBeNull();
    expect(press(event('v', 'KeyV', { ctrlKey: true }), prompting)).toBeNull();
    expect(press(event('z', 'KeyZ', { ctrlKey: true }), prompting)).toBe('undo');
    expect(press(event('F8', 'F8'), prompting)).toBe('toggleOrtho');
    expect(press(event('m', 'KeyM', { ctrlKey: true }), prompting)).toBe('move');
  });

  it('without rules, a command acts during a prompt but not in a field, and a gesture acts anywhere', () => {
    const plain = keymapOf({ rules: undefined });
    const palette = { mod: true, shift: true, alt: false, key: 'k' };
    expect(plain.match(palette, { ...idle, prompting: true })).toBe('palette');
    expect(plain.match(palette, { ...idle, typing: true })).toBeNull();
    const double = { mod: false, shift: false, alt: false, key: 'doubleclick' };
    expect(plain.match(double, { ...idle, target: 'shape' })).toBe('zoomExtents');
  });

  it('a gesture acts only while idle, and on its own target', () => {
    const double = { mod: false, shift: false, alt: false, key: 'doubleclick' };
    expect(keymap.match(double, { ...idle, target: 'nothing' })).toBe('zoomExtents');
    expect(keymap.match(double, { ...idle, target: 'shape' })).toBeNull();
    expect(keymap.match(double, { ...idle, prompting: true })).toBeNull();
    const take = { mod: true, shift: true, alt: false, key: 'doubleclick' };
    expect(keymap.match(take, { ...idle, target: 'shape' })).toBe('takeCurrentProperties');
  });
});

describe('label', () => {
  const chord: Binding = { command: 'move', kind: 'key', value: 'Mod+Shift+M' };
  const double: Binding = { command: 'x', kind: 'gesture', value: 'Mod+Shift+DoubleClick' };

  it('Windows and Linux in three languages', () => {
    expect(label(chord, 'windows', 'en')).toBe('Ctrl+Shift+M');
    expect(label(chord, 'linux', 'nl')).toBe('Ctrl+Shift+M');
    expect(label(chord, 'windows', 'fr')).toBe('Ctrl+Maj+M');
    expect(label(double, 'windows', 'en')).toBe('Ctrl+Shift+double click');
    expect(label(double, 'windows', 'fr')).toBe('Ctrl+Maj+double-clic');
    expect(label(double, 'windows', 'nl')).toBe('Ctrl+Shift+dubbelklik');
  });

  it('a Mac uses the symbols', () => {
    expect(label(chord, 'mac', 'en')).toBe('⌘⇧M');
    expect(label({ command: 'x', kind: 'key', value: 'Mod+Alt+K' }, 'mac', 'fr')).toBe('⌘⌥K');
    expect(label(double, 'mac', 'en')).toBe('⌘⇧ double click');
    expect(label({ command: 'x', kind: 'gesture', value: 'DoubleClick' }, 'mac', 'nl')).toBe('dubbelklik');
  });

  it('shows a digit as itself, and the other keys as written', () => {
    expect(label({ command: 'x', kind: 'key', value: 'Mod+Digit1' }, 'windows', 'en')).toBe('Ctrl+1');
    expect(label({ command: 'x', kind: 'key', value: 'Mod++' }, 'windows', 'en')).toBe('Ctrl++');
    expect(label({ command: 'x', kind: 'key', value: 'F3' }, 'mac', 'en')).toBe('F3');
    expect(label({ command: 'x', kind: 'key', value: 'Delete' }, 'windows', 'fr')).toBe('Suppr');
    expect(label({ command: 'x', kind: 'alias', value: 'PL' }, 'windows', 'en')).toBe('PL');
    expect(label(chord, 'windows', 'de')).toBe('Ctrl+Shift+M');
  });
});
