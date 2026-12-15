import type { PlotNotes } from '@mintplayer/mercator-plot/settings';

// What a plot says after it ran (annotation PRD D12, D21, D23): every note of the plot library, as a text key and what goes into its `{0}`
// and `{1}`. The page words them from the translations; nothing here knows a language. A note that is empty gives no line, and the
// lines come in the order that matters to a surveyor: what is missing from the plan first, then what looks different.

export interface NoteLine {
  /** The translation key (`app.plotNote...`). */
  readonly key: string;
  readonly params: readonly string[];
  /** A missing file or a shape left out changes the plan; the rest is information. */
  readonly severity: 'warning' | 'info';
}

/** The codes of `PlotNotes.unsupported` that have a text of their own; any other code is shown by its code. */
const UNSUPPORTED_KEYS: Readonly<Record<string, string>> = {
  'underlay': 'app.plotNoteUnsupportedUnderlay',
  'underlay-in-svg': 'app.plotNoteUnsupportedUnderlaySvg',
  'underlay-in-png': 'app.plotNoteUnsupportedUnderlayPng',
  'underlay-monochrome': 'app.plotNoteUnsupportedUnderlayMonochrome',
  'underlay-contrast': 'app.plotNoteUnsupportedUnderlayContrast',
  'image-format-in-svg': 'app.plotNoteUnsupportedImageFormat',
  'image-format-in-png': 'app.plotNoteUnsupportedImageFormat',
  'image-adjust-skipped': 'app.plotNoteUnsupportedImageAdjust',
  'gradient-as-mean-colour': 'app.plotNoteUnsupportedGradient',
  'named-plot-styles': 'app.plotNoteUnsupportedNamedStyles',
};

/** The notes of a plot as lines to show. Names that appear twice appear once. */
export function noteLines(notes: PlotNotes): NoteLine[] {
  const lines: NoteLine[] = [];
  const add = (key: string, params: readonly string[], severity: NoteLine['severity']): void => void lines.push({ key, params, severity });
  for (const name of unique(notes.missingImages)) add('app.plotNoteImageMissing', [name], 'warning');
  for (const name of unique(notes.missingUnderlays)) add('app.plotNoteUnderlayMissing', [name], 'warning');
  for (const name of unique(notes.missingReferences)) add('app.plotNoteReferenceMissing', [name], 'warning');
  const { notPlotted, invisible, viewportsOff, viewportFrames } = notes.skipped;
  if (notPlotted > 0) add('app.plotNoteNotPlotted', [String(notPlotted)], 'warning');
  if (invisible > 0) add('app.plotNoteInvisible', [String(invisible)], 'info');
  if (viewportsOff > 0) add('app.plotNoteViewsOff', [String(viewportsOff)], 'info');
  if (viewportFrames > 0) add('app.plotNoteViewFrames', [String(viewportFrames)], 'info');
  const byLayout = new Map<string, number>();
  for (const view of notes.viewsWithoutScale) byLayout.set(view.layout, (byLayout.get(view.layout) ?? 0) + 1);
  for (const [layout, count] of byLayout) add('app.plotNoteViewNoScale', [String(count), layout], 'warning');
  for (const font of notes.replacedFonts) add(font.sameWidths ? 'app.plotNoteFontReplaced' : 'app.plotNoteFontReplacedWidths', [font.asked, font.used], 'info');
  for (const name of unique(notes.fontsNotEmbedded)) add('app.plotNoteFontNotEmbedded', [name], 'info');
  for (const code of unique(notes.unsupported)) {
    const key = UNSUPPORTED_KEYS[code];
    add(key ?? 'app.plotNoteUnsupportedOther', key === undefined ? [code] : [], 'info');
  }
  return dedupe(lines);
}

const unique = (names: readonly string[]): string[] => [...new Set(names)];

function dedupe(lines: NoteLine[]): NoteLine[] {
  const seen = new Set<string>();
  return lines.filter((line) => {
    const id = `${line.key}|${line.params.join('|')}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Puts the parameters into a text that has `{0}`, `{1}`, ... in it. */
export function fill(text: string, params: readonly string[]): string {
  return params.reduce((result, value, index) => result.split(`{${index}}`).join(value), text);
}

/** Whether the notes hold anything the surveyor must read before the plan goes out. */
export const hasWarnings = (notes: PlotNotes): boolean => noteLines(notes).some((line) => line.severity === 'warning');
