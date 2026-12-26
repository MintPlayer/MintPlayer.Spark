import { signal, type Signal } from '@angular/core';
import type { TranslatedString } from '@mintplayer/ng-spark/models';

// The instruments' names, from the bank's own translations. They are loaded when a page first shows one.

export type InstrumentName = (id: string, language: string) => string;

/** The bank's key of an instrument's name is `instruments.gm0`; `gm:0` is its id. */
export function instrumentNameFrom(names: Readonly<Record<string, TranslatedString>>): InstrumentName {
  return (id, language) => {
    const found = names[id.replace(':', '')];
    return found?.[language] ?? found?.['en'] ?? id;
  };
}

/** Until the names are there, an instrument is shown by its id. */
export function instrumentNames(): Signal<InstrumentName> {
  const name = signal<InstrumentName>((id) => id);
  void import('@mintplayer/music-bank/translations.json').then(
    (file) => name.set(instrumentNameFrom((file.default ?? file).instruments)),
    (error: unknown) => console.error('The names of the instruments could not be loaded:', error),
  );
  return name.asReadonly();
}
