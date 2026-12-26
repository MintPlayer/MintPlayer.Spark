import type { EngineTempo } from './protocol';

/** Quarter notes to seconds and back. Each mark's time is worked out from the start, never by adding up blocks, so nothing drifts. */
export class TempoMap {
  private readonly quarters: number[] = [0];
  private readonly starts: number[] = [0];
  private readonly perQuarter: number[];

  constructor(tempos: readonly EngineTempo[] = []) {
    this.perQuarter = [60 / (tempos[0]?.at === 0 ? tempos[0].bpm : 120)];
    for (const tempo of tempos) {
      const last = this.quarters.length - 1;
      if (tempo.at <= this.quarters[last]) {
        this.perQuarter[last] = 60 / tempo.bpm;
        continue;
      }
      this.starts.push(this.starts[last] + (tempo.at - this.quarters[last]) * this.perQuarter[last]);
      this.quarters.push(tempo.at);
      this.perQuarter.push(60 / tempo.bpm);
    }
  }

  seconds(quarter: number): number {
    const i = lastAtMost(this.quarters, quarter);
    return this.starts[i] + (quarter - this.quarters[i]) * this.perQuarter[i];
  }

  quarter(seconds: number): number {
    const i = lastAtMost(this.starts, seconds);
    return this.quarters[i] + (seconds - this.starts[i]) / this.perQuarter[i];
  }

  secondsPerQuarter(quarter: number): number {
    return this.perQuarter[lastAtMost(this.quarters, quarter)];
  }
}

/** The index of the last value that is not past `x`, or 0. */
function lastAtMost(values: readonly number[], x: number): number {
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (values[middle] <= x) low = middle;
    else high = middle - 1;
  }
  return low;
}
