import { inject, Injectable } from '@angular/core';
import { fromMidi } from '@mintplayer/music-model';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { pitchInWords } from './words';

/** The drums that have a name; the others are called by their number. */
export const NAMED_DRUMS: ReadonlySet<number> = new Set([35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 59]);

/** What a key is called: a pitch, or the drum that a drum kit has there. */
@Injectable({ providedIn: 'root' })
export class NoteNames {
  private readonly language = inject(SparkLanguageService);

  drum(midi: number): string {
    return NAMED_DRUMS.has(midi) ? this.language.t(`app.drum.${midi}`) : `${this.language.t('app.drum.other')} ${midi}`;
  }

  of(midi: number, isDrums: boolean, fifths = 0): string {
    return isDrums ? this.drum(midi) : pitchInWords(fromMidi(midi, fifths), (key) => this.language.t(key));
  }

  /** As short as it can be, for the keys at the side of the roll. */
  short(midi: number): string {
    return `${this.language.t('app.pitch.0')}${Math.floor(midi / 12) - 1}`;
  }
}
