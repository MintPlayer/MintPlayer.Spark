import type { IStereoEffect } from './effect';
import { audible, Biquad, TWO_PI } from './effect';

export interface HallSettings {
  /** Until the sound is 60 dB down. */
  readonly seconds: number;
}

// The bigger reverb, after the one of Signalsmith's basics (MIT, Signalsmith Audio): eight delay lines that feed each other, with others before and after them
// that make each sound into many. Unlike the room it is never the same twice inside a long sound, because three of the lines move.

const LINES = 8;
/** The longest way through the room. */
const ROOM = 0.1;
const EARLY = 1.5 * 0.35;
const LOW_CUT = 80;
const HIGH_CUT = 9000;
/** How much faster the low and the high tones die away. */
const LOW_DAMP = 1.5;
const HIGH_DAMP = 2.5;
/** How far the moving lines move, in seconds, and how fast. */
const MOVE = 0.002;
const DETUNE = 2;
/** Makes it as loud as the room of the same length, within 1.5 dB from half a second to 15; measured. */
const levelOf = (seconds: number): number => 0.55 * Math.pow(seconds / 2, 0.3);

type Eight = Float64Array;

/** Numbers that look like chance and are the same every time. */
function chance(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
}

/** Eight lines of different lengths, each with a place of its own in the range, in a mixed order. */
function lengthsOf(seed: number, range: number, isFromZero: boolean): readonly number[] {
  const next = chance(seed);
  const lengths: number[] = [];
  for (let i = 0; i < LINES; i++) {
    lengths.push(Math.floor((range * (next() + i)) / LINES));
    const other = Math.floor(next() * (i + 1));
    [lengths[i], lengths[other]] = [lengths[other], lengths[i]];
  }
  const shortest = isFromZero ? Math.min(...lengths) : 0;
  return lengths.map((length) => length - shortest);
}

/** The eight lines lie between each other in one array, so that writing them is one place in memory. */
class Delays {
  private readonly lines: Float32Array;
  private readonly late: Int32Array;
  private readonly mask: number;
  private at = 0;

  constructor(lengths: readonly number[], more = 0) {
    const size = 2 ** Math.ceil(Math.log2(Math.max(...lengths) + more + 8));
    this.mask = size - 1;
    this.lines = new Float32Array(size * LINES);
    this.late = Int32Array.from(lengths);
  }

  write(sound: Eight): void {
    this.at = (this.at + 1) & this.mask;
    const { lines } = this;
    const from = this.at * LINES;
    for (let i = 0; i < LINES; i++) lines[from + i] = audible(sound[i]);
  }

  read(into: Eight): void {
    const { lines, late, at, mask } = this;
    for (let i = 0; i < LINES; i++) into[i] = lines[((at - late[i]) & mask) * LINES + i];
  }

  /** Between two samples, along the curve through four of them. */
  readBetween(line: number, more: number): number {
    const { lines, mask } = this;
    const whole = Math.floor(more);
    const t = more - whole;
    const at = this.at - this.late[line] - whole;
    const a = lines[((at + 1) & mask) * LINES + line];
    const b = lines[(at & mask) * LINES + line];
    const c = lines[((at - 1) & mask) * LINES + line];
    const d = lines[((at - 2) & mask) * LINES + line];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }
}

/** Each of the eight becomes a sum of all, with a sign of its own. */
function spread(sound: Eight): void {
  for (let size = 1; size < LINES; size *= 2) {
    for (let i = 0; i < LINES; i++) {
      if ((i & size) !== 0) continue;
      const a = sound[i];
      const b = sound[i + size];
      sound[i] = a + b;
      sound[i + size] = a - b;
    }
  }
}

export class Hall implements IStereoEffect<HallSettings> {
  private readonly before: readonly [Delays, Delays];
  private readonly after: readonly [Delays, Delays];
  private readonly early: Delays;
  private readonly loop: Delays;
  private readonly cuts = Array.from({ length: 2 }, () => [new Biquad(), new Biquad()] as const);
  private readonly damps = Array.from({ length: LINES }, () => [new Biquad(), new Biquad()] as const);
  /** How the two sides are spread over the eight lines: pairs of a cosine and a sine. */
  private readonly sides = Float64Array.from({ length: LINES }, (_, i) => (i % 2 === 0 ? Math.cos : Math.sin)((Math.PI * (i >> 1)) / LINES));
  private readonly sound = new Float64Array(LINES);
  private readonly fed = new Float64Array(LINES);
  private readonly back = new Float64Array(LINES);
  private readonly first = new Float64Array(LINES);
  private readonly move: number;
  private readonly step: number;
  private readonly places = new Float64Array(3);
  private readonly moves = new Float64Array(3);
  private turn = 0;
  private decay = 0;
  private input = 0;

  constructor(
    private readonly sampleRate: number,
    settings: HallSettings,
  ) {
    const room = ROOM * sampleRate;
    this.before = [new Delays(lengthsOf(1_842_913, room / 8, false)), new Delays(lengthsOf(2_271_709, room, true))];
    this.after = [new Delays(lengthsOf(1_501_039, room / 2, true)), new Delays(lengthsOf(2_363_227, room / 4, true))];
    this.early = new Delays(lengthsOf(199_153, room / 4, true));
    this.move = MOVE * sampleRate;
    const ways = [1, -1, 3, -3, 5, -5, 7, -7].map((n) => Math.floor(room * 2 ** (n / 16)));
    this.loop = new Delays(ways, Math.ceil(this.move));
    this.step = (DETUNE * Math.sqrt(ROOM) * 0.0004) / this.move;
    for (const [low, high] of this.cuts) {
      low.highPass(LOW_CUT / sampleRate, 0.5);
      high.lowPass(HIGH_CUT / sampleRate, 0.5);
    }
    this.set(settings);
  }

  set({ seconds }: HallSettings): void {
    this.decay = Math.pow(10, (-3 * ROOM) / Math.max(0.1, seconds));
    // As many echoes as there are in the first tenth of a second make it louder; this takes that back.
    this.input = levelOf(Math.max(0.1, seconds)) * 2 * Math.sqrt(2 / LINES) * (1 / 64) * Math.sqrt((1 - this.decay) / (1 - Math.pow(this.decay, 0.1 / ROOM)));
    for (const [low, high] of this.damps) {
      low.lowShelf((LOW_CUT + 100) / this.sampleRate, Math.max(0.001, Math.pow(this.decay, LOW_DAMP)), 0.5);
      high.highShelf((HIGH_CUT * 0.5) / this.sampleRate, Math.max(0.001, Math.pow(this.decay, HIGH_DAMP)), Math.SQRT1_2);
    }
  }

  process(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array): void {
    const { sides, sound, fed, back, first, damps, cuts } = this;
    const [before, then] = this.before;
    const [after, last] = this.after;
    for (let i = 0; i < outLeft.length; i++) {
      const l = inLeft[i] * this.input;
      const r = inRight[i] * this.input;
      for (let c = 0; c < LINES; c += 2) {
        sound[c] = l * sides[c] + r * sides[c + 1];
        sound[c + 1] = r * sides[c] - l * sides[c + 1];
      }
      before.write(sound);
      before.read(sound);
      spread(sound);
      then.write(sound);
      then.read(sound);
      spread(sound);

      this.loop.read(back);
      // It moves slowly enough to be looked up now and then.
      if ((i & 15) === 0) this.look();
      for (let c = 0; c < 3; c++) back[c] = this.loop.readBetween(c, (this.places[c] += this.moves[c]));
      let all = 0;
      for (let c = 0; c < LINES; c++) all += back[c];
      for (let c = 0; c < LINES; c++) {
        back[c] = damps[c][1].next(damps[c][0].next(back[c] - all * (2 / LINES)));
        fed[(c + 3) & 7] = sound[c] + back[c] * this.decay;
      }
      this.loop.write(fed);

      this.early.write(sound);
      this.early.read(first);
      spread(first);
      for (let c = 0; c < LINES; c++) sound[c] = back[c] + first[c] * EARLY;
      after.write(sound);
      after.read(sound);
      spread(sound);
      last.write(sound);
      last.read(sound);

      let left = 0;
      let right = 0;
      for (let c = 0; c < LINES; c += 2) {
        left += sound[c] * sides[c] - sound[c + 1] * sides[c + 1];
        right += sound[c + 1] * sides[c] + sound[c] * sides[c + 1];
      }
      outLeft[i] = cuts[0][1].next(cuts[0][0].next(left));
      outRight[i] = cuts[1][1].next(cuts[1][0].next(right));
    }
  }

  /** Where the moving lines are 16 samples from now, and their way there. */
  private look(): void {
    this.turn = (this.turn + this.step * 16) % 1;
    for (let c = 0; c < 3; c++) this.moves[c] = ((0.5 + 0.5 * Math.cos(TWO_PI * (this.turn + c / 3))) * this.move - this.places[c]) / 16;
  }
}
