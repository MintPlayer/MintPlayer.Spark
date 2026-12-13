import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, LwPolyline, LwPolylineVertex, XY, XYZ, type Entity } from '@mintplayer/mercator-cad';
import { parseDrawingArea, METRIC_SCALE, type Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { cellOf, degrees, drive, near, typed } from './command-drive.testing';
import { CommandSession } from './command-session';
import type { MeasureContext } from './measure-tool';
import { PARCEL_COMMANDS, PARCELS_DIALOG, type ParcelsDialogData } from './parcel-commands';

// DIVIDEPARCEL and PARCELS (surveying PRD D23, D24), driven as the page drives them. Invented coordinates, at Lambert magnitudes.

const X = 150_000;
const Y = 170_000;
const run = (id: string) => PARCEL_COMMANDS.find((c) => c.id === id)!.run;
const at = (x: number, y: number): Vec2 => [X + x, Y + y];

const polyline = (corners: readonly [number, number, number?][], closed: boolean): LwPolyline => {
  const p = new LwPolyline();
  p.vertices = corners.map(([x, y, bulge]) => {
    const v = new LwPolylineVertex(new XY(X + x, Y + y));
    v.bulge = bulge ?? 0;
    return v;
  });
  p.isClosed = closed;
  return p;
};

function world(entities: readonly (readonly [string, Entity])[]): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  for (const [, entity] of entities) {
    entity.layer = layer;
    entity.owner = model;
    model.entities.push(entity);
  }
  const context = cellOf(document, entities);
  return context;
}

// 20 by 10, counter-clockwise from the bottom left corner.
const RECT = (): LwPolyline => polyline([[0, 0], [20, 0], [20, 10], [0, 10]], true);
const area = (corners: readonly { x: number; y: number; bulge: number }[]): number => {
  let sum = 0;
  corners.forEach((c, i) => {
    const n = corners[(i + 1) % corners.length];
    sum += (c.x - X) * (n.y - Y) - (n.x - X) * (c.y - Y);
  });
  return Math.abs(sum) / 2;
};

/** The pick on the bottom side, then the pointer (hover, then its preview as the page asks for it). */
const pickBottom = (c: MeasureContext) => (s: CommandSession) => s.pick(at(10, 0.02), c);
const pointerAt = (c: MeasureContext, x: number, y: number) => (s: CommandSession) => {
  s.hover(at(x, y), c);
  s.preview();
};

describe('the parcel commands (D23, D24)', () => {
  it('stands in the survey group, under names no other command has', () => {
    expect(PARCEL_COMMANDS.map((c) => c.id)).toEqual(['divideParcel', 'parcels']);
    expect(new Set(PARCEL_COMMANDS.map((c) => c.group))).toEqual(new Set(['survey']));
  });
});

describe('DIVIDEPARCEL: the line follows the pointer', () => {
  it('shows the line and the part it cuts off, with its area, and a click takes the place', async () => {
    const c = world([['1', RECT()]]);
    const { modified, session } = await drive(run('divideParcel'), [
      pickBottom(c),
      pointerAt(c, 7, 4),
      (s) => {
        // The line and the part below it, and the area of that part beside the pointer.
        const [line, part] = s.preview();
        expect(line.kind).toBe('xline');
        expect(part.kind).toBe('polyline');
        expect(s.liveArea()).toBeCloseTo(80, 9);
      },
      (s) => s.pick(at(7, 4), c),
    ]);
    expect(session.done).toBe(true);
    expect(modified).toHaveLength(1);
    expect(modified[0].name).toBe('divideParcel');
    expect(modified[0].entities).toEqual([{ handle: '1', cell: 0 }]);
    const { change } = modified[0];
    if (change.kind !== 'divide') throw new Error('not a division');
    expect(change.rings).toHaveLength(2);
    // The part with the clicked side comes first, and it keeps the corners it had where they were.
    expect(area(change.rings[0])).toBeCloseTo(80, 6);
    expect(area(change.rings[1])).toBeCloseTo(120, 6);
    const kept = change.rings.flat().filter((corner) => corner.from !== null);
    expect(kept).toHaveLength(4);
    expect(change.rings.flat().filter((corner) => corner.from === null)).toHaveLength(4);
  });

  it('meets a typed area exactly, in the unit the session reads', async () => {
    const c = world([['1', RECT()]]);
    const { modified } = await drive(run('divideParcel'), [
      (s) => {
        s.areaEntry = (text) => parseDrawingArea(text, METRIC_SCALE);
      },
      pickBottom(c),
      typed('123.4567 m²'),
    ]);
    const change = modified[0].change;
    if (change.kind !== 'divide') throw new Error('not a division');
    expect(area(change.rings[0])).toBeCloseTo(123.4567, 6);
    // The line is parallel to the clicked side: the two new corners of the first ring are at one height.
    const made = change.rings[0].filter((corner) => corner.from === null);
    expect(made).toHaveLength(2);
    near([made[0].y - Y], [made[1].y - Y], 9);
    near([made[0].y - Y], [123.4567 / 20], 9);
  });

  it('says when the area is too large, and asks again', async () => {
    const c = world([['1', RECT()]]);
    const { modified, said } = await drive(run('divideParcel'), [pickBottom(c), typed('200'), (s) => expect(s.type('0', degrees)).toBe(false), typed('250'), typed('50')]);
    expect(said).toEqual(['divideAreaTooLarge', 'divideAreaTooLarge']);
    expect(modified).toHaveLength(1);
  });

  it('refuses an open shape with a message and asks for another', async () => {
    const open = polyline([[0, 30], [20, 30], [20, 40]], false);
    const c = world([['open', open], ['1', RECT()]]);
    const { said, modified } = await drive(run('divideParcel'), [(s) => s.pick(at(10, 30.02), c), (s) => s.pick(at(10, 0.02), c), typed('10')]);
    expect(said).toContain('divideParcelOpen');
    expect(modified).toHaveLength(1);
  });

  it('refuses a shape that is no chain', async () => {
    const c = world([['line', Object.assign(new Line(), { startPoint: new XYZ(X, Y, 0), endPoint: new XYZ(X + 5, Y, 0) })]]);
    const { said } = await drive(run('divideParcel'), [(s) => s.pick(at(2, 0.01), c), (s) => s.escape()]);
    expect(said).toEqual(['divideParcelOpen']);
  });

  it('cuts nothing for a click outside the parcel behind the side, and says so', async () => {
    const c = world([['1', RECT()]]);
    const { said, modified } = await drive(run('divideParcel'), [pickBottom(c), (s) => s.pick(at(7, -3), c), (s) => s.escape()]);
    expect(said).toEqual(['divideNothing']);
    expect(modified).toHaveLength(0);
  });

  it('turns around a point, then follows and meets an area the same way', async () => {
    const c = world([['1', RECT()]]);
    const { modified } = await drive(run('divideParcel'), [
      pickBottom(c),
      typed('t'),
      typed(`${X},${Y + 5}`),
      pointerAt(c, 20, 5),
      (s) => expect(s.liveArea()).toBeCloseTo(100, 9),
      typed('40'),
    ]);
    const change = modified[0].change;
    if (change.kind !== 'divide') throw new Error('not a division');
    expect(area(change.rings[0])).toBeCloseTo(40, 6);
    // The pivot is on the left side: its two parts both have a corner there.
    expect(change.rings.every((ring) => ring.some((corner) => Math.abs(corner.x - X) < 1e-9 && Math.abs(corner.y - (Y + 5)) < 1e-9))).toBe(true);
  });

  it('makes equal parts, the first at the clicked side', async () => {
    const c = world([['1', RECT()]]);
    const { modified } = await drive(run('divideParcel'), [pickBottom(c), typed('e'), typed('4')]);
    const change = modified[0].change;
    if (change.kind !== 'divide') throw new Error('not a division');
    expect(change.rings).toHaveLength(4);
    change.rings.forEach((ring) => expect(area(ring)).toBeCloseTo(50, 6));
    expect(Math.min(...change.rings[0].map((corner) => corner.y)) - Y).toBeCloseTo(0, 9);
    expect(Math.min(...change.rings[3].map((corner) => corner.y)) - Y).toBeCloseTo(7.5, 9);
  });

  it('keeps a bulge on the sides that stay', async () => {
    // A half circle on top: the top side is an arc from the top right corner to the top left one.
    const arched = polyline([[0, 0], [10, 0], [10, 10, 1], [0, 10]], true);
    const c = world([['1', arched]]);
    const { modified } = await drive(run('divideParcel'), [(s) => s.pick(at(5, 0.02), c), typed('50')]);
    const change = modified[0].change;
    if (change.kind !== 'divide') throw new Error('not a division');
    expect(change.rings.flat().some((corner) => Math.abs(Math.abs(corner.bulge) - 1) < 1e-9)).toBe(true);
  });
});

describe('PARCELS: the form', () => {
  it('asks for the shapes, then shows the form about them, and ends when it is dismissed', async () => {
    const c = world([['1', RECT()]]);
    const { session } = await drive(run('parcels'), [
      (s) => {
        s.hover(at(10, 0.02), c);
        s.pick(at(10, 0.02), c);
      },
      (s) => s.enter(),
      (s) => {
        expect(s.request?.kind).toBe('dialog');
        expect(s.request?.dialog).toBe(PARCELS_DIALOG);
        const data = s.request?.data as ParcelsDialogData;
        expect(data.entities.map((e) => e.handle)).toEqual(['1']);
        s.submit(null);
      },
    ]);
    expect(session.done).toBe(true);
  });

  it('ends without a form when nothing was chosen', async () => {
    const { session } = await drive(run('parcels'), [(s) => s.enter()]);
    expect(session.done).toBe(true);
  });
});
