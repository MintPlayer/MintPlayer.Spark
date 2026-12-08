import type { Binding, Preset } from './keymap';

// The keymap's data (PRD docs/mercator_shortcuts_PRD.md §4.4, §4.5, D15, D16): the base layer, the two presets and the
// per-command "when" table. The engine (keymap.ts) holds the rules; this file holds only what a table says.

const key = (command: string, value: string): Binding => ({ command, kind: 'key', value });
const alias = (command: string, value: string): Binding => ({ command, kind: 'alias', value });
const gesture = (command: string, value: string): Binding => ({ command, kind: 'gesture', value });

/**
 * The base layer (D16): Mercator's own keys, the ones both presets share and the gestures of §4.4. The typed aliases
 * come from the command registry, so they are not repeated here.
 */
export const BASE_BINDINGS: readonly Binding[] = [
  key('palette', 'Mod+K'),
  key('toggleProperties', 'Mod+Digit1'),
  key('selectAll', 'Mod+A'),
  key('undo', 'Mod+Z'),
  key('redo', 'Mod+Y'),
  key('redo', 'Mod+Shift+Z'),
  key('toggleGroups', 'Mod+Shift+A'),
  key('erase', 'Delete'),
  key('clipboardCopy', 'Mod+C'),
  key('clipboardCut', 'Mod+X'),
  key('clipboardPaste', 'Mod+V'),
  key('saveNow', 'Mod+S'),
  key('openLibrary', 'Mod+O'),
  key('toggleOsnap', 'F3'),
  key('toggleLink', 'F4'),
  key('toggleGrid', 'F7'),
  key('toggleOrtho', 'F8'),
  key('toggleSnap', 'F9'),
  key('togglePolar', 'F10'),
  key('toggleOtrack', 'F11'),
  key('toggleDyn', 'F12'),
  gesture('takeCurrentProperties', 'Mod+Shift+DoubleClick'),
  gesture('applyCurrentProperties', 'Shift+DoubleClick'),
  gesture('zoomExtents', 'DoubleClick'),
];

/** AutoCAD's keys over the base (its 2025 shortcut table), and its command names as aliases. */
export const AUTOCAD_PRESET: Preset = {
  id: 'autocad',
  bindings: [
    key('toggleGroups', 'Mod+H'),
    key('clipboardCopyBase', 'Mod+Shift+C'),
    key('repeat', 'Mod+J'),
    key('repeat', 'Mod+M'),
    key('commandLine', 'Mod+Digit9'),
    key('toggleOsnap', 'Mod+F'),
    key('toggleGrid', 'Mod+G'),
    key('toggleOrtho', 'Mod+L'),
    key('toggleSnap', 'Mod+B'),
    key('togglePolar', 'Mod+U'),
    alias('pan', 'P'),
    alias('clipboardCopy', 'COPYCLIP'),
    alias('clipboardCut', 'CUTCLIP'),
    alias('clipboardPaste', 'PASTECLIP'),
    alias('pasteOriginal', 'PASTEORIG'),
    alias('clipboardCopyBase', 'COPYBASE'),
  ],
};

/** Pythagoras 2025's keys over the base (its menu accelerators and help); it has no typed aliases. */
export const PYTHAGORAS_PRESET: Preset = {
  id: 'pythagoras',
  bindings: [
    key('palette', 'Mod+Shift+K'),
    // "Bewerk kenmerken": the properties panel, since #811 the one style editor (docs/mercator_style_editor_PRD.md D6).
    key('properties', 'Mod+K'),
    key('redo', 'Mod+E'),
    key('copyStyle', 'Mod+Shift+C'),
    key('pasteStyle', 'Mod+Shift+V'),
    key('pan', 'Mod+H'),
    key('move', 'Mod+M'),
    key('rotate', 'Mod+R'),
    key('duplicate', 'Mod+D'),
    key('layers', 'Mod+L'),
    key('quickSelect', 'Mod+F'),
    key('zoomIn', '>'),
    key('zoomOut', '<'),
    key('zoomExtents', '-'),
  ],
};

export const PRESETS: readonly Preset[] = [AUTOCAD_PRESET, PYTHAGORAS_PRESET];

/** The preset of a visitor and of a new account (D8). */
export const DEFAULT_PRESET: Preset['id'] = 'pythagoras';

/** Where a command's key acts (D15): in a text field too, while a command prompts, or only while idle. */
export type When = 'field' | 'prompt' | 'idle';

const WHEN: Readonly<Record<string, When>> = {
  // Acts from a text field as well (as today).
  palette: 'field',
  toggleProperties: 'field',
  // Only while nothing prompts: the pointer's tool (D4), the clipboard (D15) and what Delete or Select All would mean.
  pan: 'idle',
  select: 'idle',
  selectAll: 'idle',
  toggleGroups: 'idle',
  erase: 'idle',
  clipboardCopy: 'idle',
  clipboardCut: 'idle',
  clipboardPaste: 'idle',
  clipboardCopyBase: 'idle',
  pasteOriginal: 'idle',
  pasteAtPoint: 'idle',
  duplicate: 'idle',
  copyStyle: 'idle',
  pasteStyle: 'idle',
  takeCurrentProperties: 'idle',
  applyCurrentProperties: 'idle',
  properties: 'idle',
  // Acts during a command: undo and redo (as today); every other command defaults to this.
  undo: 'prompt',
  redo: 'prompt',
};

/** When a command's key acts. A command the table does not name acts during a prompt, but not in a text field. */
export const whenOf = (command: string): When => WHEN[command] ?? 'prompt';

/** What a gesture acts on: the shape under the pointer, or nothing (D28). */
export type GestureTarget = 'shape' | 'nothing';

/** The commands a double click can run (D28): the ones that take the shape under the pointer, or nothing. The one list. */
export const GESTURE_COMMANDS: ReadonlySet<string> = new Set([
  'copyStyle',
  'pasteStyle',
  'takeCurrentProperties',
  'applyCurrentProperties',
  'properties',
  'toggleProperties',
  'zoomExtents',
]);

const NOTHING_GESTURES: ReadonlySet<string> = new Set(['zoomExtents']);

export const gestureTargetOf = (command: string): GestureTarget => (NOTHING_GESTURES.has(command) ? 'nothing' : 'shape');
