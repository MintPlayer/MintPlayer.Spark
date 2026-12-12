import { describe, expect, it } from 'vitest';
import { bindingsOf, diffOf, draftOf, isChange, ownersOf, rowChanged, unknownChanges, valuesOf, withBinding, withoutBinding, withRowReset, type Change } from './index';
import { IDS as ids, keymapOf, RULES } from './testing/drawing-app';

describe("a settings page's draft", () => {
  const base = draftOf(keymapOf(), ids);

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
    const back = draftOf(keymapOf({ changes }), ids);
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

  it('names the commands that already hold a key, a gesture or an alias', () => {
    expect(ownersOf(base, ids, 'move', 'key', 'Mod+K')).toEqual(['properties']);
    expect(ownersOf(base, ids, 'move', 'key', 'Mod+Shift+M')).toEqual([]);
    expect(ownersOf(base, ids, 'move', 'alias', 'CO')).toEqual(['copy']);
    expect(ownersOf(base, ids, 'move', 'alias', 'MOVE')).toEqual([]);
    expect(ownersOf(base, ids, 'copy', 'alias', 'MOVE')).toEqual(['move']);
    // The app's rules decide whether two double clicks meet.
    expect(ownersOf(base, ids, 'copyStyle', 'gesture', 'DoubleClick', RULES)).toEqual([]);
    expect(ownersOf(base, ids, 'copyStyle', 'gesture', 'DoubleClick')).toEqual(['zoomExtents']);
  });

  it('moves a key with Replace: it leaves the owner and joins the row', () => {
    let draft = withoutBinding(base, 'properties', 'key', 'Mod+K');
    draft = withBinding(draft, 'move', 'key', 'Mod+K');
    expect(ownersOf(draft, ids, 'move', 'key', 'Mod+K')).toEqual([]);
    expect(diffOf(draft, base)).toEqual([
      { command: 'move', kind: 'key', op: 'add', value: 'Mod+K' },
      { command: 'properties', kind: 'key', op: 'remove', value: 'Mod+K' },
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

  it('knows a stored change from anything else', () => {
    const change: Change = { command: 'move', kind: 'key', op: 'add', value: 'Mod+Shift+M' };
    expect([change, null, 'x', { ...change, command: 1 }, { ...change, kind: 'wheel' }, { ...change, op: 'swap' }, {}].map(isChange)).toEqual([true, false, false, false, false, false, false]);
  });
});
