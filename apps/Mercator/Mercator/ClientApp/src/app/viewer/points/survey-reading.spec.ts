import { describe, expect, it } from 'vitest';
import { codeLibrary, codeRow } from './survey-codes.testing';
import { bestLibrary, libraryForSurvey, readSurvey, retyped, tableOf, withRows, type SurveyPoint } from './survey-reading';

const points = (codes: string, more: Partial<SurveyPoint> = {}): SurveyPoint[] => codes.split(',').map((code, i) => ({ id: String(i + 1), number: String(i + 1), x: i * 10, y: 0, code: code.trim(), ...more }));
const OFFICE = codeLibrary('Office', 'gb ml .bo');
const read = (codes: string | SurveyPoint[], library = OFFICE, others = [OFFICE]) => readSurvey(typeof codes === 'string' ? points(codes) : codes, tableOf(library), others.filter((other) => other !== library));

describe('readSurvey (surveying PRD D15, D18)', () => {
  it('counts the codes it knows and the lines they draw', () => {
    expect(read('gbs, gb, gbe, bo, mls, ml, , x1')).toMatchObject({ coded: 7, known: 6, lines: 2 });
  });

  it('puts the same mistake of many points together, the most frequent unknown one first, then the lines', () => {
    const { groups, problems } = read('gbs, gb, gx, hgs, hg, hg, HGE');
    expect(groups.map(({ kind, code, points: own }) => [kind, code, own.length])).toEqual([
      ['unknown', 'hg', 2],
      ['unknown', 'gx', 1],
      ['unknown', 'hgs', 1],
      ['unknown', 'HGE', 1],
      ['neverEnded', 'gb', 1],
    ]);
    expect(problems).toBe(6);
  });

  it('takes the text behind an unknown code for what it is, and leaves it there when the code is corrected', () => {
    const [group] = read('gq 12, gq 13').groups;
    expect(group).toMatchObject({ code: 'gq', points: [{ id: '1' }, { id: '2' }] });
    expect(retyped(group, group.points, ' gb ').map(({ code }) => code)).toEqual(['gb 12', 'gb 13']);
  });

  it('has a suggestion for each of them by itself', () => {
    const [group] = read('gbs, gbe, mls, ml, mk, mk').groups;
    expect(group).toMatchObject({ kind: 'unknown', code: 'mk' });
    expect(group.fixes[0].code).toBe('ml');
    expect([...group.fixes[0].corrections].map(([id, { point, code }]) => [id, point.id, code])).toEqual([['5', '5', 'ml'], ['6', '6', 'ml']]);
  });

  it('ends a forgotten line at its last point, not at the one that starts the next', () => {
    const [group] = read('gbs, gb, gbs, gbe').groups;
    expect(group).toMatchObject({ kind: 'startLater', points: [{ id: '3' }] });
    expect(group.fixes[0].corrections.get('3')).toMatchObject({ point: { id: '2' }, code: 'gbe' });
  });

  it('leaves out what was said to be right, until the code changes again', () => {
    expect(read(points('xx', { checked: 'xx' })).problems).toBe(0);
    expect(read(points('xy', { checked: 'xx' })).problems).toBe(1);
  });

  it('names the other libraries that have the code', () => {
    const other = codeLibrary('Other', 'hg');
    const [group] = read('hgs, hge', OFFICE, [OFFICE, other]).groups;
    expect(group.elsewhere).toEqual([{ library: other, row: codeRow('hg') }]);
  });

  it('proposes the code without its word, as a line', () => {
    const proposed = (codes: string, library = OFFICE) => read(codes, library).groups.filter(({ kind }) => kind === 'unknown').map((group) => [group.code, group.proposed!.code, group.proposed!.kind]);
    expect(proposed('hgs, hg, hge')).toEqual([['hgs', 'hg', 'Line'], ['hg', 'hg', 'Line'], ['hge', 'hg', 'Line']]);
    // `paals` could be a word of itself: there is no `paal` beside it.
    expect(proposed('paals')).toEqual([['paals', 'paals', 'Point']]);
    expect(proposed('hg s, hg, hx', codeLibrary('Spaced', 'gb', { writing: 'Spaced' }))).toEqual([['hg', 'hg', 'Line'], ['hx', 'hx', 'Point']]);
  });

  it('counts the codes that changed since their lines were drawn', () => {
    const drawn = (code: string, was?: string): SurveyPoint => ({ ...points(code)[0], drawn: was });
    expect(read([drawn('gb', 'gb'), drawn('bo', 'gb'), drawn('gb'), drawn('xx'), drawn('xx', 'gb')]).changed).toBe(3);
  });
});

describe('bestLibrary (surveying PRD D13)', () => {
  const spaced = codeLibrary('Spaced', 'gb ml', { writing: 'Spaced' });

  it('takes the one that knows the most of the codes, and says how they are written', () => {
    expect(bestLibrary(['hgs', 'hge', 'gb'], [OFFICE, codeLibrary('Other', 'gb hg')])).toMatchObject({ library: { name: 'Other' }, fit: { writing: 'Glued', known: 3 } });
    expect(bestLibrary(['gbs', 'gbe'], [spaced])).toMatchObject({ library: { name: 'Spaced' }, fit: { writing: 'Glued' } });
  });

  it('takes the first of two that know as much', () => {
    expect(bestLibrary(['gb'], [spaced, OFFICE])?.library).toBe(spaced);
  });

  it('takes none for a list whose codes are remarks', () => {
    expect(bestLibrary(['corner of the house', 'the old well', 'gb'], [OFFICE])).toBeNull();
    expect(bestLibrary([], [OFFICE])).toBeNull();
  });
});

describe('libraryForSurvey (field data PRD D4)', () => {
  const codes = ['gbs', 'gbe', 'hg'];
  const other = codeLibrary('Other', 'gb hg');
  const named = codeLibrary('Ours', 'gb', { sourceName: 'Field 2.fxl' });
  const all = [OFFICE, other, named];
  const chosen = (codeFile: string | null, given: readonly (typeof OFFICE)[] = [], libraries = all) => libraryForSurvey({ codes, codeFile }, given, libraries)?.library.name;

  it('takes the code file that was given, also when another library fits better', () => {
    expect(chosen(null, [OFFICE])).toBe('Office');
    expect(chosen('Field 2.fxl', [OFFICE])).toBe('Office');
    // Of several that were given, the one the job names, and else the one that knows the most.
    expect(chosen('Field 2.fxl', [other, named])).toBe('Ours');
    expect(chosen(null, [named, other])).toBe('Other');
  });

  it('takes the one the job names without one, by the name of its file or its own', () => {
    expect([chosen('C:\\Codes\\FIELD 2.FXL'), chosen('office.fxl')]).toEqual(['Ours', 'Office']);
    const second = codeLibrary('Office (2)', 'gb hg', { sourceName: 'Office.fxl' });
    expect(chosen('Office.fxl', [], [OFFICE, second])).toBe('Office (2)');
  });

  it('goes on when the one that was given or named knows none of the codes', () => {
    const strange = codeLibrary('Strange', 'zz', { sourceName: 'Field 3.fxl' });
    expect(chosen('Field 3.fxl', [strange], [strange, ...all])).toBe('Other');
    expect(chosen('Field 3.fxl', [strange], [strange])).toBeUndefined();
  });
});

describe('withRows', () => {
  it('keeps a row that is there, whatever the case of its code', () => {
    expect(withRows([codeRow('gb', 'Line', { layer: 'A' })], [codeRow('GB', 'Point'), codeRow('hg')])).toMatchObject([{ code: 'gb', layer: 'A' }, { code: 'hg' }]);
  });
});
