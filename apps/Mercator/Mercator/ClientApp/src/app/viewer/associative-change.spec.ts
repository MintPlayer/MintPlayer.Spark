import { Line, XYZ, type Command, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { boundaryChange } from './associative-change';

// Styles PRD D35: a command's operations say which boundary sources moved, went, or only changed colour.

const line = (x: number): Entity => {
  const entity = new Line();
  entity.startPoint = new XYZ(0, 0, 0);
  entity.endPoint = new XYZ(x, 0, 0);
  return entity;
};

const record = (tag: string, x: number): RecordObject => ({ $t: tag, x });
const decode = (_handle: string, r: RecordObject): Entity | null => (r.$t === 'Line' ? line(Number(r['x'])) : null);

const command = (operations: Command['operations'], inverses: Command['inverses']): Command => ({ name: 't', operations, inverses });

describe('boundaryChange', () => {
  it('finds a line that moved, and its place before', () => {
    const change = boundaryChange(command([{ op: 'put', handle: 'A', record: record('Line', 5) }], [{ op: 'put', handle: 'A', record: record('Line', 3) }]), decode);
    expect([...change.changed.keys()]).toEqual(['A']);
    expect(change.before).toHaveLength(1);
  });

  it('leaves out one whose shape stayed', () => {
    const change = boundaryChange(command([{ op: 'put', handle: 'A', record: record('Line', 3) }], [{ op: 'put', handle: 'A', record: record('Line', 3) }]), decode);
    expect(change.changed.size).toBe(0);
    expect(change.removed.size).toBe(0);
  });

  it('finds an erased line, and ignores records that are no source', () => {
    const change = boundaryChange(
      command(
        [
          { op: 'remove', handle: 'A' },
          { op: 'remove', handle: 'B' },
        ],
        [
          { op: 'put', handle: 'A', record: record('Line', 3) },
          { op: 'put', handle: 'B', record: record('Text', 1) },
        ],
      ),
      decode,
    );
    expect([...change.removed]).toEqual(['A']);
  });

  it('ignores an added line', () => {
    const change = boundaryChange(command([{ op: 'put', handle: 'N', record: record('Line', 3) }], [{ op: 'remove', handle: 'N' }]), decode);
    expect(change.changed.size + change.removed.size).toBe(0);
  });
});
