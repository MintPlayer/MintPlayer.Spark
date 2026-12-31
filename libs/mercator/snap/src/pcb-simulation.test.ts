import { BlockRecord, PcbComponent, PcbDesign, PcbGate, PcbModelKind, PcbModelPin, PcbParameter, PcbPart, PcbPin, PcbPinType, PcbSimulation } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { addComponentCopy, refreshComponent, type ComponentSource } from './pcb-place';
import { componentPins, digitalChoices, dropUnusedModels, modelFacts, modelSettings, proposedSimulation, simulationOf, storedSimulation, type Blocks, type SimulationSource } from './pcb-simulation';

type Pin = readonly [number: string, name: string, type?: PcbPinType];

/** A component with a gate for each list of pins, and the blocks its gates name. */
function componentWith(name: string, prefix: string, description: string, ...gates: Pin[][]): { component: PcbComponent; blocks: Blocks } {
  const blocks = new Map<string, BlockRecord>();
  const component = Object.assign(new PcbComponent(), { id: 1, name, prefix, description });
  component.gates = gates.map((pins, at) => {
    const block = new BlockRecord();
    block.name = `sym-${at}`;
    for (const [number, pinName, pinType = PcbPinType.Passive] of pins) block.entities.push(Object.assign(new PcbPin(), { number, name: pinName, pinType }));
    blocks.set(block.name, block);
    return Object.assign(new PcbGate(), { name: 'ABC'[at], symbolBlock: block.name });
  });
  return { component, blocks: { get: (block) => blocks.get(block) ?? null } };
}

const pinsOf = (simulation: PcbSimulation): string[] => simulation.pins.map(({ unit, node, gate, pin }) => `${unit} ${node}=${gate}${pin}`);
const text: SimulationSource = {
  kind: PcbModelKind.Text,
  part: '',
  settings: [],
  pins: [{ unit: 0, node: 'in', gate: 'A', pin: '1' }],
  text: { name: 'Mine', entry: 'MINE', text: '.subckt MINE in\nr1 in 0 1k\n.ends' },
};

describe('the model that is proposed for a component (simulation PRD D37)', () => {
  it('has the pins of all gates, each unit with the supply', () => {
    const { Input, Output, PowerIn } = PcbPinType;
    const { component, blocks } = componentWith(
      'LM358',
      'U',
      'Dual Operational Amplifiers',
      [['1', '~', Output], ['2', '-', Input], ['3', '+', Input]],
      [['5', '+', Input], ['6', '-', Input], ['7', '~', Output]],
      [['4', 'V-', PowerIn], ['8', 'V+', PowerIn]],
    );
    const simulation = proposedSimulation(component, blocks);
    expect([simulation.kind, simulation.part, simulation.chosen]).toEqual([PcbModelKind.Part, 'LM358', false]);
    expect(pinsOf(simulation)).toEqual(['0 o=A1', '0 n=A2', '0 p=A3', '1 p=B5', '1 n=B6', '1 o=B7', '0 vee=C4', '0 vcc=C8', '1 vee=C4', '1 vcc=C8']);
    expect(modelFacts(new PcbDesign(), simulation, '', componentPins(component, blocks))).toMatchObject({ origin: 'datasheet', name: 'LM358', maker: 'Texas Instruments', needs: '', idle: [] });
  });

  it('knows the same pin of two gates apart where it has no number of its own, as in EAGLE', () => {
    const { component, blocks } = componentWith('LM358', 'IC', 'Dual op-amp', [['+', '+'], ['-', '-'], ['OUT', 'OUT']], [['+', '+'], ['-', '-'], ['OUT', 'OUT']], [['V+', 'V+'], ['V-', 'V-']]);
    const pins = componentPins(component, blocks);
    expect(pins.map(({ id }) => id)).toEqual(['A:+', 'A:-', 'A:OUT', 'B:+', 'B:-', 'B:OUT', 'C:V+', 'C:V-']);
    const simulation = proposedSimulation(component, blocks);
    expect(pinsOf(simulation).filter((pin) => pin.includes(' p='))).toEqual(['0 p=A+', '1 p=B+']);
    simulation.pins = simulation.pins.filter(({ unit }) => unit === 0);
    expect(modelFacts(new PcbDesign(), simulation, '', pins).idle).toEqual(['+', '-', 'OUT']);
  });

  it('is by the value for a resistor, and asks for one that it can read', () => {
    const { component, blocks } = componentWith('R', 'R', 'Resistor', [['1', ''], ['2', '']]);
    const simulation = proposedSimulation(component, blocks);
    const facts = (value: string) => modelFacts(new PcbDesign(), simulation, value, componentPins(component, blocks));
    expect(simulation.kind).toBe(PcbModelKind.Resistor);
    expect([facts('4k7').origin, facts('4k7').needs, facts('R').needs]).toEqual(['value', '', 'value']);
  });

  it('says which pins do nothing, but not those that the part itself does not connect', () => {
    const { component, blocks } = componentWith('MIC5365', 'U', 'LDO Regulator, 2.5V fixed output', [['1', 'EN'], ['2', 'GND'], ['3', 'VIN'], ['4', 'VOUT'], ['5', 'NC', PcbPinType.NotConnected]]);
    const simulation = proposedSimulation(component, blocks);
    expect(modelFacts(new PcbDesign(), simulation, '', componentPins(component, blocks))).toMatchObject({ origin: 'generic', name: 'generic regulator', idle: ['EN'], needs: '' });
  });

  it('takes a Zener diode’s voltage from the value beside it, unless its model has one', () => {
    const { component, blocks } = componentWith('D_Zener', 'D', 'Zener diode', [['1', 'K'], ['2', 'A']]);
    const simulation = proposedSimulation(component, blocks);
    const needs = (value: string) => modelFacts(new PcbDesign(), simulation, value, []).needs;
    expect([needs('D_Zener'), needs('5V1')]).toEqual(['volt', '']);
    expect(modelSettings(simulation, '5V1').map(({ name, value }) => [name, value])).toEqual([['volt', 5.1]]);
    simulation.settings = [Object.assign(new PcbParameter(), { name: 'volt', value: '3V3' })];
    expect(modelSettings(simulation, '5V1').map(({ value }) => value)).toEqual([3.3]);
  });

  it('is nothing for a part that the rule can’t tell, or whose symbols are not there', () => {
    const { component, blocks } = componentWith('ATtiny85', 'U', 'Microcontroller', [['1', 'PB5'], ['4', 'GND']]);
    const simulation = proposedSimulation(component, blocks);
    expect([simulation.kind, simulation.pins]).toEqual([PcbModelKind.Unknown, []]);
    expect(modelFacts(new PcbDesign(), simulation, '', componentPins(component, blocks)).origin).toBe('unknown');
  });
});

describe('logic parts and a chip whose pins are set (simulation PRD D34)', () => {
  const { component, blocks } = componentWith('ATtiny85', 'U', 'Microcontroller', [['1', 'PB5'], ['4', 'GND'], ['8', 'VCC']]);
  const choices = digitalChoices(component, blocks);

  it('offers the chip with the supply pins by their names, and the others by their numbers', () => {
    const chip = choices.find(({ part }) => part === 'pins')!;
    expect(chip.nodes).toEqual(['1', 'vcc', 'gnd']);
    expect(chip.pins.map(({ node, pin }) => `${node}=${pin}`)).toEqual(['1=1', 'gnd=4', 'vcc=8']);
    const simulation = Object.assign(new PcbSimulation(), { kind: PcbModelKind.Part, part: 'pins', pins: chip.pins.map((pin) => Object.assign(new PcbModelPin(), pin)) });
    expect(modelFacts(new PcbDesign(), simulation, '', componentPins(component, blocks))).toMatchObject({ origin: 'pins', idle: [] });
  });

  it('offers the generic logic parts, and says that a logic part is generic', () => {
    expect(choices.map(({ part }) => part)).toEqual(expect.arrayContaining(['generic NAND', 'generic D flip-flop', '74HC00', 'CD4017']));
    const simulation = Object.assign(new PcbSimulation(), { kind: PcbModelKind.Part, part: '74HC00' });
    expect(modelFacts(new PcbDesign(), simulation, '', [])).toMatchObject({ origin: 'generic', name: '74HC00' });
  });
});

describe('the model a placed part has', () => {
  it('is its own, else its component’s, else the proposal', () => {
    const { component, blocks } = componentWith('1N4148', 'D', 'Diode', [['1', 'K'], ['2', 'A']]);
    const part = new PcbPart();
    expect(simulationOf(part, component, blocks).part).toBe('1N4148');
    component.simulation = Object.assign(new PcbSimulation(), { kind: PcbModelKind.Part, part: 'generic diode' });
    expect(simulationOf(part, component, blocks)).toBe(component.simulation);
    part.simulation = Object.assign(new PcbSimulation(), { kind: PcbModelKind.NotSimulated });
    expect(simulationOf(part, component, blocks)).toBe(part.simulation);
  });

  it('keeps a text once in the design, and drops it when nothing names it', () => {
    const design = new PcbDesign();
    const first = storedSimulation(design, text);
    const second = storedSimulation(design, { ...text, pins: [] });
    expect([design.models.length, second.model, first.chosen]).toEqual([1, first.model, true]);
    expect(modelFacts(design, first, '', [])).toMatchObject({ origin: 'text', name: 'Mine' });
    const part = Object.assign(new PcbPart(), { simulation: first });
    dropUnusedModels(design, [part]);
    expect(design.models).toHaveLength(1);
    dropUnusedModels(design, []);
    expect(design.models).toEqual([]);
    expect(modelFacts(design, first, '', []).origin).toBe('unknown');
  });
});

describe('a component from the library', () => {
  const source = (over: Partial<ComponentSource> = {}): ComponentSource => ({
    libraryId: 'lib-1',
    modified: '',
    name: 'Mine',
    prefix: 'U',
    description: '',
    datasheet: '',
    source: '',
    licence: '',
    parameters: [],
    gates: [],
    footprints: [],
    blocks: [],
    ...over,
  });

  it('brings its model, and an update keeps what the user chose unless the library has a model', () => {
    const design = new PcbDesign();
    const component = addComponentCopy(design, source({ simulation: text }));
    expect([component.simulation!.kind, design.models[0].entry]).toEqual([PcbModelKind.Text, 'MINE']);
    refreshComponent(design, component, source());
    expect(component.simulation!.kind).toBe(PcbModelKind.Text);
    refreshComponent(design, component, source({ simulation: { kind: PcbModelKind.NotSimulated, part: '', settings: [], pins: [] } }));
    expect(component.simulation!.kind).toBe(PcbModelKind.NotSimulated);
  });

  it('has a proposed model proposed again at an update', () => {
    const design = new PcbDesign();
    const component = addComponentCopy(design, source());
    component.simulation = Object.assign(new PcbSimulation(), { kind: PcbModelKind.Part, part: 'generic diode' });
    refreshComponent(design, component, source());
    expect(component.simulation).toBeNull();
  });
});
