import { describe, expect, it } from 'vitest';
import { libraryOptions, linetypeChoices, linetypesOf, namedOptions, neededLinetypes } from './linetype-choices';

const translate = (key: string): string => key;
const FENCE = [{ value: 'Starter$Fence', label: 'Starter › Fence' }];

describe('the linetype list (styles PRD D21)', () => {
  it('lists the drawing\'s own first, then the built-in ones it lacks, then the library\'s', () => {
    const choices = linetypeChoices(['ByLayer', 'Continuous', 'ISO12W100'], FENCE, translate);
    expect(choices.names[0]).toBe('ByLayer');
    expect(choices.names.indexOf('ISO12W100')).toBe(2);
    expect(choices.names.indexOf('ISO02W100')).toBeGreaterThan(2);
    expect(choices.names.at(-1)).toBe('Starter$Fence');
  });

  it('offers a built-in linetype once, and does not call the drawing\'s copy built in', () => {
    const choices = linetypeChoices(['ISO12W100'], [], translate);
    expect(choices.names.filter((n) => n === 'ISO12W100')).toHaveLength(1);
    expect(choices.builtIn.has('ISO12W100')).toBe(false);
    expect(choices.builtIn.has('ISO02W100')).toBe(true);
  });

  it('labels a built-in one by its description and a library one by group and name', () => {
    const choices = linetypeChoices([], FENCE, translate);
    expect(choices.labels.get('ISO12W100')).toContain('app.linetypeDashDotDot');
    expect(choices.labels.get('Starter$Fence')).toBe('Starter › Fence');
  });

  it('finds what a change needs the drawing to gain, from the panel\'s change and the dialog\'s', () => {
    const choices = linetypeChoices(['Continuous'], FENCE, translate);
    const panel = { kind: 'properties', changes: [{ key: 'linetype', value: 'ISO12W100' }] };
    const dialog = { kind: 'style', changes: { line: [{ key: 'linetype', value: 'Starter$Fence' }, { key: 'color', value: 'x' }] } };
    expect(linetypesOf(panel)).toEqual(['ISO12W100']);
    expect(neededLinetypes(panel, choices)).toEqual({ builtIn: ['ISO12W100'], library: [] });
    expect(neededLinetypes(dialog, choices)).toEqual({ builtIn: [], library: ['Starter$Fence'] });
    expect(neededLinetypes({ kind: 'erase' }, choices)).toEqual({ builtIn: [], library: [] });
  });
});

describe('the library\'s options beside the drawing\'s own (library update PRD D10)', () => {
  const entry = (id: string, key: string, folder: string | null = null) => ({ id, key, drawing: { folder } as never });

  it('names an item by its key, and by its id and folder when the drawing or another library has that name', () => {
    const entries = [entry('styles/1/3', 'Survey$Fence'), entry('styles/2/3', 'Survey$Fence', 'Roads'), entry('styles/2/4', 'Survey$Hedge'), entry('styles/3/4', 'Survey$Hedge')];
    expect(libraryOptions(entries, ['ByLayer', 'SURVEY$FENCE'])).toEqual([
      { value: 'styles/1/3', label: 'Survey › Fence' },
      { value: 'styles/2/3', label: 'Survey › Fence (Roads)' },
      { value: 'Survey$Hedge', label: 'Survey › Hedge' },
      { value: 'styles/3/4', label: 'Survey › Hedge' },
    ]);
  });

  it('a list that keeps names has each once', () => {
    expect(namedOptions([entry('styles/1/3', 'Survey$Fence'), entry('styles/2/3', 'Survey$Fence')])).toEqual([{ value: 'Survey$Fence', label: 'Survey › Fence' }]);
  });
});
