import type { Song } from '@mintplayer/music-model';
import type { BreakOptions } from './breaking';
import { breakLines, layoutSystems } from './breaking';
import type { Engraver, Measurement, SystemGeometry, SystemLayout } from './geometry';
import type { Lines } from './hit';
import { buildScore, type Score } from './score';

// The layout of a song, and what is kept between two edits: bar measurements and line breaks.

export class ScoreLayout implements Lines {
  score: Score = { staves: [], bars: [], slurs: [] };
  systems: readonly SystemLayout[] = [];
  /** Equal for two layouts of a line that look the same. */
  signatures: readonly string[] = [];
  /** How many bars the last update measured anew. */
  measured = 0;

  private measurements = new Map<string, Measurement>();
  private starts: readonly number[] = [];
  private width = 0;
  private barsPerLine: number | null = null;
  private geometries = new Map<string, SystemGeometry>();

  constructor(
    private readonly engraver: Engraver,
    /** Draws a line that is asked about but has not been drawn yet. */
    private readonly draw: (system: number) => SystemGeometry,
  ) {}

  update(song: Song, options: BreakOptions): void {
    this.score = buildScore(song);
    // With another width the old breaks say nothing.
    if (options.width !== this.width || (options.barsPerLine ?? null) !== this.barsPerLine) this.starts = [];
    this.width = options.width;
    this.barsPerLine = options.barsPerLine ?? null;

    const staves = JSON.stringify(this.score.staves);
    const measurements = new Map<string, Measurement>();
    this.measured = 0;
    const bars = this.score.bars.map((bar) => {
      const slurred = this.score.slurs.filter((s) => s.fromBar <= bar.index && s.toBar >= bar.index).map((s) => s.staff);
      const key = `${staves}|${slurred.join()}|${bar.content}`;
      let entry = measurements.get(key) ?? this.measurements.get(key);
      if (entry === undefined) {
        entry = this.engraver.measure(this.score, bar.index);
        this.measured++;
      }
      measurements.set(key, entry);
      return entry;
    });
    // Only what is still in the song is kept.
    this.measurements = measurements;
    this.starts = breakLines(bars, options, this.starts);
    this.systems = layoutSystems(bars, this.score.staves, this.starts, options);

    this.signatures = this.systems.map((system) => {
      const content = this.score.bars.slice(system.first, system.end).map((b) => b.content);
      const slurs = this.score.slurs.filter((s) => s.fromBar < system.end && s.toBar >= system.first);
      return JSON.stringify([
        staves,
        system.first,
        system.end,
        system.widths.map((w) => Math.round(w * 10)),
        system.staffTops,
        system.wordTops,
        system.height,
        content,
        // Where its ends are, and whether they are on this line.
        slurs.map((s) => [s.from, s.to, s.fromBar - system.first, s.fromAt, s.toBar - system.first, s.toAt, s.fromBar >= system.first, s.toBar < system.end]),
      ]);
    });
    const kept = new Set(this.signatures);
    for (const signature of this.geometries.keys()) if (!kept.has(signature)) this.geometries.delete(signature);
  }

  get height(): number {
    const last = this.systems.at(-1);
    return last === undefined ? 0 : last.y + last.height;
  }

  /** Keeps what drawing a line said about it. */
  record(system: number, geometry: SystemGeometry): void {
    this.geometries.set(this.signatures[system], geometry);
  }

  geometry(system: number): SystemGeometry {
    return this.geometries.get(this.signatures[system]) ?? this.draw(system);
  }

  /** Forgets what was drawn and measured: after the font or the colours changed. */
  forget(): void {
    this.measurements.clear();
    this.geometries.clear();
    this.starts = [];
  }
}
