import type { KeptSurveyJob } from '@mintplayer/mercator-cad';
import type { JobCorrection } from '@mintplayer/mercator-formats';

// The messages of a switch of a job's corrections (docs/mercator_field_scans_PRD.md D33, D34, D36): the page computes the job again with the
// corrections that are on and with those that will be, and the worker, which knows the drawing's points, moves those that stand where the job put
// them, with what is linked to them, and keeps the corrections in the drawing, in one command.

/** A place in the drawing's numbers. */
export interface JobPlace {
  readonly x: number;
  readonly y: number;
  readonly height: number | null;
}

/**
 * A point of the job that the switch moves: its record, by which the drawing's points name it (docs/mercator_field_notes_PRD.md D42), where
 * the corrections that are on put it, and where those that will be on put it. The number is only shown.
 */
export interface JobPointMove {
  readonly record: number;
  readonly number: string;
  readonly from: JobPlace;
  readonly to: JobPlace;
}

/** Which of the points the drawing has where the job puts them. */
export interface JobSwitchCheck {
  /** How many stand there, and move. */
  readonly here: number;
  /** The numbers of those that stand elsewhere: they were moved by hand since (D34), and move only when the user says so. */
  readonly handMoved: readonly string[];
  /** The numbers of those on a layer that can't be edited: they stay. */
  readonly locked: readonly string[];
  /** How many aren't in the drawing at all. */
  readonly absent: number;
}

export type KeptJobs = readonly KeptSurveyJob<JobCorrection>[];

export type JobSwitchViewRequest =
  /** Which points the moves find; asked while the user chooses, so that those moved by hand are named first. */
  | { readonly type: 'checkJobSwitch'; readonly seq: number; readonly owner: string; readonly source: string; readonly moves: readonly JobPointMove[] }
  /**
   * Moves the points, and what is linked to them, and keeps `jobs` in the drawing, as one undoable command. `handMoved` says whether a point moved
   * by hand since goes along.
   */
  | {
      readonly type: 'switchJob';
      readonly seq: number;
      readonly owner: string;
      readonly name: string;
      /** The job's source: the points that name it and a move's record move. */
      readonly source: string;
      readonly moves: readonly JobPointMove[];
      readonly handMoved: boolean;
      readonly jobs: KeptJobs;
    };

export type JobSwitchViewResponse =
  /** Null when the drawing's points could not be read. */
  | { readonly type: 'jobSwitchChecked'; readonly seq: number; readonly check: JobSwitchCheck | null }
  /** `refused`: the drawing has no dictionary of its own to keep them in, which another program wrote, or it failed and the drawing is as it was. */
  | { readonly type: 'jobSwitched'; readonly seq: number; readonly refused: 'noRecord' | 'failed' | null; readonly moved: number }
  /** The corrections the drawing keeps: when it is opened, and after each command, undo or redo that changed them. */
  | { readonly type: 'surveyJobs'; readonly jobs: KeptJobs };
