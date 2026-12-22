import type { JobFrame } from './job-frames';

// The records of a `.job` by their id (docs/mercator_surveying_PRD.md D34, F15). A record can be stored again when it is edited, and
// the JobXML shows the last version for everything that refers to it, also for what was measured before the edit (S11, rule R1). So
// every lookup here gives the last version.

/** The kinds of the record 0xd0: a point's new name, and the job's name (record 0, owned by 0; docs/mercator_field_notes_PRD.md S24). No other occurs in a real job. */
export const RENAMING = 0;
export const JOB_NAME = 2;

export class JobRecords {
  private readonly byKey = new Map<number, JobFrame>();
  private readonly firstIndex = new Map<number, number>();
  /** The points deleted in the field and not brought back. */
  readonly deleted: ReadonlySet<number>;
  /** The target (or antenna) a reading (or a point) was given afterwards, by the id of the reading: the last change counts. */
  readonly retargets: ReadonlyMap<number, number>;
  /**
   * The names a point was given afterwards, by the id of the point, in the order they were given: the last one is its name. A station or
   * a shot keeps the name as it was typed at the time, so each of them can mean this point (docs/mercator_survey_upload_PRD.md F7).
   */
  readonly renames: ReadonlyMap<number, readonly string[]>;
  /** Frames of a kind that the deleted flag has a value for that is not known, which makes the file not understood. */
  readonly brokenDeletion: boolean;

  constructor(readonly frames: readonly JobFrame[]) {
    const deleted = new Set<number>();
    const retargets = new Map<number, number>();
    const renames = new Map<number, string[]>();
    let broken = false;
    for (const frame of frames) {
      const key = frame.seq * 256 + frame.type;
      this.byKey.set(key, frame);
      if (!this.firstIndex.has(key)) this.firstIndex.set(key, frame.index);
      if (frame.type === 0xcd) {
        // Two bytes: 0 0 for a deletion, 0 1 for the same point brought back (7 points in 3 real jobs).
        if (frame.body.length !== 2 || frame.body[0] !== 0 || frame.body[1] > 1) broken = true;
        else if (frame.body[1] === 0) deleted.add(frame.owner);
        else deleted.delete(frame.owner);
      }
      if (frame.type === 0xce && frame.body.length >= 5) retargets.set(frame.owner, new DataView(frame.body.buffer, frame.body.byteOffset, frame.body.byteLength).getUint32(1, true));
    }
    for (const frame of frames) {
      if (frame.type !== 0xd0 || frame.body[1] !== RENAMING) continue;
      const end = frame.body.indexOf(0, 2);
      const name = String.fromCharCode(...frame.body.subarray(2, end < 0 ? frame.body.length : end));
      renames.set(frame.owner, [...(renames.get(frame.owner) ?? []), name]);
    }
    this.deleted = deleted;
    this.retargets = retargets;
    this.renames = renames;
    this.brokenDeletion = broken;
  }

  /** The last version of the record with this id and type. */
  at(seq: number, type: number): JobFrame | undefined {
    return this.byKey.get(seq * 256 + type);
  }

  /**
   * When a record was made: the place in the file of its first version. A station whose instrument height was typed in again later is
   * stored again after everything that was measured from it, and it was set up before that all the same.
   */
  orderOf(frame: JobFrame): number {
    return this.firstIndex.get(frame.seq * 256 + frame.type) ?? frame.index;
  }

  /** The records of a point: the last version of each id. */
  points(): readonly JobFrame[] {
    return this.frames.filter((frame) => frame.type === 0x02 && this.byKey.get(frame.seq * 256 + 2) === frame);
  }
}

export const viewOf = (frame: JobFrame): DataView => new DataView(frame.body.buffer, frame.body.byteOffset, frame.body.byteLength);
