import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import { findInstrument } from '@mintplayer/music-bank';
import type { TabView, Track, TrackTab } from '@mintplayer/music-model';
import { GUITAR, MAX_STRINGS, TUNINGS } from '@mintplayer/music-model';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsSelectComponent } from '@mintplayer/ng-bootstrap/select';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import { keyName, mayHaveTab, tabFor, tuningName, withString, withStrings } from './tablature';

const VIEWS: readonly TabView[] = ['staff', 'tab', 'both'];
const OWN = 'own';
const CAPOS = 12;

/** How a track is written: on a staff, on strings or both, and how the strings are tuned (docs/mintbeats_PRD.md D71). Each change is one edit. */
@Component({
  selector: 'app-tab-dialog',
  imports: [
    BsButtonTypeDirective, BsFormComponent, BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective, BsSelectComponent, SparkIconComponent, TranslateKeyPipe,
  ],
  templateUrl: './tab-dialog.component.html',
  styleUrl: './tab-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TabDialogComponent {
  /** The id of the track whose strings are shown; null: closed. */
  readonly track = model<string | null>(null);

  protected readonly colors = Color;
  protected readonly store = inject(SongStore);
  private readonly editor = inject(EditorService);
  private readonly language = inject(SparkLanguageService);

  /** Null as well when somebody else removed the track, or gave it another instrument. */
  protected readonly shown = computed((): { readonly track: Track; readonly tab: TrackTab } | null => {
    const track = this.store.song().tracks[this.track() ?? ''] as Track | undefined;
    if (track === undefined || !mayHaveTab(track)) return null;
    const instrument = findInstrument(track.instrument);
    const usual = instrument === undefined ? null : tabFor(instrument);
    return { track, tab: track.tab ?? { tuning: usual?.tuning ?? GUITAR, capo: 0, view: 'staff' } };
  });

  protected readonly views = computed(() => VIEWS.map((view) => ({ value: view as string, label: this.language.t(`app.tab.views.${view}`) })));
  protected readonly tuning = computed(() => tuningName(this.shown()?.tab.tuning ?? GUITAR) ?? OWN);
  protected readonly tunings = computed(() => [
    ...Object.keys(TUNINGS).map((name) => ({ value: name, label: this.language.t(`app.tab.tunings.${name}`) })),
    // Only there to say so: it comes from changing a string.
    ...(this.tuning() === OWN ? [{ value: OWN, label: this.language.t('app.tab.own') }] : []),
  ]);
  protected readonly capos = computed(() => {
    const capo = this.shown()?.tab.capo ?? 0;
    return Array.from({ length: Math.max(CAPOS, capo) + 1 }, (_, fret) => ({ value: `${fret}`, label: fret === 0 ? this.language.t('app.tab.none') : `${fret}` }));
  });
  /** From the highest string, as on the page. */
  protected readonly strings = computed(() => {
    const tuning = this.shown()?.tab.tuning ?? [];
    return tuning.map((_, i) => ({ string: i + 1, key: tuning[tuning.length - 1 - i], name: keyName(tuning[tuning.length - 1 - i]) }));
  });
  protected readonly mayAdd = computed(() => this.strings().length < MAX_STRINGS);

  private set(change: (tab: TrackTab) => TrackTab): void {
    const shown = this.shown();
    if (shown !== null) this.editor.editTrack(shown.track.id, ({ tab }) => (tab === null ? {} : { tab: change(tab) }));
  }

  protected chooseView(view: string | null): void {
    // The list says its value when it is filled too.
    if (view !== null && view !== this.shown()?.tab.view) this.set((tab) => ({ ...tab, view: view as TabView }));
  }

  protected chooseTuning(name: string | null): void {
    if (name !== null && name !== OWN && name !== this.tuning()) this.set((tab) => ({ ...tab, tuning: TUNINGS[name] }));
  }

  protected chooseCapo(fret: string | null): void {
    if (fret !== null && Number(fret) !== this.shown()?.tab.capo) this.set((tab) => ({ ...tab, capo: Number(fret) }));
  }

  protected tune(string: number, key: number): void {
    this.set((tab) => withString(tab, string, key));
  }

  protected count(by: 1 | -1): void {
    this.set((tab) => withStrings(tab, tab.tuning.length + by));
  }
}
