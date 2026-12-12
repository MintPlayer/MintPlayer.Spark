import { resolve, type Binding, type Keymap, type KeymapRules, type Preset, type ResolveInput } from '../index';

// A small drawing app's commands, keys and rules, for the tests.

const key = (command: string, value: string): Binding => ({ command, kind: 'key', value });
const gesture = (command: string, value: string): Binding => ({ command, kind: 'gesture', value });

export const COMMANDS: readonly { readonly id: string; readonly aliases: readonly string[] }[] = [
  { id: 'move', aliases: ['M'] },
  { id: 'copy', aliases: ['CO', 'CP'] },
  { id: 'rotate', aliases: [] },
  { id: 'zoomExtents', aliases: ['ZE'] },
  ...['palette', 'properties', 'toggleProperties', 'undo', 'erase', 'pan', 'clipboardCopy', 'clipboardPaste', 'copyStyle', 'pasteStyle', 'zoomIn', 'zoomOut', 'toggleOsnap', 'toggleOrtho'].map(
    (id) => ({ id, aliases: [] }),
  ),
];
export const IDS: readonly string[] = COMMANDS.map(({ id }) => id);

const BASE: readonly Binding[] = [
  key('palette', 'Mod+K'),
  key('toggleProperties', 'Mod+Digit1'),
  key('undo', 'Mod+Z'),
  key('erase', 'Delete'),
  key('clipboardCopy', 'Mod+C'),
  key('clipboardPaste', 'Mod+V'),
  key('toggleOsnap', 'F3'),
  key('toggleOrtho', 'F8'),
  gesture('takeCurrentProperties', 'Mod+Shift+DoubleClick'),
  gesture('applyCurrentProperties', 'Shift+DoubleClick'),
  gesture('zoomExtents', 'DoubleClick'),
];

const PRESET: Preset = {
  id: 'drawing',
  bindings: [
    key('properties', 'Mod+K'),
    key('palette', 'Mod+Shift+K'),
    key('pan', 'Mod+H'),
    key('move', 'Mod+M'),
    key('rotate', 'Mod+R'),
    key('zoomIn', '>'),
    key('zoomOut', '<'),
    key('zoomExtents', '-'),
  ],
};

export const RULES: KeymapRules = {
  whenOf: (command) => {
    if (command === 'palette' || command === 'toggleProperties') return 'field';
    return ['pan', 'clipboardCopy', 'clipboardPaste', 'erase'].includes(command) ? 'idle' : 'prompt';
  },
  gestureTargetOf: (command) => (command === 'zoomExtents' ? 'nothing' : 'shape'),
};

/** The app's keymap, with whatever a test sets differently. */
export const keymapOf = (input: Partial<ResolveInput> = {}): Keymap =>
  resolve({ commands: COMMANDS, base: BASE, preset: PRESET, platform: 'windows', rules: RULES, ...input });
