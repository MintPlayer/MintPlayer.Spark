import { describe, expect, it } from 'vitest';
import translations from '../../../../App_Data/translations.json';
import { barMessages } from './tool-bar-messages';

type Texts = Record<string, Record<string, Record<string, string>>>;
const texts = translations as unknown as Texts;
/** `common.*` is Spark's own file. */
const inLanguage = (language: string) => (key: string): string => {
  const [area, name] = key.split('.');
  return area === 'common' ? name : texts[area][name][language];
};

describe('barMessages', () => {
  it('has every text in the three languages, with nothing left to fill in', () => {
    for (const language of ['en', 'fr', 'nl']) {
      const messages = barMessages(inLanguage(language));
      const move = { item: 'Line', position: 2, count: 5, list: 'Lines', otherList: false };
      const { sortable, moveTo, confirmRemoveGroup, addCommand, added, removed, groupAdded, groupRenamed, groupRemoved, flyoutName, flyoutAdded, flyoutRemoved, ...plain } = messages;
      const filled = [
        moveTo!('Lines', null),
        moveTo!('Lines', 'Draw'),
        confirmRemoveGroup!('Lines', 4),
        addCommand!('Lines'),
        added!('Line', 'Lines'),
        removed!('Line', 'Lines'),
        groupAdded!('Lines'),
        groupRenamed!('Lines'),
        groupRemoved!('Lines'),
        flyoutName!('Circle'),
        flyoutName!(''),
        flyoutAdded!('Circle'),
        flyoutRemoved!('Circle'),
        sortable!.pickedUp!(move),
        sortable!.moving!(move),
        sortable!.moved!(move),
        sortable!.cancelled!(move),
        sortable!.refused!(move),
      ];
      for (const text of [...filled, ...Object.values(plain)]) {
        expect(text, language).toBeTruthy();
        expect(text, language).not.toMatch(/\{\d\}|undefined/);
      }
      expect(confirmRemoveGroup!('Lines', 4)).toContain('4');
    }
  });

  it('names a window’s only group once: it is called what the window is', () => {
    const { moveTo } = barMessages(inLanguage('en'));
    expect(moveTo!('Annotate', 'Annotate')).toBe('Move to Annotate');
    expect(moveTo!('Lines', 'Draw')).toBe('Move to Lines (Draw)');
  });
});
