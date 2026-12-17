import type { RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { withReferredRecords } from './pcb-followers';

// PCB PRD §5.9, the hand check: NEWSHEET in a design stopped on "Record 82 is referred to, but missing". The new sheet's title block
// insert names its block by handle alone, and that block is new in the same command, so the followers' decode of the insert needs the
// block's record beside it.

describe('the records a command state decodes together', () => {
  const insert: RecordObject = { $t: 'Insert', $k: 1, owner: { $h: 'A0' }, block: { $h: '82' }, attributes: [{ $h: '84' }] };
  const states = new Map<string, RecordObject | null>([
    ['83', insert],
    ['82', { $t: 'BlockRecord', name: 'TITLE', entities: [{ $h: '85' }] }],
    ['84', { $t: 'AttributeEntity', $k: 2, owner: { $h: '83' } }],
    ['85', { $t: 'Line', $k: 3, owner: { $h: '82' } }],
    ['86', { $t: 'Line', $k: 4, owner: { $h: 'A0' } }],
    ['87', null],
  ]);

  it('takes the records of the state that a record refers to, and theirs in turn, each once', () => {
    const keys = withReferredRecords([['83', insert]], states).map(([key]) => key);
    expect(keys[0]).toBe('83');
    expect([...keys].sort()).toEqual(['82', '83', '84', '85']);
  });

  it('leaves out what the state does not hold, what it removes, and what nothing refers to', () => {
    const line: RecordObject = { $t: 'Line', $k: 5, owner: { $h: 'A0' }, layer: { $h: '87' } };
    expect(withReferredRecords([['88', line]], states)).toEqual([['88', line]]);
  });
});
