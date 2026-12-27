import type { Automated, LinePoint } from '@mintplayer/music-model';
import { AUTOMATED, lineAt } from '@mintplayer/music-model';
import type { Curves, EngineTrack } from './protocol';
import { BANK, curveOutput } from './protocol';
import type { EngineSettings } from './protocol';

// The lines of the tracks' volume, pan and sends (PRD D67), as signals that turn the knobs of the mixer. They are made in the worklet, from the same position
// as the notes, so that repeats, loops, tempo marks and a file need nothing of their own.

/** A jump, such as a seek, is spread over about this long, in seconds, so that it does not click. */
const SMOOTH = 0.003;

interface Line {
  /** The output and the channel it is written to. */
  readonly kind: number;
  points: readonly LinePoint[];
  /** What was written last; NaN before that, as a file must not begin with a slide. */
  value: number;
}

interface TrackLines {
  output: number;
  readonly lines: Line[];
}

/** The volume and the sends follow the curve of their sliders. */
const shaped = (kind: number, value: number): number => (AUTOMATED[kind] === 'pan' ? value : value * value);

export class CurveSource {
  private readonly tracks = new Map<string, TrackLines>();
  private readonly step: number;
  private readonly first: number;
  private readonly banks: number;

  constructor(sampleRate: number, settings: EngineSettings) {
    this.step = 1 - Math.exp(-1 / (SMOOTH * sampleRate));
    this.first = curveOutput(settings, 0, 0);
    this.banks = curveOutput(settings, 1, 0) - this.first;
  }

  setTracks(tracks: readonly EngineTrack[]): void {
    for (const id of [...this.tracks.keys()]) if (!tracks.some((t) => t.id === id)) this.tracks.delete(id);
    for (const { id, output } of tracks) {
      const own = this.tracks.get(id);
      if (own === undefined) this.tracks.set(id, { output, lines: [] });
      else own.output = output;
    }
  }

  setCurves(track: string, curves: Curves): void {
    const own = this.tracks.get(track);
    if (own === undefined) return;
    const before = own.lines.splice(0);
    AUTOMATED.forEach((what: Automated, kind) => {
      const points = curves[what];
      if (points === undefined || points.length === 0) return;
      own.lines.push({ kind, points, value: before.find((l) => l.kind === kind)?.value ?? NaN });
    });
  }

  /** Writes the lines from one place of the song to another, both in quarter notes. */
  render(outputs: readonly (readonly Float32Array[])[], offset: number, count: number, from: number, to: number): void {
    for (const { output, lines } of this.tracks.values()) {
      for (const line of lines) {
        const channel = outputs[this.first + line.kind * this.banks + Math.floor(output / BANK)]?.[output % BANK];
        if (channel === undefined) continue;
        const start = shaped(line.kind, lineAt(line.points, from));
        const rise = (shaped(line.kind, lineAt(line.points, to)) - start) / count;
        let value = Number.isNaN(line.value) ? start : line.value;
        for (let i = 0; i < count; i++) {
          value += (start + rise * i - value) * this.step;
          channel[offset + i] = value;
        }
        line.value = value;
      }
    }
  }
}
