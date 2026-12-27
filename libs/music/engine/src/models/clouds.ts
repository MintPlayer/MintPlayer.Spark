import { blepAfter, blepBefore, BLOCK, Chance, Glide, StateFilter } from './dsp';
import { clamp, ratio, sine } from './maths';
import type { IModel, ModelInput } from './model';
import { frequencyOf } from './model';

// The models in which chance plays, after the engines of Plaits by Emilie Gillet (MIT; see NOTICE.md).

const VOICES = 8;

/** One saw of a swarm: it wanders to another pitch, or comes and goes there. */
class Bee {
  private from = 0;
  private interval = 1;
  private place = 1;
  private speed = 0;
  private level = 0.5;
  private lastLength = 0;
  private smoothing = 0;
  private phase = 0;
  private next = 0;
  private readonly steps = new Glide();
  private readonly gains = new Glide();

  constructor(private readonly rank: number) {}

  reset(): void {
    this.from = 0;
    this.interval = 1;
    this.place = 1;
    this.speed = 0;
    this.level = 0.5;
    this.lastLength = 0;
    this.smoothing = 0;
    this.phase = 0;
    this.next = 0;
    this.steps.reset();
    this.gains.reset();
  }

  render(f0: number, density: number, spread: number, length: number, chance: Chance, out: Float32Array): void {
    this.place += density * this.speed;
    if (this.place >= 1) {
      this.place -= Math.floor(this.place);
      this.from += this.interval;
      this.interval = chance.next() - this.from;
      this.speed = 0.5 + 1.5 * chance.next();
    }
    const isGrain = length >= 1;
    const target = isGrain ? 0.5 * (sine(0.5 * clamp((this.place - 0.5) * length, -1, 1) + 1.25) + 1) : 1;
    if (isGrain !== this.lastLength >= 1) this.smoothing = 0.5;
    this.smoothing *= 0.95;
    this.lastLength = length;
    this.level += (0.5 - this.smoothing) * (target - this.level);

    const where = isGrain ? this.from : 2 * (this.from + this.interval * this.place) - 1;
    this.steps.to(Math.min(f0 * ratio(48 * where * spread * this.rank) * (1 + this.rank * (this.rank + 0.01) * spread * 0.25), 0.25));
    this.gains.to(this.level / VOICES);
    let next = this.next;
    for (let i = 0; i < BLOCK; i++) {
      let now = next;
      next = 0;
      const step = this.steps.next();
      this.phase += step;
      if (this.phase >= 1) {
        this.phase -= 1;
        const t = this.phase / step;
        now -= blepBefore(t);
        next -= blepAfter(t);
      }
      next += this.phase;
      out[i] += (2 * now - 1) * this.gains.next();
    }
    this.next = next;
  }
}

/** Eight saws around the note. */
export class Swarm implements IModel {
  private readonly bees = Array.from({ length: VOICES }, (_, i) => new Bee((i - 3) / 3));
  private readonly chance = new Chance();

  constructor(private readonly rate: number) {}

  reset(seed: number): void {
    this.chance.seed(seed);
    for (const bee of this.bees) bee.reset();
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    const f0 = frequencyOf(note, this.rate);
    const density = frequencyOf(timbre * 120, this.rate) * 0.025 * BLOCK;
    let length = 0.25 * ratio((1 - morph) * 84);
    out.fill(0);
    for (const bee of this.bees) {
      bee.render(f0, density, harmonics ** 3, length, this.chance, out);
      length *= 0.97;
    }
  }
}

/** Noise that takes a new value so many times in a second, through a filter that is in tune with the note. */
export class Noise implements IModel {
  private phase = 0;
  private held = 0;
  private next = 0;
  private readonly chance = new Chance();
  private readonly filter = new StateFilter();
  private readonly glides = { clock: new Glide(), f0: new Glide(), q: new Glide(), kind: new Glide() };

  constructor(private readonly rate: number) {}

  reset(seed: number): void {
    this.phase = 0;
    this.held = 0;
    this.next = 0;
    this.chance.seed(seed);
    this.filter.reset();
    for (const glide of Object.values(this.glides)) glide.reset();
  }

  render({ note, harmonics, timbre, morph, isStruck }: ModelInput, out: Float32Array): void {
    const { clock, f0, q, kind } = this.glides;
    clock.to(clamp(frequencyOf(timbre * 152 - 24, this.rate), 0, 1));
    f0.to(frequencyOf(note, this.rate));
    q.to(0.5 * ratio(morph * 120));
    kind.to(harmonics);
    if (isStruck) this.phase = 1;
    for (let i = 0; i < BLOCK; i++) {
      let now = this.next;
      this.next = 0;
      const step = clock.next();
      const fresh = this.chance.next() * 2 - 1;
      this.phase += step;
      if (this.phase >= 1) {
        this.phase -= 1;
        // The clock can be faster than one sample.
        const t = Math.min(this.phase / step, 1);
        const jump = fresh - this.held;
        now += jump * blepBefore(t);
        this.next += jump * blepAfter(t);
        this.held = fresh;
      }
      this.next += this.held;
      const noise = now + clamp(4 * (step - 0.25), 0, 1) * (fresh - now);

      const at = f0.next();
      const ring = q.next();
      const mode = kind.next();
      this.filter.set(at, ring);
      this.filter.next(noise / Math.sqrt((0.5 + ring) * 40 * at));
      // From low-pass over band-pass to high-pass.
      out[i] = Math.min(1 - mode * 2, 0) * this.filter.high + (1 - 2 * Math.abs(mode - 0.5)) * this.filter.band + Math.max(1 - mode * 2, 0) * this.filter.low;
    }
  }
}

const PARTICLES = 6;

/** Clicks at random moments that each ring at a pitch around the note. */
export class Particles implements IModel {
  private readonly rings = Array.from({ length: PARTICLES }, () => ({ filter: new StateFilter(), gain: 0 }));
  private readonly after = new StateFilter();
  private readonly chance = new Chance();
  private readonly space: Diffuser;

  constructor(private readonly rate: number) {
    this.space = new Diffuser(rate);
  }

  reset(seed: number): void {
    this.chance.seed(seed);
    for (const ring of this.rings) {
      ring.gain = 0;
      ring.filter.reset();
      ring.filter.set(0.01, 100);
    }
    this.after.reset();
    this.space.reset();
  }

  render({ note, harmonics, timbre, morph, isStruck }: ModelInput, out: Float32Array): void {
    const f0 = frequencyOf(note, this.rate);
    const density = frequencyOf(60 + timbre * timbre * 72, this.rate) ** 2 / PARTICLES;
    const q = 0.5 + (morph >= 0.5 ? ratio((morph - 0.5) * 120) : 1) ** 2;
    const spread = 48 * harmonics * harmonics;
    out.fill(0);
    for (const ring of this.rings) {
      let isMoved = false;
      for (let i = 0; i < BLOCK; i++) {
        const u = isStruck && i === 0 ? density : this.chance.next();
        let click = 0;
        if (u <= density) {
          click = u / density;
          if (!isMoved) {
            const f = Math.min(ratio(spread * (2 * this.chance.next() - 1)) * f0, 0.25);
            ring.gain = 0.5 / Math.sqrt(q * f * Math.sqrt(density));
            ring.filter.set(f, q);
            isMoved = true;
          }
        }
        ring.filter.next(ring.gain * click);
        out[i] += ring.filter.band;
      }
    }
    this.after.set(Math.min(f0, 0.49), 0.5);
    for (let i = 0; i < BLOCK; i++) {
      this.after.next(out[i]);
      out[i] = this.after.low;
    }
    const diffusion = morph < 0.5 ? (1 - 2 * morph) ** 2 : 0;
    this.space.process(0.8 * diffusion * diffusion, 0.5 * diffusion + 0.25, out);
  }
}

/** A line of the space below: where it begins in the memory, and how long it is. */
interface Line {
  readonly at: number;
  readonly length: number;
}
const MEMORY = 8192;

/** A small space, which smears clicks out: all-passes, and a loop through two more. */
class Diffuser {
  private readonly memory = new Float32Array(MEMORY);
  private readonly lines: readonly Line[];
  private place = 0;
  private low = 0;
  private turn = 0;

  constructor(private readonly rate: number) {
    // In samples of 48 kHz.
    const scale = Math.min(1, rate / 48_000);
    let at = 0;
    this.lines = [126, 180, 269, 444, 1653, 2010, 3411].map((samples) => {
      const line = { at, length: Math.round(samples * scale) };
      at += line.length + 1;
      return line;
    });
  }

  reset(): void {
    this.memory.fill(0);
    this.place = 0;
    this.low = 0;
    this.turn = 0;
  }

  private read({ at }: Line, offset: number): number {
    const whole = Math.floor(offset);
    const a = this.memory[(this.place + at + whole) & (MEMORY - 1)];
    return a + (this.memory[(this.place + at + whole + 1) & (MEMORY - 1)] - a) * (offset - whole);
  }

  private pass(line: Line, offset: number, input: number, by: number): number {
    const old = this.read(line, offset);
    const kept = input + old * by;
    this.memory[(this.place + line.at) & (MEMORY - 1)] = kept;
    return old - kept * by;
  }

  process(amount: number, time: number, samples: Float32Array): void {
    const [a, b, c, d, e, f, loop] = this.lines;
    for (let i = 0; i < BLOCK; i++) {
      this.place = (this.place - 1) & (MEMORY - 1);
      this.turn = (this.turn + 0.3 / this.rate) % 1;
      const sway = 0.5 + 0.5 * sine(this.turn + 0.25);
      let x = this.pass(a, a.length - 1, samples[i], 0.625);
      x = this.pass(b, b.length - 1, x, 0.625);
      x = this.pass(c, c.length - 1, x, 0.625);
      x = this.pass(d, (400 / 444) * d.length + sway * 43 - 1, x, 0.625);
      x += this.read(loop, 0.9 * loop.length + sway * 340 - 1) * time;
      this.low += 0.75 * (x - this.low);
      x = this.pass(e, e.length - 1, this.low, -0.625);
      x = this.pass(f, f.length - 1, x, 0.625);
      this.memory[(this.place + loop.at) & (MEMORY - 1)] = x;
      samples[i] += amount * (x * 2 - samples[i]);
    }
  }
}
