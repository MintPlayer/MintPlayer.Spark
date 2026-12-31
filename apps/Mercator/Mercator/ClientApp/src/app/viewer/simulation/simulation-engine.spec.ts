import { describe, expect, it } from 'vitest';
import { SimulationEngine } from './simulation-engine';
import { divider } from './simulation-test-kit';
import type { Look, RunSettings, Seen, SimulationResponse } from './simulation.protocol';

// The engine as its worker drives it (docs/mercator_simulation_PRD.md D9 to D14, D26), with a clock of the test's own.

const RUN: RunSettings = { zero: false, pace: null, tolerant: false, until: null };
const LOOK: Look = { volts: true, currents: true, pins: [], flows: [], panels: [{ ask: 'reading', instrument: 1 }] };

function running(run: Partial<RunSettings> = {}) {
  const heard: SimulationResponse[] = [];
  let ms = 0;
  const engine = new SimulationEngine((message) => heard.push(message), () => ++ms);
  // As it arrives in the worker: bare data.
  const { plan, pins } = divider();
  engine.take({ type: 'load', plan: structuredClone(plan), pins: pins.map(({ id }) => id) });
  engine.take({ type: 'start', run: { ...RUN, ...run } });
  const last = <T extends SimulationResponse['type']>(type: T) => heard.filter((message): message is Extract<SimulationResponse, { type: T }> => message.type === type).at(-1)!;
  const look = (): Seen => {
    engine.take({ type: 'look', seq: 1, look: LOOK });
    return last('seen').seen;
  };
  const slices = (most: number): void => {
    for (let i = 0; i < most && engine.slice() !== null; i++);
  };
  return { engine, heard, last, look, slices };
}

describe('the engine beside the page', () => {
  it('gives the voltages and currents at rest', () => {
    const { heard, last, look } = running({ until: 0 });
    expect(heard.map(({ type }) => type)).toEqual(['loaded', 'started', 'done']);
    expect(last('loaded').report).toMatchObject({ ready: true, grounded: true, powered: true, flaws: [], clashes: [], highest: 5 });
    const { volts, currents, speed } = look();
    expect([volts[0], speed]).toEqual([0, 0]);
    expect(volts[1]).toBeCloseTo(5, 6);
    // The meter has 10 megaohm.
    expect(volts[2]).toBeCloseTo(2.5, 3);
    // Into the part at the one pin, and out at the other.
    expect(currents[0]).toBeCloseTo(0.0025, 5);
    expect(currents[1]).toBeCloseTo(-0.0025, 5);
  });

  it('stops by itself where it was told to, and the meter has read by then', () => {
    const { engine, last, look, slices } = running({ until: 0.002 });
    slices(1000);
    expect(last('done')).toEqual({ type: 'done' });
    expect(engine.slice()).toBeNull();
    const { time, panels } = look();
    expect(time).toBeCloseTo(0.002, 9);
    const [reading] = panels;
    expect(reading.answer === 'reading' ? reading.leads[0]?.mean : null).toBeCloseTo(2.5, 3);
  });

  it('takes another value while it runs', () => {
    const { engine, last, look, slices } = running();
    slices(2);
    const before = look();
    engine.take({ type: 'revalue', seq: 7, part: 2, value: '3k' });
    expect(last('changed')).toEqual({ type: 'changed', seq: 7, ok: true });
    slices(2);
    const after = look();
    expect(after.time).toBeGreaterThan(before.time);
    expect(after.volts[2]).toBeCloseTo(3.75, 2);
    // Every step since the last look counts, those before the change too.
    expect(after.low[2]).toBeCloseTo(2.5, 2);
    expect(after.high[2]).toBeCloseTo(3.75, 2);
    engine.take({ type: 'adjust', seq: 8, instrument: 0, name: 'volt', value: '10V' });
    slices(2);
    expect([last('changed').ok, Math.round(look().volts[1])]).toEqual([true, 10]);
    engine.take({ type: 'adjust', seq: 9, instrument: 9, name: 'volt', value: '10V' });
    expect(last('changed')).toEqual({ type: 'changed', seq: 9, ok: false });
  });

  it('keeps to the pace, and stands still while paused', () => {
    const { engine, look, slices } = running({ pace: 0.001 });
    slices(50);
    const { time } = look();
    // The test's clock went on a few hundred ms at most: a thousandth of that.
    expect(time).toBeGreaterThan(0);
    expect(time).toBeLessThan(0.001);
    engine.take({ type: 'pause' });
    expect([engine.slice(), look().time]).toEqual([null, time]);
    engine.take({ type: 'resume' });
    expect(engine.slice()).not.toBeNull();
  });
});
