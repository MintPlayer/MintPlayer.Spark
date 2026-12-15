import { describe, expect, it } from 'vitest';
import { tableOptionsFromXData, TABLE_OPTIONS_KEY } from '@mintplayer/mercator-snap';
import { applyAnnotate, carrying, TABLE_ID } from './apply-annotate';
import { remapTemplateFollowers } from './copied-sheet';
import { sheetContext, sheetRequest, sheetWithViews } from './sheet-test-kit';

// A sheet made from a template (annotation PRD D24): the north arrow that came with it follows the new sheet's view, not the template's.
// Invented sheets; the template's view handles are made up, as they are another drawing's.

describe('a north arrow that came with a template', () => {
  it('follows the new sheet\'s view, in what it keeps and in its id', async () => {
    const kit = sheetWithViews(1, 6, true);
    for (const owner of [kit.owner, kit.ownerB]) kit.host.view.layoutOwners.push(owner);
    const context = await sheetContext(kit.host, kit.ownerB);
    // Pasted from the template, the arrow names the template's view.
    await applyAnnotate(kit.host, sheetRequest('North', kit.ownerB), { kind: 'table', op: { op: 'north', options: { at: [20, 5, 0], sizeMm: 20, scale: 1 }, followView: 'F00D' } }, context);
    const arrows = async () =>
      (await carrying(kit.host, TABLE_ID)).map(({ values }) => {
        const kept = tableOptionsFromXData(String(values.get(TABLE_OPTIONS_KEY)));
        return { id: String(values.get(TABLE_ID)), follows: kept !== null && 'followView' in kept ? kept.followView : 'none' };
      });
    expect(await arrows()).toEqual([{ id: 'north:F00D', follows: 'F00D' }]);

    // The template had two views, F00D and BEEF: the first becomes the sheet's first view.
    await remapTemplateFollowers(kit.host as never, sheetRequest('NewSheetFromTemplate', kit.ownerB), kit.ownerB, ['F00D', 'BEEF']);
    expect(await arrows()).toEqual([{ id: `north:${kit.handlesB[0]}`, follows: kit.handlesB[0] }]);
  });

  it('is left alone when the template\'s views are not known or their number differs', async () => {
    const kit = sheetWithViews(1, 6, true);
    for (const owner of [kit.owner, kit.ownerB]) kit.host.view.layoutOwners.push(owner);
    const context = await sheetContext(kit.host, kit.ownerB);
    await applyAnnotate(kit.host, sheetRequest('North', kit.ownerB), { kind: 'table', op: { op: 'north', options: { at: [20, 5, 0], sizeMm: 20, scale: 1 }, followView: 'F00D' } }, context);
    await remapTemplateFollowers(kit.host as never, sheetRequest('NewSheetFromTemplate', kit.ownerB), kit.ownerB, [undefined, undefined]);
    await remapTemplateFollowers(kit.host as never, sheetRequest('NewSheetFromTemplate', kit.ownerB), kit.ownerB, ['F00D']);
    const [arrow] = await carrying(kit.host, TABLE_ID);
    expect(String(arrow.values.get(TABLE_ID))).toBe('north:F00D');
  });
});
