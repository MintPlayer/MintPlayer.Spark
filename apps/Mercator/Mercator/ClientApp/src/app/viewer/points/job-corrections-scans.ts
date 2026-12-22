import type { KeptCorrection } from '@mintplayer/mercator-cad';
import type { AdjustedMisfit, JobAdjustment, JobCorrection, JobPoints } from '@mintplayer/mercator-formats';
import { correctionKey } from './job-corrections-preview';

// What the window makes of the adjustment of a job's stations (docs/mercator_field_scans_PRD.md D25, D36, D37): the corrections it proposes,
// each with its uncertainty, the correction one of them adds to the list, and the misfits it names.

/** A station the adjustment proposes to correct: each part it proposes, with its uncertainty (one σ), as the correction `station` has them. */
export interface StationProposal {
  readonly station: number;
  /** East and north in metres; `sigma` is the mean of the two's. Null when the plan isn't proposed. */
  readonly plan: { readonly x: number; readonly y: number; readonly sigma: number } | null;
  readonly height: { readonly z: number; readonly sigma: number } | null;
  /** Clockwise, in radians, as the correction has it. */
  readonly turn: { readonly turn: number; readonly sigma: number } | null;
}

/** The stations the adjustment proposes to correct, in the order of the job, with only the parts it proposes. */
export function proposalsOf(adjustment: JobAdjustment): StationProposal[] {
  return adjustment.stations.flatMap(({ record, shift, turn, covariance, proposes }) =>
    !proposes.plan && !proposes.height && !proposes.turn
      ? []
      : [
          {
            station: record,
            plan: proposes.plan ? { x: shift[0], y: shift[1], sigma: Math.sqrt((covariance[0] + covariance[5]) / 2) } : null,
            height: proposes.height ? { z: shift[2], sigma: Math.sqrt(covariance[10]) } : null,
            turn: proposes.turn ? { turn: -turn, sigma: Math.sqrt(covariance[15]) } : null,
          },
        ],
  );
}

/**
 * The correction a proposal puts in the list, on (D36): what it proposes, on top of the correction the station has in the list already, which
 * it replaces. The adjustment was made with that one on: what it proposes is what is left beyond it. It keeps the other corrections that were
 * on, which it rests on.
 */
export function proposedCorrection(proposal: StationProposal, entries: ReadonlyMap<string, KeptCorrection<JobCorrection>>): KeptCorrection<JobCorrection> {
  const key = `station:${proposal.station}`;
  const had = entries.get(key);
  const was = had?.on === true && had.correction.kind === 'station' ? had.correction : { shift: { x: 0, y: 0, z: 0 }, turn: 0 };
  const correction: JobCorrection = {
    kind: 'station',
    station: proposal.station,
    shift: { x: was.shift.x + (proposal.plan?.x ?? 0), y: was.shift.y + (proposal.plan?.y ?? 0), z: was.shift.z + (proposal.height?.z ?? 0) },
    turn: was.turn + (proposal.turn?.turn ?? 0),
  };
  const basis = [...entries].flatMap(([other, kept]) => (other !== key && kept.on ? [kept.correction] : []));
  return { correction, on: true, basis };
}

/** Whether a correction rests on one that is no longer on as it was (D36): switched off, changed, or taken off the list. */
export function restsOnOff(kept: KeptCorrection<JobCorrection>, entries: ReadonlyMap<string, KeptCorrection<JobCorrection>>): boolean {
  return (kept.basis ?? []).some((one) => {
    const now = entries.get(correctionKey(one));
    return now === undefined || !now.on || JSON.stringify(now.correction) !== JSON.stringify(one);
  });
}

/** The misfits the window names: every overlap of two scans (D25), and each tie to a nail that was left out. */
export const shownMisfits = (adjustment: JobAdjustment): AdjustedMisfit[] => adjustment.misfits.filter((misfit) => misfit.kind === 'overlap' || misfit.isLeftOut);

/** A nail's name, by its record in the job; the record itself when the job lists no point of it. */
export function nailName(job: Pick<JobPoints, 'records' | 'points'>, record: number): string {
  const at = job.records.indexOf(record);
  return at < 0 ? `#${record}` : job.points[at].number;
}
