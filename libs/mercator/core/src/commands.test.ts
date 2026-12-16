import { describe, expect, it } from 'vitest';
import { CommandRegistry, parsePointEntry, pcbUseOf, type CommandInfo, type PointEntryContext } from './index';
import { angleFromBearing, parseBearing } from './angles';

const commands: CommandInfo[] = [
  { id: 'line', group: 'draw', aliases: ['L'] },
  { id: 'polyline', group: 'draw', aliases: ['PL'] },
  { id: 'circle', group: 'draw', aliases: ['C'] },
  { id: 'offset', group: 'modify', aliases: ['O'] },
  { id: 'trim', group: 'modify', aliases: ['TR'] },
  { id: 'undo', group: 'edit', aliases: ['U'] },
];

// French names, with an accent the palette ignores.
const names: Record<string, string> = {
  line: 'Ligne',
  polyline: 'Polyligne',
  circle: 'Cercle',
  offset: 'Décaler',
  trim: 'Ajuster',
  undo: 'Annuler la dernière commande',
};
const nameOf = (command: CommandInfo) => names[command.id];
const ids = (found: readonly CommandInfo[]) => found.map((command) => command.id);

describe('the command registry (D30, PRD §5.34)', () => {
  const registry = new CommandRegistry(commands);

  it('finds a command by its id or an alias, case ignored', () => {
    expect(registry.find('L')?.id).toBe('line');
    expect(registry.find(' pl ')?.id).toBe('polyline');
    expect(registry.find('Circle')?.id).toBe('circle');
    expect(registry.find('X')).toBeNull();
    expect(ids(registry.group('modify'))).toEqual(['offset', 'trim']);
  });

  it('refuses a name given twice', () => {
    expect(() => new CommandRegistry([...commands, { id: 'copy', group: 'modify', aliases: ['c'] }])).toThrow(/"c" names both circle and copy/);
  });

  it('takes an alias that repeats its own command id, which shadows nothing', () => {
    const registry = new CommandRegistry([...commands, { id: 'properties', group: 'view', aliases: ['PR', 'PROPERTIES'] }]);
    expect(registry.find('properties')?.id).toBe('properties');
    expect(registry.find('PR')?.id).toBe('properties');
  });

  it('ranks the palette\'s matches: an alias, a name\'s start, an id\'s start, a word\'s start, a part, the letters in order', () => {
    expect(ids(registry.search('tr', nameOf))).toEqual(['trim']);
    expect(ids(registry.search('ce', nameOf))).toEqual(['circle']);
    // "Ligne" and "Polyligne": the name that starts with it first.
    expect(ids(registry.search('lign', nameOf))).toEqual(['line', 'polyline']);
    // An id's start, for a user who knows AutoCAD's English names.
    expect(ids(registry.search('off', nameOf))).toEqual(['offset']);
    // A word of the name: "la dernière commande".
    expect(ids(registry.search('derniere', nameOf))).toEqual(['undo']);
    expect(ids(registry.search('ecal', nameOf))).toEqual(['offset']);
    expect(ids(registry.search('ajr', nameOf))).toEqual(['trim']);
    // Two letters in order would match most names: in order counts from three.
    expect(ids(registry.search('cd', nameOf))).toEqual([]);
    expect(ids(registry.search('', nameOf))).toEqual(ids(commands));
    expect(registry.search('zzz', nameOf)).toEqual([]);
  });
});

describe('a command in a PCB drawing (PCB PRD F7)', () => {
  it('takes its own use, and else refuses the survey commands and allows the rest', () => {
    expect(pcbUseOf({ id: 'scale', group: 'modify', aliases: [], pcb: 'refuse' })).toBe('refuse');
    expect(pcbUseOf({ id: 'trim', group: 'modify', aliases: [], pcb: 'guarded' })).toBe('guarded');
    expect(pcbUseOf({ id: 'traverse', group: 'survey', aliases: [] })).toBe('refuse');
    expect(pcbUseOf({ id: 'traverse', group: 'survey', aliases: [], pcb: 'allow' })).toBe('allow');
    expect(pcbUseOf({ id: 'line', group: 'draw', aliases: [] })).toBe('allow');
  });
});

describe('typed points (D30, PRD §5.34)', () => {
  // Bearings in gon, as the readout shows them (D10).
  const angle = (text: string) => {
    const bearing = parseBearing(text, 'gon');
    return bearing === null ? null : angleFromBearing(bearing);
  };
  const at = (last: [number, number] | null, cursor: [number, number] | null = null): PointEntryContext => ({ last, cursor, angle });
  const close = (point: readonly number[] | null, expected: readonly number[]) => {
    expect(point).not.toBeNull();
    expect(point![0]).toBeCloseTo(expected[0], 9);
    expect(point![1]).toBeCloseTo(expected[1], 9);
  };

  it('reads absolute and relative coordinates', () => {
    expect(parsePointEntry('152000.5,170000.25', at(null))).toEqual([152000.5, 170000.25]);
    expect(parsePointEntry(' -3 , 4 ', at(null))).toEqual([-3, 4]);
    expect(parsePointEntry('@10,-2', at([100, 200]))).toEqual([110, 198]);
    expect(parsePointEntry('@10,-2', at(null))).toBeNull();
  });

  it('reads decimal commas when a semicolon parts the coordinates', () => {
    expect(parsePointEntry('152000,5;170000,25', at(null))).toEqual([152000.5, 170000.25]);
    expect(parsePointEntry('@1,5;-2', at([0, 0]))).toEqual([1.5, -2]);
  });

  it('reads polar points with bearings, clockwise from north', () => {
    close(parsePointEntry('@10<100', at([0, 0])), [10, 0]);
    close(parsePointEntry('@10<0', at([5, 5])), [5, 15]);
    // A quadrant bearing is in degrees unless it says otherwise.
    close(parsePointEntry('@2<N 45 E', at([0, 0])), [Math.SQRT2, Math.SQRT2]);
    close(parsePointEntry('10<200', at(null)), [0, -10]);
  });

  it('reads a lone distance towards the cursor, or along +x without one', () => {
    close(parsePointEntry('5', at([0, 0], [0, 30])), [0, 5]);
    close(parsePointEntry('5', at([1, 1])), [6, 1]);
    close(parsePointEntry('5', at([1, 1], [1, 1])), [6, 1]);
    expect(parsePointEntry('5', at(null))).toBeNull();
  });

  it('refuses what is none of the forms', () => {
    for (const text of ['', 'abc', '1,2,3', '@', '1,', ',2', '1;2;3', '10<', '<5', '1e', '@1,2<3']) {
      expect(parsePointEntry(text, at([0, 0])), text).toBeNull();
    }
  });
});
