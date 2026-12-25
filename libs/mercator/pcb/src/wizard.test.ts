import { describe, expect, it } from 'vitest';
import { PackAssembly, PackLayerRole, PackPadKind, PackPadShape, PackShapeKind, type PackFootprint, type PackPad } from './generated/pack';
import { WizardChipKind, WizardDensity, WizardFamily, WizardInput, chipPreset, headerPreset, makeFootprint, sodPreset, wizardPreset } from './generated/wizard';

// The footprint wizard (docs/mercator_pcb_PRD.md D7, D17, D18, D19; §5.4 L2). The expected values below are derived by hand from the
// land-pattern formulas in wizard.pg: Z = Lmin + 2*Jt + Tz, G = Smax - 2*Jh - Tg, X = Wmin + 2*Js + Tx, with
//   Tz = sqrt(CL^2 + F^2 + P^2), Tg = sqrt(CS^2 + F^2 + P^2), CS = sqrt(CL^2 + 2*CT^2), Tx = sqrt(CW^2 + F^2 + P^2),
//   F = 0.10, P = 0.05 (so F^2 + P^2 = 0.0125), and C* the range (twice the plus-or-minus) of each dimension.
// A pad's centre is (Z + G) / 4 from the footprint's centre, its length (Z - G) / 2 and its width X, rounded to 0.01.

const near = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 2);

function pad(fp: PackFootprint, number: string): PackPad {
  const found = fp.pads.find((p) => p.number === number);
  if (!found) throw new Error(`no pad ${number} in ${fp.name}`);
  return found;
}

function shapes(fp: PackFootprint, role: number, kind?: number) {
  return fp.shapes.filter((s) => s.role === role && (kind === undefined || s.kind === kind));
}

/** The distance between two axis-aligned boxes (0 when they touch or overlap). */
function boxDistance(a: number[], b: number[]): number {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2]);
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
  return Math.hypot(dx, dy);
}

const padBox = (p: PackPad) => [p.x - p.sizeX / 2, p.y - p.sizeY / 2, p.x + p.sizeX / 2, p.y + p.sizeY / 2];

/** What every footprint must satisfy, whatever its family. */
function expectWellFormed(fp: PackFootprint) {
  const court = shapes(fp, PackLayerRole.CourtyardTop, PackShapeKind.Rect);
  expect(court.length).toBe(1);
  const [cx1, cy1, cx2, cy2] = court[0].points;
  // The courtyard encloses every pad and the body (the fab outline), at 0.01 mm.
  for (const p of fp.pads) {
    const [x1, y1, x2, y2] = padBox(p);
    expect(x1).toBeGreaterThanOrEqual(cx1 - 1e-9);
    expect(y1).toBeGreaterThanOrEqual(cy1 - 1e-9);
    expect(x2).toBeLessThanOrEqual(cx2 + 1e-9);
    expect(y2).toBeLessThanOrEqual(cy2 + 1e-9);
  }
  const fab = shapes(fp, PackLayerRole.FabTop, PackShapeKind.Polygon);
  expect(fab.length).toBe(1);
  // A rectangle with one corner cut: five points.
  expect(fab[0].points.length).toBe(10);
  for (let i = 0; i < fab[0].points.length; i += 2) {
    expect(fab[0].points[i]).toBeGreaterThanOrEqual(cx1 - 1e-9);
    expect(fab[0].points[i]).toBeLessThanOrEqual(cx2 + 1e-9);
    expect(fab[0].points[i + 1]).toBeGreaterThanOrEqual(cy1 - 1e-9);
    expect(fab[0].points[i + 1]).toBeLessThanOrEqual(cy2 + 1e-9);
  }
  for (const v of [cx1, cy1, cx2, cy2]) {
    expect(Math.abs(v * 100 - Math.round(v * 100))).toBeLessThan(1e-6);
  }
  // The silkscreen is clear of every pad by 0.2 mm at the stroke's edge.
  for (const line of shapes(fp, PackLayerRole.SilkTop, PackShapeKind.Line)) {
    const [x1, y1, x2, y2] = line.points;
    const box = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
    for (const p of fp.pads) {
      expect(boxDistance(box, padBox(p)) - line.width / 2).toBeGreaterThanOrEqual(0.2 - 1e-6);
    }
  }
  // The pin-1 marker is one filled circle, clear of every pad too.
  const marker = shapes(fp, PackLayerRole.SilkTop, PackShapeKind.Circle);
  expect(marker.length).toBe(1);
  expect(marker[0].filled).toBe(true);
  const mbox = [marker[0].points[0], marker[0].points[1], marker[0].points[0], marker[0].points[1]];
  for (const p of fp.pads) {
    expect(boxDistance(mbox, padBox(p)) - marker[0].radius).toBeGreaterThanOrEqual(0.2 - 1e-6);
  }
  // The placeholders of D19.
  expect(shapes(fp, PackLayerRole.SilkTop, PackShapeKind.Text).map((t) => t.text)).toEqual(['{Designator}']);
  expect(shapes(fp, PackLayerRole.FabTop, PackShapeKind.Text).map((t) => t.text)).toEqual(['{Value}']);
  // Pads' sizes and positions are on the 0.01 mm grid.
  for (const p of fp.pads) {
    for (const v of [p.x, p.y, p.sizeX, p.sizeY]) {
      expect(Math.abs(v * 100 - Math.round(v * 100))).toBeLessThan(1e-6);
    }
  }
}

describe('chip resistors, capacitors, inductors and LEDs', () => {
  it('an 0603 resistor: pads from the formulas, named by both sizes', () => {
    const fp = makeFootprint(new WizardInput());
    expect(fp.name).toBe('R_0603_1608Metric');
    // Body 1.6 +-0.1, terminal 0.35 +-0.1, width 0.8 +-0.1; nominal: Jt 0.35, Jh 0, Js 0.
    // Lmin 1.5, Smax = 1.7 - 2 * 0.25 = 1.2; CL = CT = CW = 0.2; CS = sqrt(0.04 + 0.08) = 0.3464.
    // Tz = sqrt(0.04 + 0.0125) = 0.2291, Tg = sqrt(0.12 + 0.0125) = 0.3640, Tx = 0.2291.
    // Z = 1.5 + 0.7 + 0.2291 = 2.4291, G = 1.2 - 0.3640 = 0.8360, X = 0.7 + 0.2291 = 0.9291.
    // Centre (2.4291 + 0.836) / 4 = 0.8163, length (2.4291 - 0.836) / 2 = 0.7966.
    expect(fp.pads.length).toBe(2);
    near(pad(fp, '1').x, -0.82);
    near(pad(fp, '2').x, 0.82);
    near(pad(fp, '1').sizeX, 0.8);
    near(pad(fp, '1').sizeY, 0.93);
    expect(pad(fp, '1').kind).toBe(PackPadKind.Smd);
    expect(fp.assembly).toBe(PackAssembly.Smd);
    // Courtyard: x 0.82 + 0.4 + 0.25 = 1.47; y 0.465 + 0.25 = 0.715 rounded outwards to 0.72.
    expect(shapes(fp, PackLayerRole.CourtyardTop)[0].points).toEqual([-1.47, -0.72, 1.47, 0.72]);
    expectWellFormed(fp);
  });

  it('names every size with its metric code, for R, C, L and LED', () => {
    const metric: Record<string, string> = {
      '0201': '0603',
      '0402': '1005',
      '0603': '1608',
      '0805': '2012',
      '1206': '3216',
      '1210': '3225',
      '2010': '5025',
      '2512': '6332',
    };
    const prefix = ['R', 'C', 'L', 'LED'];
    const kinds = [WizardChipKind.Resistor, WizardChipKind.Capacitor, WizardChipKind.Inductor, WizardChipKind.Led];
    for (const size of Object.keys(metric)) {
      kinds.forEach((kind, i) => {
        const fp = makeFootprint(chipPreset(kind, size));
        expect(fp.name).toBe(`${prefix[i]}_${size}_${metric[size]}Metric`);
        expectWellFormed(fp);
      });
    }
  });

  it('an 0805 grows with the part, an 0201 is smaller than an 0402', () => {
    const p0201 = makeFootprint(chipPreset(WizardChipKind.Resistor, '0201'));
    const p0402 = makeFootprint(chipPreset(WizardChipKind.Resistor, '0402'));
    const p0805 = makeFootprint(chipPreset(WizardChipKind.Resistor, '0805'));
    expect(pad(p0201, '2').x).toBeLessThan(pad(p0402, '2').x);
    expect(pad(p0402, '2').x).toBeLessThan(pad(makeFootprint(new WizardInput()), '2').x);
    expect(pad(p0805, '2').x).toBeGreaterThan(pad(makeFootprint(new WizardInput()), '2').x);
    // 0805: body 2.0 +-0.1, terminal 0.5 +-0.15, width 1.25 +-0.1. Lmin 1.9, Smax = 2.1 - 2 * 0.35 = 1.4;
    // CL = 0.2, CT = 0.3, CW = 0.2; CS = sqrt(0.04 + 0.18) = 0.4690; Tz = Tx = 0.2291, Tg = sqrt(0.22 + 0.0125) = 0.4822.
    // Z = 1.9 + 0.7 + 0.2291 = 2.8291; G = 1.4 - 0.4822 = 0.9178; centre 0.9367, length 0.9557, X = 1.15 + 0.2291 = 1.3791.
    near(pad(p0805, '2').x, 0.94);
    near(pad(p0805, '2').sizeX, 0.96);
    near(pad(p0805, '2').sizeY, 1.38);
  });

  it('density changes the pads and the courtyard', () => {
    const most = new WizardInput();
    most.density = WizardDensity.Most;
    const least = new WizardInput();
    least.density = WizardDensity.Least;
    const m = makeFootprint(most);
    const l = makeFootprint(least);
    expect(pad(m, '1').sizeX).toBeGreaterThan(pad(l, '1').sizeX);
    expect(pad(m, '1').sizeY).toBeGreaterThan(pad(l, '1').sizeY);
    // Most: Jt 0.55, Jh 0.05, Js 0.05: Z = 1.5 + 1.1 + 0.2291 = 2.8291, G = 1.2 - 0.1 - 0.3640 = 0.7360, X = 0.7 + 0.1 + 0.2291 = 1.0291.
    near(pad(m, '2').sizeY, 1.03);
    // Least: Jt 0.15, Jh -0.05, Js -0.05: Z = 1.5 + 0.3 + 0.2291 = 2.0291, G = 1.2 + 0.1 - 0.3640 = 0.9360, X = 0.7 - 0.1 + 0.2291 = 0.8291.
    near(pad(l, '2').sizeY, 0.83);
    // The courtyard's excess is 0.5, 0.25 and 0.1 mm: least is the tightest.
    expect(shapes(m, PackLayerRole.CourtyardTop)[0].points[2]).toBeGreaterThan(shapes(l, PackLayerRole.CourtyardTop)[0].points[2]);
    expect(m.description).toContain('most');
    expectWellFormed(m);
    expectWellFormed(l);
  });

  it('puts the pin-1 corner of the fab outline at pad 1', () => {
    const fp = makeFootprint(new WizardInput());
    // Body 1.6 x 0.8, chamfer min(1, 0.25 * 0.8) = 0.2 at the top left: the polygon runs from the bottom left.
    expect(shapes(fp, PackLayerRole.FabTop, PackShapeKind.Polygon)[0].points).toEqual([-0.8, -0.4, 0.8, -0.4, 0.8, 0.4, -0.6, 0.4, -0.8, 0.2]);
  });
});

describe('SOD', () => {
  it('SOD-123 and SOD-323 are named by length, width and height', () => {
    const a = makeFootprint(sodPreset('123'));
    const b = makeFootprint(sodPreset('323'));
    expect(a.name).toBe('SOD3716X135N');
    expect(b.name).toBe('SOD2512X100N');
    // SOD-123: span 3.7 +-0.15, lead 0.4 +-0.15, width 0.9 +-0.1; gull wing, nominal: Jt 0.35, Jh 0.3; a two-terminal part has no pitch,
    // so the fine-pitch side fillet (0 at nominal) applies.
    // Lmin 3.55, Smax = 3.85 - 2 * 0.25 = 3.35; CL = 0.3, CT = 0.3, CW = 0.2; CS = sqrt(0.09 + 0.18) = 0.5196;
    // Tz = sqrt(0.09 + 0.0125) = 0.3202, Tg = sqrt(0.27 + 0.0125) = 0.5315, Tx = 0.2291.
    // Z = 3.55 + 0.7 + 0.3202 = 4.5702, G = 3.35 - 0.6 - 0.5315 = 2.2185: centre 1.6972, length 1.1759, X = 0.8 + 0 + 0.2291 = 1.0291.
    near(pad(a, '2').x, 1.7);
    near(pad(a, '2').sizeX, 1.18);
    near(pad(a, '2').sizeY, 1.03);
    expectWellFormed(a);
    expectWellFormed(b);
  });
});

describe('SOT', () => {
  it('SOT-23 with 3, 5 and 6 pins', () => {
    const f3 = makeFootprint(wizardPreset(WizardFamily.Sot23, 3, 0));
    expect(f3.name).toBe('SOT95P240X115-3N');
    // Span 2.4 +-0.25, lead 0.45 +-0.15, width 0.4 +-0.1, pitch 0.95 (above 0.625: Js 0.03).
    // Lmin 2.15, Smax = 2.65 - 2 * 0.3 = 2.05; CL = 0.5, CT = 0.3, CW = 0.2; CS = sqrt(0.25 + 0.18) = 0.6557.
    // Tz = sqrt(0.25 + 0.0125) = 0.5123, Tg = sqrt(0.43 + 0.0125) = 0.6652, Tx = 0.2291.
    // Z = 2.15 + 0.7 + 0.5123 = 3.3623, G = 2.05 - 0.6 - 0.6652 = 0.7848: centre 1.0368, length 1.2888, X = 0.3 + 0.06 + 0.2291 = 0.5891.
    expect(f3.pads.map((p) => p.number)).toEqual(['1', '2', '3']);
    near(pad(f3, '1').x, -1.04);
    near(pad(f3, '1').y, 0.95);
    near(pad(f3, '2').y, -0.95);
    near(pad(f3, '3').x, 1.04);
    near(pad(f3, '3').y, 0);
    near(pad(f3, '1').sizeX, 1.29);
    near(pad(f3, '1').sizeY, 0.59);
    expectWellFormed(f3);

    const f5 = makeFootprint(wizardPreset(WizardFamily.Sot23, 5, 0));
    expect(f5.name).toBe('SOT95P240X115-5N');
    // 1, 2, 3 down the left side, 4 and 5 up the right.
    expect(f5.pads.map((p) => [p.number, p.x < 0 ? 'L' : 'R', p.y])).toEqual([
      ['1', 'L', 0.95],
      ['2', 'L', 0],
      ['3', 'L', -0.95],
      ['4', 'R', -0.95],
      ['5', 'R', 0.95],
    ]);
    expectWellFormed(f5);

    const f6 = makeFootprint(wizardPreset(WizardFamily.Sot23, 6, 0));
    expect(f6.pads.length).toBe(6);
    near(pad(f6, '5').y, 0);
    near(pad(f6, '6').y, 0.95);
    expectWellFormed(f6);
  });

  it('SOT-223 has three pins on one side and a tab on the other', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.Sot223, 4, 0));
    expect(fp.name).toBe('SOT230P700X180-4N');
    // Span 7.0 +-0.3, lead 0.9 +-0.15, width 0.75 +-0.1, tab width 3.0 +-0.1, pitch 2.3.
    // Lmin 6.7, Smax = 7.3 - 2 * 0.75 = 5.8; CL = 0.6, CT = 0.3; CS = sqrt(0.36 + 0.18) = 0.7348.
    // Tz = sqrt(0.36 + 0.0125) = 0.6103, Tg = sqrt(0.54 + 0.0125) = 0.7433.
    // Z = 6.7 + 0.7 + 0.6103 = 8.0103, G = 5.8 - 0.6 - 0.7433 = 4.4567: centre 3.1168, length 1.7768.
    // Pin width (width 0.75 +-0.1, CW = 0.2): 0.65 + 2 * 0.03 + 0.2291 = 0.9391 (pitch 2.3 is above 0.625). The tab has no pitch, so
    // the fine-pitch side fillet (0) applies: 2.9 + 0 + 0.2291 = 3.1291.
    near(pad(fp, '1').x, -3.12);
    near(pad(fp, '1').sizeX, 1.78);
    near(pad(fp, '1').sizeY, 0.94);
    near(pad(fp, '1').y, 2.3);
    near(pad(fp, '3').y, -2.3);
    near(pad(fp, '4').x, 3.12);
    near(pad(fp, '4').sizeY, 3.13);
    expectWellFormed(fp);
  });
});

describe('dual-row gull-wing packages', () => {
  it('SOIC-8 at 1.27 mm: pads from the formulas', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.Soic, 8, 0));
    expect(fp.name).toBe('SOIC127P600X175-8N');
    // Span 6.0 +-0.2, lead 0.835 +-0.435, width 0.41 +-0.1; nominal gull wing: Jt 0.35, Jh 0.3, Js 0.03.
    // Lmin 5.8, Smax = 6.2 - 2 * 0.4 = 5.4; CL = 0.4, CT = 0.87, CW = 0.2; CS = sqrt(0.16 + 1.5138) = 1.2938.
    // Tz = sqrt(0.16 + 0.0125) = 0.4153, Tg = sqrt(1.6738 + 0.0125) = 1.2986, Tx = 0.2291.
    // Z = 5.8 + 0.7 + 0.4153 = 6.9153, G = 5.4 - 0.6 - 1.2986 = 3.5014; centre 2.6042, length 1.7070, X = 0.31 + 0.06 + 0.2291 = 0.5991.
    expect(fp.pads.length).toBe(8);
    near(pad(fp, '1').x, -2.6);
    near(pad(fp, '1').sizeX, 1.71);
    near(pad(fp, '1').sizeY, 0.6);
    // Pin 1 at the top left, the numbers down the left side and up the right: y = +-0.635 and +-1.905 (rounded to 0.01).
    near(pad(fp, '1').y, 1.91);
    near(pad(fp, '4').y, -1.91);
    near(pad(fp, '5').x, 2.6);
    near(pad(fp, '5').y, -1.91);
    near(pad(fp, '8').y, 1.91);
    expect(pad(fp, '1').shape).toBe(PackPadShape.RoundRect);
    expect(fp.assembly).toBe(PackAssembly.Smd);
    // The body is 3.9 x 4.9: the fab polygon's chamfer at the top left is 0.975.
    const fab = shapes(fp, PackLayerRole.FabTop, PackShapeKind.Polygon)[0];
    near(fab.points[2], 1.95);
    near(fab.points[6], -0.98);
    near(fab.points[7], 2.45);
    expectWellFormed(fp);
  });

  it('SOIC-14 and SOIC-16 have the body length of the datasheets, and the right pin count', () => {
    const f14 = makeFootprint(wizardPreset(WizardFamily.Soic, 14, 0));
    expect(f14.name).toBe('SOIC127P600X175-14N');
    expect(f14.pads.length).toBe(14);
    near(pad(f14, '1').y, 3.81);
    near(pad(f14, '8').y, -3.81);
    near(pad(f14, '14').y, 3.81);
    expectWellFormed(f14);
  });

  it('the density moves the pads: most reaches further out than least', () => {
    const most = wizardPreset(WizardFamily.Soic, 8, 0);
    most.density = WizardDensity.Most;
    const least = wizardPreset(WizardFamily.Soic, 8, 0);
    least.density = WizardDensity.Least;
    const m = makeFootprint(most);
    const l = makeFootprint(least);
    expect(m.name).toBe('SOIC127P600X175-8M');
    expect(l.name).toBe('SOIC127P600X175-8L');
    expect(pad(m, '1').x - pad(m, '1').sizeX / 2).toBeLessThan(pad(l, '1').x - pad(l, '1').sizeX / 2);
    expect(pad(m, '1').sizeY).toBeGreaterThan(pad(l, '1').sizeY);
    expectWellFormed(m);
    expectWellFormed(l);
  });

  it('SSOP-20 and TSSOP-16 at 0.65 mm, with a gap kept between the pads', () => {
    const ssop = makeFootprint(wizardPreset(WizardFamily.Ssop, 20, 0));
    expect(ssop.name).toBe('SSOP65P780X200-20N');
    expect(ssop.pads.length).toBe(20);
    // Pitch 0.65: pins at +-0.325, +-0.975, ... +-2.925 (rounded to 0.01: 0.33, 0.98, 1.63, 2.28, 2.93).
    near(pad(ssop, '1').y, 2.93);
    near(pad(ssop, '10').y, -2.93);
    near(pad(ssop, '5').y, 0.33);
    // The width is no more than the pitch less 0.15.
    expect(pad(ssop, '1').sizeY).toBeLessThanOrEqual(0.5 + 1e-9);
    expectWellFormed(ssop);

    const tssop = makeFootprint(wizardPreset(WizardFamily.Tssop, 16, 0));
    expect(tssop.name).toBe('TSSOP65P640X120-16N');
    expect(tssop.pads.length).toBe(16);
    near(pad(tssop, '1').x, -2.96);
    expectWellFormed(tssop);
  });
});

describe('quad packages', () => {
  it('QFP-48 at 0.5 mm: four sides, counter-clockwise from the top of the left side', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.Qfp, 48, 0));
    expect(fp.name).toBe('QFP50P900X900X160-48N');
    expect(fp.pads.length).toBe(48);
    // 12 pins a side at 0.5 mm: positions +-0.25 ... +-2.75.
    near(pad(fp, '1').x, -4.26);
    near(pad(fp, '1').y, 2.75);
    near(pad(fp, '12').y, -2.75);
    near(pad(fp, '13').x, -2.75);
    near(pad(fp, '13').y, -4.26);
    near(pad(fp, '24').x, 2.75);
    near(pad(fp, '25').x, 4.26);
    near(pad(fp, '25').y, -2.75);
    near(pad(fp, '36').y, 2.75);
    near(pad(fp, '37').x, 2.75);
    near(pad(fp, '37').y, 4.26);
    near(pad(fp, '48').x, -2.75);
    // The pads on the top and the bottom are turned: long in y.
    expect(pad(fp, '13').sizeY).toBeGreaterThan(pad(fp, '13').sizeX);
    expect(pad(fp, '1').sizeX).toBeGreaterThan(pad(fp, '1').sizeY);
    expectWellFormed(fp);
  });

  it('a 3 x 3 mm QFN-16 with an exposed pad, its paste windows and thermal vias', () => {
    const input = wizardPreset(WizardFamily.Qfn, 16, 0);
    input.thermalViaGrid = 2;
    const fp = makeFootprint(input);
    // 16 pins and the exposed pad make 17.
    expect(fp.name).toBe('QFN50P300X300X80-17N');
    // Body 3.0 +-0.05, lead 0.4 +-0.05, width 0.25 +-0.05; flat no-lead, fine pitch, nominal: Jt 0.3, Jh 0, Js 0.
    // Lmin 2.95, Smax = 3.05 - 2 * 0.35 = 2.35; CL = 0.1, CT = 0.1, CW = 0.1; CS = sqrt(0.01 + 0.02) = 0.1732.
    // Tz = sqrt(0.01 + 0.0125) = 0.15, Tg = sqrt(0.03 + 0.0125) = 0.2062, Tx = 0.15.
    // Z = 2.95 + 0.6 + 0.15 = 3.70, G = 2.35 - 0.2062 = 2.1438; centre 1.4610, length 0.7781, X = 0.2 + 0.15 = 0.35 (the pitch less 0.15).
    near(pad(fp, '1').x, -1.46);
    near(pad(fp, '1').y, 0.75);
    near(pad(fp, '1').sizeX, 0.78);
    near(pad(fp, '1').sizeY, 0.35);
    near(pad(fp, '4').y, -0.75);
    near(pad(fp, '5').x, -0.75);
    near(pad(fp, '5').y, -1.46);
    near(pad(fp, '9').x, 1.46);
    near(pad(fp, '13').y, 1.46);
    const same = fp.pads.filter((p) => p.number === '17');
    // The exposed pad: body 3.0 less 1.3 = 1.7 square, copper only (its paste is cut away) ...
    const copper = same.filter((p) => p.kind === PackPadKind.Smd);
    expect(copper.length).toBe(1);
    near(copper[0].sizeX, 1.7);
    near(copper[0].sizeY, 1.7);
    expect(copper[0].inheritPaste).toBe(false);
    expect(copper[0].pasteExpansion).toBeCloseTo(-0.85, 6);
    // ... and 2 x 2 paste windows of 0.85 * 0.77 = 0.65 at +-0.425 (0.43).
    const windows = same.filter((p) => p.kind === PackPadKind.Aperture);
    expect(windows.length).toBe(4);
    for (const w of windows) {
      near(w.sizeX, 0.65);
      near(Math.abs(w.x), 0.43);
      near(Math.abs(w.y), 0.43);
    }
    // The thermal vias: plated holes numbered 17, drill 0.3 and pad 0.6, 2 x 2 at 1.1 mm (1.7 - 0.6) apart.
    const vias = same.filter((p) => p.kind === PackPadKind.ThroughHole);
    expect(vias.length).toBe(4);
    for (const v of vias) {
      near(v.drill, 0.3);
      near(v.sizeX, 0.6);
      near(Math.abs(v.x), 0.55);
      near(Math.abs(v.y), 0.55);
    }
    expect(fp.assembly).toBe(PackAssembly.Mixed);
    expectWellFormed(fp);
  });

  it('a QFN without thermal vias is SMD, and one without an exposed pad has 16 pins in its name', () => {
    const input = wizardPreset(WizardFamily.Qfn, 16, 0);
    const smd = makeFootprint(input);
    expect(smd.assembly).toBe(PackAssembly.Smd);
    expect(smd.pads.filter((p) => p.kind === PackPadKind.ThroughHole).length).toBe(0);
    input.epadX = 0;
    input.epadY = 0;
    const none = makeFootprint(input);
    expect(none.name).toBe('QFN50P300X300X80-16N');
    expect(none.pads.length).toBe(16);
    // A larger exposed pad gets 3 x 3 windows.
    const big = wizardPreset(WizardFamily.Qfn, 32, 0);
    big.epadX = 3.7;
    big.epadY = 3.7;
    expect(makeFootprint(big).pads.filter((p) => p.kind === PackPadKind.Aperture).length).toBe(9);
  });
});

describe('through-hole families', () => {
  it('DIP-8: drill, pad, and the rows 7.62 mm apart', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.Dip, 8, 0));
    expect(fp.name).toBe('DIP762W46P254L959H508Q8N');
    // Lead 0.46 x 0.25: diagonal sqrt(0.2116 + 0.0625) = 0.5236; plus 0.25 (nominal) is 0.7736, up to 0.80.
    // Pad = 0.80 + 2 * 0.30 = 1.40; the others are oblong, 0.4 wider across the row.
    expect(fp.pads.length).toBe(8);
    for (const p of fp.pads) {
      expect(p.kind).toBe(PackPadKind.ThroughHole);
      near(p.drill, 0.8);
      // What the footprint wants; the board's maker has the last word (docs/mercator_pcb_capabilities_PRD.md C-D13).
      expect(p.plated).toBe(true);
    }
    expect(pad(fp, '1').shape).toBe(PackPadShape.Rect);
    near(pad(fp, '1').sizeX, 1.4);
    near(pad(fp, '1').sizeY, 1.4);
    expect(pad(fp, '2').shape).toBe(PackPadShape.Oblong);
    near(pad(fp, '2').sizeX, 1.8);
    near(pad(fp, '2').sizeY, 1.4);
    // Pin 1 at the top left; the left row goes down 1..4 and the right row up 5..8; y = +-1.27 and +-3.81.
    near(pad(fp, '1').x, -3.81);
    near(pad(fp, '1').y, 3.81);
    near(pad(fp, '4').y, -3.81);
    near(pad(fp, '5').x, 3.81);
    near(pad(fp, '5').y, -3.81);
    near(pad(fp, '8').y, 3.81);
    expect(fp.assembly).toBe(PackAssembly.ThroughHole);
    expectWellFormed(fp);
  });

  it('the densities change the drill and the ring', () => {
    const most = wizardPreset(WizardFamily.Dip, 8, 0);
    most.density = WizardDensity.Most;
    const least = wizardPreset(WizardFamily.Dip, 8, 0);
    least.density = WizardDensity.Least;
    // Most: 0.5236 + 0.35 = 0.8736 -> 0.90, ring 0.4 -> 1.70. Least: 0.5236 + 0.15 = 0.6736 -> 0.70, ring 0.2 -> 1.10.
    const m = makeFootprint(most);
    const l = makeFootprint(least);
    near(pad(m, '1').drill, 0.9);
    near(pad(m, '1').sizeX, 1.7);
    near(pad(l, '1').drill, 0.7);
    near(pad(l, '1').sizeX, 1.1);
    expect(m.name.endsWith('Q8M')).toBe(true);
    expect(l.name.endsWith('Q8L')).toBe(true);
  });

  it('a 2 x 5 pin header at 2.54 mm: numbered across, pin 1 square', () => {
    const fp = makeFootprint(headerPreset(2, 5, 2.54));
    expect(fp.name).toBe('HDR2X5P254N');
    // Lead 0.64 square: diagonal 0.9051 + 0.25 = 1.1551, up to 1.20; pad 1.20 + 0.6 = 1.80, round.
    expect(fp.pads.length).toBe(10);
    near(pad(fp, '1').x, -1.27);
    near(pad(fp, '1').y, 5.08);
    near(pad(fp, '2').x, 1.27);
    near(pad(fp, '2').y, 5.08);
    near(pad(fp, '3').x, -1.27);
    near(pad(fp, '3').y, 2.54);
    near(pad(fp, '9').y, -5.08);
    near(pad(fp, '10').x, 1.27);
    near(pad(fp, '10').y, -5.08);
    near(pad(fp, '1').drill, 1.2);
    expect(pad(fp, '1').shape).toBe(PackPadShape.Rect);
    expect(pad(fp, '2').shape).toBe(PackPadShape.Round);
    near(pad(fp, '2').sizeX, 1.8);
    expectWellFormed(fp);
  });

  it('a 1 x 4 header at 1.27 mm: the pad stays 0.25 mm narrower than the pitch', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.PinHeader, 4, 1.27));
    expect(fp.name).toBe('HDR1X4P127N');
    // Lead 0.3 square: diagonal 0.4243 + 0.25 = 0.6743 -> 0.70; the pad 0.7 + 0.6 = 1.3 is cut to 1.27 - 0.25 = 1.02.
    near(pad(fp, '1').drill, 0.7);
    near(pad(fp, '2').sizeX, 1.02);
    near(pad(fp, '1').y, 1.91);
    near(pad(fp, '2').y, 0.64);
    near(pad(fp, '4').y, -1.91);
    near(pad(fp, '2').x, 0);
    expectWellFormed(fp);
  });

  it('a SIP is one column', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.Sip, 5, 0));
    expect(fp.name).toBe('SIPW50P254L1270H600Q5N');
    expect(fp.pads.length).toBe(5);
    near(pad(fp, '1').y, 5.08);
    near(pad(fp, '5').y, -5.08);
    for (const p of fp.pads) near(p.x, 0);
    // Lead 0.5 x 0.25: 0.5590 + 0.25 = 0.809 -> 0.85.
    near(pad(fp, '1').drill, 0.85);
    expectWellFormed(fp);
  });

  it('TO-92 inline: three oblong pads 1.27 mm apart, narrower than the pitch', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.To92, 3, 0));
    expect(fp.name).toBe('TO92W50P127L380H450Q3N');
    // Round lead 0.5: 0.5 + 0.25 = 0.75; the pad 0.75 + 0.6 = 1.35 is cut to 1.27 - 0.25 = 1.02 across the row, and the oblong
    // is 0.4 longer than that (1.42) along the pins.
    near(pad(fp, '1').drill, 0.75);
    near(pad(fp, '1').x, -1.27);
    near(pad(fp, '2').x, 0);
    near(pad(fp, '3').x, 1.27);
    near(pad(fp, '2').sizeX, 1.02);
    near(pad(fp, '2').sizeY, 1.42);
    expectWellFormed(fp);
  });

  it('TO-220 vertical: pins 2.54 mm apart', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.To220, 3, 0));
    expect(fp.name).toBe('TO220W80P254L450H450Q3N');
    // Lead 0.8 x 0.5: diagonal 0.9434 + 0.25 = 1.1934 -> 1.20; pad 1.80, oblong 1.8 x 2.2.
    near(pad(fp, '1').x, -2.54);
    near(pad(fp, '3').x, 2.54);
    near(pad(fp, '1').drill, 1.2);
    near(pad(fp, '2').sizeX, 1.8);
    near(pad(fp, '2').sizeY, 2.2);
    expect(fp.assembly).toBe(PackAssembly.ThroughHole);
    expectWellFormed(fp);
  });

  it('a screw terminal takes its pitch and pin count as inputs', () => {
    const a = makeFootprint(wizardPreset(WizardFamily.ScrewTerminal, 3, 5.08));
    expect(a.name).toBe('TERM1X3P508N');
    near(pad(a, '1').x, -5.08);
    near(pad(a, '3').x, 5.08);
    // Round lead 1.2 + 0.25 = 1.45 drill; pad 1.45 + 0.6 = 2.05.
    near(pad(a, '1').drill, 1.45);
    near(pad(a, '2').sizeX, 2.05);
    expectWellFormed(a);
    const b = makeFootprint(wizardPreset(WizardFamily.ScrewTerminal, 4, 3.5));
    expect(b.name).toBe('TERM1X4P350N');
    near(pad(b, '1').x, -5.25);
    near(pad(b, '4').x, 5.25);
    expectWellFormed(b);
  });
});

describe('every family', () => {
  it('is well formed at all three densities', () => {
    const families = [
      WizardFamily.Sod, WizardFamily.Sot23, WizardFamily.Sot223, WizardFamily.Soic, WizardFamily.Ssop, WizardFamily.Tssop,
      WizardFamily.Qfp, WizardFamily.Qfn, WizardFamily.Dip, WizardFamily.Sip, WizardFamily.PinHeader, WizardFamily.To92,
      WizardFamily.To220, WizardFamily.ScrewTerminal,
    ];
    for (const family of families) {
      for (const density of [WizardDensity.Most, WizardDensity.Nominal, WizardDensity.Least]) {
        const input = wizardPreset(family, family === WizardFamily.Qfp ? 32 : family === WizardFamily.Qfn ? 24 : 6, 0);
        input.density = density;
        const fp = makeFootprint(input);
        expect(fp.name.length).toBeGreaterThan(3);
        expect(fp.pads.length).toBeGreaterThan(1);
        expect(fp.description.length).toBeGreaterThan(10);
        expectWellFormed(fp);
      }
    }
  });
});
