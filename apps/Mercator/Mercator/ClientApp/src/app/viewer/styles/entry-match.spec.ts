import { describe, expect, it } from 'vitest';
import { entryMatches } from './entry-match';

describe('the symbol picker\'s search (styles PRD D27)', () => {
  it('matches every word anywhere in the group$name key, whatever the case', () => {
    const entry = { key: 'Survey$Street Lamp' };
    expect(entryMatches(entry, 'lamp')).toBe(true);
    expect(entryMatches(entry, 'SURVEY lamp')).toBe(true);
    expect(entryMatches(entry, 'lamp tree')).toBe(false);
  });

  it('matches everything for an empty search', () => {
    expect(entryMatches({ key: 'A$b' }, '  ')).toBe(true);
  });
});
