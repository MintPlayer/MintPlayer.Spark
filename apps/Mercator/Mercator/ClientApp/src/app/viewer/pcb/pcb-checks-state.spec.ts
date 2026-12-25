import { noNetName } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import type { PcbMarker } from '../annotate/annotation.protocol';
import { markerCounts, markerId, markerKey, markerText, repairsOf, visibleMarkers, wantsMaker } from './pcb-checks-state';

// The Checks window's state (docs/mercator_pcb_PRD.md §5.5 C7): a marker's text, the counts, and the markers it lists.

const marker = (members: Partial<PcbMarker>): PcbMarker => ({
  code: 'danglingWire',
  severity: 'warning',
  board: null,
  sheet: 'Sheet 1',
  owner: '1F',
  x: 0,
  y: 0,
  args: [],
  handles: [],
  key: 'k',
  excluded: null,
  ...members,
});

const texts: Record<string, string> = {
  'app.ercCodePinConflict': '{0} and {1} conflict: {2} with {3}',
  'app.ercCodeMultipleNames': 'One net has several names: {0}',
  'app.ercCodeUnconnectedPin': 'Pin {0}-{1} ({2}) is not connected',
  'app.pcbPinTypeOutput': 'Output',
  'app.pcbPinTypePowerOut': 'Power output',
};
const t = (key: string): string => texts[key] ?? key;

describe('a repair (docs/mercator_pcb_quality_PRD.md Q-D18)', () => {
  it('is offered for what it repairs, and plating only where the maker can do it', () => {
    const [can, cannot] = [{ plates: true }, { plates: false }];
    expect(repairsOf({ code: 'padBodySide' }, can)).toEqual(['plateHoles', 'addVia', 'otherSide']);
    expect(repairsOf({ code: 'padBodySide' }, cannot)).toEqual(['addVia', 'otherSide']);
    expect([repairsOf({ code: 'thermalHoles' }, can), repairsOf({ code: 'thermalHoles' }, cannot)]).toEqual([['plateHoles'], []]);
    expect(repairsOf({ code: 'viaSize' }, cannot)).toEqual(['viaSizes']);
    expect(repairsOf({ code: 'clearance' }, can)).toEqual([]);
  });

  it('is choosing a maker where that is what is missing', () => {
    expect(wantsMaker({ code: 'padBodySide' }, { unknown: true })).toBe(true);
    expect(wantsMaker({ code: 'padBodySide' }, { unknown: false })).toBe(false);
    expect(wantsMaker({ code: 'clearance' }, { unknown: true })).toBe(false);
  });
});

describe('a marker', () => {
  it('says its rule with its arguments, the pin types in the page’s language and a net’s names as one list', () => {
    expect(markerKey('pinConflict')).toBe('app.ercCodePinConflict');
    expect(markerText(marker({ code: 'pinConflict', args: ['U1-1', 'U2-3', 'Output', 'PowerOut'] }), t)).toBe('U1-1 and U2-3 conflict: Output with Power output');
    expect(markerText(marker({ code: 'multipleNames', args: ['SDA', 'I2C_DATA'] }), t)).toBe('One net has several names: SDA, I2C_DATA');
    expect(markerText(marker({ code: 'unconnectedPin', args: ['R1', '2', '~'] }), t)).toBe('Pin R1-2 (~) is not connected');
  });

  it('says copper on no net in words on the board, and leaves a sheet\'s arguments as they are (followups PRD D4, #880)', () => {
    const words = (key: string): string => ({ 'app.ercCodeShort': 'A short between {0} and {1}', 'app.pcbDrcNoNet': 'copper without a net' })[key] ?? key;
    expect(markerText(marker({ code: 'short', sheet: '', args: ['GND', noNetName()] }), words)).toBe('A short between GND and copper without a net');
    expect(markerText(marker({ code: 'short', args: ['GND', noNetName()] }), words)).toBe(`A short between GND and ${noNetName()}`);
  });
});

describe('a marker’s id', () => {
  it('tells the same check on two boards apart', () => {
    expect(new Set([marker({}), marker({ board: 3 }), marker({ board: 5 })].map(markerId)).size).toBe(3);
  });
});

describe('the markers', () => {
  const markers = [
    marker({ key: 'w1' }),
    marker({ key: 'e1', severity: 'error' }),
    marker({ key: 'x1', severity: 'error', excluded: 'on purpose' }),
    marker({ key: 'e2', severity: 'error' }),
  ];

  it('count errors and warnings apart from the excluded ones', () => {
    expect(markerCounts(markers)).toEqual({ errors: 2, warnings: 1, excluded: 1 });
  });

  it('list the errors first, and the excluded ones only on request', () => {
    expect(visibleMarkers(markers, false).map((m) => m.key)).toEqual(['e1', 'e2', 'w1']);
    expect(visibleMarkers(markers, true).map((m) => m.key)).toEqual(['e1', 'x1', 'e2', 'w1']);
  });
});
