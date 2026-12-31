import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { Flow, FlowLink, FlowNode } from '@mintplayer/circuit-solver/flowchart';
import { Recorder } from '@mintplayer/circuit-solver/traces';
import { PlacedPart, PlacedPin } from '@mintplayer/mercator-simulation';
import { describe, expect, it } from 'vitest';
import { copied, SimulationEngine } from './simulation-engine';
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

  it('keeps the samples of a held picture when the recorder writes over them', () => {
    const recorder = new Recorder(10);
    const [, second] = [recorder.channel(), recorder.channel()];
    const sample = (i: number): void => {
      recorder.sample(i);
      recorder.put(0, 0);
      recorder.put(second, 2 * i);
    };
    for (let i = 0; i < 10; i++) sample(i);
    const kept = copied(recorder, [second], 3.5, 6.5);
    for (let i = 10; i < 30; i++) sample(i);
    expect(recorder.begin()).toBe(20);
    expect([kept.begin(), kept.end(), kept.at(0, 3.5), kept.at(0, 6.5)]).toEqual([3, 7, 7, 13]);
  });

  it('follows the flowchart of a chip', () => {
    const { plan } = divider();
    const chip = new PlacedPart(3, ModelKind.Part, '');
    chip.model = 'pins';
    chip.pins = [new PlacedPin(300, 0, '1', 2), new PlacedPin(301, 0, 'vcc', 1), new PlacedPin(302, 0, 'gnd', 0)];
    chip.flow = Object.assign(new Flow(), {
      nodes: [new FlowNode('begin', 'start'), Object.assign(new FlowNode('on', 'set'), { pin: '1', mode: 'high' })],
      links: [new FlowLink('begin', 'out', 'on')],
    });
    plan.parts.push(chip);
    const heard: SimulationResponse[] = [];
    let ms = 0;
    const engine = new SimulationEngine((message) => heard.push(message), () => ++ms);
    engine.take({ type: 'load', plan: structuredClone(plan), pins: [] });
    engine.take({ type: 'start', run: { ...RUN, until: 0.001 } });
    for (let i = 0; i < 1000 && engine.slice() !== null; i++);
    engine.take({ type: 'look', seq: 1, look: { ...LOOK, panels: [] } });
    const seen = heard.find((message) => message.type === 'seen');
    // Without the chip it is 2.5 V.
    expect(seen?.type === 'seen' ? seen.seen.volts[2] : null).toBeGreaterThan(4.5);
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
