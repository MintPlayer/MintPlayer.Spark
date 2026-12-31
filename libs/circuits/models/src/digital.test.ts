import { logicName, logicNodes, logicPart, logicPartNames } from '@mintplayer/circuit-models/digital';
import { chipPins, fitLogic, ModelKind, PartPin, PinKind, propose, type PinNode } from '@mintplayer/circuit-models/proposal';

// The logic parts and how a part gets one. tests/MintPlayer.Circuits.Tests/DigitalTests.cs does part of the same in C#.

/** Pins of one gate, by their numbers and names; "~" is KiCad's sign for no name. */
const pins = (numbers: string, names: string[] = []): PartPin[] => numbers.split(' ').map((number, i) => new PartPin('A', number, names[i] ?? '~', PinKind.Other));
const named = (names: string): PartPin[] => names.split(' ').map((name) => new PartPin('A', name, name, PinKind.Other));
const said = (nodes: readonly PinNode[]): string => nodes.map(({ unit, node, number }) => `${unit}${node}=${number}`).join(' ');

it.each([
  ['SN74HC00N', '74HC00'],
  ['74AHC00', '74HC00'],
  ['CD74HCT14', '74HCT14'],
  ['7404', '74LS04'],
  ['SN74LS74AN', '74LS74'],
  ['CD4011BE', 'CD4011'],
  ['HEF4011BP', 'CD4011'],
  ['MC14011BCP', 'CD4011'],
  ['4017', 'CD4017'],
  ['74HC4040', ''],
  ['1N4001', ''],
  ['TC4427', ''],
  ['LM358', ''],
])('knows %s as "%s"', (name, model) => {
  expect(logicName(name)).toBe(model);
});

it('has each logic part under its own name, with a pin number for every node of a numbered one', () => {
  for (const name of logicPartNames()) {
    const part = logicPart(name)!;
    expect(part.name).toBe(name);
    for (const unit of part.units) expect(unit.split(' ')).toHaveLength(logicNodes(part.kind, part.activeLow).length);
  }
  expect(logicPart('generic diode')).toBeNull();
});

it('takes the numbers of the case where the pins have no names, each unit with the supply', () => {
  const proposal = propose('74HC00', 'U', '', pins('1 2 3 4 5 6 7 8 9 10 11 12 13 14'));
  expect([proposal.kind, proposal.part]).toEqual([ModelKind.Part, '74HC00']);
  expect(said(proposal.nodes.filter(({ unit }) => unit === 2))).toBe('2a=9 2b=10 2y=8 2vcc=14 2gnd=7');
});

it('takes the names where there are no numbers', () => {
  expect(said(propose('74HC04', 'U', '', named('1A 1Y 2A 2Y VCC GND')).nodes)).toBe('0a=1A 0y=1Y 1a=2A 1y=2Y 0vcc=VCC 0gnd=GND 1vcc=VCC 1gnd=GND');
});

it('proposes nothing when the supply is on another number than the case has it', () => {
  expect(propose('74HC00', 'U', '', pins('1 2 3 4 5 6 7', ['~', '~', '~', '~', '~', '~', 'VCC'])).kind).toBe(ModelKind.Unknown);
});

it('tells a flip-flop’s Q from the one with a bar, for a part the user picks', () => {
  expect(said(fitLogic('generic D flip-flop', named('D CLK Q ~{Q}')))).toBe('0d=D 0clk=CLK 0q=Q 0nq=~{Q}');
});

it('gives a chip’s pins their numbers, and its supply pins the supply', () => {
  const all = [...pins('1 2 3 4', ['VCC', 'PB0', 'PB1', 'GND']), new PartPin('A', '5', 'NC', PinKind.Unconnected)];
  expect(said(chipPins(all))).toBe('0vcc=1 02=2 03=3 0gnd=4');
});
