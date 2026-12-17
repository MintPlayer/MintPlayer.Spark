// A KiCad symbol without a footprint offers the ones that fit (docs/mercator_pcb_followups_PRD.md D15, #901).
// The symbol's `ki_fp_filters` is a space-separated list of globs ('*' any run, '?' one character, case ignored, as KiCad matches
// them) over a footprint's name, or over "Library:name" when the glob has a colon. A footprint fits when a glob matches and its pad
// count is the symbol's pin count.

import type { PackComponent, PackFootprint, PackLibrary, PackSymbol } from './generated/pack';

/** A footprint as the filter reads it: its library, its name and the number of distinct pad numbers it has. */
export interface FilterFootprint {
  readonly library: string;
  readonly name: string;
  readonly pads: number;
}

/** The globs a `ki_fp_filters` value lists (quoted globs are kept whole). */
export function footprintFilterGlobs(filters: string): string[] {
  const globs: string[] = [];
  for (const match of filters.matchAll(/"([^"]*)"|(\S+)/g)) {
    const glob = (match[1] ?? match[2]).trim();
    if (glob !== '') globs.push(glob);
  }
  return globs;
}

const regexOf = (glob: string): RegExp => new RegExp(`^${[...glob].map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('')}$`, 'i');

/** Whether a name (or "Library:name") matches any of the filters' globs. */
export function matchesFootprintFilters(filters: string, library: string, name: string): boolean {
  return footprintFilterGlobs(filters).some((glob) => regexOf(glob).test(glob.includes(':') ? `${library}:${name}` : name));
}

/** The distinct, non-empty pad numbers of a footprint (a mounting hole without a number is no pin). */
export const padCount = (pads: readonly { readonly number: string }[]): number => new Set(pads.map((pad) => pad.number).filter((number) => number !== '')).size;

/** What a symbol without a footprint offers: the pack library's name and the footprint itself. */
export interface FittingFootprint {
  readonly library: string;
  readonly footprint: PackFootprint;
}

/**
 * The KiCad footprints that fit a component without one (D15): its `fpFilters` match, and the footprint's pad count is the pin count of
 * its gates' symbols. Empty for a component that names a footprint, or whose filters list none.
 */
export function fittingFootprints(component: PackComponent, symbols: readonly PackSymbol[], libraries: readonly PackLibrary[]): FittingFootprint[] {
  if (component.footprints.length > 0) return [];
  const pins = new Set(symbols.flatMap((symbol) => symbol.pins.map((pin) => pin.number)).filter((number) => number !== '')).size;
  const all = libraries.flatMap((library) => library.footprints.map((footprint) => ({ library: library.name, footprint, name: footprint.name, pads: padCount(footprint.pads) })));
  return footprintsFor(component.fpFilters, pins, all).map(({ library, footprint }) => ({ library, footprint }));
}

/**
 * The footprints a symbol without one offers: those a filter matches that have `pins` pads, in the order given. The filters of a
 * symbol with none give no footprint, as they say nothing about what fits.
 */
export function footprintsFor<T extends FilterFootprint>(filters: string, pins: number, footprints: readonly T[]): T[] {
  if (footprintFilterGlobs(filters).length === 0) return [];
  return footprints.filter((footprint) => footprint.pads === pins && matchesFootprintFilters(filters, footprint.library, footprint.name));
}
