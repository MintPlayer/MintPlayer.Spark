import { GaugeKind } from '@mintplayer/mercator-simulation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulationDesk, type SimulationDeskHost } from './simulation-desk';
import type { SimulationInput } from './simulation-input';
import { divider, soundReport } from './simulation-test-kit';
import type { CircuitReport, SimulationRequest, SimulationResponse } from './simulation.protocol';

// A run as the page has it (docs/mercator_simulation_PRD.md D8, D13 to D15, D22 to D26), beside an engine that only says what the test makes it say.

function deskOf({ report = soundReport(), editing = true } = {}) {
  const state = { sheet: divider() as SimulationInput | null, report: report as CircuitReport, takes: true, links: 0, ended: 0 };
  const sent: SimulationRequest[] = [];
  const said: string[] = [];
  const modified: { name: string; change: unknown }[] = [];
  let hear: (message: SimulationResponse) => void = () => {};
  const host = {
    annotation: { ask: async () => ({ answer: state.sheet }) },
    drawing: () => 'drawings/1',
    editing: () => editing,
    say: (key: string) => said.push(key),
    modify: (name: string, _: unknown, change: unknown) => modified.push({ name, change }),
    connect: (listener: typeof hear) => {
      hear = listener;
      state.links++;
      return {
        send: (message: SimulationRequest) => {
          sent.push(message);
          // The answer comes later, as from a worker.
          if (message.type === 'load') queueMicrotask(() => listener({ type: 'loaded', report: state.report }));
          if (message.type === 'revalue' || message.type === 'adjust') queueMicrotask(() => listener({ type: 'changed', seq: message.seq, ok: state.takes }));
        },
        end: () => state.ended++,
      };
    },
    drawn: () => {},
  } as unknown as SimulationDeskHost;
  const desk = new SimulationDesk(host);
  const types = () => sent.map(({ type }) => type);
  return { desk, state, sent, said, modified, types, hear: (message: SimulationResponse) => hear(message) };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => vi.unstubAllGlobals());

describe('a run of a circuit', () => {
  it('starts after the check, and stops with nothing left of it', async () => {
    const { desk, state, sent, types } = deskOf();
    await desk.run();
    expect([desk.phase(), types()]).toEqual(['running', ['load', 'start']]);
    expect(sent[1]).toEqual({ type: 'start', run: { zero: false, pace: 1, tolerant: false, until: null } });
    desk.stop();
    expect([desk.phase(), desk.input(), desk.report(), state.ended]).toEqual(['idle', null, null, 1]);
  });

  it('does not start when the check says no, and keeps the list', async () => {
    const { desk, types } = deskOf({ report: soundReport({ ready: false, grounded: false }) });
    await desk.run();
    expect([desk.phase(), desk.blocked(), types()]).toEqual(['idle', true, ['load']]);
    expect(desk.report()).not.toBeNull();
  });

  it('stands still at the resting point', async () => {
    const { desk, sent } = deskOf();
    await desk.operatingPoint();
    expect(desk.phase()).toBe('paused');
    expect(sent[1]).toMatchObject({ type: 'start', run: { until: 0 } });
  });

  it('says for which part it found no answer, and can be tried less exact', async () => {
    const { desk, sent, hear } = deskOf();
    await desk.run();
    hear({ type: 'stuck', time: 0.5, part: 2, instrument: -1 });
    expect([desk.phase(), desk.ended()]).toEqual(['paused', { why: 'stuck', time: 0.5, name: 'R2', place: { owner: 'A1', x: 25, y: 0 } }]);
    await desk.tolerantRun();
    expect(sent.at(-1)).toMatchObject({ type: 'start', run: { tolerant: true } });
    expect(desk.ended()).toBeNull();
  });

  it('ends when the engine fails', async () => {
    const { desk, hear } = deskOf();
    await desk.run();
    hear({ type: 'failed', error: 'no' });
    expect([desk.phase(), desk.ended()]).toEqual(['idle', { why: 'failed', error: 'no' }]);
  });
});

describe('an edit during a run', () => {
  it('goes into it when it is a value', async () => {
    const { desk, state, sent } = deskOf();
    await desk.run();
    state.sheet = divider({ values: ['1k', '3k'] });
    await desk.edited();
    expect(sent.at(-1)).toMatchObject({ type: 'revalue', part: 2, value: '3k' });
    expect([desk.phase(), desk.ended()]).toEqual(['running', null]);
    // The next edit is compared with what runs now.
    const before = sent.length;
    await desk.edited();
    expect(sent).toHaveLength(before);
  });

  it('stops it when the engine can not take the value, or the circuit is another', async () => {
    for (const other of [true, false]) {
      const { desk, state } = deskOf();
      await desk.run();
      state.takes = false;
      state.sheet = other ? { ...divider(), wires: [] } : divider({ values: ['1k', 'soon'] });
      await desk.edited();
      expect([desk.phase(), desk.ended(), desk.input()]).toEqual(['idle', { why: 'changed' }, null]);
    }
  });

  it('makes the list again when nothing runs', async () => {
    const { desk, state } = deskOf({ report: soundReport({ ready: false }) });
    await desk.run();
    state.report = soundReport();
    await desk.edited();
    expect([desk.phase(), desk.blocked(), state.links]).toEqual(['idle', false, 2]);
  });
});

describe('what the user does while it runs', () => {
  it('operates a switch by its key, without an edit', async () => {
    const { desk, state, sent, modified } = deskOf();
    const sheet = divider();
    state.sheet = { ...sheet, parts: [{ ...sheet.parts[0], operated: 'switch', settings: { key: 'S' } }, sheet.parts[1]] };
    expect(desk.key('s')).toBe(false);
    await desk.run();
    expect([desk.key('x'), desk.key('s')]).toEqual([false, true]);
    expect(sent.at(-1)).toEqual({ type: 'operate', part: 1, position: 1 });
    desk.key('s');
    expect([sent.at(-1), modified]).toEqual([{ type: 'operate', part: 1, position: 0 }, []]);
  });

  it('measures where it is clicked, and no more after a second click', async () => {
    const { desk } = deskOf();
    const at = { owner: 'A1', x: 0, y: 0 };
    await desk.run();
    desk.mark({ kind: GaugeKind.Volt, a: 2, b: -1 }, at);
    desk.mark({ kind: GaugeKind.Pin, a: 200, b: -1 }, at);
    desk.mark({ kind: GaugeKind.Volt, a: 1, b: 2 }, at);
    expect(desk.marks().map(({ name, unit }) => [name, unit])).toEqual([['OUT', 'V'], ['R2.1', 'A'], ['VIN − OUT', 'V']]);
    desk.mark({ kind: GaugeKind.Volt, a: 2, b: -1 }, at);
    expect(desk.marks().map(({ name }) => name)).toEqual(['R2.1', 'VIN − OUT']);
  });

  it('changes a setting as an edit, and only in a drawing that is edited', () => {
    const editor = deskOf();
    editor.desk.setInstrument('B1', { volt: '9V' });
    expect(editor.modified).toEqual([{ name: 'pcbInstrumentSettings', change: { kind: 'pcb', op: { op: 'instrument', settings: [{ name: 'volt', value: '9V' }] } } }]);
    const viewer = deskOf({ editing: false });
    viewer.desk.setInstrument('B1', { volt: '9V' });
    expect([viewer.modified, viewer.said]).toEqual([[], ['pcbLibraryNotEditing']]);
  });
});

describe('a design with a high voltage', () => {
  it('says once what a simulation is not', async () => {
    const { desk } = deskOf({ report: soundReport({ highest: 325 }) });
    await desk.run();
    expect(desk.danger()).toBe(true);
    desk.dangerRead();
    expect(desk.danger()).toBe(false);
    const again = deskOf({ report: soundReport({ highest: 325 }) });
    await again.desk.run();
    expect(again.desk.danger()).toBe(false);
  });
});
