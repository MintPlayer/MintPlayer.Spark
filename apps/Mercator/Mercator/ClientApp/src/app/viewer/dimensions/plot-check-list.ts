import type { PlanFinding } from '@mintplayer/mercator-snap';

/** A finding with a stable key to tick it off by: its code and the shapes it is about. */
export const findingKey = (f: PlanFinding): string => `${f.code}|${f.shapes.join(',')}|${f.at === null ? '' : f.at.join(',')}`;

/** How many findings still need a look: the ones not ticked off. */
export const openFindings = (findings: readonly PlanFinding[], ticked: ReadonlySet<string>): number => findings.filter((f) => !ticked.has(findingKey(f))).length;
