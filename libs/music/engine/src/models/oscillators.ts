import { bendAfter, bendBefore, BLOCK, blepAfter, blepBefore, Glide } from './dsp';
import { clamp, sine } from './maths';

// The oscillators of Plaits by Emilie Gillet (MIT; see NOTICE.md). Each fills one block.

const HIGHEST = 0.25;

/** Triangle to saw to square, with a pulse width; can be started again by a slower one ("sync"). */
export class ShapedOscillator {
  private leader = 0;
  private phase = 0;
  private next = 0;
  private lastWidth = 0.5;
  private isHigh = false;
  private readonly leads = new Glide();
  private readonly steps = new Glide();
  private readonly widths = new Glide();
  private readonly shapes = new Glide();
  private readonly amounts = new Glide();

  reset(leader = 0): void {
    this.leader = leader;
    this.phase = 0;
    this.next = 0;
    this.lastWidth = 0.5;
    this.isHigh = false;
    for (const glide of [this.leads, this.steps, this.widths, this.shapes, this.amounts]) glide.reset();
  }

  render(frequency: number, width: number, shape: number, out: Float32Array): void {
    this.fill(0, frequency, width, shape, 0, false, out, BLOCK);
  }

  /** Not the wave itself but a phase that it pushes: `leader` started again by itself, and `frequency` by the leader. */
  renderPhase(leader: number, frequency: number, width: number, amount: number, out: Float32Array, count: number): void {
    this.fill(leader, frequency, width, 0, amount, true, out, count);
  }

  private fill(leader: number, frequency: number, width: number, shape: number, amount: number, isPhase: boolean, out: Float32Array, count: number): void {
    const step = Math.min(frequency, HIGHEST);
    this.leads.to(Math.min(leader, HIGHEST), count);
    this.steps.to(step, count);
    this.widths.to(step >= 0.25 ? 0.5 : clamp(width, step * 2, 1 - 2 * step), count);
    this.shapes.to(shape, count);
    this.amounts.to(amount, count);
    let next = this.next;
    for (let i = 0; i < count; i++) {
      let now = next;
      next = 0;
      const lead = this.leads.next();
      const f = this.steps.next();
      const pw = this.widths.next();
      const wave = this.shapes.next();
      const square = Math.max(wave - 0.5, 0) * 2;
      const triangle = Math.max(1 - wave * 2, 0);
      const up = 1 / pw;
      const down = 1 / (1 - pw);
      const bend = (up + down) * f * triangle;
      let isReset = false;
      let isCrossing = false;
      let resetAt = 0;
      if (isPhase) {
        this.leader += lead;
        if (this.leader >= 1) {
          this.leader -= 1;
          resetAt = this.leader / lead;
          let at = this.phase + (1 - resetAt) * f;
          isReset = true;
          if (at >= 1) {
            at -= 1;
            isCrossing = true;
          }
          if (!this.isHigh && at >= pw) isCrossing = true;
          const value = naive(at, pw, up, down, triangle, square);
          now -= value * blepBefore(resetAt);
          next -= value * blepAfter(resetAt);
        }
      }
      this.phase += f;
      while (isCrossing || !isReset) {
        if (!this.isHigh) {
          if (this.phase < pw) break;
          const t = (this.phase - pw) / (this.lastWidth - pw + f);
          now += square * blepBefore(t) - bend * bendBefore(t);
          next += square * blepAfter(t) - bend * bendAfter(t);
          this.isHigh = true;
        }
        if (this.phase < 1) break;
        this.phase -= 1;
        const t = this.phase / f;
        now += bend * bendBefore(t) - (1 - triangle) * blepBefore(t);
        next += bend * bendAfter(t) - (1 - triangle) * blepAfter(t);
        this.isHigh = false;
      }
      if (isReset) {
        this.phase = resetAt * f;
        this.isHigh = false;
      }
      next += naive(this.phase, pw, up, down, triangle, square);
      this.lastWidth = pw;
      if (isPhase) {
        const w = 4 * (1 - this.leader) * this.leader;
        const phasor = this.leader + (this.leader ** 4 - this.leader) * Math.abs(pw - 0.5) * 2;
        out[i] = phasor + this.amounts.next() * now * w * (2 - w);
      } else out[i] = 2 * now - 1;
    }
    this.next = next;
  }
}

function naive(phase: number, pw: number, up: number, down: number, triangle: number, square: number): number {
  const saw = phase + ((phase < pw ? 0 : 1) - phase) * square;
  return saw + ((phase < pw ? phase * up : 1 - (phase - pw) * down) - saw) * triangle;
}

/** The simple waves: a slope that is up and down again, a saw and a square. */
export class PlainOscillator {
  private phase = 0.5;
  private next = 0;
  private isHigh = true;
  private readonly steps = new Glide();
  private readonly widths = new Glide();

  constructor(private readonly wave: 'slope' | 'saw' | 'square') {}

  reset(): void {
    this.phase = 0.5;
    this.next = 0;
    this.isHigh = true;
    this.steps.reset();
    this.widths.reset();
  }

  render(frequency: number, width: number, out: Float32Array): void {
    const step = clamp(frequency, 1e-6, HIGHEST);
    this.steps.to(step);
    this.widths.to(clamp(width, step * 2, 1 - 2 * step));
    let next = this.next;
    for (let i = 0; i < BLOCK; i++) {
      let now = next;
      next = 0;
      const f = this.steps.next();
      const pw = this.widths.next();
      this.phase += f;
      if (this.wave === 'slope') {
        const up = 1 / pw;
        const down = 1 / (1 - pw);
        const bend = (up + down) * f;
        if (this.isHigh !== this.phase < pw) {
          const t = (this.phase - pw) / f;
          now -= bendBefore(t) * bend;
          next -= bendAfter(t) * bend;
          this.isHigh = this.phase < pw;
        }
        if (this.phase >= 1) {
          this.phase -= 1;
          const t = this.phase / f;
          now += bendBefore(t) * bend;
          next += bendAfter(t) * bend;
          this.isHigh = true;
        }
        next += this.isHigh ? this.phase * up : 1 - (this.phase - pw) * down;
      } else {
        if (this.wave === 'square' && this.isHigh !== this.phase >= pw) {
          const t = (this.phase - pw) / f;
          now += blepBefore(t);
          next += blepAfter(t);
          this.isHigh = this.phase >= pw;
        }
        if (this.phase >= 1) {
          this.phase -= 1;
          const t = this.phase / f;
          now -= blepBefore(t);
          next -= blepAfter(t);
          this.isHigh = false;
        }
        next += this.wave === 'saw' ? this.phase : this.phase < pw ? 0 : 1;
      }
      out[i] = 2 * now - 1;
    }
    this.next = next;
  }
}

/** A sine that starts again with every period of the note, under a bump: it rings at its own pitch, as a voice does in its vowels. */
export class Grainlet {
  private carrier = 0;
  private formant = 0;
  private next = 0;
  private readonly carriers = new Glide();
  private readonly formants = new Glide();
  private readonly shapes = new Glide();
  private readonly bleeds = new Glide();

  reset(): void {
    this.carrier = 0;
    this.formant = 0;
    this.next = 0;
    for (const glide of [this.carriers, this.formants, this.shapes, this.bleeds]) glide.reset();
  }

  render(carrier: number, formant: number, shape: number, bleed: number, out: Float32Array): void {
    this.carriers.to(Math.min(carrier, HIGHEST * 0.5));
    this.formants.to(Math.min(formant, HIGHEST));
    this.shapes.to(shape);
    this.bleeds.to(bleed);
    let next = this.next;
    for (let i = 0; i < BLOCK; i++) {
      let now = next;
      next = 0;
      const f0 = this.carriers.next();
      const f1 = this.formants.next();
      this.carrier += f0;
      if (this.carrier >= 1) {
        this.carrier -= 1;
        const t = this.carrier / f0;
        const before = grainlet(1, this.formant + (1 - t) * f1, this.shapes.after(1 - t), this.bleeds.after(1 - t));
        const jump = grainlet(0, 0, this.shapes.after(1), this.bleeds.after(1)) - before;
        now += jump * blepBefore(t);
        next += jump * blepAfter(t);
        this.formant = t * f1;
      } else {
        this.formant += f1;
        if (this.formant >= 1) this.formant -= 1;
      }
      next += grainlet(this.carrier, this.formant, this.shapes.next(), this.bleeds.next());
      out[i] = now;
    }
    this.next = next;
  }
}

function grainlet(carrier: number, formant: number, shape: number, bleed: number): number {
  return (bump(carrier, shape) * (sine(formant) + bleed)) / (1 + bleed);
}

function bump(phase: number, shape: number): number {
  const place = shape * 3;
  const part = Math.floor(place);
  const f = place - part;
  const t = 1 - f;
  let at: number;
  if (part === 0) at = Math.min(1, phase * (1 + t * t * t * 15)) + 0.75;
  else if (part === 1) {
    const middle = 0.001 + 0.499 * t * t * t;
    at = (phase < middle ? phase * (0.5 / middle) : 0.5 + ((phase - middle) * 0.5) / (1 - middle)) + 0.75;
  } else at = Math.min(0.75, 0.25 + phase * (0.5 + f * f * f * 14.5));
  return (sine(at) + 1) * 0.25;
}

/** The harmonics of a note, each with its own strength. */
export class HarmonicOscillator {
  private phase = 0;
  private readonly steps = new Glide();
  private readonly strengths: Glide[];

  constructor(private readonly count: number) {
    this.strengths = Array.from({ length: count }, () => new Glide());
  }

  reset(): void {
    this.phase = 0;
    this.steps.reset();
    for (const strength of this.strengths) strength.reset();
  }

  render(frequency: number, strengths: Float64Array, out: Float32Array): void {
    const step = Math.min(frequency, 0.5);
    this.steps.to(step);
    for (let i = 0; i < this.count; i++) this.strengths[i].to(strengths[i] * (1 - Math.min(step * (i + 1), 0.5) * 2));
    for (let n = 0; n < BLOCK; n++) {
      this.phase += this.steps.next();
      if (this.phase >= 1) this.phase -= 1;
      // Each harmonic comes from the two before it (Chebyshev). Double precision, so one run is enough where Plaits takes two.
      const twice = 2 * sine(this.phase);
      let before = 1;
      let current = twice * 0.5;
      let sum = 0;
      for (let i = 0; i < this.count; i++) {
        sum += this.strengths[i].next() * current;
        const after = twice * current - before;
        before = current;
        current = after;
      }
      out[n] = sum;
    }
  }
}
