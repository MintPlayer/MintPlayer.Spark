import type { CodeWord, CodeWriting } from '@mintplayer/mercator-survey';
import type { CodeFile } from '@mintplayer/mercator-formats';
import type { StyleItemSeed } from '@mintplayer/mercator-snap';
import type { CodeFeatureRow } from './code-rows';

// How a file of another program becomes a code library (docs/mercator_surveying_PRD.md D14). Nothing here touches the network
// or the CAD libraries.

/** The body of `POST /api/mercator/code-libraries`. */
export interface CodeLibraryRequest {
  readonly name: string;
  readonly writing: CodeWriting;
  readonly notes: string | null;
  readonly features: readonly CodeFeatureRow[];
  readonly words: readonly CodeWord[];
  readonly sourceName: string;
  readonly sourceFingerprint: string;
}

/** The file a library comes from (docs/mercator_field_data_PRD.md D3, D4). */
export interface CodeSource {
  readonly name: string;
  readonly fingerprint: string;
}

/** The longest notes and names the server keeps (`CodeLibraryService.MaxNotesLength`, `MaxNameLength`), and the most names one note lists. */
const MAX_NOTES = 10_000;
const MAX_NAME = 200;
const MAX_NAMES = 40;

/** A file's symbols and line styles as items of a style drawing, in metres: the file draws both that way. */
export function itemSeeds(file: CodeFile): StyleItemSeed[] {
  return file.items.map((item) => ({
    name: item.name,
    kind: item.kind,
    size: 'world',
    display: 'printed',
    rotatable: item.kind === 'symbol',
    north: false,
    shapes: [
      { draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' },
      ...(item.kind === 'lineStyle' ? [{ draft: { kind: 'point', at: [item.length, 0] }, role: 'hotspot' } as const] : []),
      ...item.strokes.map(({ draft, color }) => ({ draft, role: null, ...(color === null ? {} : { color }) })),
    ],
  }));
}

/**
 * The library of a file. `keyOf` gives an item's key: where the file's own items went, or how a name of another library is
 * written here. An item without a key is left out.
 */
export function libraryOf(file: CodeFile, name: string, source: CodeSource, notes: string, keyOf: (kind: 'symbol' | 'lineStyle', name: string) => string | null): CodeLibraryRequest {
  return {
    name,
    writing: file.writing,
    notes: notes === '' ? null : notes.slice(0, MAX_NOTES),
    words: file.words,
    sourceName: source.name.slice(0, MAX_NAME),
    sourceFingerprint: source.fingerprint,
    features: file.features.map((feature) => ({
      ...feature,
      lineStyle: feature.lineStyle === null ? null : keyOf('lineStyle', feature.lineStyle),
      symbol: feature.symbol === null ? null : keyOf('symbol', feature.symbol),
    })),
  };
}

/** The groups of other libraries a file takes its symbols and line styles from. */
export function groupsOf(file: CodeFile): string[] {
  const keys = file.features.flatMap((feature) => [feature.symbol, feature.lineStyle]);
  return [...new Set(keys.filter((key): key is string => key !== null && key.includes('$')).map((key) => key.slice(0, key.indexOf('$'))))];
}

/** What the import could not take over, in the user's language: a line per kind, with the codes or words it is about. */
export function notesOf(file: CodeFile, translate: (key: string) => string): string {
  const line = (key: string, names: readonly string[]): string => {
    const named = names.filter((name) => name !== '');
    return [translate(key), named.slice(0, MAX_NAMES).join(', '), named.length > MAX_NAMES ? '…' : ''].filter((part) => part !== '').join(' ');
  };
  const groups = groupsOf(file);
  return [...(groups.length === 0 ? [] : [line('app.codesNoteGroups', groups)]), ...file.notes.map((note) => line(`app.codesNote.${note.kind}`, note.of))].join('\n');
}
