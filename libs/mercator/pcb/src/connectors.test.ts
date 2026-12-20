import { describe, expect, it } from 'vitest';
import { PackLayerRole } from './generated/pack';
import { CONNECTOR_FAMILIES, connectorBox, connectorFamily, connectorFootprint, connectorName, connectorPins, connectorSize, isWireHoles, mate, type Connector, type NumberedPoint } from './connectors';

// docs/mercator_multi_board_PRD.md S4: which pin meets which. The tables are made by hand, from the drawings of a 2.54 mm header (1 and 2 beside each
// other, seen from the side it is mounted on) and by turning one over on paper.

const header = (rows: number, pins: number, over: Partial<Connector> = {}): Connector => ({ family: 'p254', rows, pins, mount: 'pins', ...over });
const table = (contacts: readonly NumberedPoint[], connector: Connector, mirrored: boolean): number[] => {
  const found = mate(contacts, connectorPins(connector), mirrored)!;
  return contacts.map(({ number }) => found.pinAt.get(number)!);
};
const turned = (points: readonly NumberedPoint[], degrees: number, x: number, y: number): NumberedPoint[] => {
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return points.map((point) => ({ number: point.number, x: x + point.x * cos - point.y * sin, y: y + point.x * sin + point.y * cos }));
};

describe('which pin of one connector is at which pin of the other', () => {
  const two = connectorPins(header(2, 10));

  it('is the same pin for two that face the same way', () => {
    expect(table(two, header(2, 10), false)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('is the one beside it for two rows with one connector under its board: the trap of every stacked pair', () => {
    expect(table(two, header(2, 10), true)).toEqual([2, 1, 4, 3, 6, 5, 8, 7, 10, 9]);
  });

  it('is the same pin for a single row, on either side', () => {
    const one = connectorPins(header(1, 4));
    expect(table(one, header(1, 4), false)).toEqual([1, 2, 3, 4]);
    expect(table(one, header(1, 4), true)).toEqual([1, 2, 3, 4]);
  });

  it('does not change when the pair is turned or moved', () => {
    for (const degrees of [0, 30, 90, 180, 270]) {
      const contacts = turned(two, degrees, 12.7, -3.81);
      expect(table(contacts, header(2, 10), true)).toEqual([2, 1, 4, 3, 6, 5, 8, 7, 10, 9]);
      const found = mate(contacts, two, false)!;
      expect(found.x).toBeCloseTo(12.7, 6);
      expect(found.y).toBeCloseTo(-3.81, 6);
      expect((found.rotation * 180) / Math.PI).toBeCloseTo(degrees, 6);
    }
  });

  it('puts every pin above its contact', () => {
    const contacts = turned(two, 90, 5, 5);
    const { x, y, rotation, pinAt } = mate(contacts, two, true)!;
    for (const contact of contacts) {
      const pin = two.find(({ number }) => number === pinAt.get(contact.number))!;
      const [px, py] = [-pin.x, pin.y];
      expect(x + px * Math.cos(rotation) - py * Math.sin(rotation)).toBeCloseTo(contact.x, 6);
      expect(y + px * Math.sin(rotation) + py * Math.cos(rotation)).toBeCloseTo(contact.y, 6);
    }
  });

  it('is not given for connectors that do not fit on each other', () => {
    expect(mate(two, connectorPins(header(1, 10)), false)).toBeNull();
    expect(mate(two, connectorPins(header(2, 8)), false)).toBeNull();
    expect(mate(two, connectorPins(header(2, 10, { family: 'p200' })), false)).toBeNull();
  });

  it('finds the square 2 by 2 with the numbers nearest', () => {
    const square = connectorPins(header(2, 4));
    expect(table(square, header(2, 4), false)).toEqual([1, 2, 3, 4]);
  });
});

describe('the connectors Mercator makes', () => {
  it('has pin 1 at the origin, and a larger one keeps every pin that was there', () => {
    for (const family of CONNECTOR_FAMILIES) {
      for (const rows of family.rows) {
        const [small, large] = family.sizes(rows).slice(0, 2);
        const mount = family.kind === 'stacked' ? 'pins' : 'cable';
        const pads = (pins: number) => connectorFootprint({ family: family.key, rows, pins, mount }).pads.filter(({ number }) => number !== '').map(({ number, x, y }) => ({ number, x, y }));
        expect(pads(small)[0]).toEqual({ number: '1', x: 0, y: 0 });
        expect(pads(large).slice(0, small)).toEqual(pads(small));
        expect(pads(large)).toHaveLength(large);
      }
    }
  });

  it('has the footprint of every mount at the same pads, and a name that says what it is', () => {
    const pads = (mount: Connector['mount']) => connectorFootprint(header(2, 10, { mount })).pads.map(({ number, x, y, drill }) => [number, x, y, drill]);
    expect(pads('socket')).toEqual(pads('pins'));
    expect(pads('through')).toEqual(pads('pins'));
    expect(connectorName(header(2, 10))).toBe('Pin_header_2x05_P2.54mm');
    expect(connectorName({ family: 'idc254', rows: 2, pins: 10, mount: 'cable' })).toBe('Box_header_2x05_P2.54mm');
    expect(connectorFootprint(header(2, 10)).body).toMatchObject({ family: '', height: 2.54 });
    expect(connectorFootprint(header(2, 10, { mount: 'socket' })).body).toMatchObject({ family: '', height: 8.5 });
  });

  it('is as large as the contacts need, and no larger than it is made', () => {
    expect(connectorSize(connectorFamily('p254'), 2, 9)).toBe(10);
    expect(connectorSize(connectorFamily('p254'), 1, 1)).toBe(2);
    expect(connectorSize(connectorFamily('p254'), 2, 1)).toBe(4);
    expect(connectorSize(connectorFamily('idc254'), 2, 17)).toBe(20);
    expect(connectorSize(connectorFamily('idc254'), 2, 100)).toBe(64);
  });

  it('has its long name along it, within its own length', () => {
    const value = connectorFootprint(header(1, 10)).shapes.find(({ text }) => text === '{Value}')!;
    expect(value.rotation).toBeCloseTo(Math.PI / 2, 6);
    expect(value.height).toBeCloseTo(0.8, 6);
    expect(connectorFootprint(header(1, 2)).shapes.find(({ text }) => text === '{Value}')!.height).toBeCloseTo(0.3, 6);
  });

  it('has what a cable goes into as its maker draws it: the holes of a JST plug, and its body about them', () => {
    const plug = connectorFootprint({ family: 'xh250', rows: 1, pins: 3, mount: 'cable' });
    expect(plug.name).toBe('JST_XH_1x03_P2.50mm');
    expect(plug.description).toContain('B3B-XH-A');
    expect(plug.pads.map(({ number, x, y, drill }) => [number, x, y, drill])).toEqual([['1', 0, 0, 1], ['2', 0, -2.5, 1], ['3', 0, -5, 1]]);
    // B3B-XH-A is 9.9 mm long and 5.75 mm deep, with its pins 2.35 mm from the front.
    const fab = plug.shapes.find(({ role, points }) => role === PackLayerRole.FabTop && points.length > 4)!.points;
    const [xs, ys] = [fab.filter((_, at) => at % 2 === 0), fab.filter((_, at) => at % 2 === 1)];
    // The wizard draws on a grid of 0.01 mm, and pin 1 is moved to the origin by its pad's place on that grid: the body may stand 0.01 mm off.
    for (const [found, drawn] of [[Math.min(...xs), -3.4], [Math.max(...xs), 2.35]]) expect(Math.abs(found - drawn)).toBeLessThanOrEqual(0.01 + 1e-9);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(9.9, 6);
    expect(plug.body!.height).toBe(9.8);
    expect(connectorName({ family: 'ph200', rows: 1, pins: 4, mount: 'cable' })).toBe('JST_PH_1x04_P2.00mm');
    expect(connectorName({ family: 'wire254', rows: 1, pins: 4, mount: 'cable' })).toBe('Wire_holes_1x04_P2.54mm');
    expect(['Wire_holes_1x04_P2.54mm', 'JST_PH_1x04_P2.00mm'].map(isWireHoles)).toEqual([true, false]);
  });

  it('holds the connector of a flat cable at both ends, with pads that are no pin', () => {
    const flat = connectorFootprint({ family: 'fh12', rows: 1, pins: 10, mount: 'cable' });
    expect(flat.pads).toHaveLength(12);
    expect(flat.pads[9]).toMatchObject({ number: '10', x: 0, y: -4.5, sizeX: 1.3, sizeY: 0.3, drill: 0 });
    const rounded = flat.pads.slice(10).map(({ number, x, y, sizeX, sizeY }) => [number, ...[x, y, sizeX, sizeY].map((value) => Number(value.toFixed(6)))]);
    expect(rounded).toEqual([['', -3.25, 1.9, 2.2, 1.8], ['', -3.25, -6.4, 2.2, 1.8]]);
    const box = connectorBox({ family: 'fh12', rows: 1, pins: 10, mount: 'cable' });
    expect(box.map((value) => Number(value.toFixed(6)))).toEqual([-6.75, -7.8, 1.15, 3.3]);
  });

  it('keeps copper between the pads of every cable end', () => {
    for (const family of CONNECTOR_FAMILIES.filter(({ end }) => end !== undefined)) {
      const { pads } = connectorFootprint({ family: family.key, rows: 1, pins: 6, mount: 'cable' });
      expect(pads[0].sizeY).toBeLessThanOrEqual(family.pitch - 0.2);
      for (const { drill, sizeX, sizeY } of pads) expect(Math.min(sizeX, sizeY)).toBeGreaterThan(drill > 0 ? drill + 0.5 : 0.29);
    }
  });

  it('gives the room it takes: a box reaches past its pins', () => {
    expect(connectorBox(header(2, 10)).map((value) => Number(value.toFixed(6)))).toEqual([-1.77, -11.93, 4.31, 1.77]);
    const [x0, y0, x1, y1] = connectorBox({ family: 'idc254', rows: 2, pins: 10, mount: 'cable' });
    expect(x1 - x0).toBeCloseTo(9.9, 6);
    expect(y1 - y0).toBeCloseTo(21.32, 6);
  });
});
