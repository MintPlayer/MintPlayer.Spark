import { describe, expect, it } from 'vitest';
import { clashes, refusal, strokeOf } from '@mintplayer/keymap';
import { KEYMAP_RULES, resolveKeymap } from './index';

// Mercator's two keyboard presets on the keymap engine (docs/mercator_shortcuts_PRD.md §4.4, §4.5, D8, D15, D16). The
// engine's own rules are tested with it, in libs/node_packages/keymap.

const COMMANDS = [
  'palette', 'toggleProperties', 'properties', 'selectAll', 'undo', 'redo', 'toggleGroups', 'erase', 'clipboardCopy',
  'clipboardCut', 'clipboardPaste', 'clipboardCopyBase', 'copyStyle', 'pasteStyle', 'pan', 'move', 'rotate', 'duplicate',
  'layers', 'quickSelect', 'repeat', 'commandLine', 'saveNow', 'openLibrary', 'toggleOsnap', 'toggleLink', 'toggleGrid',
  'toggleOrtho', 'toggleSnap', 'togglePolar', 'toggleOtrack', 'toggleDyn', 'zoomIn', 'zoomOut', 'zoomExtents',
  'pasteOriginal', 'takeCurrentProperties', 'applyCurrentProperties',
  'plot',
].map((id) => ({ id, aliases: [] as string[] }));
const withAliases = COMMANDS.map((c) =>
  c.id === 'move' ? { ...c, aliases: ['M'] } : c.id === 'zoomExtents' ? { ...c, aliases: ['ZE'] } : c,
);

describe('the presets', () => {
  it.each(['autocad', 'pythagoras'] as const)('%s resolves with no clash', (preset) => {
    for (const platform of ['windows', 'mac', 'linux'] as const) {
      const keymap = resolveKeymap({ commands: withAliases, preset, platform });
      expect(clashes(keymap.bindings, COMMANDS.map((c) => c.id), KEYMAP_RULES)).toEqual([]);
    }
  });

  it('the Pythagoras preset wins a clash with the base: Mod+K is the properties panel (#811 D6), the palette moves', () => {
    const keymap = resolveKeymap({ commands: withAliases, preset: 'pythagoras', platform: 'windows' });
    expect(keymap.of('properties').keys).toEqual(['Mod+K']);
    expect(keymap.of('palette').keys).toEqual(['Mod+Shift+K']);
    expect(keymap.of('redo').keys).toEqual(expect.arrayContaining(['Mod+Y', 'Mod+Shift+Z', 'Mod+E']));
    expect(keymap.of('pan').keys).toEqual(['Mod+H']);
    expect(keymap.of('move').aliases).toEqual(['M']);
  });

  it('the AutoCAD preset keeps the base keys and adds its own and its aliases', () => {
    const keymap = resolveKeymap({ commands: withAliases, preset: 'autocad', platform: 'windows' });
    expect(keymap.of('palette').keys).toEqual(['Mod+K']);
    expect(keymap.of('toggleGroups').keys).toEqual(expect.arrayContaining(['Mod+Shift+A', 'Mod+H']));
    expect(keymap.of('toggleOrtho').keys).toEqual(expect.arrayContaining(['F8', 'Mod+L']));
    expect(keymap.of('pan').aliases).toEqual(['P']);
    expect(keymap.of('clipboardPaste').aliases).toEqual(['PASTECLIP']);
    expect(keymap.of('pan').keys).toEqual([]);
  });

  it('both presets carry the gestures of §4.4', () => {
    for (const preset of ['autocad', 'pythagoras'] as const) {
      const keymap = resolveKeymap({ commands: withAliases, preset, platform: 'windows' });
      expect(keymap.of('takeCurrentProperties').gestures).toEqual(['Mod+Shift+DoubleClick']);
      expect(keymap.of('applyCurrentProperties').gestures).toEqual(['Shift+DoubleClick']);
      expect(keymap.of('zoomExtents').gestures).toEqual(['DoubleClick']);
    }
  });

  it('takes a preset by its id, and an unknown one falls to Pythagoras (D8)', () => {
    expect(resolveKeymap({ commands: [], preset: 'autocad', platform: 'windows' }).of('repeat').keys).toEqual(['Mod+J', 'Mod+M']);
    expect(resolveKeymap({ commands: [], preset: 'nope' as 'autocad', platform: 'windows' }).of('pan').keys).toEqual(['Mod+H']);
  });

  it('no preset key is reserved on any platform', () => {
    for (const platform of ['windows', 'mac', 'linux'] as const) {
      for (const preset of ['autocad', 'pythagoras'] as const) {
        for (const binding of resolveKeymap({ commands: [], preset, platform }).bindings) {
          expect(refusal(binding, platform), `${platform} ${preset} ${binding.value}`).toBeNull();
        }
      }
    }
  });
});

describe('where a key acts (D9, D15)', () => {
  const keymap = resolveKeymap({ commands: withAliases, preset: 'pythagoras', platform: 'windows' });
  const press = (key: string, code: string, where: 'idle' | 'typing' | 'prompting') => {
    const stroke = strokeOf({ key, code, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false }, 'windows')!;
    return keymap.match(stroke, { typing: where === 'typing', prompting: where === 'prompting', modal: false });
  };

  it('pan and the clipboard need idle; undo and an edit command act during a command', () => {
    expect(press('h', 'KeyH', 'idle')).toBe('pan');
    expect(press('h', 'KeyH', 'prompting')).toBeNull();
    expect(press('v', 'KeyV', 'prompting')).toBeNull();
    expect(press('z', 'KeyZ', 'prompting')).toBe('undo');
    expect(press('m', 'KeyM', 'prompting')).toBe('move');
  });

  it('only the properties toggle and the palette act in a text field', () => {
    expect(press('&', 'Digit1', 'typing')).toBe('toggleProperties');
    expect(press('z', 'KeyZ', 'typing')).toBeNull();
  });

  it('a plain double click zooms to the extents on nothing, and does nothing on a shape (D28)', () => {
    const double = { mod: false, shift: false, alt: false, key: 'doubleclick' };
    const idle = { typing: false, prompting: false, modal: false };
    expect(keymap.match(double, { ...idle, target: 'nothing' })).toBe('zoomExtents');
    expect(keymap.match(double, { ...idle, target: 'shape' })).toBeNull();
  });
});
