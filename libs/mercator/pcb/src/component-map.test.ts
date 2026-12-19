import { describe, expect, it } from 'vitest';
import { PackFootprint, PackPad, PackPadKind, PackPin } from './generated/pack';
import { checkMap, compareNumbers, mapByNumber, padNumbers } from './component-map';

// The pin-to-pad map (docs/mercator_pcb_PRD.md §5.4 L7).

const pins = (...numbers: string[]): PackPin[] => numbers.map((number) => Object.assign(new PackPin(), { number }));
const row = (gate: string, pin: string, pad: string) => ({ gate, pin, pad });

describe('compareNumbers', () => {
  it('orders numbers naturally', () => {
    expect(['10', '2', '1'].sort(compareNumbers)).toEqual(['1', '2', '10']);
    expect(['B1', 'A10', 'A2', 'A1'].sort(compareNumbers)).toEqual(['A1', 'A2', 'A10', 'B1']);
    expect(['b', 'a', 'A'].sort(compareNumbers)).toEqual(['A', 'a', 'b']);
  });
});

describe('padNumbers', () => {
  it('lists the distinct numbers of the pads that carry a pin, in natural order', () => {
    const make = (number: string, kind = PackPadKind.Smd) => Object.assign(new PackPad(), { number, kind });
    const fp = Object.assign(new PackFootprint(), {
      pads: [make('10'), make('2'), make('2'), make('1'), make('', PackPadKind.Smd), make('H1', PackPadKind.Hole), make('X', PackPadKind.Aperture), make('3', PackPadKind.ThroughHole)],
    });
    expect(padNumbers(fp)).toEqual(['1', '2', '3', '10']);
  });
});

describe('mapByNumber', () => {
  it('keeps a hand-made row and fills the rest by number', () => {
    const gates = [{ gate: '', pins: pins('1', '2', '3') }];
    const rows = mapByNumber(gates, ['1', '2', '3', '4'], [row('', '1', '4'), row('', '1', '4'), row('', '9', '2'), row('', '2', '77'), row('x', '3', '3')]);
    expect(rows).toEqual([row('', '1', '4'), row('', '2', '2'), row('', '3', '3')]);
  });

  it('maps a pin on two pads with two rows, and leaves a pin with no pad of its number unmapped', () => {
    const gates = [{ gate: 'A', pins: pins('1', '5') }];
    expect(mapByNumber(gates, ['1', '2'], [row('A', '1', '2'), row('A', '1', '1')])).toEqual([row('A', '1', '2'), row('A', '1', '1')]);
  });

  it('maps a shared power pin in both gates, in gate order', () => {
    const gates = [
      { gate: 'A', pins: pins('1', '8') },
      { gate: 'B', pins: pins('4', '8') },
    ];
    expect(mapByNumber(gates, ['1', '4', '8'], [])).toEqual([row('A', '1', '1'), row('A', '8', '8'), row('B', '4', '4'), row('B', '8', '8')]);
  });
});

describe('checkMap', () => {
  it('reports unmapped pins, unused pads and unknown rows', () => {
    const gates = [{ gate: '', pins: pins('1', '2', '3') }];
    const check = checkMap(gates, ['1', '2', '5'], [row('', '1', '1'), row('', '2', '9'), row('', '7', '5'), row('g', '1', '1')]);
    expect(check.unmappedPins).toEqual([{ gate: '', pin: '2' }, { gate: '', pin: '3' }]);
    expect(check.unusedPads).toEqual(['2', '5']);
    expect(check.unknownRows).toEqual([row('', '2', '9'), row('', '7', '5'), row('g', '1', '1')]);
  });

  it('finds nothing wrong with a complete map', () => {
    const gates = [{ gate: '', pins: pins('1', '2') }];
    expect(checkMap(gates, ['1', '2'], mapByNumber(gates, ['1', '2'], []))).toEqual({ unmappedPins: [], unusedPads: [], unknownRows: [] });
  });
});
