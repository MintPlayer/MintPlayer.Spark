import { inject, Injectable } from '@angular/core';
import type { BankInstrument } from '@mintplayer/music-bank';
import { findInstrument, INSTRUMENTS } from '@mintplayer/music-bank';
import { sampleOf } from '@mintplayer/music-model';
import texts from '@mintplayer/music-bank/translations.json';
import type { TranslatedString } from '@mintplayer/ng-spark/models';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';

// The names of the bank's instruments. They come with the bank, not with the app's own texts: whoever builds the bank writes both.

const NAMES = texts.instruments as Readonly<Record<string, TranslatedString>>;

@Injectable({ providedIn: 'root' })
export class InstrumentNames {
  private readonly language = inject(SparkLanguageService);

  of(instrument: BankInstrument): string {
    return this.language.resolve(NAMES[instrument.nameKey.slice('instruments.'.length)]) || instrument.id;
  }

  /** The name for a stored id, also of an instrument that a newer bank has. */
  ofId(id: string): string {
    const instrument = findInstrument(id);
    if (sampleOf(id) !== null) return this.language.t('app.audio.instrument');
    return instrument === undefined ? id : this.of(instrument);
  }

  /** All of them under the headings of their groups, for a list to choose from. */
  choices(): { readonly label: string; readonly options: { readonly value: string; readonly label: string }[] }[] {
    const groups = new Map<string, { value: string; label: string }[]>();
    for (const instrument of INSTRUMENTS) {
      const options = groups.get(instrument.group) ?? [];
      options.push({ value: instrument.id, label: this.of(instrument) });
      groups.set(instrument.group, options);
    }
    return [...groups].map(([group, options]) => ({ label: this.language.t(`app.groups.${group}`), options }));
  }
}
