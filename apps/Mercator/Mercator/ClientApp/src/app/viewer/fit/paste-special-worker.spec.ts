import { Line, XYZ, type ClipboardShape, type RecordObject } from '@mintplayer/mercator-cad';
import { IDENTITY, planOf, NO_CHANGE } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { placeSpecial, specialPaste, specialShape } from './paste-special-worker';

// Paste special's exchange of the axes on what the clipboard holds (surveying PRD D31): the heights come from its survey points.

const point = (handle: string, number: string, x: number, y: number, z: number): ClipboardShape => {
  const record: RecordObject = {
    $t: 'Insert',
    insertPoint: { x, y, z },
    owner: { $h: '1' },
    attributes: [
      { $t: 'AttributeEntity', tagName: 'Pointnumber', value: number },
      { $t: 'AttributeEntity', tagName: 'Z', value: z.toFixed(3) },
    ],
  };
  return [[handle, record]];
};
const world = { name: null, origin: [0, 0] as const, angle: 0 };
const line = (a: readonly [number, number], b: readonly [number, number]): Line => {
  const l = new Line();
  l.startPoint = new XYZ(a[0], a[1], 0);
  l.endPoint = new XYZ(b[0], b[1], 0);
  return l;
};

describe('paste special with exchanged axes', () => {
  const shapes = [point('A', '1', 150000, 170000, 8), point('B', '2', 150010, 170000, 9)];

  it('has no step of its own when the axes stay', () => {
    expect(specialPaste(shapes, planOf(NO_CHANGE, world))).toBeNull();
  });

  it('takes a line corner’s height from the survey point that stands there, and puts the elevation at its place', () => {
    const special = specialPaste(shapes, planOf({ ...NO_CHANGE, axes: 'front' }, world, [1, 0, 0, 1, 0, 1000]))!;
    const shown = specialShape(special, line([150000, 170000], [150010, 170000]));
    if (!('entity' in shown)) throw new Error(shown.left);
    const shape = shown.entity as Line;
    expect([shape.startPoint.x, shape.startPoint.y, shape.endPoint.x, shape.endPoint.y]).toEqual([150000, 1008, 150010, 1009]);
  });

  it('puts the corner of the elevation at the point, whatever its heights are', () => {
    const shape = { ...NO_CHANGE, axes: 'front' as const };
    const special = specialPaste(shapes, { ...planOf(shape, world), at: { point: [500, 600], shape, ucs: world } })!;
    const shown = specialShape(special, line([150010, 170000], [150000, 170000]));
    if (!('entity' in shown)) throw new Error(shown.left);
    placeSpecial(special, [shown.entity], [[150010, 9], [150000, 8]]);
    const wall = shown.entity as Line;
    expect([wall.startPoint.x, wall.startPoint.y, wall.endPoint.x, wall.endPoint.y]).toEqual([510, 601, 500, 600]);
  });

  it('names what is left out, with the lack of a height as its reason', () => {
    const special = specialPaste(shapes, planOf({ ...NO_CHANGE, axes: 'front' }, world, IDENTITY))!;
    expect(specialShape(special, line([150000, 170000], [150020, 170000]))).toEqual({ left: 'LINE (no height)' });
  });

  it('finds the height of a place that is turned by the system', () => {
    const turned = { name: 'Wall', origin: [150000, 170000] as const, angle: Math.PI / 2 };
    const special = specialPaste(shapes, planOf({ ...NO_CHANGE, axes: 'front' }, turned))!;
    // In the turned system the second point is at (0, -10): the wall runs along north, and east is its right-hand side.
    const shown = specialShape(special, line([150000, 170000], [150010, 170000]));
    expect('entity' in shown).toBe(true);
  });
});
