import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  draftEntity,
  INSTRUMENT_PREFIX,
  INSTRUMENT_SETTINGS,
  instrumentSetting,
  instrumentTerminals,
  instrumentWays,
  mirrorAcross,
  PcbDesign,
  PcbInstrument,
  PcbInstrumentKind,
  PcbParameter,
  readCadFile,
  readDxf,
  rotationAbout,
  schematicMark,
  setInstrumentSetting,
  TextEntity,
  transformEntity,
  writeDocumentDwg,
  writeDocumentDxf,
  XYZ,
} from './index';

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

// The instruments of the simulation (docs/mercator_simulation_PRD.md D2, D4).

const KINDS = Object.values(PcbInstrumentKind).filter((kind): kind is PcbInstrumentKind => typeof kind === 'number');
const made = (kind: PcbInstrumentKind, x = 0, y = 0, rotation = 0): PcbInstrument => Object.assign(new PcbInstrument(), { kind, designator: 'X1', location: new XYZ(x, y, 0), rotation });
const ends = (of: PcbInstrument): number[][] => instrumentTerminals(of).map(({ at: [x, y] }) => [Math.round(x * 1e9) / 1e9 + 0, Math.round(y * 1e9) / 1e9 + 0]);

describe('an instrument', () => {
  it('has settings, a prefix, a drawing and terminals on the grid, whatever its kind', () => {
    expect(KINDS).toHaveLength(11);
    for (const kind of KINDS) {
      expect([typeof INSTRUMENT_PREFIX[kind], typeof INSTRUMENT_SETTINGS[kind]]).toEqual(['string', 'object']);
      const terminals = ends(made(kind));
      expect(terminals.length).toBeGreaterThan(0);
      for (const place of terminals.flat()) expect(place / 1.27).toBeCloseTo(Math.round(place / 1.27), 9);
      expect(schematicMark(made(kind))!.texts.map(({ value }) => value)).toContain('X1');
    }
    expect(new Set(Object.values(INSTRUMENT_PREFIX)).size).toBe(KINDS.length);
  });

  it('is a way for a current only where it measures one', () => {
    const meter = made(PcbInstrumentKind.Multimeter);
    expect(instrumentWays(meter)).toEqual([]);
    for (const [measures, ways] of [['voltAc', []], ['ampereDc', [[0, 1]]], ['ampereAc', [[0, 1]]], ['ohm', []]] as const) {
      setInstrumentSetting(meter, 'function', measures);
      expect([meter.settings.length, instrumentWays(meter)]).toEqual([1, ways]);
    }
    expect(KINDS.filter((kind) => instrumentWays(made(kind)).length > 0)).toEqual([PcbInstrumentKind.Wattmeter]);
  });

  it('has four channels when it is set so, and the usual value of what is not set', () => {
    const scope = made(PcbInstrumentKind.Oscilloscope);
    expect([ends(scope).length, instrumentSetting(scope, 'time'), instrumentSetting(scope, 'none')]).toEqual([3, '1ms', '']);
    setInstrumentSetting(scope, 'channels', '4');
    expect(instrumentTerminals(scope).map(({ name }) => name)).toEqual(['A', 'B', 'C', 'D', 'G']);
  });

  it('takes its terminals along when it is turned or mirrored', () => {
    const scope = made(PcbInstrumentKind.Oscilloscope, 10, 20);
    const was = ends(scope);
    transformEntity(scope, rotationAbout([0, 0], Math.PI / 2));
    expect(ends(scope)).toEqual(was.map(([x, y]) => [-y + 0, x]));
    transformEntity(scope, mirrorAcross([0, 0], [0, 1]));
    expect(ends(scope)).toEqual(was.map(([x, y]) => [y, x]));
  });

  it('is what a drawing tool makes of its draft', () => {
    const drawn = draftEntity({ kind: 'point', at: [3, 4], pcb: { kind: 'instrument', members: { kind: PcbInstrumentKind.Supply, designator: 'VS1' } } }) as PcbInstrument;
    expect(drawn).toBeInstanceOf(PcbInstrument);
    expect([drawn.kind, drawn.designator, drawn.location.x, drawn.location.y]).toEqual([PcbInstrumentKind.Supply, 'VS1', 3, 4]);
  });
});

describe('a file with an instrument', () => {
  const drawing = () => {
    const document = template();
    const model = document.modelSpace()!;
    const meter = made(PcbInstrumentKind.Multimeter, 5, 6, Math.PI / 2);
    setInstrumentSetting(meter, 'function', 'ampereDc');
    meter.mirrored = true;
    meter.handle = document.header.handleSeed;
    document.header.handleSeed += 1;
    meter.owner = model;
    meter.layer = document.layers.entries()[0];
    model.entities.push(meter);
    document.header.pcb = Object.assign(new PcbDesign(), { kind: 'Design' });
    return document;
  };

  for (const [format, write] of [['DXF', writeDocumentDxf], ['DWG', writeDocumentDwg]] as const) {
    it(`gives it back from a ${format}`, () => {
      const read = readCadFile(write(drawing()).data).document;
      const found = read.modelSpace()!.entities.filter((entity): entity is PcbInstrument => entity instanceof PcbInstrument);
      expect(found.map(({ kind, designator, rotation, mirrored }) => [kind, designator, rotation, mirrored])).toEqual([[PcbInstrumentKind.Multimeter, 'X1', Math.PI / 2, true]]);
      expect(found[0].settings[0]).toBeInstanceOf(PcbParameter);
      expect(instrumentWays(found[0])).toEqual([[0, 1]]);
    });
  }

  it('shows it to another program as its drawing', () => {
    const texts = readDxf(writeDocumentDxf(drawing()).data).document.modelSpace()!.entities.filter((entity): entity is TextEntity => entity instanceof TextEntity).map(({ value }) => value);
    expect(texts).toEqual(expect.arrayContaining(['A', 'X1']));
  });
});
