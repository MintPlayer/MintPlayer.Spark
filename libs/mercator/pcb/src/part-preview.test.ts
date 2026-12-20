import { describe, expect, it } from 'vitest';
import { PackFootprint, PackLayerRole, PackPad, PackPadKind, PackPadShape, PackPin, PackShape, PackShapeKind, PackSymbol } from './generated/pack';
import { WizardChipKind, chipPreset, makeFootprint } from './generated/wizard';
import { footprintPreview, symbolPicture, symbolPreview, type PreviewItem } from './part-preview';

// The SVG-ready previews (docs/mercator_pcb_PRD.md §5.4 L7).

const pad = (over: Partial<PackPad>): PackPad => Object.assign(new PackPad(), over);
const shape = (over: Partial<PackShape>): PackShape => Object.assign(new PackShape(), over);
const pin = (over: Partial<PackPin>): PackPin => Object.assign(new PackPin(), over);
const footprint = (pads: PackPad[], shapes: PackShape[] = []): PackFootprint => Object.assign(new PackFootprint(), { pads, shapes });
const symbol = (pins: PackPin[], shapes: PackShape[] = []): PackSymbol => Object.assign(new PackSymbol(), { pins, shapes });
const on = (items: readonly PreviewItem[], layer: string) => items.filter((i) => i.layer === layer);

describe('the footprint preview', () => {
  it('draws a pad as a filled rectangle with y negated, keyed by its number', () => {
    const preview = footprintPreview(footprint([pad({ number: '1', x: 1, y: 2, sizeX: 2, sizeY: 1, shape: PackPadShape.Rect })]));
    expect(preview.items).toEqual([{ kind: 'path', d: 'M0 -1.5 L2 -1.5 L2 -2.5 L0 -2.5 Z', width: 0, filled: true, layer: 'copperTop', key: '1' }]);
    // The box is 2 x 1 mm; the margin is the minimum 0.5 mm.
    expect(preview.viewBox).toEqual({ x: -0.5, y: -3, width: 3, height: 2 });
  });

  it('makes two copperTop rectangles of a 0603 resistor, around the origin', () => {
    const preview = footprintPreview(makeFootprint(chipPreset(WizardChipKind.Resistor, '0603')));
    const copper = on(preview.items, 'copperTop');
    expect(copper.map((c) => [c.kind, c.key])).toEqual([['path', '1'], ['path', '2']]);
    const { x, y, width, height } = preview.viewBox;
    expect(x).toBeLessThan(-1);
    expect(x + width).toBeGreaterThan(1);
    expect(y).toBeLessThan(0);
    expect(y + height).toBeGreaterThan(0);
  });

  it('rotates a pad, and puts a bottom pad on copperBottom', () => {
    const preview = footprintPreview(footprint([pad({ number: 'A', sizeX: 2, sizeY: 1, rotation: Math.PI / 2, bottom: true })]));
    expect(preview.items[0]).toMatchObject({ layer: 'copperBottom', d: 'M0.5 1 L0.5 -1 L-0.5 -1 L-0.5 1 Z' });
  });

  it('draws a hole circle on a through-hole pad, on top of the copper', () => {
    const preview = footprintPreview(footprint([pad({ number: '1', kind: PackPadKind.ThroughHole, shape: PackPadShape.Round, x: 2.54, y: 1, sizeX: 1.6, sizeY: 1.6, drill: 0.8 })]));
    expect(preview.items).toEqual([
      { kind: 'circle', cx: 2.54, cy: -1, r: 0.8, width: 0, filled: true, layer: 'copperTop', key: '1' },
      { kind: 'circle', cx: 2.54, cy: -1, r: 0.4, width: 0, filled: true, layer: 'hole', key: '1' },
    ]);
  });

  it('draws a slot as a path, a Hole pad as its hole only, and skips an aperture', () => {
    const preview = footprintPreview(
      footprint([
        pad({ number: '1', kind: PackPadKind.ThroughHole, sizeX: 2, sizeY: 1, drill: 0.6, slotLength: 1.6, shape: PackPadShape.Oblong }),
        pad({ number: '', kind: PackPadKind.Hole, sizeX: 3, sizeY: 3, drill: 3 }),
        pad({ number: '9', kind: PackPadKind.Aperture }),
      ]),
    );
    expect(on(preview.items, 'hole').map((i) => i.kind)).toEqual(['path', 'circle']);
    expect(on(preview.items, 'copperTop')).toHaveLength(1);
    expect(preview.items.some((i) => i.key === '9')).toBe(false);
  });

  it('draws round, rounded, octagonal and custom pads', () => {
    const paths = (p: PackPad) => footprintPreview(footprint([p])).items;
    expect(paths(pad({ shape: PackPadShape.Round, sizeX: 2, sizeY: 1 }))[0]).toMatchObject({ kind: 'path', d: expect.stringContaining('A1 0.5 0 0 0') });
    expect(paths(pad({ shape: PackPadShape.RoundRect, sizeX: 2, sizeY: 1, cornerRatio: 0.25 }))[0]).toMatchObject({ d: expect.stringContaining('A0.25 0.25 0 0 0') });
    expect(paths(pad({ shape: PackPadShape.Oblong, sizeX: 2, sizeY: 1 }))[0]).toMatchObject({ d: expect.stringContaining('A0.5 0.5 0 0 0') });
    expect((paths(pad({ shape: PackPadShape.Octagon, sizeX: 1, sizeY: 1 }))[0] as { d: string }).d.split('L')).toHaveLength(8);
    expect(paths(pad({ shape: PackPadShape.Custom, outline: [0, 0, 1, 0, 0, 1] }))[0]).toMatchObject({ d: 'M0 0 L1 0 L0 -1 Z' });
  });

  it('puts shapes on their layers and leaves out mask and paste', () => {
    const line = (role: number, copper = 0) => shape({ kind: PackShapeKind.Line, role, copper, points: [0, 0, 1, 1], width: 0 });
    const preview = footprintPreview(
      footprint([], [
        line(PackLayerRole.SilkTop),
        line(PackLayerRole.FabBottom),
        line(PackLayerRole.CourtyardTop),
        line(PackLayerRole.Copper, -1),
        line(PackLayerRole.MaskTop),
        line(PackLayerRole.PasteBottom),
        line(PackLayerRole.User),
        shape({ kind: PackShapeKind.Text, role: PackLayerRole.FabTop, text: '{Designator}', points: [0, 2], height: 1, alignX: 0, alignY: 0, rotation: Math.PI / 2 }),
      ]),
    );
    expect(preview.items.map((i) => i.layer)).toEqual(['silk', 'fab', 'courtyard', 'copperBottom', 'other', 'fab']);
    expect(preview.items[0]).toMatchObject({ d: 'M0 0 L1 -1', width: 0.15, filled: false });
    // A height of 1 is the capitals': the font's size is 1 / 0.7 (#895).
    expect(preview.items[5]).toEqual({ kind: 'text', x: 0, y: -2, text: '{Designator}', size: 1.4286, anchor: 'middle', baseline: 'middle', rotation: -90, layer: 'fab' });
  });

  it('draws arcs counter-clockwise on screen and gives an empty part a 10 mm box', () => {
    const arc = shape({ kind: PackShapeKind.Arc, role: PackLayerRole.SilkTop, points: [0, 0], radius: 1, startAngle: 0, endAngle: Math.PI / 2 });
    expect(footprintPreview(footprint([], [arc])).items[0]).toMatchObject({ d: 'M1 0 A1 1 0 0 0 0 -1' });
    expect(footprintPreview(footprint([])).viewBox).toEqual({ x: -5, y: -5, width: 10, height: 10 });
  });
});

describe('the symbol preview', () => {
  it('draws a pin pointing right as a line with its key, number and name', () => {
    const preview = symbolPreview(symbol([pin({ number: '1', name: 'A', x: 0, y: 0, rotation: 0, length: 2.54 })]));
    expect(on(preview.items, 'pin')).toEqual([{ kind: 'path', d: 'M0 0 L2.54 0', width: 0.225, filled: false, layer: 'pin', key: '1' }]);
    const texts = on(preview.items, 'pinText');
    expect(texts).toEqual([
      { kind: 'text', x: 1.27, y: -0.6, text: '1', size: 0.9, anchor: 'middle', baseline: 'middle', rotation: 0, layer: 'pinText', key: '1' },
      { kind: 'text', x: -0.5, y: 0, text: 'A', size: 1, anchor: 'end', baseline: 'middle', rotation: 0, layer: 'pinText', key: '1' },
    ]);
  });

  it('keeps the text readable on a vertical pin, and hides the numbers and names that are switched off', () => {
    const down = symbolPreview(symbol([pin({ number: '2', name: 'B', rotation: -Math.PI / 2, showNumber: false })]));
    const [name] = on(down.items, 'pinText') as { rotation: number; anchor: string }[];
    expect(on(down.items, 'pinText')).toHaveLength(1);
    // Bottom to top (90 degrees counter-clockwise is -90 clockwise), running up into the body above the pin.
    expect(name).toMatchObject({ rotation: -90, anchor: 'start' });
    const left = symbolPreview(symbol([pin({ number: '3', name: '~', rotation: Math.PI, showName: true })]));
    expect(on(left.items, 'pinText')).toHaveLength(1);
  });

  it('is as large as its lines when it is a picture, without any text', () => {
    const whole = symbol([pin({ number: '10', name: 'LONG NAME', length: 2 })], [shape({ kind: PackShapeKind.Line, points: [0, 0, -2, 0] }), shape({ kind: PackShapeKind.Text, points: [0, 20], text: '{Designator}', height: 1 })]);
    const picture = symbolPicture(whole);
    expect(picture.items.map(({ kind, layer }) => [kind, layer])).toEqual([['path', 'body'], ['path', 'pin']]);
    expect(picture.viewBox.height).toBeLessThan(2);
    expect(symbolPreview(whole).viewBox.height).toBeGreaterThan(20);
  });

  it('draws the body shapes with the hairline for width 0', () => {
    const preview = symbolPreview(symbol([], [shape({ kind: PackShapeKind.Rect, points: [0, 0, 5, 3] }), shape({ kind: PackShapeKind.Circle, points: [1, 1], radius: 0.5, width: 0.3 })]));
    expect(preview.items).toEqual([
      { kind: 'path', d: 'M0 0 L5 0 L5 -3 L0 -3 Z', width: 0.15, filled: false, layer: 'body' },
      { kind: 'circle', cx: 1, cy: -1, r: 0.5, width: 0.3, filled: false, layer: 'body' },
    ]);
  });
});
