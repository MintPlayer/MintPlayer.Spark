import { describe, expect, it } from 'vitest';
import { PackLayerRole, PackPinType, PackShapeKind, type PackPin } from './generated/pack';
import { makeBoxSymbol, parsePinTable } from './generated/boxsymbol';

// The pin table parser and the box symbol generator (docs/mercator_pcb_PRD.md D17; §5.4 L2).

const GRID = 2.54;

function onGrid(v: number): boolean {
  const steps = v / GRID;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

/** A pin's free end: its location plus its length along its rotation. */
function freeEnd(pin: PackPin): [number, number] {
  return [pin.x + pin.length * Math.cos(pin.rotation), pin.y + pin.length * Math.sin(pin.rotation)];
}

describe('the pin table parser', () => {
  it('reads tab-separated columns and skips a header row', () => {
    const t = parsePinTable('Pin\tName\tType\n1\tVCC\tpwr\n2\tIN\tinput\n3\tOUT\tO\n');
    expect(t.errors).toEqual([]);
    expect(t.rows.map((r) => [r.number, r.name, r.pinType, r.typed])).toEqual([
      ['1', 'VCC', PackPinType.PowerIn, true],
      ['2', 'IN', PackPinType.Input, true],
      ['3', 'OUT', PackPinType.Output, true],
    ]);
  });

  it('reads semicolons, commas and runs of spaces, found once for the whole text', () => {
    const semi = parsePinTable('No.;Name;Type\n1;A;in\n2;B;out\n');
    expect(semi.rows.map((r) => [r.number, r.name, r.pinType])).toEqual([
      ['1', 'A', PackPinType.Input],
      ['2', 'B', PackPinType.Output],
    ]);
    const comma = parsePinTable('1, CLK, in\n2, "DATA", io\n');
    expect(comma.rows.map((r) => [r.number, r.name, r.pinType])).toEqual([
      ['1', 'CLK', PackPinType.Input],
      ['2', 'DATA', PackPinType.Bidirectional],
    ]);
    const spaces = parsePinTable('1   CLK    in\n2  DATA    bidir\n  3 OSC IN   passive\n4 RESET\n5 OUT open collector\n');
    expect(spaces.errors).toEqual([]);
    expect(spaces.rows.map((r) => [r.number, r.name, r.pinType])).toEqual([
      ['1', 'CLK', PackPinType.Input],
      ['2', 'DATA', PackPinType.Bidirectional],
      ['3', 'OSC IN', PackPinType.Passive],
      ['4', 'RESET', PackPinType.Unspecified],
      ['5', 'OUT', PackPinType.OpenCollector],
    ]);
  });

  it('maps every type word', () => {
    const words: [string, number][] = [
      ['in', PackPinType.Input], ['Input', PackPinType.Input], ['I', PackPinType.Input],
      ['out', PackPinType.Output], ['OUTPUT', PackPinType.Output], ['O', PackPinType.Output],
      ['io', PackPinType.Bidirectional], ['bidir', PackPinType.Bidirectional], ['Bidirectional', PackPinType.Bidirectional], ['B', PackPinType.Bidirectional],
      ['pwr', PackPinType.PowerIn], ['power', PackPinType.PowerIn], ['power_in', PackPinType.PowerIn],
      // KiCad's and the datasheets' own words, with a space (found by hand in "New component", PCB PRD §5.4 L7).
      ['power in', PackPinType.PowerIn], ['Power input', PackPinType.PowerIn],
      ['power_out', PackPinType.PowerOut], ['power out', PackPinType.PowerOut], ['Power output', PackPinType.PowerOut],
      ['passive', PackPinType.Passive],
      ['tristate', PackPinType.TriState],
      ['oc', PackPinType.OpenCollector], ['open collector', PackPinType.OpenCollector],
      ['nc', PackPinType.NotConnected],
    ];
    const t = parsePinTable(words.map(([w], i) => `${i + 1};X${i + 1};${w}`).join('\n'));
    expect(t.errors).toEqual([]);
    expect(t.rows.map((r) => r.pinType)).toEqual(words.map(([, type]) => type));
    // And with spaces between the columns, where a type of two words ends the line.
    const spaced = parsePinTable('4 V- power in\n8 VOUT power out');
    expect(spaced.errors).toEqual([]);
    expect(spaced.rows.map((r) => [r.name, r.pinType])).toEqual([['V-', PackPinType.PowerIn], ['VOUT', PackPinType.PowerOut]]);
  });

  it('takes the type from the name when none is given: supplies, grounds and NC', () => {
    const t = parsePinTable('1\tVCC\n2\tGND\n3\tVDDIO\n4\t3V3\n5\tAVSS\n6\tNC\n7\tNC2\n8\tPA0\n9\tVIN\n10\tVSYNC');
    expect(t.errors).toEqual([]);
    expect(t.rows.map((r) => [r.name, r.pinType, r.typed])).toEqual([
      ['VCC', PackPinType.PowerIn, false],
      ['GND', PackPinType.PowerIn, false],
      ['VDDIO', PackPinType.PowerIn, false],
      ['3V3', PackPinType.PowerIn, false],
      ['AVSS', PackPinType.PowerIn, false],
      ['NC', PackPinType.NotConnected, false],
      ['NC2', PackPinType.NotConnected, false],
      ['PA0', PackPinType.Unspecified, false],
      ['VIN', PackPinType.PowerIn, false],
      ['VSYNC', PackPinType.Unspecified, false],
    ]);
  });

  it('reports what it cannot read and still reads the rest, never throwing', () => {
    const t = parsePinTable('1;A;in\r\n\r\nlonely\r\n;B;out\r\n3;;in\r\n1;DUP;in\r\n5;E;zzz\r\n6;F;out');
    expect(t.rows.map((r) => [r.number, r.name, r.pinType])).toEqual([
      ['1', 'A', PackPinType.Input],
      ['5', 'E', PackPinType.Unspecified],
      ['6', 'F', PackPinType.Output],
    ]);
    // The line numbers are those of the pasted text, blank lines counted.
    expect(t.errors.length).toBe(5);
    expect(t.errors[0]).toMatch(/^Line 3: .*number and a name/);
    expect(t.errors[1]).toMatch(/^Line 4: .*no number/);
    expect(t.errors[2]).toMatch(/^Line 5: .*pin 3 has no name/);
    expect(t.errors[3]).toMatch(/^Line 6: .*pin 1 is there twice/);
    expect(t.errors[4]).toMatch(/^Line 7: .*unknown type 'zzz'/);
  });

  it('handles empty and blank text', () => {
    expect(parsePinTable('').rows.length).toBe(0);
    expect(parsePinTable('   \n\t\n').errors.length).toBe(0);
    expect(parsePinTable('Pin\tName\tType').rows.length).toBe(0);
  });
});

describe('the box symbol', () => {
  const table = '1\tVCC\tpwr\n2\tIN\tin\n3\tOUT\tout\n4\tGND\tpwr\n5\tD0\tio\n6\tCLK';

  it('puts inputs on the left, outputs on the right, supplies on top and grounds at the bottom', () => {
    const symbol = makeBoxSymbol('DEMO', parsePinTable(table).rows);
    expect(symbol.name).toBe('DEMO');
    const by = (n: string) => symbol.pins.find((p) => p.number === n)!;
    // Names 2, 3: textWidth = 0.9 * (2 + 3) + 1.5 = 6.0 -> 3 grid steps: the body is 7.62 wide; 2 rows of side pins: 3 * 2.54 high.
    // Left: IN and, balanced, D0; right: OUT and CLK.
    expect(by('2').x).toBe(0);
    expect(by('2').rotation).toBeCloseTo(Math.PI, 9);
    expect(by('2').y).toBeCloseTo(5.08, 9);
    expect(by('5').x).toBe(0);
    expect(by('5').y).toBeCloseTo(2.54, 9);
    expect(by('3').x).toBeCloseTo(7.62, 9);
    expect(by('3').rotation).toBe(0);
    expect(by('6').x).toBeCloseTo(7.62, 9);
    expect(by('6').y).toBeCloseTo(2.54, 9);
    expect(by('1').y).toBeCloseTo(7.62, 9);
    expect(by('1').rotation).toBeCloseTo(Math.PI / 2, 9);
    expect(by('4').y).toBe(0);
    expect(by('4').rotation).toBeCloseTo(-Math.PI / 2, 9);
    expect(symbol.pins.map((p) => p.pinType)).toEqual([
      PackPinType.Input, PackPinType.Bidirectional, PackPinType.Output, PackPinType.Unspecified, PackPinType.PowerIn, PackPinType.PowerIn,
    ]);
  });

  it('puts every pin end on the 100 mil grid, and gives the body a whole number of steps', () => {
    const many = Array.from({ length: 23 }, (_, i) => `${i + 1}\tSIGNAL_NAME_${i}\t${['in', 'out', 'io', 'pwr'][i % 4]}`).join('\n');
    for (const text of [table, many, '1\tA\tin', '1\tVCC\tpwr\n2\tVDD\tpwr\n3\tGND\tpwr\n4\tAGND\tpwr']) {
      const symbol = makeBoxSymbol('X', parsePinTable(text).rows);
      expect(symbol.pins.length).toBeGreaterThan(0);
      for (const pin of symbol.pins) {
        expect(pin.length).toBe(GRID);
        const [x, y] = freeEnd(pin);
        expect(onGrid(x)).toBe(true);
        expect(onGrid(y)).toBe(true);
        expect(onGrid(pin.x)).toBe(true);
        expect(onGrid(pin.y)).toBe(true);
      }
      const body = symbol.shapes.find((s) => s.kind === PackShapeKind.Rect)!;
      expect(onGrid(body.points[2])).toBe(true);
      expect(onGrid(body.points[3])).toBe(true);
      // No two pins share a place.
      const places = new Set(symbol.pins.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`));
      expect(places.size).toBe(symbol.pins.length);
    }
  });

  it('widens the body for long names and for many pins on top', () => {
    const narrow = makeBoxSymbol('N', parsePinTable('1\tA\tin\n2\tB\tout').rows);
    const wide = makeBoxSymbol('W', parsePinTable('1\tVERY_LONG_INPUT_NAME\tin\n2\tANOTHER_LONG_OUTPUT\tout').rows);
    const widthOf = (s: typeof narrow) => s.shapes.find((p) => p.kind === PackShapeKind.Rect)!.points[2];
    expect(widthOf(wide)).toBeGreaterThan(widthOf(narrow));
    // Names of 21 and 19 characters: 0.9 * 40 + 1.5 = 37.5 mm -> 15 steps of 2.54.
    expect(widthOf(wide)).toBeCloseTo(15 * GRID, 9);
    // Six supplies on top need 6 + 1 steps, even with short names.
    const tops = makeBoxSymbol('T', parsePinTable(Array.from({ length: 6 }, (_, i) => `${i + 1}\tVCC${i}\tpwr`).join('\n')).rows);
    expect(widthOf(tops)).toBeCloseTo(7 * GRID, 9);
    // Centred: 6 pins in 7 steps leave the first at step 1.
    expect(tops.pins[0].x).toBeCloseTo(1 * GRID, 9);
    expect(tops.pins[5].x).toBeCloseTo(6 * GRID, 9);
  });

  it('keeps the table order down each side, and balances the rest between left and right', () => {
    const rows = parsePinTable(Array.from({ length: 6 }, (_, i) => `${i + 1}\tP${i + 1}\tpassive`).join('\n')).rows;
    const symbol = makeBoxSymbol('P', rows);
    const left = symbol.pins.filter((p) => p.x === 0);
    const right = symbol.pins.filter((p) => p.x > 0);
    expect(left.map((p) => p.number)).toEqual(['1', '3', '5']);
    expect(right.map((p) => p.number)).toEqual(['2', '4', '6']);
    // Top to bottom.
    expect(left[0].y).toBeGreaterThan(left[1].y);
    expect(left[1].y).toBeGreaterThan(left[2].y);
  });

  it('writes {Designator} above the body and {Value} below it, on the schematic role', () => {
    const symbol = makeBoxSymbol('DEMO', parsePinTable(table).rows);
    const texts = symbol.shapes.filter((s) => s.kind === PackShapeKind.Text);
    expect(texts.map((t) => t.text)).toEqual(['{Designator}', '{Value}']);
    for (const t of texts) expect(t.role).toBe(PackLayerRole.Schematic);
    const body = symbol.shapes.find((s) => s.kind === PackShapeKind.Rect)!;
    expect(body.role).toBe(PackLayerRole.Schematic);
    // Above the top pins' ends (7.62 + 2.54) and below the bottom ones.
    expect(texts[0].points[1]).toBeGreaterThan(body.points[3] + GRID);
    expect(texts[1].points[1]).toBeLessThan(-GRID);
    expect(texts[0].points[0]).toBeCloseTo(body.points[2] / 2, 9);
  });

  it('draws an empty table as a small box, without failing', () => {
    const symbol = makeBoxSymbol('EMPTY', parsePinTable('').rows);
    expect(symbol.pins.length).toBe(0);
    expect(symbol.shapes.length).toBe(3);
  });
});
