import { PcbModelKind } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { kicadSimulation, type KicadSimComponent } from './pcb-simulation-kicad';

const part = (name: string, prefix: string, pins: readonly (readonly [number: string, name: string])[]): KicadSimComponent => ({
  name,
  prefix,
  description: '',
  gates: [{ name, pins: pins.map(([number, pin]) => ({ number, name: pin })) }],
});
const fields = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name: `Sim.${name}`, value }));

const resistor = part('R', 'R', [['1', '~'], ['2', '~']]);
const transistor = part('Q_Mine', 'Q', [['1', 'C'], ['2', 'B'], ['3', 'E']]);

describe("KiCad's Sim fields", () => {
  it('takes a resistor by its parameter, in Mercator\'s meaning of numbers', () => {
    const found = kicadSimulation(resistor, fields({ Device: 'R', Params: 'r=1meg', Pins: '1=+ 2=-' }));

    expect(found?.source).toMatchObject({ kind: PcbModelKind.Resistor, settings: [{ name: 'ohm', value: '1000000' }] });
    expect(found?.source.pins.map(({ node, pin }) => [node, pin])).toEqual([['a', '1'], ['b', '2']]);
  });

  it('takes a source as a battery, its plus on the pin the map says', () => {
    const found = kicadSimulation(part('V1', 'V', [['1', '~'], ['2', '~']]), fields({ Device: 'V', Type: 'DC', Params: 'dc=5', Pins: '1=- 2=+' }));

    expect(found?.source.kind).toBe(PcbModelKind.Battery);
    expect(found?.source.pins.map(({ node, pin }) => [node, pin])).toEqual([['n', '1'], ['p', '2']]);
  });

  it('writes a model text for a transistor with parameters, its pins by Sim.Pins', () => {
    const found = kicadSimulation(transistor, fields({ Device: 'NPN', Type: 'GUMMELPOON', Params: 'is=1e-14 bf=200', Pins: '1=C 2=B 3=E' }));

    expect(found?.source.kind).toBe(PcbModelKind.Text);
    expect(found?.source.text?.text).toContain('.model m NPN(is=1e-14 bf=200)');
    expect(found?.source.pins.map(({ node, pin }) => [node, pin])).toEqual([['c', '1'], ['b', '2'], ['e', '3']]);
  });

  it('never puts anything but names and numbers into a text', () => {
    expect(kicadSimulation(transistor, fields({ Device: 'NPN', Params: 'bf="200)\n.include x"', Pins: '1=C 2=B 3=E' }))).toBeNull();
  });

  it('says nothing without parameters, for a pin that is not there, and for a model file that did not come', () => {
    expect(kicadSimulation(transistor, fields({ Device: 'NPN', Pins: '1=C 2=B 3=E' }))).toBeNull();
    expect(kicadSimulation(transistor, fields({ Device: 'NPN', Params: 'bf=100', Pins: '1=C 2=B 9=E' }))).toBeNull();
    expect(kicadSimulation(transistor, fields({ Device: 'SUBCKT', Library: 'mine.lib', Name: 'QX', Pins: '1=1 2=2 3=3' }))).toBeNull();
  });

  it('takes a sub-circuit from a file that came along, by node names or places', () => {
    const file = { name: 'mine.lib', text: '.subckt QX c b e\nr1 c e 1k\nr2 b e 1k\n.ends\n' };
    const found = kicadSimulation(transistor, fields({ Device: 'SUBCKT', Library: '${KIPRJMOD}/models/mine.lib', Name: 'QX', Pins: '1=c 2=2 3=3' }), [file]);

    expect(found?.file).toBe('mine.lib');
    expect(found?.source.text).toMatchObject({ entry: 'qx', text: file.text });
    expect(found?.source.pins.map(({ node, pin }) => [node, pin])).toEqual([['c', '1'], ['b', '2'], ['e', '3']]);
  });

  it('leaves out a part that is not to be simulated', () => {
    expect(kicadSimulation(resistor, fields({ Enable: '0' }))?.source.kind).toBe(PcbModelKind.NotSimulated);
  });
});
