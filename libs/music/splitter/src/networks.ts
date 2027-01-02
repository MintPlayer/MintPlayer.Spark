import { Pictures } from './pictures';

// What the two networks get and give (docs/mintbeats_notes_and_tracks_PRD.md §7.4). How they are run is in the two workers.

/** The sample rate of both. */
export const RATE = 44_100;

/** Runs the ONNX file: the numbers that go in with their dimensions, and the numbers that come out. */
export type Run = (input: Float32Array, dimensions: readonly number[]) => Promise<Float32Array>;

export interface NetworkShape {
  /** In the order in which the network gives them. */
  readonly parts: readonly string[];
  /** Samples in one window. */
  readonly length: number;
  /** Samples that a window shares with the one before it, and as many with the next one. */
  readonly overlap: number;
  /** For each part left and right, `length` samples each. */
  split(run: Run, left: Float32Array, right: Float32Array): Promise<Float32Array[]>;
}

/**
 * MVSep Mega 53 with four of its 53 instruments, on a graphics chip: 10 seconds at a time. It says for each tone what to multiply the song with, and a
 * sound can be in several parts. It asks for the real and the imaginary number of left and right of each tone, one frame after another.
 */
class Fine implements NetworkShape {
  readonly parts = ['vocals', 'guitar', 'piano', 'bass'] as const;
  readonly length = 441_000;
  /** Less makes the guitar worse (§7.4). */
  readonly overlap = 110_250;
  private readonly pictures = new Pictures(2048, 512, true);

  async split(run: Run, left: Float32Array, right: Float32Array): Promise<Float32Array[]> {
    const { pictures, length } = this;
    const { tones } = pictures;
    const frames = pictures.framesIn(length);
    const wide = tones * 4;
    const mix = new Float32Array(frames * wide);
    pictures.draw(left, right, (frame, f) => {
      for (let k = 0, at = f * wide; k < tones; k++, at += 4) {
        mix[at] = frame.leftReal[k];
        mix[at + 1] = frame.leftImaginary[k];
        mix[at + 2] = frame.rightReal[k];
        mix[at + 3] = frame.rightImaginary[k];
      }
    });
    const shares = await run(mix, [1, frames, wide]);
    return this.parts.flatMap((_, part) =>
      pictures.sound(length, (frame, f) => {
        const first = (part * frames + f) * wide;
        for (let k = 0; k < tones; k++) {
          const [from, at] = [f * wide + k * 4, first + k * 4];
          // The network was made to leave out tone 0, which cannot be heard.
          const on = k === 0 ? 0 : 1;
          frame.leftReal[k] = on * (mix[from] * shares[at] - mix[from + 1] * shares[at + 1]);
          frame.leftImaginary[k] = on * (mix[from] * shares[at + 1] + mix[from + 1] * shares[at]);
          frame.rightReal[k] = on * (mix[from + 2] * shares[at + 2] - mix[from + 3] * shares[at + 3]);
          frame.rightImaginary[k] = on * (mix[from + 2] * shares[at + 3] + mix[from + 3] * shares[at + 2]);
        }
      }),
    );
  }
}

/**
 * SCNet, on the processor: 11 seconds at a time. It gives the spectrum of each part itself. It asks for four pictures, one after another: the real and the
 * imaginary numbers of left, and those of right, each with the moments of a tone next to each other.
 */
class Simple implements NetworkShape {
  readonly parts = ['drums', 'bass', 'other', 'vocals'] as const;
  readonly length = 475 * 1024;
  readonly overlap = 475 * 256;
  /** It was trained on frames that do not fade. */
  private readonly pictures = new Pictures(4096, 1024, false, 1 / 64);

  async split(run: Run, left: Float32Array, right: Float32Array): Promise<Float32Array[]> {
    const { pictures, length } = this;
    const { tones } = pictures;
    const frames = pictures.framesIn(length);
    const picture = tones * frames;
    const mix = new Float32Array(4 * picture);
    pictures.draw(left, right, (frame, f) => {
      for (let k = 0, at = f; k < tones; k++, at += frames) {
        mix[at] = frame.leftReal[k];
        mix[picture + at] = frame.leftImaginary[k];
        mix[2 * picture + at] = frame.rightReal[k];
        mix[3 * picture + at] = frame.rightImaginary[k];
      }
    });
    const answer = await run(mix, [1, 4, tones, frames]);
    return this.parts.flatMap((_, part) =>
      pictures.sound(length, (frame, f) => {
        for (let k = 0, at = part * 4 * picture + f; k < tones; k++, at += frames) {
          frame.leftReal[k] = answer[at];
          frame.leftImaginary[k] = answer[picture + at];
          frame.rightReal[k] = answer[2 * picture + at];
          frame.rightImaginary[k] = answer[3 * picture + at];
        }
      }),
    );
  }
}

export const FINE: NetworkShape = new Fine();
export const SIMPLE: NetworkShape = new Simple();
