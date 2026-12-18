import { describe, expect, it } from 'vitest';
import { basicGroupName, basicGroups, basicName, basicTiles, type BasicChoice, type BasicPart } from './basics';

// The Basics of the Parts window (docs/mercator_command_ui_PRD.md D44, D54). What the list holds is the pack build's to check, and that each part of
// it has its names is PackBasicsTests'; here: which of a part's two ways shows, and the keys of those names.

const choice = (name: string, symbol: string): BasicChoice => ({ library: 'Device', hash: name, component: { name, gates: [{ name: 'A', symbol }] } }) as unknown as BasicChoice;
const parts: BasicPart[] = [
  { id: 'resistor', group: 'passive', smd: choice('R', 'Device:R'), tht: choice('R_THT', 'Device:R') },
  { id: 'pins2', group: 'connectors', smd: null, tht: choice('Conn_01x02', 'Connector:Conn_01x02') },
  { id: 'capacitor', group: 'passive', smd: choice('C', 'Device:C'), tht: null },
  { id: 'nothing', group: 'other', smd: null, tht: null },
];

describe('basicTiles', () => {
  it('takes the wanted way of mounting, and the other for a part that has only that', () => {
    const shown = (wanted: 'smd' | 'tht') => basicTiles(parts, wanted).map(({ id, mounting, choice: { component } }) => [id, mounting, component.name]);
    expect(shown('smd')).toEqual([['resistor', 'smd', 'R'], ['pins2', 'tht', 'Conn_01x02'], ['capacitor', 'smd', 'C']]);
    expect(shown('tht')).toEqual([['resistor', 'tht', 'R_THT'], ['pins2', 'tht', 'Conn_01x02'], ['capacitor', 'smd', 'C']]);
  });

  it('names the symbol the tile is drawn with', () => {
    expect(basicTiles(parts, 'smd').map((tile) => tile.symbol)).toEqual(['Device:R', 'Connector:Conn_01x02', 'Device:C']);
  });

  it('groups them in the order of their first parts', () => {
    expect(basicGroups(basicTiles(parts, 'smd')).map(({ group, tiles }) => [group, tiles.map((tile) => tile.id)])).toEqual([
      ['passive', ['resistor', 'capacitor']],
      ['connectors', ['pins2']],
    ]);
  });
});

it('names a part and its group by the keys the texts have', () => {
  expect([basicName('pins2'), basicGroupName('connectors')]).toEqual(['app.pcbBasicPins2', 'app.pcbBasicGroupConnectors']);
});
