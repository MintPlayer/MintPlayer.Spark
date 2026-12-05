import { describe, expect, it } from 'vitest';
import { resolve, type Change } from '@mintplayer/mercator-core';
import { VIEWER_COMMANDS } from '../viewer/viewer-commands';
import { bindingsOf, diffOf, draftOf, ownersOf, rowChanged, unknownChanges, valuesOf, withBinding, withoutBinding, withRowReset } from './keymap-draft';

const commands = VIEWER_COMMANDS.map(({ id, aliases }) => ({ id, aliases }));
const ids = commands.map((c) => c.id);
const keymapOf = (preset: 'autocad' | 'pythagoras', changes: readonly Change[] = [], platform: 'windows' | 'mac' = 'windows') =>
  resolve({ commands, preset, changes, platform });

describe('the settings page draft (D13)', () => {
  const base = draftOf(keymapOf('autocad'), ids);

  it('has no changes when nothing was edited', () => {
    expect(diffOf(base, base)).toEqual([]);
  });

  it('turns an added key, a removed alias and an added gesture into a diff', () => {
    let draft = withBinding(base, 'move', 'key', 'Mod+Shift+M');
    draft = withoutBinding(draft, 'zoomExtents', 'alias', 'ZE');
    draft = withBinding(draft, 'zoomExtents', 'gesture', 'Alt+DoubleClick');
    expect(diffOf(draft, base)).toEqual([
      { command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' },
      { command: 'zoomExtents', kind: 'alias', op: 'remove', value: 'ZE' },
      { command: 'zoomExtents', kind: 'gesture', op: 'add', value: 'Alt+DoubleClick' },
    ]);
  });

  it('round-trips: the diff over the preset resolves back to the draft', () => {
    let draft = withBinding(base, 'move', 'key', 'Mod+Shift+M');
    draft = withoutBinding(draft, 'erase', 'key', 'Delete');
    draft = withBinding(draft, 'erase', 'alias', 'KILL');
    const changes = diffOf(draft, base);
    const back = draftOf(keymapOf('autocad', changes), ids);
    for (const id of ids) {
      for (const kind of ['key', 'alias', 'gesture'] as const) {
        expect([...valuesOf(back, id, kind)].sort()).toEqual([...valuesOf(draft, id, kind)].sort());
      }
    }
  });

  it('marks a changed row and resets it to the preset', () => {
    const draft = withBinding(base, 'move', 'key', 'Mod+Shift+M');
    expect(rowChanged(draft, base, 'move')).toBe(true);
    expect(rowChanged(draft, base, 'copy')).toBe(false);
    expect(diffOf(withRowReset(draft, base, 'move'), base)).toEqual([]);
  });

  it('names the commands that already hold a key, a gesture or an alias (D18)', () => {
    expect(ownersOf(base, ids, 'move', 'key', 'Mod+K')).toEqual(['palette']);
    expect(ownersOf(base, ids, 'move', 'key', 'Mod+Shift+M')).toEqual([]);
    expect(ownersOf(base, ids, 'move', 'alias', 'CO')).not.toEqual([]);
    expect(ownersOf(base, ids, 'move', 'alias', 'MOVE')).toEqual([]);
    expect(ownersOf(base, ids, 'copy', 'alias', 'MOVE')).toEqual(['move']);
  });

  it('moves a key with Replace: it leaves the owner and joins the row', () => {
    let draft = withoutBinding(base, 'palette', 'key', 'Mod+K');
    draft = withBinding(draft, 'move', 'key', 'Mod+K');
    expect(ownersOf(draft, ids, 'move', 'key', 'Mod+K')).toEqual([]);
    expect(diffOf(draft, base)).toEqual([
      { command: 'move', kind: 'key', op: 'add', value: 'Mod+K' },
      { command: 'palette', kind: 'key', op: 'remove', value: 'Mod+K' },
    ]);
    expect(bindingsOf(draft).filter((b) => b.value === 'Mod+K')).toHaveLength(1);
  });

  it('keeps the changes of a command this client does not know', () => {
    const stored: Change[] = [
      { command: 'futureCommand', kind: 'key', op: 'add', value: 'Mod+Shift+J' },
      { command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' },
    ];
    expect(unknownChanges(stored, ids)).toEqual([stored[0]]);
  });
});
