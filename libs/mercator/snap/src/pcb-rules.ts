import type { PcbNetClass, PcbRules } from '@mintplayer/mercator-cad';

// Who makes a board, and what they can make (docs/mercator_pcb_quality_PRD.md Q-D21d to Q-D21h). The makers are documents on the server,
// chosen from a list. A board keeps a copy of the numbers it is checked with, beside the maker's id; whose choice the maker is, and when the
// copy follows, is in pcb-maker-levels.ts. What the user wants of a net stays as typed: each board holds it to its maker (`netSizes`).

/** The board's minimums, as `PcbRules` names them. */
export type PcbRuleName =
  | 'minClearance'
  | 'minTrackWidth'
  | 'minDrill'
  | 'minAnnularRing'
  | 'minViaDrill'
  | 'minViaAnnularRing'
  | 'minHoleToHole'
  | 'copperToEdge'
  | 'copperToHole'
  | 'silkToPad'
  | 'minSilkWidth';

/** The minimums, in the order the form shows them. */
export const PCB_RULE_NAMES: readonly PcbRuleName[] = [
  'minClearance',
  'minTrackWidth',
  'minDrill',
  'minAnnularRing',
  'minViaDrill',
  'minViaAnnularRing',
  'minHoleToHole',
  'copperToEdge',
  'copperToHole',
  'silkToPad',
  'minSilkWidth',
];

/** The sizes copper is drawn with, in mm: what ROUTE, VIA and the autorouter take for a net whose class has none of its own (Q-D21e). */
export interface PcbSizes {
  readonly clearance: number;
  readonly trackWidth: number;
  readonly viaDiameter: number;
  readonly viaDrill: number;
}

/** What a board keeps of its maker. Lengths are in mm. */
export interface PcbMakerCopy {
  /** The document's id; empty for a board without a maker. */
  readonly id: string;
  readonly name: string;
  /** The day the numbers were compared with the maker's own (`yyyy-MM-dd`), or empty. */
  readonly checked: string;
  readonly minimums: Readonly<Record<PcbRuleName, number>>;
  /** Whether a component's hole can be plated (Q-D21b). */
  readonly platesHoles: boolean;
  /** Whether a via can be under a part (docs/mercator_pcb_capabilities_PRD.md C-D10). */
  readonly viasUnderParts: boolean;
  /** The only holes there are for a via, such as the sizes of rivets (Q-D21c); empty for any. */
  readonly viaDrills: readonly number[];
  /** The thickest board and the most layers of copper; 0 for any. */
  readonly maxThickness: number;
  readonly maxCopper: number;
  /** Whose file names FAB writes: a `FabHouse`. */
  readonly fileNames: string;
  /** How the turn of a part on the bottom is read (Q-D25); empty when nobody checked it. */
  readonly bottomParts: '' | 'above' | 'below';
}

/** What a via and a track are held to. */
export type PcbMakerLimits = Pick<PcbMakerCopy, 'minimums' | 'viaDrills'>;

/** A maker as the list gives it: what a board keeps, and the sizes a new board starts with. */
export interface PcbMakerFacts extends PcbMakerCopy {
  readonly start: PcbSizes;
}

/** The sizes alone, of a board's rules or of a net class. */
export const sizesOf = ({ clearance, trackWidth, viaDiameter, viaDrill }: PcbSizes): PcbSizes => ({ clearance, trackWidth, viaDiameter, viaDrill });

/**
 * The sizes a net is drawn with on a board: its class's when it has one, else the board's, as far as the board's maker can make them (C-D12). The class
 * keeps what was typed. Class 0 is the board itself.
 */
export function netSizes(rules: PcbRules, netClasses: readonly PcbNetClass[], netClass: number): PcbSizes {
  return raisedSizes((netClass === 0 ? undefined : netClasses.find(({ id }) => id === netClass)) ?? rules, makerOf(rules));
}

/** The maker a board was made for, with the numbers as the board has them. */
export const makerOf = (rules: PcbRules): PcbMakerCopy => ({
  id: rules.maker,
  name: rules.makerName,
  checked: rules.makerChecked,
  minimums: Object.fromEntries(PCB_RULE_NAMES.map((name) => [name, rules[name]])) as Record<PcbRuleName, number>,
  platesHoles: rules.platesHoles,
  viasUnderParts: rules.viasUnderParts,
  viaDrills: [...rules.viaDrills],
  maxThickness: rules.maxThickness,
  maxCopper: rules.maxCopper,
  fileNames: rules.fileNames,
  bottomParts: rules.bottomParts === 'above' || rules.bottomParts === 'below' ? rules.bottomParts : '',
});

/** Puts a maker's numbers on a board, and the sizes to draw with when they are given. Nothing that is drawn changes. */
export function takeMaker(rules: PcbRules, maker: PcbMakerCopy, sizes: PcbSizes | null = null): void {
  rules.maker = maker.id;
  rules.makerName = maker.name;
  rules.makerChecked = maker.checked;
  for (const name of PCB_RULE_NAMES) rules[name] = maker.minimums[name];
  rules.platesHoles = maker.platesHoles;
  rules.viasUnderParts = maker.viasUnderParts;
  rules.viaDrills = [...maker.viaDrills];
  rules.maxThickness = maker.maxThickness;
  rules.maxCopper = maker.maxCopper;
  rules.fileNames = maker.fileNames;
  rules.bottomParts = maker.bottomParts;
  if (sizes !== null) Object.assign(rules, sizesOf(sizes));
}

/**
 * Whether the board's numbers are not the maker's: the maker changed since, or the user typed another number. The sizes to draw with are
 * the user's own choice, so they never count.
 */
export function makerDiffers(mine: PcbMakerCopy, maker: PcbMakerCopy): boolean {
  return (
    PCB_RULE_NAMES.some((name) => !near(mine.minimums[name], maker.minimums[name])) ||
    mine.platesHoles !== maker.platesHoles ||
    mine.viasUnderParts !== maker.viasUnderParts ||
    mine.viaDrills.length !== maker.viaDrills.length ||
    mine.viaDrills.some((drill, index) => !near(drill, maker.viaDrills[index])) ||
    !near(mine.maxThickness, maker.maxThickness) ||
    mine.maxCopper !== maker.maxCopper ||
    mine.fileNames !== maker.fileNames ||
    mine.bottomParts !== maker.bottomParts
  );
}

/** Whether the maker can make a via: its hole, one of the holes there are when those are listed, and its ring of copper. */
export function viaCanBeMade({ minimums, viaDrills }: PcbMakerLimits, diameter: number, drill: number): boolean {
  return (
    drill >= minimums.minViaDrill - EPS &&
    diameter >= drill + 2 * minimums.minViaAnnularRing - EPS &&
    (viaDrills.length === 0 || viaDrills.some((one) => near(one, drill)))
  );
}

/**
 * The via nearest to a size that the maker can make (Q-D21c): the hole that comes closest, and the copper as wide as it was, or wider
 * when its ring would be too narrow.
 */
export function nearestVia(maker: PcbMakerLimits, diameter: number, drill: number): { readonly diameter: number; readonly drill: number } {
  const { minViaDrill, minViaAnnularRing } = maker.minimums;
  const holes = maker.viaDrills.filter((one) => one >= minViaDrill - EPS);
  // Of two that are as close, the larger one.
  const closest = [...holes].sort((a, b) => b - a).sort((a, b) => round(Math.abs(a - drill) - Math.abs(b - drill)));
  const hole = closest[0] ?? Math.max(drill, minViaDrill);
  return { diameter: round(Math.max(diameter, hole + 2 * minViaAnnularRing)), drill: hole };
}

/**
 * The sizes a board of this maker starts with: the ones the user drew with last, as far as the maker can still make them, else the
 * maker's own. Each is judged by itself, because a track's width and a via's size are remembered apart (Q-D21e).
 */
export function startSizes(maker: PcbMakerFacts, last: PcbSizes | null): PcbSizes {
  const { minimums, start } = maker;
  if (last === null) return start;
  const via = viaCanBeMade(maker, last.viaDiameter, last.viaDrill) ? last : start;
  return {
    clearance: last.clearance >= minimums.minClearance - EPS ? last.clearance : start.clearance,
    trackWidth: last.trackWidth >= minimums.minTrackWidth - EPS ? last.trackWidth : start.trackWidth,
    viaDiameter: via.viaDiameter,
    viaDrill: via.viaDrill,
  };
}

/** Sizes raised to what the maker can make. None gets smaller: a class is wide for a reason of its own. */
export function raisedSizes(sizes: PcbSizes, maker: PcbMakerLimits): PcbSizes {
  const { minimums } = maker;
  const via = viaCanBeMade(maker, sizes.viaDiameter, sizes.viaDrill) ? { diameter: sizes.viaDiameter, drill: sizes.viaDrill } : nearestVia(maker, sizes.viaDiameter, sizes.viaDrill);
  return {
    clearance: Math.max(sizes.clearance, minimums.minClearance),
    trackWidth: Math.max(sizes.trackWidth, minimums.minTrackWidth),
    viaDiameter: via.diameter,
    viaDrill: via.drill,
  };
}

/** What a maker wants of a size they can't make: this much or more, or one of the holes there are. */
export interface SizeLimit {
  readonly atLeast?: number;
  readonly oneOf?: readonly number[];
}

/** The sizes a maker can't make, each with what they want of it (Q-D1). */
export function sizeLimits(maker: PcbMakerLimits, { clearance, trackWidth, viaDiameter, viaDrill }: PcbSizes): Partial<Record<keyof PcbSizes, SizeLimit>> {
  const { minimums, viaDrills } = maker;
  const ring = round(viaDrill + 2 * minimums.minViaAnnularRing);
  return {
    ...(clearance < minimums.minClearance - EPS ? { clearance: { atLeast: minimums.minClearance } } : {}),
    ...(trackWidth < minimums.minTrackWidth - EPS ? { trackWidth: { atLeast: minimums.minTrackWidth } } : {}),
    ...(viaDiameter < ring - EPS ? { viaDiameter: { atLeast: ring } } : {}),
    ...(viaDrills.length > 0 && !viaDrills.some((one) => near(one, viaDrill)) ? { viaDrill: { oneOf: viaDrills } } : viaDrill < minimums.minViaDrill - EPS ? { viaDrill: { atLeast: minimums.minViaDrill } } : {}),
  };
}

/** How old a maker's check may be before it asks to be checked again (D13), in days. */
export const MAKER_MAX_AGE_DAYS = 365;

/** Whether numbers checked on `checked` (`yyyy-MM-dd`) are more than a year old on `today`; a date that is none is not. */
export function makerIsStale(checked: string, today: Date): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(checked);
  if (match === null) return false;
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return (today.getTime() - at) / 86_400_000 > MAKER_MAX_AGE_DAYS;
}

const EPS = 1e-6;
const near = (a: number, b: number): boolean => Math.abs(a - b) <= EPS;
const round = (value: number): number => Math.round(value * 1e6) / 1e6;
