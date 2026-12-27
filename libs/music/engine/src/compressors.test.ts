import type { Compressor } from '@mintplayer/music-model';
import { COMPRESSOR, NO_EFFECTS, WARM_COMPRESSOR } from '@mintplayer/music-model';
import { Compressors } from './compressors';
import type { StereoOutput } from './instrument';
import { BLOCK } from './soundfont-source';

const RATE = 48_000;

/** The level at the end of so many blocks in which each output has one steady level. */
function after(blocks: number, levels: readonly number[], compressors: readonly (Compressor | null)[], unit = new Compressors(RATE)): readonly number[] {
  unit.setTracks(compressors.map((compressor, output) => ({ id: `t${output}`, output, instrument: 'x', compressor, inserts: NO_EFFECTS })));
  let outputs: StereoOutput[] = [];
  for (let b = 0; b < blocks; b++) {
    outputs = levels.map((level): StereoOutput => [new Float32Array(BLOCK).fill(level), new Float32Array(BLOCK).fill(-level)]);
    unit.process(outputs, 0, BLOCK);
  }
  return outputs.map(([left]) => left[BLOCK - 1]);
}

describe('Compressors', () => {
  // -20 dB, and 20 dB above it.
  const settings: Compressor = { ...COMPRESSOR, threshold: -20, ratio: 4, attack: 1, release: 50 };

  it('leaves what is below the threshold as it is, to the bit', () => {
    expect(after(4, [0.0625], [settings])).toEqual([0.0625]);
  });

  it('lets a quarter through of what is above it', () => {
    // 20 dB above becomes 5 dB above: -15 dB.
    expect(after(100, [1], [settings])[0]).toBeCloseTo(Math.pow(10, -15 / 20), 3);
  });

  it('raises the level afterwards', () => {
    expect(after(4, [0.05], [{ ...settings, gain: 6.0206 }])[0]).toBeCloseTo(0.1, 4);
  });

  it('follows another track, as that one was before its own compressor', () => {
    const [drum, bass] = after(100, [1, 0.05], [settings, { ...settings, key: 't0' }]);
    expect(drum).toBeCloseTo(Math.pow(10, -15 / 20), 3);
    expect(bass).toBeCloseTo(0.05 * Math.pow(10, -15 / 20), 4);
  });

  it('follows itself when the other track is gone', () => {
    expect(after(4, [0.0625], [{ ...settings, key: 'gone' }])).toEqual([0.0625]);
  });

  it('lets go slowly, also when its settings change meanwhile', () => {
    const unit = new Compressors(RATE);
    after(100, [1], [settings], unit);
    const [quiet] = after(1, [0.05], [{ ...settings, ratio: 5 }], unit);
    expect(quiet).toBeLessThan(0.02);
  });

  it('of the warm kind brings loud and quiet together, and never goes over full scale', () => {
    const [loud, quiet] = after(400, [1, 0.1], [WARM_COMPRESSOR, WARM_COMPRESSOR]);
    expect(loud).toBeLessThan(1);
    // They came in ten times apart.
    expect(loud / quiet).toBeLessThan(6);
    expect(quiet).toBeGreaterThan(0.05);
  });

  it('of the warm kind follows another track too', () => {
    const alone = after(400, [0, 0.1], [null, WARM_COMPRESSOR])[1];
    expect(after(400, [1, 0.1], [null, { ...WARM_COMPRESSOR, key: 't0' }])[1]).toBeLessThan(alone * 0.7);
  });
});
