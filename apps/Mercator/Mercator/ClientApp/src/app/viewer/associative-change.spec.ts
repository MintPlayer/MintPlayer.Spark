import { Line, polyline3D, XYZ, type Command, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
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

  // A 3D polyline's corners are records of their own (D32 of the leftovers PRD): the decode gets the ones each state holds.
  const solid = (handle: string, record: RecordObject, parts: readonly (readonly [string, RecordObject])[]): Entity | null => {
    if (record.$t === 'Line') return line(Number(record['x']));
    if (record.$t !== 'Polyline3D') return null;
    const entity = polyline3D(
      parts.map(([, part]) => new XYZ(Number(part['x']), 0, Number(part['z']))).concat(new XYZ(10, 5, 0)),
      false,
    );
    entity.handle = parseInt(handle, 16);
    return entity;
  };
  const corner = (x: number, z = 0): RecordObject => ({ $t: 'Vertex3D', x, z });

  it('finds a 3D polyline whose corner moved, by the corners of each state', () => {
    const change = boundaryChange(
      command(
        [
          { op: 'put', handle: '30', record: record('Polyline3D', 1) },
          { op: 'put', handle: '31', record: corner(6) },
        ],
        [
          { op: 'put', handle: '30', record: record('Polyline3D', 1) },
          { op: 'put', handle: '31', record: corner(3) },
        ],
      ),
      solid,
    );
    expect([...change.changed.keys()]).toEqual(['30']);
    expect(change.before).toHaveLength(1);
  });

  it('leaves a 3D polyline alone whose corners only changed their height, and finds one that was erased', () => {
    const heights = boundaryChange(
      command(
        [
          { op: 'put', handle: '30', record: record('Polyline3D', 1) },
          { op: 'put', handle: '31', record: corner(3, 9) },
        ],
        [
          { op: 'put', handle: '30', record: record('Polyline3D', 1) },
          { op: 'put', handle: '31', record: corner(3, 2) },
        ],
      ),
      solid,
    );
    expect(heights.changed.size + heights.removed.size).toBe(0);
    const erased = boundaryChange(
      command(
        [
          { op: 'remove', handle: '30' },
          { op: 'remove', handle: '31' },
        ],
        [
          { op: 'put', handle: '30', record: record('Polyline3D', 1) },
          { op: 'put', handle: '31', record: corner(3) },
        ],
      ),
      solid,
    );
    expect([...erased.removed]).toEqual(['30']);
  });

  it('follows a flat polyline that became 3D under its handle, and the way back', () => {
    const flat = (handle: string, r: RecordObject, parts: readonly (readonly [string, RecordObject])[]): Entity | null => {
      if (r.$t === 'LwPolyline') {
        const entity = polyline3D([new XYZ(3, 0, 0), new XYZ(10, 5, 0)], false);
        entity.handle = parseInt(handle, 16);
        return entity;
      }
      return solid(handle, r, parts);
    };
    // Same plan, so a plane has nothing to follow; a moved corner does.
    const same = boundaryChange(command([{ op: 'put', handle: '30', record: record('Polyline3D', 1) }, { op: 'put', handle: '31', record: corner(3, 4) }], [{ op: 'put', handle: '30', record: record('LwPolyline', 1) }]), flat);
    expect(same.changed.size).toBe(0);
    const moved = boundaryChange(command([{ op: 'put', handle: '30', record: record('Polyline3D', 1) }, { op: 'put', handle: '31', record: corner(5, 4) }], [{ op: 'put', handle: '30', record: record('LwPolyline', 1) }]), flat);
    expect([...moved.changed.keys()]).toEqual(['30']);
    // Undo: the flat records come back, the corners go.
    const back = boundaryChange(command([{ op: 'put', handle: '30', record: record('LwPolyline', 1) }, { op: 'remove', handle: '31' }], [{ op: 'put', handle: '30', record: record('Polyline3D', 1) }, { op: 'put', handle: '31', record: corner(5, 4) }]), flat);
    expect([...back.changed.keys()]).toEqual(['30']);
  });

  it('gives a shape its own parts alone, not those of a new insert in the same command', () => {
    const mark = (owner: string): RecordObject => ({ $t: 'Seqend', owner: { $h: owner } });
    const given: string[][] = [];
    boundaryChange(
      command(
        [
          { op: 'put', handle: '30', record: record('Polyline3D', 2) },
          { op: 'put', handle: '32', record: mark('30') },
          { op: 'put', handle: 'CE', record: mark('CC') },
        ],
        [
          { op: 'put', handle: '30', record: record('Polyline3D', 1) },
          { op: 'put', handle: '32', record: mark('30') },
        ],
      ),
      (_handle, _record, parts) => {
        given.push(parts.map(([key]) => key));
        return null;
      },
    );
    // The first state decodes to nothing, so the second is not asked for.
    expect(given).toEqual([['32']]);
    given.length = 0;
    boundaryChange(
      command(
        [
          { op: 'put', handle: '5', record: record('Line', 2) },
          { op: 'put', handle: 'CE', record: mark('CC') },
        ],
        [{ op: 'put', handle: '5', record: record('Line', 1) }],
      ),
      (handle, state, parts) => {
        given.push(parts.map(([key]) => key));
        return decode(handle, state);
      },
    );
    expect(given).toEqual([[], []]);
  });

  it('ignores an added line', () => {
    const change = boundaryChange(command([{ op: 'put', handle: 'N', record: record('Line', 3) }], [{ op: 'remove', handle: 'N' }]), decode);
    expect(change.changed.size + change.removed.size).toBe(0);
  });
});
