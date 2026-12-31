import { BlockRecord, PcbComponent, PcbDesign, PcbGate, PcbModelKind, PcbPin, PcbPinType, PcbSimulation } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { storedSimulation, type Blocks, type SimulationSource } from './pcb-simulation';
import { LONGEST_MODEL_TEXT, modelChoices, readModelText, sourceOf } from './pcb-simulation-choices';

function part(name: string, prefix: string, description: string, ...pins: [number: string, name: string][]): [PcbComponent, Blocks] {
  const block = new BlockRecord();
  block.name = 'sym';
  for (const [number, pinName] of pins) block.entities.push(Object.assign(new PcbPin(), { number, name: pinName, pinType: PcbPinType.Passive }));
  const component = Object.assign(new PcbComponent(), { id: 1, name, prefix, description });
  component.gates = [Object.assign(new PcbGate(), { name: 'A', symbolBlock: 'sym' })];
  return [component, { get: (wanted) => (wanted === 'sym' ? block : null) }];
}
const mosfet = part('IRLZ44N', 'Q', 'N-channel MOSFET', ['1', 'G'], ['2', 'D'], ['3', 'S']);
const on = (pins: SimulationSource['pins']): string => pins.map(({ node, pin }) => `${node}=${pin}`).join(' ');

describe('the models a part can get (simulation PRD D16)', () => {
  it('are on the pins that the rule tells, with the datasheet where there is one', () => {
    const choices = modelChoices(...mosfet);
    const irf = choices.find(({ part: name }) => name === 'IRF540')!;
    expect([irf.nodes, irf.labels, on(irf.pins), irf.maker, irf.slow]).toEqual([['d', 'g', 's'], ['drain', 'gate', 'source'], 'g=1 d=2 s=3', 'Vishay', true]);
    expect(choices.find(({ part: name }) => name === 'generic Zener diode')?.settings).toEqual(['volt']);
    expect(choices.find(({ kind }) => kind === PcbModelKind.Resistor)).toMatchObject({ part: '', nodes: ['a', 'b'], settings: ['ohm'], pins: [] });
  });

  it('have a change-over switch with the nodes that the proposal gives it', () => {
    const over = modelChoices(...part('SW_SPDT', 'SW', 'Switch, single pole double throw', ['1', 'A'], ['2', 'B'], ['3', 'C'])).find(({ kind, nodes }) => kind === PcbModelKind.Switch && nodes.length === 3)!;
    expect([over.labels, on(over.pins)]).toEqual([['common', 'contact1', 'contact2'], 'a=1 com=2 b=3']);
  });

  it('all have a name for each of their nodes, but for the pins that the user sets: theirs are the numbers', () => {
    for (const { part: name, nodes, labels } of modelChoices(...mosfet).filter((choice) => choice.part !== 'pins')) expect([name, labels.length, labels.includes('')]).toEqual([name, nodes.length, false]);
  });
});

describe('a text that the user adds (D20)', () => {
  it('gives its models, and the pins of the one that was asked for', () => {
    const text = '.model small nmos(level=1)\n.subckt IRLZ44N 1 2 3\nr1 1 2 1k\nr2 3 2 1k\n.ends';
    const first = readModelText(...mosfet, text);
    expect(first.offers).toEqual([{ name: 'small', kind: 'nmos' }, { name: 'irlz44n', kind: 'subckt' }]);
    expect(first.picked).toMatchObject({ name: 'small', labels: ['drain', 'gate', 'source'], problems: [] });
    const second = readModelText(...mosfet, text, 'IRLZ44N').picked!;
    expect([second.name, on(second.pins), second.labels]).toEqual(['irlz44n', '2=1 1=2 3=3', ['', '', '']]);
  });

  it('is refused by what it needs', () => {
    expect(readModelText(...mosfet, '.model big nmos(level=54)').picked?.problems).toEqual([{ trouble: 'ModelKind', subject: 'nmos level 54', line: expect.any(Number) }]);
    expect(readModelText(...mosfet, '$CDNENCSTART\nabc')).toMatchObject({ offers: [], picked: null, problems: [{ trouble: 'Encrypted' }] });
    expect(readModelText(...mosfet, '.include "other.lib"\n.model d d')).toMatchObject({ problems: [{ trouble: 'Command', subject: '.include' }], picked: { problems: [] } });
    expect(readModelText(...mosfet, ' '.repeat(LONGEST_MODEL_TEXT + 1)).problems).toMatchObject([{ trouble: 'TooLong' }]);
    expect(readModelText(...mosfet, 'just words')).toMatchObject({ offers: [], problems: [], picked: null });
  });

  it('goes to the design and comes back the same', () => {
    const design = new PcbDesign();
    const source: SimulationSource = {
      kind: PcbModelKind.Text,
      part: '',
      settings: [],
      pins: [{ unit: 0, node: 'g', gate: 'A', pin: '1' }],
      text: { name: 'Mine', entry: 'small', text: '.model small nmos', libraryId: '' },
    };
    expect(sourceOf(design, storedSimulation(design, source))).toEqual(source);
    expect(sourceOf(design, new PcbSimulation())).toMatchObject({ kind: PcbModelKind.Unknown, text: null });
  });
});
