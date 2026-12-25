import type { ExistingPoints, ImportedPoint, PointConflicts } from '@mintplayer/mercator-cad';
import type { LengthScale, Ucs } from '@mintplayer/mercator-core';
import type { FilePoint } from '@mintplayer/mercator-formats';
import type { PropertyChange } from '@mintplayer/mercator-snap';
import type { ViewRequest, ViewResponse } from '../view.protocol';
import type { CodesToDraw } from './survey-codes.protocol';
import { placePoints, type PlacedPoints, type PointBox, type PointPlacement } from './points-file';
import type { PointLabelNames } from './point-label-names';

// The page's side of an import of survey points (docs/mercator_surveying_PRD.md D8 to D12): what the dialog needs of the viewer
// and its worker.

/** What an import did. */
export type PointsImported = Extract<ViewResponse, { type: 'pointsImported' }>;

/** What the import needs of the viewer. */
export interface ImportPointsPage {
  send(request: ViewRequest): void;
  /** The model's block record: survey points go there, whichever sketch is in view. Null until a drawing has opened. */
  owner(): string | null;
  /** The drawing's CRS, an EPSG code; empty without one. */
  crs(): string;
  ucs(): Ucs;
  scale(): LengthScale;
  /** Where the model's shapes are; null for an empty drawing. */
  drawn(): PointBox | null;
  currentStyle(): readonly PropertyChange[];
  pointLabels(): PointLabelNames;
  /** Loads NGI's grid when it isn't there; false when it can't be had. */
  grid(): Promise<boolean>;
  /** Loads NGI's height model hBG18 when it isn't there, for a GPS job's heights (D27); false when it can't be had. */
  heights(): Promise<boolean>;
  /**
   * The source a job is among the drawing's kept jobs, or a new one (docs/mercator_field_notes_PRD.md D42, S31): the points it imports
   * name it.
   */
  sourceOf(name: string, bytes: Uint8Array): Promise<string>;
  /**
   * Keeps the job whose points were imported with the drawing as a version of `source` (docs/mercator_field_scans_PRD.md D32), and says in
   * the command strip what became of it. The import is done either way.
   */
  keepJob(name: string, bytes: Uint8Array, source: string): void;
}

const FAILED = { type: 'pointsImported', refused: 'failed', added: 0, moved: 0, renumbered: [], same: [], skipped: [], drawn: null, box: null } as const;

export class ImportPointsHost {
  private asked = 0;
  private readonly checks = new Map<number, (conflicts: PointConflicts | null) => void>();
  private readonly imports = new Map<number, (done: PointsImported) => void>();

  constructor(readonly page: ImportPointsPage) {}

  /** The drawing has opened, again perhaps: what was asked of the one before gets no answer any more. */
  opened(): void {
    this.checks.forEach((answer) => answer(null));
    this.checks.clear();
    this.imports.forEach((answer, seq) => answer({ ...FAILED, seq }));
    this.imports.clear();
  }

  receive(message: Extract<ViewResponse, { type: 'pointsChecked' | 'pointsImported' }>): void {
    if (message.type === 'pointsChecked') {
      this.checks.get(message.seq)?.(message.conflicts);
      this.checks.delete(message.seq);
      return;
    }
    this.imports.get(message.seq)?.(message);
    this.imports.delete(message.seq);
  }

  /** The file's points where the drawing has them; null when they need NGI's grid and it can't be had: they would be 13 cm off. */
  async place(points: readonly FilePoint[], placement: PointPlacement): Promise<PlacedPoints | null> {
    const converts = placement !== 'drawing' && placement !== 'ucs';
    if (converts && !(await this.page.grid())) return null;
    return placePoints(points, placement, this.page.crs(), this.page.ucs(), this.page.scale());
  }

  /** The numbers that are in the drawing already; null when its points could not be read. */
  check(points: readonly ImportedPoint[]): Promise<PointConflicts | null> {
    const owner = this.page.owner();
    if (owner === null) return Promise.resolve(null);
    const seq = ++this.asked;
    return new Promise((resolve) => {
      this.checks.set(seq, resolve);
      this.page.send({ type: 'checkPoints', seq, owner, points });
    });
  }

  /** `draw` is what the points' codes are drawn with; null leaves them points. */
  import(points: readonly ImportedPoint[], existing: ExistingPoints, draw: CodesToDraw | null): Promise<PointsImported> {
    const owner = this.page.owner();
    const seq = ++this.asked;
    if (owner === null) return Promise.resolve({ ...FAILED, seq });
    return new Promise((resolve) => {
      this.imports.set(seq, resolve);
      this.page.send({ type: 'importPoints', seq, owner, points, existing, draw, current: this.page.currentStyle(), pointLabels: this.page.pointLabels() });
    });
  }
}
