import type { EngineStatus, EngineTimeline, Loop, TransportState } from './protocol';
import { TempoMap } from './tempo-map';

// Where the song is that is heard now. The worklet says where it was at which frame of the context; what leaves the speaker is that much later.

/** Reports that are kept: more than any output delay at one report per 20 ms. */
const KEPT = 64;

export interface SongPosition {
  /** Quarter notes of the played song, repeats written out. */
  readonly quarters: number;
  readonly state: TransportState;
}

export class PositionClock {
  private readonly reports: EngineStatus[] = [];
  private map = new TempoMap();
  private length = 0;
  loop: Loop | null = null;

  constructor(private readonly sampleRate: number) {}

  setTimeline(timeline: EngineTimeline): void {
    this.map = new TempoMap(timeline.tempos);
    this.length = timeline.length;
  }

  push(report: EngineStatus): void {
    this.reports.push({ frame: report.frame, quarter: report.quarter, state: report.state, voices: report.voices });
    if (this.reports.length > KEPT) this.reports.shift();
  }

  /** The frame of the context at which the song is, was or will be at this played time, if it plays on; null while it does not play. */
  frameAt(quarters: number): number | null {
    const last = this.reports.at(-1);
    if (last === undefined || last.state !== 'playing') return null;
    return last.frame + Math.round((this.map.seconds(quarters) - this.map.seconds(last.quarter)) * this.sampleRate);
  }

  /** `heard` is the context time of what is heard now; leave it out while the context does not run. */
  at(heard?: number): SongPosition {
    const last = this.reports.at(-1);
    if (last === undefined) return { quarters: 0, state: 'stopped' };
    if (heard === undefined) return { quarters: last.quarter, state: last.state };
    const report = this.reports.findLast((r) => r.frame / this.sampleRate <= heard) ?? this.reports[0];
    const past = heard - report.frame / this.sampleRate;
    if (report.state !== 'playing' || past <= 0) return { quarters: report.quarter, state: report.state };
    let quarters = this.map.quarter(this.map.seconds(report.quarter) + past);
    // Never past a jump back that has not been reported yet.
    const end = this.loop !== null && report.quarter < this.loop.end ? this.loop.end : this.length;
    quarters = Math.min(quarters, Math.max(end, report.quarter));
    return { quarters, state: report.state };
  }
}
