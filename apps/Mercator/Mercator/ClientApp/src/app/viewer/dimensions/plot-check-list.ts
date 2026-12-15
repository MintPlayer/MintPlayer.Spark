import type { PlanFinding } from '@mintplayer/mercator-snap';

/** A finding with a stable key to tick it off by: its code and the shapes it is about. */
export const findingKey = (f: PlanFinding): string => `${f.code}|${f.shapes.join(',')}|${f.at === null ? '' : f.at.join(',')}`;

/** How many findings still need a look: the ones not ticked off. */
export const openFindings = (findings: readonly PlanFinding[], ticked: ReadonlySet<string>): number => findings.filter((f) => !ticked.has(findingKey(f))).length;

/** The findings in the groups the list shows (D12): what is missing first, then what only the surveyor can judge. */
export interface FindingGroups {
  readonly missing: readonly PlanFinding[];
  readonly look: readonly PlanFinding[];
}

export const groupFindings = (findings: readonly PlanFinding[]): FindingGroups => ({
  missing: findings.filter((f) => f.status === 'missing'),
  look: findings.filter((f) => f.status === 'look'),
});

/** Whether a finding can be zoomed to: it names shapes or a place. */
export const canZoomTo = (f: PlanFinding): boolean => f.shapes.length > 0 || f.at !== null;
