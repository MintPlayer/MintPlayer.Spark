import type { JobFrame } from './job-frames';

// The records of a `.job` by their id (docs/mercator_surveying_PRD.md D34, F15). A record can be stored again when it is edited, and
// the JobXML shows the last version for everything that refers to it, also for what was measured before the edit (S11, rule R1). So
// every lookup here gives the last version.

export class JobRecords {
  private readonly byKey = new Map<number, JobFrame>();
  /** The points deleted in the field and not brought back. */
  readonly deleted: ReadonlySet<number>;
  /** The target (or antenna) a reading (or a point) was given afterwards, by the id of the reading: the last change counts. */
  readonly retargets: ReadonlyMap<number, number>;
  /** Frames of a kind that the deleted flag has a value for that is not known, which makes the file not understood. */
  readonly brokenDeletion: boolean;

  constructor(readonly frames: readonly JobFrame[]) {
    const deleted = new Set<number>();
    const retargets = new Map<number, number>();
    let broken = false;
    for (const frame of frames) {
      this.byKey.set(frame.seq * 256 + frame.type, frame);
      if (frame.type === 0xcd) {
        // Two bytes: 0 0 for a deletion, 0 1 for the same point brought back (7 points in 3 real jobs).
        if (frame.body.length !== 2 || frame.body[0] !== 0 || frame.body[1] > 1) broken = true;
        else if (frame.body[1] === 0) deleted.add(frame.owner);
        else deleted.delete(frame.owner);
      }
      if (frame.type === 0xce && frame.body.length >= 5) retargets.set(frame.owner, new DataView(frame.body.buffer, frame.body.byteOffset, frame.body.byteLength).getUint32(1, true));
    }
    this.deleted = deleted;
    this.retargets = retargets;
    this.brokenDeletion = broken;
  }

  /** The last version of the record with this id and type. */
  at(seq: number, type: number): JobFrame | undefined {
    return this.byKey.get(seq * 256 + type);
  }

  /** The records of a point: the last version of each id. */
  points(): readonly JobFrame[] {
    return this.frames.filter((frame) => frame.type === 0x02 && this.byKey.get(frame.seq * 256 + 2) === frame);
  }
}

export const viewOf = (frame: JobFrame): DataView => new DataView(frame.body.buffer, frame.body.byteOffset, frame.body.byteLength);
