import { codeMark, type SurveyCodes } from '@mintplayer/mercator-cad';
import { codedSurvey, codeFit, CodeReader, fitScore, type CodedPoint, type CodeFit, type CodeKind, type CodeProblemKind, type CodeTable, type CodeWriting } from '@mintplayer/mercator-survey';
import type { CodeFeatureRow, CodeLibrary } from '../../codes/code-rows';
import type { FeatureCodes } from './survey-codes.protocol';

// What the codes of a survey say and what they leave open, as the page shows it (docs/mercator_surveying_PRD.md D13, D15, D18):
// in the import dialog before the points are in the drawing, and in the points window afterwards.

/** A point whose code is read: one of the drawing, or of a file that is to be imported. */
export interface SurveyPoint extends CodedPoint {
  readonly id: string;
  readonly number: string;
  /** The code its line was drawn with (`codeMark`). */
  readonly drawn?: string;
  /** The code a problem of it was found right with. */
  readonly checked?: string;
}

/** A point's new code. */
export interface CodeCorrection {
  readonly point: SurveyPoint;
  readonly code: string;
}

/** What would take a problem away: at the point itself, or at the one before it. */
export interface ProblemFix {
  readonly code: string;
  /** By the id of the point that has the problem, so one of them can be solved by itself. */
  readonly corrections: ReadonlyMap<string, CodeCorrection>;
}

/** The same problem, with the same code: 40 points with one mistake are corrected once. */
export interface ProblemGroup {
  readonly id: string;
  readonly kind: CodeProblemKind;
  /** The code as the first of them has it; of an unknown one, without the text behind it. */
  readonly code: string;
  readonly points: readonly SurveyPoint[];
  readonly fixes: readonly ProblemFix[];
  /** Other libraries of theirs that have the code. */
  readonly elsewhere: readonly { readonly library: CodeLibrary; readonly row: CodeFeatureRow }[];
  /** What a row for an unknown code would be; null for another problem. */
  readonly proposed: { readonly code: string; readonly kind: CodeKind } | null;
}

export interface SurveyReading {
  /** How many points have a code, and of how many the library knows it. */
  readonly coded: number;
  readonly known: number;
  readonly lines: number;
  readonly problems: number;
  readonly groups: readonly ProblemGroup[];
  /** The points whose code is not the one their line was drawn with. */
  readonly changed: number;
}

/** The most libraries that are named as having a code. */
const MOST_ELSEWHERE = 3;

const fieldsOf = (code: string): string[] => code.trim().split(/\s+/u);
const lower = (text: string): string => text.toLowerCase();

/** Whether the surveyor said that this point's code is right as it is. */
const isRight = ({ code, checked }: SurveyPoint): boolean => checked !== undefined && checked === codeMark(code);

/** What these codes say. `points` are in the order of measurement, and `others` are the libraries an unknown code may be in. */
export function readSurvey(points: readonly SurveyPoint[], codes: CodeTable<CodeFeatureRow>, others: readonly CodeLibrary[]): SurveyReading {
  const reader = new CodeReader(codes);
  const survey = codedSurvey(points, reader);
  const open = survey.problems.filter(({ point }) => !isRight(point));

  const groups = new Map<string, { kind: CodeProblemKind; code: string; points: SurveyPoint[]; fixes: Map<string, CodeCorrection>[] }>();
  for (const { kind, point, fixes } of open) {
    const code = kind === 'unknown' ? fieldsOf(point.code)[0] : point.code.trim();
    const id = `${kind} ${lower(code)}`;
    let group = groups.get(id);
    if (group === undefined) groups.set(id, (group = { kind, code, points: [], fixes: [] }));
    group.points.push(point);
    fixes.forEach((fix, i) => (group.fixes[i] ??= new Map()).set(point.id, fix));
  }

  const unknown = new Set([...groups.values()].filter(({ kind }) => kind === 'unknown').map(({ code }) => lower(code)));
  const readers = others.map((library) => ({ library, reader: new CodeReader({ ...codes, rows: library.features }) }));
  const found = [...groups].map(([id, { kind, code, points, fixes }]): ProblemGroup => ({
    id,
    kind,
    code,
    points,
    fixes: fixes.map((corrections) => ({ code: [...corrections.values()][0].code, corrections })),
    elsewhere:
      kind !== 'unknown'
        ? []
        : readers
            .flatMap(({ library, reader }) => {
              const { row } = reader.read(code);
              return row === null ? [] : [{ library, row }];
            })
            .slice(0, MOST_ELSEWHERE),
    proposed: kind === 'unknown' ? proposedRow(code, points, codes, unknown) : null,
  }));

  let [coded, known, changed] = [0, 0, 0];
  for (const point of points) {
    const { row } = reader.read(point.code);
    if (point.code.trim() !== '') coded++;
    if (row !== null) known++;
    if ((row === null ? undefined : codeMark(point.code)) !== point.drawn) changed++;
  }
  // What an unknown code stands for decides the rest: its lines, and where they start and end. The most frequent is worth the most.
  const unknownFirst = [...found.filter(({ kind }) => kind === 'unknown').sort((a, b) => b.points.length - a.points.length), ...found.filter(({ kind }) => kind !== 'unknown')];
  return { coded, known, lines: survey.lines.length, problems: open.length, groups: unknownFirst, changed };
}

/** How many lines these codes draw. */
export const linesOf = (points: readonly SurveyPoint[], codes: CodeTable<CodeFeatureRow>): number => codedSurvey(points, new CodeReader(codes)).lines.length;

/** `hgs` with `hg` and `hge` beside it is the start of a line whose code is `hg`. */
function proposedRow(code: string, points: readonly SurveyPoint[], { words, writing }: CodeTable, unknown: ReadonlySet<string>): { code: string; kind: CodeKind } {
  if (writing === 'Spaced') return { code, kind: points.some((point) => words.some(({ word }) => lower(fieldsOf(point.code)[1] ?? '') === lower(word))) ? 'Line' : 'Point' };
  const bare = words
    .map(({ word }) => (word !== '' && lower(code).endsWith(lower(word)) ? code.slice(0, -word.length) : ''))
    .filter((rest) => rest !== '' && unknown.has(lower(rest)))
    .sort((a, b) => a.length - b.length)[0];
  if (bare !== undefined) return { code: bare, kind: 'Line' };
  return { code, kind: words.some(({ word }) => word !== '' && unknown.has(lower(code + word))) ? 'Line' : 'Point' };
}

/** The codes of these points with another one in the place of the group's. What stands behind an unknown code stays there. */
export const retyped = ({ kind }: ProblemGroup, points: readonly SurveyPoint[], code: string): CodeCorrection[] =>
  points.map((point) => ({ point, code: kind === 'unknown' ? [code.trim(), ...fieldsOf(point.code).slice(1)].join(' ') : code.trim() }));

/** `rows`, and those of `more` whose code they lack. */
export function withRows(rows: readonly CodeFeatureRow[], more: readonly CodeFeatureRow[]): CodeFeatureRow[] {
  const held = new Set(rows.map((row) => lower(row.code)));
  return [...rows, ...more.filter((row) => !held.has(lower(row.code)))];
}

/** A library's codes for these surveys. */
export const codesOfLibrary = ({ id, name, words, features }: CodeLibrary, writing: CodeWriting, extra: readonly CodeFeatureRow[], runs: SurveyCodes['runs']): FeatureCodes => ({
  library: id,
  name,
  writing,
  words,
  rows: withRows(features, extra),
  runs,
});

export interface LibraryFit {
  readonly library: CodeLibrary;
  readonly fit: CodeFit;
}

/**
 * The library that reads the most of these codes, and the way they are written; of two that read as much, the first. Null when
 * none knows half of them: a list whose codes are remarks is no survey with codes.
 */
export function bestLibrary(codes: readonly string[], libraries: readonly CodeLibrary[]): LibraryFit | null {
  let best: LibraryFit | null = null;
  for (const library of libraries) {
    const fit = codeFit(codes, tableOf(library));
    if (fit.coded > 0 && fit.known * 2 >= fit.coded && (best === null || fitScore(fit) > fitScore(best.fit))) best = { library, fit };
  }
  return best;
}

/** What a survey says of its codes. */
export interface SurveyCodeSource {
  readonly codes: readonly string[];
  /** The code file its job names; null for a list, or a job that names none. */
  readonly codeFile: string | null;
}

/** The libraries that know any of the codes, the one that reads the most of them first. Of two that read as much, the first stays first. */
const byFit = (codes: readonly string[], libraries: readonly CodeLibrary[]): LibraryFit[] =>
  libraries
    .map((library): LibraryFit => ({ library, fit: codeFit(codes, tableOf(library)) }))
    .filter(({ fit }) => fit.known > 0)
    .sort((a, b) => fitScore(b.fit) - fitScore(a.fit));

/** What a code file and its library are both called: without a folder, an extension or capitals. */
const bareName = (name: string): string => (name.split(/[\\/]/u).at(-1) ?? '').replace(/\.[^.]*$/u, '').trim().toLowerCase();

/** Whether a library is the code file of this name: it came from it, or is called like it. */
const isNamed = ({ name, sourceName }: CodeLibrary, codeFile: string): boolean => bareName(sourceName ?? '') === bareName(codeFile) || name.trim().toLowerCase() === bareName(codeFile);

/**
 * The library a survey is read with (docs/mercator_field_data_PRD.md D4): the code file that was given with it, else the one its job
 * names, else the one that fits its codes. A library that knows none of the codes is none of these. Null when there is none.
 */
export function libraryForSurvey({ codes, codeFile }: SurveyCodeSource, given: readonly CodeLibrary[], libraries: readonly CodeLibrary[]): LibraryFit | null {
  const named = (among: readonly CodeLibrary[]): LibraryFit | undefined => (codeFile === null ? undefined : byFit(codes, among.filter((library) => isNamed(library, codeFile)))[0]);
  return named(given) ?? byFit(codes, given)[0] ?? named(libraries) ?? bestLibrary(codes, libraries);
}

export const tableOf = ({ writing, features, words }: CodeLibrary): CodeTable<CodeFeatureRow> => ({ writing, rows: features, words });
