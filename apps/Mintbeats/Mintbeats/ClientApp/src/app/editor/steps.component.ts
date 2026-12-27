import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import type { Fraction, Strike } from '@mintplayer/music-model';
import {
  add, apply, barLength, barStart, beatLength, clipToWrite, fraction, isolate, meterAt, multiply, placedAt, repeatClip, stepsOf, strikeRollNotes, subtract,
  timesIn, toggleStep, toNumber,
} from '@mintplayer/music-model';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { NoteNames } from './note-names';
import { PlayerService } from './player.service';
import { UndoButtonsComponent } from './undo-buttons.component';
import { fill } from './words';

/** The drums that are always there, from high to low as on the staff. The others come with their first note. */
const COMMON = [49, 51, 46, 42, 50, 47, 41, 39, 38, 36];
/** The others, to choose from. */
const MORE = [57, 59, 53, 55, 52, 44, 56, 54, 48, 45, 43, 37, 40, 35];
const SOFT = 90;
const LOUD = 120;

interface Cell {
  readonly step: number;
  readonly label: string;
  readonly strike: Strike | null;
  readonly isBeat: boolean;
}

/** A bar of a drum track as a grid: each row a drum, each column a step (docs/mintbeats_PRD.md D51). */
@Component({
  selector: 'app-steps',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsSelectComponent, SparkIconComponent, TranslateKeyPipe, UndoButtonsComponent],
  templateUrl: './steps.component.html',
  styleUrl: './steps.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StepsComponent {
  protected readonly colors = Color;
  protected readonly store = inject(SongStore);
  protected readonly editor = inject(EditorService);
  private readonly player = inject(PlayerService);
  private readonly names = inject(NoteNames);
  private readonly language = inject(SparkLanguageService);

  protected readonly size = signal('1/16');
  protected readonly sizes = ['1/8', '1/16', '1/32'].map((value) => ({ value, label: value }));
  protected readonly accent = signal(false);
  protected readonly times = signal('3');
  protected readonly timesChoices = ['1', '3', '7', '15'].map((value) => ({ value, label: `${value}×` }));
  /** Drums without a note yet that the user asked for. */
  private readonly extra = signal<readonly number[]>([]);

  private readonly track = computed(() => {
    const active = this.store.active();
    return active === null ? null : (this.store.song().tracks[active] ?? null);
  });
  protected readonly isDrums = computed(() => this.track()?.clefs.includes('percussion') ?? false);
  protected readonly bar = this.editor.bar;
  protected readonly bars = computed(() => this.store.song().bars);
  private readonly from = computed(() => barStart(this.store.song(), this.bar()));
  private readonly step = computed<Fraction>(() => {
    const [n, d] = this.size().split('/').map(Number);
    return [n, d];
  });
  protected readonly count = computed(() => timesIn(barLength(meterAt(this.store.song(), this.bar())), this.step()));
  private readonly grid = computed(() => {
    const track = this.track();
    return track === null ? null : stepsOf(this.store.song(), track, this.from(), this.step(), this.count());
  });
  protected readonly between = computed(() => {
    const count = this.grid()?.between ?? 0;
    return count === 0 ? null : fill(this.language.t('app.steps.between'), { count });
  });

  private readonly keys = computed(() => {
    const used = [...(this.grid()?.rows.keys() ?? []), ...this.extra()].filter((k) => !COMMON.includes(k));
    return [...new Set(used)].sort((a, b) => b - a).concat(COMMON);
  });
  protected readonly rows = computed(() => {
    const beat = Math.max(1, timesIn(beatLength(meterAt(this.store.song(), this.bar())), this.step()));
    const word = this.language.t('app.steps.step');
    return this.keys().map((key) => {
      const struck = this.grid()?.rows.get(key);
      const name = this.names.drum(key);
      return {
        key,
        name,
        cells: Array.from({ length: this.count() }, (_, step): Cell => ({ step, label: `${name}, ${word} ${step + 1}`, strike: struck?.get(step) ?? null, isBeat: step % beat === 0 })),
      };
    });
  });
  protected readonly others = computed(() => [
    { value: '', label: this.language.t('app.steps.more') },
    ...MORE.filter((k) => !this.keys().includes(k)).map((k) => ({ value: String(k), label: this.names.drum(k) })),
  ]);

  /** The column that sounds. A linked clip also shows it while another place of it is played. */
  protected readonly now = computed(() => {
    const playhead = this.player.playhead();
    const track = this.track();
    if (playhead === null || track === null) return -1;
    const song = this.store.song();
    let at = playhead - toNumber(this.from());
    const here = placedAt(song, track, this.from());
    const there = placedAt(song, track, fraction(Math.floor(playhead * 1024), 1024));
    if (here !== null && there !== null && here.clip.id === there.clip.id) at = playhead - toNumber(there.start) - toNumber(subtract(this.from(), here.start));
    const step = Math.floor(at / toNumber(this.step()) + 1e-6);
    return at >= 0 && step < this.count() ? step : -1;
  });

  protected toggle(key: number, { step, strike }: Cell): void {
    const track = this.store.active();
    if (track === null || !this.store.mayEdit()) return;
    const velocity = this.accent() ? LOUD : SOFT;
    // With the accent on, a step that is struck softly becomes louder instead of going.
    if (strike !== null && this.accent() && strike.velocity < LOUD) {
      void this.store.run('velocity', (song) => strikeRollNotes(song, track, [strike], LOUD));
    } else {
      const time = add(this.from(), multiply(this.step(), fraction(step)));
      const size = this.step();
      void this.store.run('write', (song, newId) => {
        const place = clipToWrite(song, track, time, newId);
        if (place === null) return [];
        return [...place.ops, ...toggleStep(apply(song, place.ops), track, place.clip, subtract(time, place.start), size, key, velocity, newId)];
      });
    }
    if (strike === null) this.player.preview(track, key, velocity);
  }

  protected hear(key: number): void {
    this.player.preview(this.store.active() ?? '', key, this.accent() ? LOUD : SOFT);
  }

  protected goBar(by: 1 | -1): void {
    this.editor.goTo(barStart(this.store.song(), Math.min(this.bars() - 1, Math.max(0, this.bar() + by))));
  }

  /** Makes a pattern of this bar, and plays it in the bars after it too. */
  protected repeat(): void {
    const track = this.store.active();
    if (track === null) return;
    const [from, times, to] = [this.from(), Number(this.times()), barStart(this.store.song(), this.bar() + 1)];
    void this.store.run('repeatClip', (song, newId) => {
      const own = isolate(song, track, from, to, newId);
      const alone = apply(song, own);
      const placed = placedAt(alone, alone.tracks[track], from);
      return placed === null ? [] : [...own, ...repeatClip(alone, { track, placement: placed.placement.id }, times, newId)];
    });
  }

  protected addDrum(value: string): void {
    if (value !== '') this.extra.update((keys) => [...keys, Number(value)]);
  }

  protected loudness(strike: Strike | null): number {
    return strike === null ? 1 : 0.35 + (0.65 * strike.velocity) / 127;
  }
}
