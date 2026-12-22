import type { ExistingPoints, ImportedPoint, PointConflicts } from '@mintplayer/mercator-cad';
import type { PropertyChange } from '@mintplayer/mercator-snap';
import type { PointLabelNames } from './point-label-names';
import type { CodesDrawn, CodesToDraw } from './survey-codes.protocol';

// The messages of an import of survey points (docs/mercator_surveying_PRD.md D8, D12): the page reads the file and places its
// points in the drawing's system, and the worker, which knows the drawing's numbers, adds them.

export type ImportPointsViewRequest =
  /** Which numbers are in the drawing already: asked as soon as the points are known, for the dialog to name them. */
  | { readonly type: 'checkPoints'; readonly seq: number; readonly owner: string; readonly points: readonly ImportedPoint[] }
  /** Adds the points as one undoable command. `current` is the user's current style, which new shapes take. */
  | {
      readonly type: 'importPoints';
      readonly seq: number;
      readonly owner: string;
      readonly points: readonly ImportedPoint[];
      readonly existing: ExistingPoints;
      /** What the points' codes are drawn with (D15); null leaves them as they are. The worker gives the survey its number. */
      readonly draw: CodesToDraw | null;
      readonly current: readonly PropertyChange[];
      readonly pointLabels: PointLabelNames;
    };

export type ImportPointsViewResponse =
  /** `conflicts` is null when the drawing's points could not be read. */
  | { readonly type: 'pointsChecked'; readonly seq: number; readonly conflicts: PointConflicts | null }
  | {
      readonly type: 'pointsImported';
      readonly seq: number;
      /** Why nothing was done: no layer takes new shapes, or it failed and the drawing is as it was. */
      readonly refused: 'noEditLayer' | 'failed' | null;
      readonly added: number;
      readonly moved: number;
      readonly renumbered: readonly (readonly [from: string, to: string])[];
      /** The numbers of the points that were there already, at the same place. */
      readonly same: readonly string[];
      readonly skipped: readonly string[];
      /** What was drawn from the codes; null when nothing was to be. */
      readonly drawn: CodesDrawn | null;
      /** Where the points are; null when none was added or moved. */
      readonly box: readonly [minX: number, minY: number, maxX: number, maxY: number] | null;
    };
