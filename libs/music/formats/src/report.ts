// What an import could not keep, as codes with counts: the app words them in the user's language (PRD D5).

/** Something in the file that is not in the song. */
export type LeftCode =
  | 'lyrics'
  | 'dynamics'
  | 'articulations'
  | 'ornaments'
  | 'graceNotes'
  | 'cueNotes'
  | 'chordSymbols'
  | 'texts'
  | 'jumps'
  | 'pedal'
  | 'controllers'
  | 'pitchBends'
  | 'programChanges'
  | 'systemExclusive'
  | 'thirdVoiceNotes'
  | 'endings'
  | 'clefChanges'
  | 'slurs'
  | 'parserWarnings'
  | 'otherTunes'
  | 'mute'
  | 'solo'
  | 'playedTiming'
  | 'credits'
  | 'letRing'
  | 'harmonics'
  | 'tapping'
  | 'swing';

/** Something that is in the song, but otherwise than in the file. */
export type ChangedCode =
  | 'quantised'
  | 'shortened'
  | 'voicesMerged'
  | 'irregularBars'
  | 'keyMoved'
  | 'meterMoved'
  | 'clefSubstituted'
  | 'staffKeyIgnored'
  | 'modeSimplified'
  | 'partSplit'
  | 'unisonCut'
  | 'channelsShared'
  | 'deadNotes';

/** What the file says about itself; the app records it with the origin and the licence (PRD D27). */
export interface Metadata {
  readonly title?: string;
  readonly composer?: string;
  readonly lyricist?: string;
  readonly arranger?: string;
  readonly rights?: string;
  readonly source?: string;
}

export type Counts<Code extends string> = Readonly<Partial<Record<Code, number>>>;

export interface Report {
  readonly left: Counts<LeftCode>;
  readonly changed: Counts<ChangedCode>;
  readonly metadata: Metadata;
}

/** Collects the counts while a file is read or written. */
export class Tally {
  private readonly lost: Partial<Record<LeftCode, number>> = {};
  private readonly altered: Partial<Record<ChangedCode, number>> = {};
  private readonly about: Partial<Record<keyof Metadata, string>> = {};

  left(code: LeftCode, count = 1): void {
    if (count > 0) this.lost[code] = (this.lost[code] ?? 0) + count;
  }

  changed(code: ChangedCode, count = 1): void {
    if (count > 0) this.altered[code] = (this.altered[code] ?? 0) + count;
  }

  /** The first value that is not empty wins. */
  meta(name: keyof Metadata, value: string | undefined): void {
    const text = value?.trim().slice(0, 1000);
    if (text) this.about[name] ??= text;
  }

  report(): Report {
    return { left: { ...this.lost }, changed: { ...this.altered }, metadata: { ...this.about } };
  }
}
