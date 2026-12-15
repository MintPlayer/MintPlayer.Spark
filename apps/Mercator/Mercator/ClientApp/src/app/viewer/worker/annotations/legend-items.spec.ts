import { itemIdOf, styleItems } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { MODEL_SPACE, PAPER_SPACE, surveyHostWithSheet, type SurveyHost } from '../../points/survey-host.testing';
import { libraryOf, line, symbol } from '../../styles/library.testing';
import { modelPrintScaleOf } from '../../styles/print-scale';
import type { LibraryUse } from '../../styles/style-uses';
import { symbolModify } from '../../styles/symbol-ops';
import { legendItemsOf } from './legend-items';

// What a legend lists (annotation PRD D8): what the model holds. A symbol on a sheet's own paper (a title block, a north arrow) belongs to the
// sheet. Found by hand 2026-12-15: a legend listed a template's north arrow and title block, each drawn at its own size. Invented symbols.

const pointLabels = { number: 'Number', height: 'Height', code: 'Code' };
const idOf = (use: LibraryUse, name: string): string => itemIdOf(use.drawing, styleItems(use.drawing).find((item) => item.name === name)!);

async function place(host: SurveyHost, use: LibraryUse, name: string, owner: string): Promise<void> {
  await symbolModify(host, {
    name: 'Insert',
    owner,
    entities: [],
    op: { op: 'insert', item: idOf(use, name), at: [10, 10], rotation: 0, scale: 1 },
    uses: { builtIn: [], library: [use] },
    scale: modelPrintScaleOf(host.view),
    pointLabels,
  });
}

describe('the items of a legend', () => {
  it('are what the model holds, a symbol with its drawn box; a symbol on a sheet\'s paper is left out', async () => {
    const host = surveyHostWithSheet();
    // A pole of 3 by 2, drawn right of and above its point; an arrow of 30 by 60 that only a sheet has.
    const use = libraryOf({}, { Pole: symbol([line(0, 0, 3, 0), line(3, 0, 3, 2)]), Arrow: symbol([line(0, 0, 30, 60)]) });
    await place(host, use, 'Pole', MODEL_SPACE);
    await place(host, use, 'Arrow', PAPER_SPACE);

    const items = await legendItemsOf(host);
    const symbols = items.filter((item) => item.kind === 'symbol');
    expect(symbols.map((item) => item.name)).toEqual([expect.stringContaining('Pole')]);
    const [x0, y0, x1, y1] = symbols[0].box!;
    expect([x0, y0, x1, y1].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([0, 0, 3, 2]);
  });
});
