import { describe, expect, it } from 'vitest';
import type { Change, Platform } from '@mintplayer/keymap';
import { resolveKeymap } from '@mintplayer/mercator-core';
import { commandOfGesture, commandOfKey, commandOfTyped, isNativeClipboardKey, panToggled, type DispatchState } from './keymap-dispatch';
import { VIEWER_COMMANDS } from './viewer-commands';

const keymapOf = (preset: 'autocad' | 'pythagoras', changes: Change[] = [], platform: Platform = 'windows') =>
  resolveKeymap({ commands: VIEWER_COMMANDS.map(({ id, aliases }) => ({ id, aliases })), preset, changes, platform });

const idle: DispatchState = { typing: false, prompting: false, modal: false };
const key = (init: Partial<KeyboardEventInit> & { key: string; code?: string }) =>
  ({ code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...init }) as KeyboardEvent;

/** PRD §4.2, D9, D14, D15: the context decides whether a key acts. */
describe('commandOfKey', () => {
  const pythagoras = keymapOf('pythagoras');

  it('runs a chord, and Ctrl+1 on AZERTY (key "&", code Digit1)', () => {
    expect(commandOfKey(pythagoras, key({ key: 'h', code: 'KeyH', ctrlKey: true }), idle)).toBe('pan');
    expect(commandOfKey(pythagoras, key({ key: '&', code: 'Digit1', ctrlKey: true }), idle)).toBe('toggleProperties');
  });

  it('lets bare punctuation act only when idle and not typing', () => {
    expect(commandOfKey(pythagoras, key({ key: '-', code: 'Minus' }), idle)).toBe('zoomExtents');
    expect(commandOfKey(pythagoras, key({ key: '-', code: 'Minus' }), { ...idle, typing: true })).toBeNull();
    expect(commandOfKey(pythagoras, key({ key: '-', code: 'Minus' }), { ...idle, prompting: true })).toBeNull();
  });

  it('leaves the keys of a text field to the field, except the palette and the properties', () => {
    const typing = { ...idle, typing: true };
    expect(commandOfKey(pythagoras, key({ key: 'c', code: 'KeyC', ctrlKey: true }), typing)).toBeNull();
    expect(commandOfKey(pythagoras, key({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }), typing)).toBe('palette');
    expect(commandOfKey(pythagoras, key({ key: '1', code: 'Digit1', ctrlKey: true }), typing)).toBe('toggleProperties');
  });

  it('undoes and redoes from the command line while nothing is typed in it, and leaves it its other keys', () => {
    const line = { ...idle, typing: true, emptyLine: true };
    expect(commandOfKey(pythagoras, key({ key: 'z', code: 'KeyZ', ctrlKey: true }), line)).toBe('undo');
    expect(commandOfKey(pythagoras, key({ key: 'z', code: 'KeyZ', ctrlKey: true }), { ...line, emptyLine: false })).toBeNull();
    expect(commandOfKey(pythagoras, key({ key: 'v', code: 'KeyV', ctrlKey: true }), line)).toBeNull();
    expect(commandOfKey(pythagoras, key({ key: '-', code: 'Minus' }), line)).toBeNull();
  });

  it('runs idle-only commands only when idle, and undo during a prompt', () => {
    const prompting = { ...idle, prompting: true };
    expect(commandOfKey(pythagoras, key({ key: 'a', code: 'KeyA', ctrlKey: true }), prompting)).toBeNull();
    expect(commandOfKey(pythagoras, key({ key: 'z', code: 'KeyZ', ctrlKey: true }), prompting)).toBe('undo');
  });

  it('acts on nothing while a dialog is open', () => {
    expect(commandOfKey(pythagoras, key({ key: 'z', code: 'KeyZ', ctrlKey: true }), { ...idle, modal: true })).toBeNull();
  });

  it('treats AltGr as typing, never a chord', () => {
    const altGr = { ...key({ key: '@', code: 'Digit0', ctrlKey: true, altKey: true }), getModifierState: (n: string) => n === 'AltGraph' } as KeyboardEvent;
    expect(commandOfKey(pythagoras, altGr, idle)).toBeNull();
  });

  it('uses the other preset, and ⌘ on a Mac', () => {
    expect(commandOfKey(keymapOf('autocad'), key({ key: 'h', code: 'KeyH', ctrlKey: true }), idle)).toBe('toggleGroups');
    expect(commandOfKey(keymapOf('pythagoras', [], 'mac'), key({ key: 'c', code: 'KeyC', metaKey: true }), idle)).toBe('clipboardCopy');
  });

  it('does not run an unbound key', () => {
    expect(commandOfKey(pythagoras, key({ key: 'j', code: 'KeyJ', ctrlKey: true }), idle)).toBeNull();
  });
});

/** docs/mercator_lasso_select_PRD.md D11: Lasso, Add and Remove are commands without a key; Add and Remove are touch-only. */
describe('the pointer commands', () => {
  it('lists lasso, selectAdd and selectRemove, the last two touch-only, and binds none in either preset', () => {
    for (const id of ['lasso', 'selectAdd', 'selectRemove']) {
      expect(VIEWER_COMMANDS.some((c) => c.id === id)).toBe(true);
      for (const preset of ['autocad', 'pythagoras'] as const) {
        expect(keymapOf(preset).bindings.some((b) => b.command === id)).toBe(false);
      }
    }
    expect(VIEWER_COMMANDS.find((c) => c.id === 'lasso')?.touchOnly).toBeUndefined();
    expect(VIEWER_COMMANDS.find((c) => c.id === 'selectAdd')?.touchOnly).toBe(true);
    expect(VIEWER_COMMANDS.find((c) => c.id === 'selectRemove')?.touchOnly).toBe(true);
  });
});

/** D4: the Pan key switches and never cancels. */
describe('panToggled', () => {
  it('toggles between Select and Pan, and does nothing while a command runs', () => {
    expect(panToggled('select', false)).toBe('pan');
    expect(panToggled('pan', false)).toBe('select');
    expect(panToggled('select', true)).toBeNull();
    expect(panToggled('pan', true)).toBeNull();
  });

  it('goes back to Lasso when that was armed before Pan (lasso PRD D12)', () => {
    expect(panToggled('lasso', false, 'lasso')).toBe('pan');
    expect(panToggled('pan', false, 'lasso')).toBe('lasso');
  });
});

/** The browser's own clipboard events and the keymap's Mod+C/X/V must not both act. */
describe('isNativeClipboardKey', () => {
  const keymap = keymapOf('pythagoras');

  it('is true for the native chord of the clipboard command, and false for any other key', () => {
    expect(isNativeClipboardKey(keymap, key({ key: 'v', code: 'KeyV', ctrlKey: true }), 'clipboardPaste')).toBe(true);
    expect(isNativeClipboardKey(keymap, key({ key: 'c', code: 'KeyC', ctrlKey: true }), 'clipboardCopy')).toBe(true);
    expect(isNativeClipboardKey(keymap, key({ key: 'j', code: 'KeyJ', ctrlKey: true }), 'clipboardPaste')).toBe(false);
    expect(isNativeClipboardKey(keymap, key({ key: 'v', code: 'KeyV', ctrlKey: true, shiftKey: true }), 'clipboardPaste')).toBe(false);
    expect(isNativeClipboardKey(keymap, key({ key: 'z', code: 'KeyZ', ctrlKey: true }), 'undo')).toBe(false);
  });
});

/** D28, §4.4: the gesture's choice. */
describe('commandOfGesture', () => {
  const keymap = keymapOf('pythagoras');
  const click = (init: Partial<MouseEvent>) => ({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init });

  it('takes the current properties on Ctrl+Shift, applies them on Shift, on a shape', () => {
    expect(commandOfGesture(keymap, click({ ctrlKey: true, shiftKey: true }), true, false)).toBe('takeCurrentProperties');
    expect(commandOfGesture(keymap, click({ shiftKey: true }), true, false)).toBe('applyCurrentProperties');
  });

  it('binds nothing to Ctrl+double click, and nothing to a plain one on a shape', () => {
    expect(commandOfGesture(keymap, click({ ctrlKey: true }), true, false)).toBeNull();
    expect(commandOfGesture(keymap, click({}), true, false)).toBeNull();
  });

  it('zooms to the extents on nothing, and runs no other gesture there', () => {
    expect(commandOfGesture(keymap, click({}), false, false)).toBe('zoomExtents');
    expect(commandOfGesture(keymap, click({ shiftKey: true }), false, false)).toBeNull();
  });

  it('does nothing while a command runs', () => {
    expect(commandOfGesture(keymap, click({ shiftKey: true }), true, true)).toBeNull();
    expect(commandOfGesture(keymap, click({}), false, true)).toBeNull();
  });

  it('follows a rebound gesture', () => {
    const rebound = keymapOf('pythagoras', [{ op: 'add', command: 'pasteStyle', kind: 'gesture', value: 'Alt+DoubleClick' }]);
    expect(commandOfGesture(rebound, click({ altKey: true }), true, false)).toBe('pasteStyle');
    expect(commandOfGesture(rebound, click({ altKey: true }), false, false)).toBeNull();
  });

  it('uses ⌘ as Mod on a Mac', () => {
    const mac = keymapOf('pythagoras', [], 'mac');
    expect(commandOfGesture(mac, click({ metaKey: true, shiftKey: true }), true, false)).toBe('takeCurrentProperties');
    expect(commandOfGesture(mac, click({ ctrlKey: true, shiftKey: true }), true, false)).toBe('applyCurrentProperties'); // Ctrl is no Mod on a Mac: Shift alone
  });
});

/** D2: a typed word resolves through the keymap, so a user's alias works. */
describe('commandOfTyped', () => {
  const ids = VIEWER_COMMANDS.map((c) => c.id);

  it('finds an id or an alias, case ignored', () => {
    const keymap = keymapOf('pythagoras');
    expect(commandOfTyped(keymap, ids, 'zoomextents')).toBe('zoomExtents');
    expect(commandOfTyped(keymap, ids, ' ze ')).toBe('zoomExtents');
    expect(commandOfTyped(keymap, ids, 'p')).toBe('pan');
    expect(commandOfTyped(keymap, ids, 'nonsense')).toBeNull();
    expect(commandOfTyped(keymap, ids, '')).toBeNull();
  });

  it('finds every alias a command has: the keymap leaves out one it does not take, such as one of more than 16 characters', () => {
    const keymap = keymapOf('autocad');
    expect(VIEWER_COMMANDS.flatMap(({ aliases }) => aliases.filter((alias) => commandOfTyped(keymap, ids, alias) === null))).toEqual([]);
  });

  it('finds an alias the user added, and not one they removed; an id always works', () => {
    const keymap = keymapOf('pythagoras', [
      { op: 'add', command: 'move', kind: 'alias', value: 'VERPLAATS' },
      { op: 'remove', command: 'zoomExtents', kind: 'alias', value: 'ZE' },
    ]);
    expect(commandOfTyped(keymap, ids, 'verplaats')).toBe('move');
    expect(commandOfTyped(keymap, ids, 'ZE')).toBeNull();
    expect(commandOfTyped(keymap, ids, 'zoomExtents')).toBe('zoomExtents');
  });
});
