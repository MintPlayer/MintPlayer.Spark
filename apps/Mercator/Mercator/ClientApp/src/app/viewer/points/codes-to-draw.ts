import { BUILT_IN_LINETYPES } from '@mintplayer/mercator-render';
import { CodeReader } from '@mintplayer/mercator-survey';
import type { StyleLibraryService } from '../styles/style-library.service';
import { NO_USES } from '../styles/style-uses';
import type { CodesToDraw, FeatureCodes } from './survey-codes.protocol';

/** These codes, and what of the user's style drawings the rows name that `written` uses. */
export async function codesToDraw(styles: Pick<StyleLibraryService, 'refresh' | 'entry' | 'usesOf'>, codes: FeatureCodes, written: Iterable<string>): Promise<CodesToDraw> {
  const reader = new CodeReader(codes);
  const keys = new Set<string>();
  for (const code of written) {
    const { row } = reader.read(code);
    if (row?.symbol != null) keys.add(row.symbol);
    if (row?.lineStyle != null) keys.add(row.lineStyle);
  }
  if (keys.size === 0) return { codes, uses: NO_USES };
  await styles.refresh();
  const items = [...keys].filter((key) => styles.entry(key) !== undefined);
  return { codes, uses: styles.usesOf(items, BUILT_IN_LINETYPES.map(({ name }) => name).filter((name) => keys.has(name))) };
}
