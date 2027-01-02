import { PcbModelKind } from '@mintplayer/mercator-cad';
import { Fault } from '@mintplayer/mercator-simulation';
import { describe, expect, it } from 'vitest';
import { amount, beside, knobSteps, turnedStep, written } from './amounts';
import { circuitChange, withValuesOf } from './circuit-change';
import { circuitProblems } from './circuit-problems';
import type { SimulatedInstrument, SimulationInput } from './simulation-input';
import { hitAt, instrumentAt, InstrumentTaps } from './simulation-sheets';
import { divider, soundReport } from './simulation-test-kit';
import { wireCurrents, wireTrees } from './wire-currents';

// What the page makes of a circuit and its answers (docs/mercator_simulation_PRD.md D11, D12, D14, D21, D23).

describe('amounts', () => {
  it('has four digits and a prefix', () => {
    expect([amount(0.0033241, 'V'), amount(-0.001676, 'A'), amount(1234, 'Ω'), amount(0.99996, 'V'), amount(0, 'V')]).toEqual(['3.324 mV', '−1.676 mA', '1.234 kΩ', '1.000 V', '0.000 V']);
    expect([amount(3.3241, 'V', 4, 'nl'), amount(NaN, 'V')]).toEqual(['3,324 V', '— V']);
  });
  it('takes the rounding of the engine for nothing', () => {
    expect([beside(-2.22e-9, 5), beside(-0.002, 5), beside(0, 0)]).toEqual([0, -0.002, 0]);
  });
  it('writes what the mouse sets as a setting', () => {
    expect([0, -1.35, 2, 0.05, -0.00005, 1500].map((volt) => written(volt, 'V'))).toEqual(['0V', '-1.35V', '2V', '50mV', '-50uV', '1.5kV']);
  });
  it('turns a knob one step from any amount, and no further than its last', () => {
    const steps = [1, 2, 5, 10];
    expect([turnedStep(steps, 2, 1), turnedStep(steps, 2, -1), turnedStep(steps, 3, 1), turnedStep(steps, 3, -1), turnedStep(steps, 10, 1), turnedStep(steps, 1, -1)]).toEqual([2, 0, 2, 1, 3, 0]);
  });
  it('has the steps of a knob', () => {
    expect(knobSteps(1e-3, 1e-2, 'V')).toEqual(['1mV', '2mV', '5mV', '10mV']);
  });
});

describe('the check in words', () => {
  const found = (input: SimulationInput, report = soundReport()) => circuitProblems(input, report).map(({ level, key, args }) => [level, key, ...args]);

  it('says that the board has no way in for the power, unless a connector is on it', () => {
    const input = divider();
    expect(found(input)).toEqual([['note', 'app.simNeedsConnector', 'VS1', 'VIN']]);
    const connector = { ...input.parts[0], id: 3, designator: 'J1', kind: PcbModelKind.NotSimulated };
    expect(found({ ...input, parts: [...input.parts, connector], pins: [...input.pins, { ...input.pins[0], id: 300, part: 3 }] })).toEqual([]);
  });

  it('puts first what stops the run, with the part, its place and what can be done', () => {
    const report = soundReport({ ready: false, flaws: [{ fault: Fault.NoModel, part: 2, instrument: -1, subject: '', trouble: 0, line: 0 }] });
    const [first, second] = circuitProblems(divider(), report);
    expect(first).toMatchObject({ level: 'stop', key: 'app.simNoModel', args: ['R2'], part: 2, place: { owner: 'A1', x: 25, y: 0 }, actions: ['model', 'leaveOut'] });
    expect(second.level).toBe('note');
  });

  it('names both supplies that contradict each other, and tells them from a short', () => {
    const clash = (volt: number) => soundReport({ ready: false, clashes: [{ parts: [], supplies: [], instruments: [0, 1], volt }] });
    expect(found(divider(), clash(5))[0]).toEqual(['stop', 'app.simClash', 'VS1, XMM1']);
    expect(found(divider(), clash(0))[0]).toEqual(['stop', 'app.simShorted', 'VS1, XMM1']);
  });

  it('names a part that is left out because the pins of its model are not on the sheet', () => {
    const problem = circuitProblems({ ...divider(), lost: [2] }, soundReport()).find(({ key }) => key === 'app.simPinsNotFound');
    expect(problem).toMatchObject({ level: 'warn', args: ['R2'], part: 2, actions: ['model'] });
  });

  it('asks for a ground only when there is none to choose', () => {
    const report = soundReport({ ready: false, grounded: false });
    expect(found({ ...divider(), grounds: [] }, report)[0]).toEqual(['stop', 'app.simNoGround']);
    expect(found({ ...divider(), grounds: [0, 1] }, report).map(([, key]) => key)).not.toContain('app.simNoGround');
  });

  it('is silent about a wire that nothing is on', () => {
    const input = divider();
    const loose = { ...input, nets: [...input.nets, { name: 'Net-1', ground: false }] };
    const island = (nets: number[], pins: number[]) => soundReport({ islands: [{ nets, pins, stuck: false }] });
    expect(found(loose, island([3], []))).toHaveLength(1);
    expect(found(loose, island([2], [101, 200]))[0]).toEqual(['warn', 'app.simIsland', 'R1.2, R2.1']);
  });
});

describe('an edit while the circuit runs', () => {
  it('goes into the run when it is a value or a setting', () => {
    expect(circuitChange(divider(), divider())).toEqual({ change: 'none' });
    const now = divider({ values: ['1k', '2k2'], volt: '9V' });
    expect(circuitChange(divider(), now)).toEqual({ change: 'values', values: [{ part: 2, value: '2k2' }], settings: [{ instrument: 0, name: 'volt', value: '9V' }], pins: [] });
    expect(circuitChange(withValuesOf(divider(), now), now)).toEqual({ change: 'none' });
  });

  it('is none when it only says how a run begins', () => {
    expect(circuitChange(divider(), divider({ settings: { closed: '1', key: 'a' } }))).toEqual({ change: 'none' });
  });

  it('sees a pin that is set otherwise', () => {
    expect(circuitChange(divider(), divider({ settings: { 'pin.5': 'high' } }))).toMatchObject({ change: 'values', pins: [{ part: 1, name: 'pin.5', value: 'high' }] });
  });

  it('stops the run when the circuit is another', () => {
    const input = divider();
    expect(circuitChange(input, { ...input, wires: [] })).toEqual({ change: 'other' });
    expect(circuitChange(input, { ...input, instruments: input.instruments.slice(0, 1) })).toEqual({ change: 'other' });
  });

  it('does not mind that the sheets are read in another order', () => {
    const input = divider();
    expect(circuitChange(input, { ...input, pins: [...input.pins].reverse(), parts: [...input.parts].reverse() })).toEqual({ change: 'none' });
  });
});

describe('the current in the wires', () => {
  type Shape = Pick<SimulationInput, 'wires' | 'pins' | 'exits' | 'instruments'>;
  const pin = (id: number, x: number, y: number) => ({ id, part: id, number: '1', name: '', net: 0, owner: 'A1', x, y });
  const wire = (...ends: [number, number, number, number]) => ({ owner: 'A1', net: 0, ends });
  const shape = (wires: Shape['wires'], pins: Shape['pins'], exits: Shape['exits'] = []): Shape => ({ wires, pins, exits, instruments: [] });
  /** The current in each piece from its left end to its right one. */
  const toRight = (input: Shape, currents: readonly number[]): Record<string, number> => {
    const trees = wireTrees(input);
    const flow = wireCurrents(trees, Float64Array.from(currents), []);
    return Object.fromEntries(trees.pieces.map(({ ends }, i) => [`${Math.min(ends[0], ends[2])}-${Math.max(ends[0], ends[2])}`, ends[0] <= ends[2] ? flow[i] : -flow[i]]));
  };

  it('is what the pins beyond it take', () => {
    // 3 come out of the first pin; 2 go in halfway and 1 at the end.
    expect(toRight(shape([wire(0, 0, 20, 0)], [pin(1, 0, 0), pin(2, 10, 0), pin(3, 20, 0)]), [-3, 2, 1])).toEqual({ '0-10': 3, '10-20': 1 });
  });

  it('leaves the sheet where the net goes on elsewhere', () => {
    expect(toRight(shape([wire(0, 0, 10, 0)], [pin(1, 0, 0)], [{ owner: 'A1', net: 0, x: 10, y: 0 }]), [-2])).toEqual({ '0-10': 2 });
  });

  it('cuts a loop of wires open, and every pin still gets its own', () => {
    const square = shape([wire(0, 0, 10, 0), wire(10, 0, 10, 10), wire(10, 10, 0, 10), wire(0, 10, 0, 0)], [pin(1, 0, 0), pin(2, 10, 10)]);
    const trees = wireTrees(square);
    expect(trees.pieces).toHaveLength(3);
    const into = trees.pieces.reduce((sum, { ends }, i) => {
      const flow = wireCurrents(trees, Float64Array.from([-1, 1]), [])[i];
      return sum + (ends[2] === 10 && ends[3] === 10 ? flow : 0) - (ends[0] === 10 && ends[1] === 10 ? flow : 0);
    }, 0);
    expect(into).toBe(1);
  });
});

describe('what is under the pointer', () => {
  const input = divider();
  const desk = { input: () => input, operable: () => [input.parts[1]] } as unknown as Parameters<typeof hitAt>[0];
  it('is a pin before its part, a part before the wire, and nothing on another sheet', () => {
    expect(hitAt(desk, 'A1', [10.2, 0], 1)).toMatchObject({ on: 'pin', pin: { id: 101 } });
    expect(hitAt(desk, 'A1', [25, 0.5], 1)).toMatchObject({ on: 'part', part: { designator: 'R2' } });
    expect(hitAt(desk, 'A1', [15, 0.5], 1)).toMatchObject({ on: 'wire', wire: { net: 2 } });
    // A finger on a small symbol reaches its pins too.
    expect(hitAt(desk, 'A1', [25, 0.5], 10)).toMatchObject({ on: 'part', part: { designator: 'R2' } });
    expect(hitAt(desk, 'A1', [20.3, 0], 10)).toMatchObject({ on: 'pin' });
    expect([hitAt(desk, 'A1', [15, 5], 1), hitAt(desk, 'A2', [15, 0], 1)]).toEqual([null, null]);
  });

  const scope = { handle: 'F1', owner: 'A1', box: [12, -3, 18, 3] } as unknown as SimulatedInstrument;
  it('is an instrument before a wire that a finger also reaches', () => {
    const measured = { input: () => ({ ...input, instruments: [scope] }), operable: () => [] } as unknown as Parameters<typeof hitAt>[0];
    expect([hitAt(measured, 'A1', [15, 0.5], 10), hitAt(measured, 'A1', [11, 0.5], 1)]).toEqual([null, expect.objectContaining({ on: 'wire' })]);
    expect([instrumentAt([scope], 'A1', [15, 0], 0), instrumentAt([scope], 'A1', [19, 0], 2), instrumentAt([scope], 'A1', [21, 0], 2), instrumentAt([scope], 'A2', [15, 0], 2)]).toEqual([scope, scope, null, null]);
  });

  it('sees the second tap on one instrument, and no third', () => {
    const taps = new InstrumentTaps();
    expect([taps.second('F1', 0), taps.second('F1', 300), taps.second('F1', 400)]).toEqual([false, true, false]);
    expect([taps.second('F2', 500), taps.second('F1', 600), taps.second('F1', 1200), taps.second(null, 1300), taps.second('F1', 1400)]).toEqual([false, false, false, false, false]);
  });
});
