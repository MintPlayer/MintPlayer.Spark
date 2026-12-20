import { describe, expect, it } from 'vitest';
import { WizardFamily, chipPreset, headerPreset, makeFootprint, wizardPreset, WizardChipKind } from './generated/wizard';
import type { PackBody, PackFootprint } from './generated/pack';
import { PackPadKind } from './generated/pack';
import { bodySolids, type LocalPad, type Solid } from './body-shapes';

// The generated 3D bodies of the wizard's families (followups PRD D12, #877): what the footprint stores, and the solids BOARD3D builds
// from it. The sizes below are the wizard's own presets, so a body is as big as the package it is the footprint of.

// The stored body: the shape BOARD3D reads (`BodyShape`) and its height.
const shapeOf = (fp: PackFootprint): PackBody => {
  const body = fp.body;
  if (body === null || body === undefined) throw new Error(`${fp.name} stores no body`);
  return body;
};

const padsOf = (fp: PackFootprint): LocalPad[] =>
  fp.pads.map((p) => ({ x: p.x, y: p.y, w: p.rotation % Math.PI === 0 ? p.sizeX : p.sizeY, h: p.rotation % Math.PI === 0 ? p.sizeY : p.sizeX, drilled: p.kind !== PackPadKind.Smd }));

const bounds = (solids: readonly Solid[], role?: Solid['role']) => {
  const own = solids.filter((s) => role === undefined || s.role === role);
  const xs = own.flatMap((s) => s.ring.filter((_, i) => i % 2 === 0));
  const ys = own.flatMap((s) => s.ring.filter((_, i) => i % 2 === 1));
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), z1: Math.max(...own.map((s) => s.z1)), n: own.length };
};

describe('what the wizard stores of its package (#877)', () => {
  it('names the family and the sizes of every family that has a body', () => {
    const cases: [WizardFamily, string][] = [
      [WizardFamily.Sod, 'sod'],
      [WizardFamily.Sot23, 'sot'],
      [WizardFamily.Sot223, 'sot'],
      [WizardFamily.Soic, 'soic'],
      [WizardFamily.Ssop, 'soic'],
      [WizardFamily.Qfp, 'qfp'],
      [WizardFamily.Qfn, 'qfn'],
      [WizardFamily.Dip, 'dip'],
      [WizardFamily.PinHeader, 'header'],
      [WizardFamily.Led, 'led'],
      [WizardFamily.To92, ''],
    ];
    for (const [family, name] of cases) {
      const input = wizardPreset(family, family === WizardFamily.Qfp ? 32 : family === WizardFamily.Qfn ? 24 : 6, 0);
      const body = shapeOf(makeFootprint(input));
      expect(body.family).toBe(name);
      expect(body.height).toBeCloseTo(input.bodyHeight, 9);
      expect(body.sizeX).toBeCloseTo(input.bodyX, 9);
      expect(body.sizeY).toBeCloseTo(input.bodyY, 9);
    }
    expect(shapeOf(makeFootprint(chipPreset(WizardChipKind.Resistor, '0603'))).family).toBe('chip');
  });

  it('makes a through-hole LED of two round pads at the pitch, with a 5 mm dome', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.Led, 2, 0));
    expect(fp.pads).toHaveLength(2);
    expect(fp.pads[1].x - fp.pads[0].x).toBeCloseTo(2.54, 6);
    expect(fp.pads.every((p) => p.kind === PackPadKind.ThroughHole)).toBe(true);
    expect(shapeOf(fp).sizeX).toBe(5);
  });
});

describe('the generated bodies', () => {
  it('a chip is its ceramic between two terminals, as long and wide as the package', () => {
    const fp = makeFootprint(chipPreset(WizardChipKind.Resistor, '0603'));
    const solids = bodySolids(shapeOf(fp), shapeOf(fp).height, padsOf(fp));
    const all = bounds(solids);
    expect(all.x1 - all.x0).toBeCloseTo(1.6, 6);
    expect(all.y1 - all.y0).toBeCloseTo(0.8, 6);
    expect(all.z1).toBeCloseTo(0.45, 6);
    expect(bounds(solids, 'lead').n).toBe(2);
    expect(bounds(solids, 'body').n).toBe(1);
  });

  it('a SOT-23, a SOIC and a SOD have a gull-wing lead of three parts per pad outside the body', () => {
    for (const [family, pins, leads] of [[WizardFamily.Sot23, 3, 3], [WizardFamily.Soic, 8, 8], [WizardFamily.Sod, 2, 2]] as const) {
      const fp = makeFootprint(wizardPreset(family, pins, 0));
      const body = shapeOf(fp);
      const solids = bodySolids(body, body.height, padsOf(fp));
      expect(bounds(solids, 'lead').n).toBe(leads * 3);
      expect(bounds(solids, 'body').n).toBe(1);
      // The leads reach past the body to the pads, and no higher than the body.
      const lead = bounds(solids, 'lead');
      const outer = Math.max(...padsOf(fp).map((p) => Math.abs(p.x) + p.w / 2));
      expect(lead.z1).toBeLessThanOrEqual(body.height);
      expect(Math.max(lead.x1, -lead.x0)).toBeGreaterThan(body.sizeX / 2);
      expect(Math.max(lead.x1, -lead.x0)).toBeLessThanOrEqual(outer + 1e-6);
    }
  });

  it('a QFP has gull-wing leads on every side, a QFN a flat terminal per side pad and none for its exposed pad', () => {
    const qfp = makeFootprint(wizardPreset(WizardFamily.Qfp, 32, 0));
    const qfpBody = shapeOf(qfp);
    expect(bounds(bodySolids(qfpBody, qfpBody.height, padsOf(qfp)), 'lead').n).toBe(32 * 3);
    const input = wizardPreset(WizardFamily.Qfn, 24, 0);
    input.epadX = 2.5;
    input.epadY = 2.5;
    const qfn = makeFootprint(input);
    const qfnBody = shapeOf(qfn);
    const solids = bodySolids(qfnBody, qfnBody.height, padsOf(qfn));
    // 24 side pads and the exposed pad; the exposed pad's paste windows (apertures) lie inside the body and get no terminal.
    expect(qfn.pads.filter((p) => p.kind === PackPadKind.Smd)).toHaveLength(25);
    expect(qfn.pads.some((p) => p.kind === PackPadKind.Aperture)).toBe(true);
    expect(bounds(solids, 'lead').n).toBe(24);
    const body = bounds(solids, 'body');
    expect(body.x1 - body.x0).toBeCloseTo(input.bodyX, 6);
    expect(body.z1).toBeCloseTo(input.bodyHeight, 6);
  });

  it('a DIP is a box off the board; a pin header is its plastic with a square pin above every pad', () => {
    const dip = makeFootprint(wizardPreset(WizardFamily.Dip, 8, 0));
    const dipSolids = bodySolids(shapeOf(dip), shapeOf(dip).height, padsOf(dip));
    expect(dipSolids).toHaveLength(1);
    expect(dipSolids[0].z0).toBeGreaterThan(0);
    const input = headerPreset(2, 4, 2.54);
    const header = makeFootprint(input);
    const hb = shapeOf(header);
    const solids = bodySolids(hb, hb.height, padsOf(header));
    expect(bounds(solids, 'lead').n).toBe(8);
    for (const pin of solids.filter((s) => s.role === 'lead')) {
      expect(pin.z0).toBeCloseTo(hb.height, 9);
      expect(pin.z1).toBeGreaterThan(hb.height + 3);
    }
    expect(bounds(solids, 'body').x1 - bounds(solids, 'body').x0).toBeCloseTo(input.bodyX, 6);
  });

  it('a through-hole LED is a flange, a barrel and a dome that is as tall as the LED and as wide as its diameter', () => {
    const fp = makeFootprint(wizardPreset(WizardFamily.Led, 2, 0));
    const body = shapeOf(fp);
    const solids = bodySolids(body, body.height, padsOf(fp));
    expect(bounds(solids).z1).toBeCloseTo(8.6, 6);
    const barrel = solids.find((s) => s.role === 'dome')!;
    const xs = barrel.ring.filter((_, i) => i % 2 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(5, 1);
    expect(solids.filter((s) => s.role === 'dome').length).toBeGreaterThan(2);
  });

  it('has no solids for an unknown family', () => {
    expect(bodySolids({ family: 'to92', sizeX: 4, sizeY: 4, centerY: 0, leadLength: 0, leadWidth: 0 }, 4, [])).toEqual([]);
  });
});
