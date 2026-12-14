import { draftEntity, keptSurvey, nextNumber, PointIndex, surveyOfCell, surveyPointInsert, surveyToKeep, type AppIdNames, type CellSurvey, type Draft, type Entity } from '@mintplayer/mercator-cad';
import type { SurveySetup } from './survey-setup';

/** What the index reads a drawing from: its cells with their versions, and a cell's text. */
export interface PointSource {
  cells(): Iterable<readonly [cell: string, version: number]>;
  text(cell: string): Promise<string>;
  /** The survey of a cell as `keep` was given it, at this version; null when it is not there. */
  kept(cell: string, version: number): Promise<string | null>;
  keep(cell: string, version: number, survey: string): void;
  /** The names of the drawing's application ids by their handles: a point's quality is stored under one. */
  appIds(): AppIdNames;
}

/** How far the read of the drawing's points is, in cells. */
export interface PointReading {
  readonly done: number;
  readonly total: number;
}

/** Cells read at once. */
const CELLS_AT_ONCE = 8;

/**
 * The open drawing's survey points (docs/mercator_surveying_PRD.md D3). The first that needs them reads every cell once; after
 * that only the cells another tab changed are read, as the session's own edits go into the index (`PointIndex.note`). What a
 * cell holds is kept, so a later visit reads the points alone.
 */
export class DrawingPoints {
  readonly index: PointIndex;
  /** Null while no read runs. */
  reading: PointReading | null = null;
  /** Called each time a read gets further. */
  progress: () => void = () => undefined;
  private running: Promise<void> | null = null;

  constructor(private readonly source: PointSource) {
    this.index = new PointIndex(() => source.appIds());
  }

  /** Reads what the index lacks. Those who ask while it reads wait for the same read. */
  read(): Promise<void> {
    this.running ??= this.readMissing().finally(() => {
      this.running = null;
      this.reading = null;
    });
    return this.running;
  }

  private async readMissing(): Promise<void> {
    const versions = new Map(this.source.cells());
    const missing = this.index.missing(versions);
    for (let i = 0; i < missing.length; i += CELLS_AT_ONCE) {
      this.reading = { done: i, total: missing.length };
      this.progress();
      await Promise.all(missing.slice(i, i + CELLS_AT_ONCE).map(async (cell) => this.index.load(cell, versions.get(cell)!, await this.surveyIn(cell, versions.get(cell)!))));
    }
  }

  private async surveyIn(cell: string, version: number): Promise<CellSurvey> {
    const kept = await this.source.kept(cell, version);
    if (kept !== null) return keptSurvey(kept, cell);
    const survey = surveyOfCell(await this.source.text(cell), cell, this.source.appIds());
    this.source.keep(cell, version, surveyToKeep(survey));
    return survey;
  }
}

/**
 * The drafts as entities, each survey point among them with its number: its own, or the next one of the drawing (D5), which
 * counts on from the point before it. `taken` says that a number given by hand belongs to another point already. `make` draws
 * what is no survey point.
 */
export function surveyEntities(drafts: readonly Draft[], setup: SurveySetup, index: PointIndex, make: (draft: Draft) => Entity = draftEntity): { entities: Entity[]; taken: boolean } {
  let last: string | null = null;
  let taken = false;
  const given = new Set<string>();
  const isTaken = (number: string): boolean => index.has(number) || given.has(number);
  const entities = drafts.map((draft) => {
    if (draft.kind !== 'point' || draft.survey === undefined) return make(draft);
    const own = draft.survey.number;
    const number = own ?? (last === null ? index.next() : nextNumber(last, isTaken));
    if (own !== null && isTaken(own)) taken = true;
    given.add(number);
    last = number;
    return surveyPointInsert({ ...draft.survey, number }, draft.at, setup.block, setup.style);
  });
  return { entities, taken };
}
