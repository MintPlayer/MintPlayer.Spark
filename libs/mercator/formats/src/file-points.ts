/** How well a point was measured, as its file says (docs/mercator_surveying_PRD.md D30). What the file doesn't say is null. */
export interface MeasuredQuality {
  /** Whether the receiver had a fixed solution. */
  readonly fixed: boolean | null;
  /** The precision in plan, in metres. */
  readonly horizontal: number | null;
  /** The precision of the height, in metres. */
  readonly vertical: number | null;
}

/** A point of a survey file. Its coordinates are the file's own: metres, east and north. */
export interface FilePoint {
  /** The line it stands on in a list, or its place in a JobXML: 1 is the first. */
  readonly line: number;
  /** Empty when the file gives it none. */
  readonly number: string;
  readonly x: number;
  readonly y: number;
  /** Null when the file gives none, which is not height 0. */
  readonly z: number | null;
  readonly code: string;
  /** Null when the file says nothing of it. */
  readonly quality: MeasuredQuality | null;
}

/** The quality of what was found; null when nothing was. */
export const qualityOf = (fixed: boolean | null, horizontal: number | null, vertical: number | null): MeasuredQuality | null =>
  fixed === null && horizontal === null && vertical === null ? null : { fixed, horizontal, vertical };
