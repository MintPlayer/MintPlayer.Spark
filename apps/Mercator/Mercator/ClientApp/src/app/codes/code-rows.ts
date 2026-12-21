import type { CodeRow, CodeWord, CodeWriting } from '@mintplayer/mercator-survey';

// A code library's rows as Mercator's API has them (docs/mercator_surveying_PRD.md D13). The worker reads them too, so this file
// takes nothing from the readers of other programs' files: those need a page.

export interface CodeFeatureRow extends CodeRow {
  readonly name: string;
  readonly layer: string | null;
  /** `#rrggbb`, or null for the layer's. */
  readonly color: string | null;
  /** In millimetres. */
  readonly lineWeight: number | null;
  /** An item of a style drawing as `group$name`, or a built-in linetype. */
  readonly lineStyle: string | null;
  readonly symbol: string | null;
  readonly symbolSize: number | null;
}

/** A library as the list of them has it. A starter is nobody's: it is read with, and copied before it is changed. */
export interface CodeLibrary {
  readonly id: string;
  readonly name: string;
  readonly starter: boolean;
  readonly writing: CodeWriting;
  readonly features: readonly CodeFeatureRow[];
  readonly words: readonly CodeWord[];
  /** The file it was read from, if any: a survey names its code file (docs/mercator_field_data_PRD.md D4). */
  readonly sourceName?: string | null;
  /** What was read of that file (`codeFileFingerprint`): the same file given again is this library (D3). */
  readonly sourceFingerprint?: string | null;
}
