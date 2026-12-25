import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CadDocument, Color, Layer, LayerFlags, LAYER_APP, PcbLayer, PcbLayerRole, fillStrip, readCadFile, readKeyValues } from '@mintplayer/mercator-cad';
import { DrawContext } from './draw';
import { LAYER_HIDDEN, LAYER_SHOWN, LAYER_TEXTURE_WIDTH, LAYER_UNDER, applyLayerMode, layerAcceptsShapes, layerModeOf, layerStatePixels, layerStatesOf } from './layers';

function layered(): CadDocument {
  const document = new CadDocument();
  document.layers.add(new Layer('0'));
  const off = new Layer('Uit');
  off.isOn = false;
  off.color = Color.fromIndex(1);
  document.layers.add(off);
  const frozen = new Layer('Bevroren');
  frozen.isOn = false;
  frozen.layerFlags = LayerFlags.Frozen;
  document.layers.add(frozen);
  const locked = new Layer('Slot');
  locked.layerFlags = LayerFlags.Locked;
  locked.color = Color.fromRgb(10, 20, 30);
  document.layers.add(locked);
  const noSnap = new Layer('Vast');
  noSnap.layerFlags = LayerFlags.Locked;
  applyLayerMode(noSnap, 'frozen');
  document.layers.add(noSnap);
  return document;
}

describe('the layer state (§5.21, styles PRD D43)', () => {
  it('reads each layer as the drawing has it, in the draw context’s order, ACI 7 following the background', () => {
    const states = layerStatesOf(new DrawContext(layered(), { background: 'light' }));
    expect(states).toEqual([
      { name: '0', rgb: [0, 0, 0], mode: 'edit', current: true },
      { name: 'Uit', rgb: [255, 0, 0], mode: 'hidden' },
      { name: 'Bevroren', rgb: [0, 0, 0], mode: 'hidden' },
      { name: 'Slot', rgb: [10, 20, 30], mode: 'snap' },
      { name: 'Vast', rgb: [0, 0, 0], mode: 'frozen' },
    ]);
  });

  it('says what a layer of a circuit board is for, and which layer the drawing has as its current one (command UI PRD D33)', () => {
    const document = layered();
    const copper = document.layers.get('Slot')!;
    copper.pcb = Object.assign(new PcbLayer(), { role: PcbLayerRole.Copper, copper: 1 });
    document.header.currentLayerName = 'SLOT';
    const states = layerStatesOf(new DrawContext(document));
    expect(states.filter((state) => state.pcb !== undefined || state.current === true)).toEqual([
      { name: 'Slot', rgb: [10, 20, 30], mode: 'snap', pcb: { role: PcbLayerRole.Copper, copper: 1 }, current: true },
    ]);
  });

  it('packs it into a texture, a row per 256 layers: the colour, then shown or hidden', () => {
    const pixels = layerStatePixels(layerStatesOf(new DrawContext(layered())));
    expect(pixels).toHaveLength(LAYER_TEXTURE_WIDTH * 4);
    expect([...pixels.subarray(0, 4)]).toEqual([255, 255, 255, LAYER_SHOWN]);
    expect([...pixels.subarray(4, 8)]).toEqual([255, 0, 0, LAYER_HIDDEN]);
    expect(pixels[11]).toBe(LAYER_HIDDEN);
    // Snap and Frozen are drawn.
    expect([...pixels.subarray(12, 16)]).toEqual([10, 20, 30, LAYER_SHOWN]);
    expect(pixels[19]).toBe(LAYER_SHOWN);
    expect(layerStatePixels(Array.from({ length: 257 }, () => ({ name: '', rgb: [0, 0, 0], mode: 'edit' as const })))).toHaveLength(2 * LAYER_TEXTURE_WIDTH * 4);
  });

  it('marks the layer with the points of a strip, which lie under everything else (3D views PRD D45)', () => {
    const { document } = readCadFile(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf'))));
    const plane = { origin: [0, 0, 0], right: [1, 0, 0], up: [0, 0, 1], width: 1, height: 1, depth: 0.06, level: false, crs: null } as const;
    fillStrip(document, plane, { points: 'Points', picture: 'Picture' }, { x: [0.5], y: [0.5] });
    const states = layerStatesOf(new DrawContext(document));
    expect(states.filter((state) => state.under === true).map((state) => state.name)).toEqual(['Points']);
    const at = 4 * states.findIndex((state) => state.name === 'Points') + 3;
    expect(layerStatePixels(states)[at]).toBe(LAYER_UNDER);
    expect(layerStatePixels(states.map((state) => ({ ...state, mode: 'hidden' as const })))[at]).toBe(LAYER_HIDDEN);
  });

  it('writes a mode as the drawing stores it: Snap is Locked, Frozen is Locked with noSnap, Hidden is Frozen', () => {
    const layer = new Layer('L');
    applyLayerMode(layer, 'snap');
    expect([layer.isOn, layer.layerFlags]).toEqual([true, LayerFlags.Locked]);
    expect(readKeyValues(layer, LAYER_APP).size).toBe(0);
    applyLayerMode(layer, 'frozen');
    expect(layer.layerFlags).toBe(LayerFlags.Locked);
    expect(readKeyValues(layer, LAYER_APP).get('noSnap')).toBe(true);
    expect(layerModeOf(layer)).toBe('frozen');
    applyLayerMode(layer, 'hidden');
    expect(layer.layerFlags & LayerFlags.Frozen).toBe(LayerFlags.Frozen);
    expect(layerModeOf(layer)).toBe('hidden');
    applyLayerMode(layer, 'edit');
    expect([layer.isOn, layer.layerFlags]).toEqual([true, 0]);
    expect(readKeyValues(layer, LAYER_APP).size).toBe(0);
    expect(layerModeOf(layer)).toBe('edit');
  });

  it('keeps the other flags when it changes the mode', () => {
    const layer = new Layer('L');
    layer.layerFlags = LayerFlags.FrozenNewViewports;
    applyLayerMode(layer, 'snap');
    expect(layer.layerFlags).toBe(LayerFlags.FrozenNewViewports | LayerFlags.Locked);
    applyLayerMode(layer, 'edit');
    expect(layer.layerFlags).toBe(LayerFlags.FrozenNewViewports);
  });

  it('lets new shapes go on Edit layers only', () => {
    const state = (mode: 'edit' | 'snap' | 'frozen' | 'hidden') => ({ name: 'L', rgb: [0, 0, 0] as [number, number, number], mode });
    expect(layerAcceptsShapes(state('edit'))).toBe(true);
    expect(layerAcceptsShapes(state('snap'))).toBe(false);
    expect(layerAcceptsShapes(state('frozen'))).toBe(false);
    expect(layerAcceptsShapes(state('hidden'))).toBe(false);
    expect(layerAcceptsShapes(undefined)).toBe(true);
  });
});
