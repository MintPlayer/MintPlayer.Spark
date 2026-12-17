import type { PartRow } from './parts-library';

// The package catalogue of the parts page (docs/mercator_pcb_followups_PRD.md D30, D31, #904): the built-in footprints that the pack
// index gives a package key (Mercator.Pcb/pg/packagename.pg), merged across the libraries into one row per package, each opening to
// its land patterns by kind, source and variant. It is a view over the same index entries, not a second copy: a variant IS the
// footprint's row, and copying it is copying that footprint. A footprint without a key stays a row of its own.

/** Which catalogue the page shows: the merged one, or one source's raw rows. */
export type Catalogue = 'unified' | 'kicad' | 'librepcb';

/** A merged row: one package, with the land patterns the libraries have for it. */
export interface PackageRow {
  /** The package key: `chip:0805`, `soic:8:1270:3900`. */
  readonly key: string;
  /** "0805 (2012 metric)". */
  readonly label: string;
  /** Every land pattern, the preferred one first: KiCad's before LibrePCB's (D31), then by kind and by variant. */
  readonly variants: readonly PartRow[];
  /** What the row opens with: the first variant. */
  readonly preferred: PartRow;
  /** What the search looks in, lower case: the label and each variant's own text. */
  readonly text: string;
}

/** A merged row's land patterns of one kind (`''` for the packages that have no kinds). */
export interface KindGroup {
  readonly landKind: string;
  readonly variants: readonly PartRow[];
}

/** The order of the sources in a merged row (D31): KiCad is the largest library and the one people know. */
const SOURCE_ORDER = ['kicad', 'librepcb'];
/** The order of the kinds in a merged row. */
const KIND_ORDER = ['resistor', 'capacitor', 'inductor', 'diode', 'led', 'fuse', ''];
/** The order of the variants: the nominal first, then the density levels (B is the median), then the hand-solder pads. */
const VARIANT_ORDER = ['nominal', 'reflow', 'density-b', 'density-a', 'density-c', 'hand-solder', 'thermal-vias'];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const rank = (order: readonly string[], value: string): number => {
  const at = order.indexOf(value);
  return at < 0 ? order.length : at;
};

/** The order of two land patterns of one package: by source (D31), kind, variant, then name. */
export function compareVariants(a: PartRow, b: PartRow): number {
  return (
    rank(SOURCE_ORDER, a.source) - rank(SOURCE_ORDER, b.source) ||
    rank(KIND_ORDER, a.landKind) - rank(KIND_ORDER, b.landKind) ||
    rank(VARIANT_ORDER, a.variant) - rank(VARIANT_ORDER, b.variant) ||
    collator.compare(a.name, b.name)
  );
}

/**
 * The merged rows of a tab's footprint rows, and the rows that stay as they are: the user's own, and the built-in ones without a package
 * key. `label` names a key (`packageLabel` of the PCB library).
 */
export function packageRows(rows: readonly PartRow[], label: (key: string) => string): { packages: PackageRow[]; rest: PartRow[] } {
  const byKey = new Map<string, PartRow[]>();
  const rest: PartRow[] = [];
  for (const row of rows) {
    if (row.kind !== 'footprint' || row.packageKey === '') {
      rest.push(row);
      continue;
    }
    const variants = byKey.get(row.packageKey);
    if (variants === undefined) byKey.set(row.packageKey, [row]);
    else variants.push(row);
  }
  const packages = [...byKey].map(([key, variants]) => {
    const ordered = variants.sort(compareVariants);
    const name = label(key);
    return { key, label: name, variants: ordered, preferred: ordered[0]!, text: [name, ...ordered.map((row) => row.text)].join('\n').toLowerCase() };
  });
  // By family, then by size: a chip's key is its imperial code, which sorts by size as text (01005 before 0201 before 0402), where a
  // numeric collation would put 0805 before 01005.
  packages.sort((a, b) => {
    const family = collator.compare(a.key.split(':')[0] ?? '', b.key.split(':')[0] ?? '');
    if (family !== 0) return family;
    return a.key.startsWith('chip:') ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : collator.compare(a.label, b.label);
  });
  return { packages, rest };
}

/** A package row's land patterns by kind, in the kinds' order; each kind's patterns by source and variant. */
export function byKind(row: PackageRow): KindGroup[] {
  const groups = new Map<string, PartRow[]>();
  for (const variant of row.variants) {
    const list = groups.get(variant.landKind);
    if (list === undefined) groups.set(variant.landKind, [variant]);
    else list.push(variant);
  }
  return [...groups].map(([landKind, variants]) => ({ landKind, variants })).sort((a, b) => rank(KIND_ORDER, a.landKind) - rank(KIND_ORDER, b.landKind));
}

/**
 * The land pattern a row opens with: the first one of the kind the context asks for (a resistor symbol chosen means the resistor's), else
 * the preferred one (D31).
 */
export function variantFor(row: PackageRow, landKind: string | null): PartRow {
  return (landKind === null ? undefined : row.variants.find((variant) => variant.landKind === landKind)) ?? row.preferred;
}

/** The merged row a footprint belongs to, or null (a footprint without a key, or one of the user's). */
export function packageOf(packages: readonly PackageRow[], row: PartRow): PackageRow | null {
  return row.packageKey === '' ? null : (packages.find((candidate) => candidate.key === row.packageKey) ?? null);
}
