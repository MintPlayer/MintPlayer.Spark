import { chirp, delayIn } from './delay';
import { oggOpus } from './ogg-opus';
import { PEAKS, peaksOf, wavePath } from './peaks';
import { joinBlocks } from './recorder';

const RATE = 48_000;

describe('joinBlocks', () => {
  const block = (frame: number, ...samples: number[]) => ({ frame, samples: Float32Array.from(samples) });

  it('begins at the frame that is asked, inside a block or before the first one', () => {
    const blocks = [block(10, 1, 2, 3), block(13, 4, 5)];
    expect([...joinBlocks(blocks, 12)]).toEqual([3, 4, 5]);
    expect([...joinBlocks(blocks, 8)]).toEqual([0, 0, 1, 2, 3, 4, 5]);
    expect(joinBlocks(blocks, 20)).toHaveLength(0);
    expect(joinBlocks([], 5)).toHaveLength(0);
  });

  it('leaves silence where a block is missing', () => {
    expect([...joinBlocks([block(0, 1), block(3, 2)], 0)]).toEqual([1, 0, 0, 2]);
  });
});

describe('delayIn', () => {
  /** A repeatable noise. */
  const noise = (length: number, loud: number): Float32Array => {
    let seed = 1;
    return Float32Array.from({ length }, () => ((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647 - 0.5) * loud);
  };

  it.each([0, 1234, 7008, 20_000])('finds a delay of %d frames in noise', (delay) => {
    const sound = noise(RATE * 5, 0.05);
    for (let k = 0; k < 8; k++) chirp(RATE).forEach((v, i) => (sound[k * (RATE / 2) + delay + i] += v * 0.4));
    expect(Math.abs((delayIn(sound, RATE) ?? -100) - delay)).toBeLessThanOrEqual(1);
  });

  it('says so when there are no clicks', () => {
    expect(delayIn(noise(RATE * 5, 0.5), RATE)).toBeNull();
    expect(delayIn(new Float32Array(RATE * 5), RATE)).toBeNull();
  });
});

describe('peaks', () => {
  it('are the loudest of each stretch, of all channels', () => {
    const [left, right] = [new Float32Array(RATE), new Float32Array(RATE)];
    left[10] = 0.5;
    right[RATE - 1] = -0.25;
    const peaks = peaksOf([left, right], RATE);
    expect(peaks).toHaveLength(PEAKS);
    expect(peaks[0]).toBe(0.5);
    expect(peaks[PEAKS - 1]).toBe(0.25);
  });

  it('draw no further than the sound goes', () => {
    const wave = wavePath(new Float32Array(PEAKS).fill(1), 0, 2, 200, 20, 40);
    expect(wave.match(/M/g)).toHaveLength(50);
    expect(wave).toContain('M0.0 0.0v40.0');
  });
});

describe('oggOpus', () => {
  const head = new Uint8Array(19);
  head.set(new TextEncoder().encode('OpusHead'));
  head[8] = 1;
  head[9] = 1;
  head[10] = 0x38;
  head[11] = 1;

  const pagesOf = async (count: number, frames: number): Promise<{ granule: number; sequence: number; flags: number }[]> => {
    const packets = Array.from({ length: count }, () => ({ data: new Uint8Array(300).fill(7), frames: 960 }));
    const bytes = new Uint8Array(await oggOpus(head, packets, frames).arrayBuffer());
    const view = new DataView(bytes.buffer);
    const pages: { granule: number; sequence: number; flags: number }[] = [];
    for (let at = 0; at < bytes.length; ) {
      expect(new TextDecoder().decode(bytes.subarray(at, at + 4))).toBe('OggS');
      const segments = bytes[at + 26];
      pages.push({ granule: Number(view.getBigUint64(at + 6, true)), sequence: view.getUint32(at + 18, true), flags: bytes[at + 5] });
      at += 27 + segments + bytes.subarray(at + 27, at + 27 + segments).reduce((sum, n) => sum + n, 0);
    }
    return pages;
  };

  it('never goes back in time, however long the sound is', async () => {
    // As the encoder gives them: with 100 ms of silence at the end. A recording of 3.95 s had a last page of silence only, and the server refused it.
    for (let frames = 1_000; frames < 400_000; frames += 1_700) {
      const pages = await pagesOf(Math.ceil((frames + 4_800) / 960), frames);
      pages.slice(1).forEach(({ granule }, i) => expect(granule).toBeGreaterThanOrEqual(pages[i].granule));
      expect(pages.at(-1)).toMatchObject({ granule: 312 + frames, flags: 4 });
    }
  });

  it('writes pages that follow each other and says how long the sound is', async () => {
    const pages = await pagesOf(50, 45_000);
    expect(pages.map((p) => p.sequence)).toEqual([0, 1, 2, 3]);
    expect(pages.map((p) => p.flags)).toEqual([2, 0, 0, 4]);
    expect(pages.at(-1)?.granule).toBe(312 + 45_000);
  });
});
