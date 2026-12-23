import { readJobFrames, type JobFrame } from './job-frames';

// Whether a job is a newer version of a kept one (docs/mercator_field_notes_PRD.md D42, S31): a job measured further and uploaded again
// holds every record of its earlier file unchanged, and adds its own. On the archive and the controller, 42 pairs of 276 distinct jobs pass,
// all with the same name and a later, larger file; no pair of two different jobs passes (0 of 25,113). A job whose earlier records were
// changed or deleted fails, and is then a source of its own: the safe direction.

/** The record of the job's own state, which the controller rewrites as the job goes on (`readJobFrames`). */
const isState = (frame: JobFrame): boolean => frame.seq === 16 && (frame.type === 0x33 || frame.type === 0x55);

const keyOf = (frame: JobFrame): string => {
  let body = '';
  for (let at = 0; at < frame.body.length; at += 4096) body += String.fromCharCode(...frame.body.subarray(at, at + 4096));
  return `${frame.type}|${frame.seq}|${frame.owner}|${body}`;
};

/**
 * Whether `later` holds every record of `earlier`, with the same type, id, owner and body, as many times as `earlier` does; the state
 * record aside. False when either can't be read, and for the same job twice: that is no newer version.
 */
export function isNewerJobVersion(earlier: Uint8Array, later: Uint8Array): boolean {
  const before = readJobFrames(earlier);
  const after = readJobFrames(later);
  if (before.frames === undefined || after.frames === undefined) return false;
  const held = new Map<string, number>();
  for (const frame of after.frames) if (!isState(frame)) held.set(keyOf(frame), (held.get(keyOf(frame)) ?? 0) + 1);
  let kept = 0;
  for (const frame of before.frames) {
    if (isState(frame)) continue;
    const key = keyOf(frame);
    const left = held.get(key) ?? 0;
    if (left === 0) return false;
    held.set(key, left - 1);
    kept++;
  }
  // Records the later file adds: without any, it is the same job.
  return [...held.values()].some((left) => left > 0) && kept > 0;
}
