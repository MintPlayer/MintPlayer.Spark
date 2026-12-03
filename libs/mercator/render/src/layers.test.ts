import { CadDocument, Color, Layer, LayerFlags } from '@mintplayer/mercator-cad';
import { DrawContext } from './draw';
import { LAYER_FROZEN, LAYER_OFF, LAYER_SHOWN, LAYER_TEXTURE_WIDTH, layerStatePixels, layerStatesOf } from './layers';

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
  return document;
}

describe('the layer state (§5.21)', () => {
  it('reads each layer as the drawing has it, in the draw context’s order, ACI 7 following the background', () => {
    const states = layerStatesOf(new DrawContext(layered(), { background: 'light' }));
    expect(states).toEqual([
      { name: '0', rgb: [0, 0, 0], on: true, frozen: false, locked: false },
      { name: 'Uit', rgb: [255, 0, 0], on: false, frozen: false, locked: false },
      { name: 'Bevroren', rgb: [0, 0, 0], on: false, frozen: true, locked: false },
      { name: 'Slot', rgb: [10, 20, 30], on: true, frozen: false, locked: true },
    ]);
  });

  it('packs it into a texture, a row per 256 layers: the colour, then shown, off or frozen', () => {
    const pixels = layerStatePixels(layerStatesOf(new DrawContext(layered())));
    expect(pixels).toHaveLength(LAYER_TEXTURE_WIDTH * 4);
    expect([...pixels.subarray(0, 4)]).toEqual([255, 255, 255, LAYER_SHOWN]);
    expect([...pixels.subarray(4, 8)]).toEqual([255, 0, 0, LAYER_OFF]);
    // Frozen hides more than off: a block's whole content.
    expect(pixels[11]).toBe(LAYER_FROZEN);
    expect([...pixels.subarray(12, 16)]).toEqual([10, 20, 30, LAYER_SHOWN]);
    expect(layerStatePixels(Array.from({ length: 257 }, () => ({ name: '', rgb: [0, 0, 0], on: true, frozen: false, locked: false })))).toHaveLength(2 * LAYER_TEXTURE_WIDTH * 4);
  });
});
