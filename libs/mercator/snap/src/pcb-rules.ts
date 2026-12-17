import type { PcbRuleName } from './pcb-place';

// The board's rules (docs/mercator_pcb_PRD.md §5.6 B7, D13): the minimums DRC checks, and the fabs' presets that fill them. Each preset
// carries the date its values were checked against the fab's own pages; one older than a year asks to be checked again, which is our
// upkeep. The values are the standard-price limits for a plain 2-layer 1.6 mm board with 1 oz copper; where a fab gives two (a via's
// and a component hole's), the stricter one, so DRC never passes what the fab would refuse. Sources: PRD §5.6 B7.

/** The minimums, in the order the form shows them. */
export const PCB_RULE_NAMES: readonly PcbRuleName[] = ['minClearance', 'minTrackWidth', 'minDrill', 'minAnnularRing', 'minHoleToHole', 'copperToEdge', 'silkToPad', 'minSilkWidth'];

/** A fab's preset: its key, its name, the date it was checked (`yyyy-MM-dd`) and its minimums in mm. */
export interface FabPreset {
  readonly key: string;
  readonly name: string;
  readonly checked: string;
  readonly minimums: Readonly<Record<PcbRuleName, number>>;
}

export const FAB_PRESETS: readonly FabPreset[] = [
  {
    key: 'jlcpcb',
    name: 'JLCPCB',
    checked: '2026-12-17',
    minimums: { minClearance: 0.1, minTrackWidth: 0.1, minDrill: 0.15, minAnnularRing: 0.18, minHoleToHole: 0.45, copperToEdge: 0.2, silkToPad: 0.15, minSilkWidth: 0.15 },
  },
  {
    key: 'pcbway',
    name: 'PCBWay',
    checked: '2026-12-17',
    minimums: { minClearance: 0.1, minTrackWidth: 0.1, minDrill: 0.15, minAnnularRing: 0.15, minHoleToHole: 0.406, copperToEdge: 0.25, silkToPad: 0.15, minSilkWidth: 0.15 },
  },
  {
    key: 'eurocircuits',
    name: 'Eurocircuits',
    checked: '2026-12-17',
    minimums: { minClearance: 0.15, minTrackWidth: 0.15, minDrill: 0.45, minAnnularRing: 0.125, minHoleToHole: 0.25, copperToEdge: 0.25, silkToPad: 0.1, minSilkWidth: 0.1 },
  },
  {
    key: 'aisler',
    name: 'Aisler',
    checked: '2026-12-17',
    minimums: { minClearance: 0.15, minTrackWidth: 0.2, minDrill: 0.3, minAnnularRing: 0.2, minHoleToHole: 0.3, copperToEdge: 0.3, silkToPad: 0.125, minSilkWidth: 0.15 },
  },
];

/** How old a preset's check may be before it asks to be checked again (D13), in days. */
export const PRESET_MAX_AGE_DAYS = 365;

/** Whether a preset checked on `checked` (`yyyy-MM-dd`) is more than a year old on `today`; a date that is none is not. */
export function presetIsStale(checked: string, today: Date): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(checked);
  if (match === null) return false;
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return (today.getTime() - at) / 86_400_000 > PRESET_MAX_AGE_DAYS;
}
