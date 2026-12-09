import { describe, expect, it } from 'vitest';
import {
  AUTOCAD_PRESET,
  PYTHAGORAS_PRESET,
  clashes,
  formatBinding,
  label,
  parseBinding,
  refusal,
  resolve,
  strokeOf,
  type Binding,
  type Change,
  type KeyEventLike,
  type Platform,
} from './index';

// The keymap engine (PRD docs/mercator_shortcuts_PRD.md): the grammar of §4.1a, D14's key identity, the layers, D15's
// contexts, D18's clashes, D19's reserved keys and the labels.

const event = (key: string, code: string, modifiers: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key,
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...modifiers,
});

const COMMANDS = [
  'palette', 'toggleProperties', 'properties', 'selectAll', 'undo', 'redo', 'toggleGroups', 'erase', 'clipboardCopy',
  'clipboardCut', 'clipboardPaste', 'clipboardCopyBase', 'copyStyle', 'pasteStyle', 'pan', 'move', 'rotate', 'duplicate',
  'layers', 'quickSelect', 'repeat', 'commandLine', 'saveNow', 'openLibrary', 'toggleOsnap', 'toggleLink', 'toggleGrid',
  'toggleOrtho', 'toggleSnap', 'togglePolar', 'toggleOtrack', 'toggleDyn', 'zoomIn', 'zoomOut', 'zoomExtents',
  'pasteOriginal', 'takeCurrentProperties', 'applyCurrentProperties',
].map((id) => ({ id, aliases: [] as string[] }));
const withAliases = COMMANDS.map((c) =>
  c.id === 'move' ? { ...c, aliases: ['M'] } : c.id === 'zoomExtents' ? { ...c, aliases: ['ZE'] } : c,
);
const idle = { typing: false, prompting: false, modal: false };

describe('the stored form (§4.1a)', () => {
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

describe('strokeOf (D14)', () => {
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

  it('Belgian AZERTY: Ctrl on the & key is Digit1 (B2), the letter is the one printed, > is on the ISO key', () => {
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

  it('never makes a stroke of Escape, Enter, Space, Tab or a modifier alone (D20)', () => {
    for (const [key, code] of [['Escape', 'Escape'], ['Enter', 'Enter'], [' ', 'Space'], ['Tab', 'Tab'], ['Control', 'ControlLeft'], ['Shift', 'ShiftLeft']]) {
      expect(strokeOf(event(key, code, { ctrlKey: true }), 'windows')).toBeNull();
    }
  });
});

describe('the presets', () => {
  it.each(['autocad', 'pythagoras'] as const)('%s resolves with no clash', (preset) => {
    for (const platform of ['windows', 'mac', 'linux'] as const) {
      const keymap = resolve({ commands: withAliases, preset, platform });
      expect(clashes(keymap.bindings, COMMANDS.map((c) => c.id))).toEqual([]);
    }
  });

  it('the Pythagoras preset wins a clash with the base: Mod+K is the properties panel (#811 D6), the palette moves', () => {
    const keymap = resolve({ commands: withAliases, preset: 'pythagoras', platform: 'windows' });
    expect(keymap.of('properties').keys).toEqual(['Mod+K']);
    expect(keymap.of('palette').keys).toEqual(['Mod+Shift+K']);
    expect(keymap.of('redo').keys).toEqual(expect.arrayContaining(['Mod+Y', 'Mod+Shift+Z', 'Mod+E']));
    expect(keymap.of('pan').keys).toEqual(['Mod+H']);
    expect(keymap.of('move').aliases).toEqual(['M']);
  });

  it('the AutoCAD preset keeps the base keys and adds its own and its aliases', () => {
    const keymap = resolve({ commands: withAliases, preset: AUTOCAD_PRESET, platform: 'windows' });
    expect(keymap.of('palette').keys).toEqual(['Mod+K']);
    expect(keymap.of('toggleGroups').keys).toEqual(expect.arrayContaining(['Mod+Shift+A', 'Mod+H']));
    expect(keymap.of('toggleOrtho').keys).toEqual(expect.arrayContaining(['F8', 'Mod+L']));
    expect(keymap.of('pan').aliases).toEqual(['P']);
    expect(keymap.of('clipboardPaste').aliases).toEqual(['PASTECLIP']);
    expect(keymap.of('pan').keys).toEqual([]);
  });

  it('both presets carry the gestures of §4.4', () => {
    for (const preset of [AUTOCAD_PRESET, PYTHAGORAS_PRESET]) {
      const keymap = resolve({ commands: withAliases, preset, platform: 'windows' });
      expect(keymap.of('takeCurrentProperties').gestures).toEqual(['Mod+Shift+DoubleClick']);
      expect(keymap.of('applyCurrentProperties').gestures).toEqual(['Shift+DoubleClick']);
      expect(keymap.of('zoomExtents').gestures).toEqual(['DoubleClick']);
    }
  });

  it('takes a preset by its id, and an unknown one falls to Pythagoras (D8)', () => {
    expect(resolve({ commands: [], preset: 'autocad', platform: 'windows' }).of('repeat').keys).toEqual(['Mod+J', 'Mod+M']);
    expect(resolve({ commands: [], preset: 'nope' as 'autocad', platform: 'windows' }).of('pan').keys).toEqual(['Mod+H']);
  });
});

describe("a user's diff (D13)", () => {
  const changes: Change[] = [
    { op: 'add', command: 'move', kind: 'key', value: 'Mod+Shift+M' },
    { op: 'remove', command: 'move', kind: 'key', value: 'Mod+M' },
    { op: 'remove', command: 'move', kind: 'alias', value: 'M' },
    { op: 'add', command: 'move', kind: 'alias', value: 'MV' },
    { op: 'add', command: 'pasteStyle', kind: 'gesture', value: 'Mod+DoubleClick' },
    { op: 'add', command: 'move', kind: 'key', value: 'A' }, // refused: ignored
  ];
  const keymap = resolve({ commands: withAliases, preset: 'pythagoras', changes, platform: 'windows' });

  it('adds and removes keys, aliases and gestures', () => {
    expect(keymap.of('move')).toEqual({ keys: ['Mod+Shift+M'], aliases: ['MV'], gestures: [] });
    expect(keymap.of('pasteStyle').gestures).toEqual(['Mod+DoubleClick']);
  });

  it('a removal of something absent does nothing', () => {
    const same = resolve({
      commands: withAliases,
      preset: 'pythagoras',
      changes: [{ op: 'remove', command: 'move', kind: 'key', value: 'Mod+Q' }],
      platform: 'windows',
    });
    expect(same.of('move').keys).toEqual(['Mod+M']);
  });
});

describe('clashes (D18)', () => {
  it('finds one key on two commands, and a gesture on one target', () => {
    const found = clashes([
      { command: 'move', kind: 'key', value: 'Mod+M' },
      { command: 'repeat', kind: 'key', value: 'Mod+M' },
      { command: 'copyStyle', kind: 'gesture', value: 'Shift+DoubleClick' },
      { command: 'applyCurrentProperties', kind: 'gesture', value: 'Shift+DoubleClick' },
      { command: 'zoomExtents', kind: 'gesture', value: 'DoubleClick' },
      { command: 'select', kind: 'gesture', value: 'DoubleClick' },
    ]);
    expect(found).toEqual([
      { kind: 'key', value: 'Mod+M', commands: ['move', 'repeat'] },
      { kind: 'gesture', value: 'Shift+DoubleClick', commands: ['copyStyle', 'applyCurrentProperties'] },
    ]);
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
    const keymap = resolve({
      commands: withAliases,
      preset: 'pythagoras',
      changes: [{ op: 'add', command: 'rotate', kind: 'key', value: 'Mod+M' }],
      platform: 'windows',
    });
    expect(clashes(keymap.bindings)).toEqual([{ kind: 'key', value: 'Mod+M', commands: ['move', 'rotate'] }]);
    // The later layer is the one that runs.
    expect(keymap.match({ mod: true, shift: false, alt: false, key: 'm' }, idle)).toBe('rotate');
  });
});

describe('reserved keys (D19)', () => {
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

  it('no preset key is reserved on any platform', () => {
    for (const platform of ['windows', 'mac', 'linux'] as const) {
      for (const preset of ['autocad', 'pythagoras'] as const) {
        for (const binding of resolve({ commands: [], preset, platform }).bindings) {
          expect(refusal(binding, platform), `${platform} ${preset} ${binding.value}`).toBeNull();
        }
      }
    }
  });
});

describe('the Mac mapping (D7)', () => {
  it('Mod+H and Mod+M become ⌘⇧H and ⌘⇧M, and a Mac stroke finds them', () => {
    const keymap = resolve({ commands: withAliases, preset: 'pythagoras', platform: 'mac' });
    expect(keymap.of('pan').keys).toEqual(['Mod+Shift+H']);
    expect(keymap.of('move').keys).toEqual(['Mod+Shift+M']);
    expect(keymap.of('rotate').keys).toEqual(['Mod+R']);
    const pressed = strokeOf(event('H', 'KeyH', { metaKey: true, shiftKey: true }), 'mac');
    expect(pressed && keymap.match(pressed, idle)).toBe('pan');
  });

  it('is not applied on Windows', () => {
    expect(resolve({ commands: [], preset: 'pythagoras', platform: 'windows' }).of('pan').keys).toEqual(['Mod+H']);
  });

  it('a removal made on a Mac, of the ⌘⇧H it showed, removes the preset key it stands for', () => {
    const changes = [{ op: 'remove', kind: 'key', command: 'pan', value: 'Mod+Shift+H' }] as const;
    expect(resolve({ commands: [], preset: 'pythagoras', changes, platform: 'mac' }).of('pan').keys).toEqual([]);
  });
});

describe('match (D9, D15)', () => {
  const keymap = resolve({ commands: withAliases, preset: 'pythagoras', platform: 'windows' });
  const press = (e: KeyEventLike, context = idle) => {
    const s = strokeOf(e, 'windows');
    return s === null ? null : keymap.match(s, context);
  };

  it('runs a chord while idle', () => {
    expect(press(event('c', 'KeyC', { ctrlKey: true }))).toBe('clipboardCopy');
    expect(press(event('1', 'Digit1', { ctrlKey: true }))).toBe('toggleProperties');
  });

  it('in a text field only the palette, the properties toggle and the function keys act', () => {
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
