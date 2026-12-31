import { describe, expect, it } from 'vitest';
import type { PcbSimulationFacts } from '../annotate/annotation.protocol';
import { KIND, keyOf, NOTHING, pickOf, pinIds, pinRows, pinsOfRows, PROPOSED, TEXT, withRow } from './pcb-model-form';

const on = (unit: number, node: string, pin: string) => ({ unit, node, gate: 'A', pin });
const pin = (gate: string, number: string, name: string) => ({ id: name === number ? `${gate}:${number}` : number, gate, number, name, unconnected: false });
const choice = (kind: number, part: string, ...nodes: string[]) => ({ kind, part, nodes }) as unknown as PcbSimulationFacts['choices'][number];
const facts = (current: object, chosen = true): PcbSimulationFacts =>
  ({ chosen, current: { part: '', settings: [], pins: [], text: null, ...current }, choices: [choice(KIND.switch, '', 'a', 'b'), choice(KIND.switch, '', 'a', 'b', 'c'), choice(KIND.part, 'LM358', 'p', 'n')] }) as unknown as PcbSimulationFacts;

describe('the window for a simulation model', () => {
  it('has a row for each node of each unit, and one for each pin of a node', () => {
    const pins = [on(0, 'd', '2'), on(0, 'd', '4'), on(0, 'g', '1'), on(0, 'x', '9')];
    const rows = pinRows(['d', 'g', 's'], pins);
    expect(rows).toEqual([{ unit: 0, node: 'd', pin: '2' }, { unit: 0, node: 'd', pin: '4' }, { unit: 0, node: 'g', pin: '1' }, { unit: 0, node: 's', pin: '' }]);
    expect(pinRows(['p', 'n'], [on(1, 'p', '5')]).map(({ unit, node, pin }) => `${unit}${node}${pin}`)).toEqual(['0p', '0n', '1p5', '1n']);
    expect(pinRows(['p'], [on(1, 'p', '5')], 1)).toEqual([{ unit: 0, node: 'p', pin: '' }]);
  });

  it('gives the pins of its rows, each once, without the empty ones', () => {
    const rows = withRow([{ unit: 0, node: 'd', pin: '2' }, { unit: 0, node: 's', pin: '3' }], 0);
    expect(rows.map(({ node, pin }) => node + pin)).toEqual(['d2', 'd', 's3']);
    expect(pinsOfRows([...rows, rows[0]], [pin('A', '2', 'D'), pin('B', '3', 'S')])).toEqual([on(0, 'd', '2'), { ...on(0, 's', '3'), gate: 'B' }]);
  });

  it('knows the pins of two gates apart that have only a name, and finds one that all gates share', () => {
    const pins = [pin('A', '+', '+'), pin('B', '+', '+'), pin('A', '8', 'VCC')];
    const model = [on(0, 'p', '+'), { ...on(1, 'p', '+'), gate: 'B' }, { ...on(1, 'vcc', '8'), gate: 'B' }, on(0, 'n', '9')];
    const ids = pinIds(pins, model);
    expect(ids.map((row) => row.pin)).toEqual(['A:+', 'B:+', '8']);
    expect(pinsOfRows(ids, pins).map(({ gate, pin: number }) => gate + number)).toEqual(['A+', 'B+', 'A8']);
  });

  it('opens on the model that the part has', () => {
    expect(pickOf(facts({ kind: KIND.part, part: 'LM358' }, false))).toBe(PROPOSED);
    expect(pickOf(facts({ kind: KIND.part, part: 'LM358' }))).toBe('7:LM358');
    expect(pickOf(facts({ kind: KIND.part, part: 'gone' }))).toBe(PROPOSED);
    expect(pickOf(facts({ kind: KIND.notSimulated }))).toBe(NOTHING);
    expect(pickOf(facts({ kind: KIND.text, text: { name: 'x', entry: 'x', text: 'x' } }))).toBe(TEXT);
    expect(pickOf(facts({ kind: KIND.switch, pins: [on(0, 'a', '1'), on(0, 'b', '2'), on(0, 'c', '3')] }))).toBe(keyOf(choice(KIND.switch, '', 'a', 'b', 'c')));
  });
});
