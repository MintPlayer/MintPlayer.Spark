import type { PackComponent, PackFile, PackIndexEntry } from '@mintplayer/mercator-pcb';

// The pure half of the parts page (docs/mercator_pcb_PRD.md §5.4 L8): the rows of the built-in index and of the user's own parts,
// the search, the source filter and the groups by library.

/** A tab of the parts page, as the pack index names a part's kind. */
export type PartKind = 'component' | 'symbol' | 'footprint';
/** Whose parts the page shows. */
export type SourceFilter = 'all' | 'mine' | 'kicad' | 'librepcb';
/** The source of the user's own parts, in a row and a group. */
export const MINE = 'mine';

/** A part as the page lists it: a built-in one from the index, or one of the user's. */
export interface PartRow {
  readonly kind: PartKind;
  /** `kicad`, `librepcb`, or `mine`. */
  readonly source: string;
  /** The library: a built-in part's file, an own part's Library ('' when it has none). */
  readonly library: string;
  readonly name: string;
  readonly description: string;
  readonly keywords: string;
  /** An own part's drawing key or component id; null for a built-in part. */
  readonly id: string | null;
  /** The built-in part an own part was copied from (`source/library:name`), or null. */
  readonly upstream: string | null;
  /** What the search looks in, lower case: the name, the description, the keywords and the library. */
  readonly text: string;
}

/** The id a copy names its built-in part by (`PcbKinds.TryUpstream` on the server): `source/library:name`. */
export const upstreamOf = (source: string, library: string, name: string): string => `${source}/${library}:${name}`;

const textOf = (...parts: readonly string[]): string => parts.join('\n').toLowerCase();

/** A built-in part's row, from the pack index. */
export function builtInRow(entry: PackIndexEntry): PartRow {
  return {
    kind: entry.kind as PartKind,
    source: entry.source,
    library: entry.library,
    name: entry.name,
    description: entry.description,
    keywords: entry.keywords,
    id: null,
    upstream: null,
    text: textOf(entry.name, entry.description, entry.keywords, entry.library),
  };
}

/** One of the user's own parts. */
export interface OwnPart {
  readonly id: string;
  readonly name: string;
  readonly library?: string | null;
  readonly upstream?: string | null;
  readonly description?: string | null;
}

/** An own part's row. */
export function ownRow(kind: PartKind, part: OwnPart): PartRow {
  const library = part.library ?? '';
  const description = part.description ?? '';
  return { kind, source: MINE, library, name: part.name, description, keywords: '', id: part.id, upstream: part.upstream ?? null, text: textOf(part.name, description, library) };
}

/** The words a search looks for, lower case: each must be found in a part's text (D8: "search on every word"). */
export const searchWords = (query: string): string[] => query.toLowerCase().split(/\s+/u).filter((word) => word !== '');

/** The rows of a tab that the source filter and every word of the search keep, in their order. */
export function filterParts(rows: readonly PartRow[], kind: PartKind, source: SourceFilter, words: readonly string[]): PartRow[] {
  return rows.filter((row) => row.kind === kind && (source === 'all' || row.source === source) && words.every((word) => row.text.includes(word)));
}

/** The rows of one library of one source. */
export interface PartGroup {
  /** `source/library`: unique on the page. */
  readonly key: string;
  readonly source: string;
  readonly library: string;
  readonly rows: readonly PartRow[];
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The rows by library: the user's own first, then by library name; in a group, by name ("R_0402" before "R_0603", "U2" before "U10"). */
export function groupParts(rows: readonly PartRow[]): PartGroup[] {
  const groups = new Map<string, { source: string; library: string; rows: PartRow[] }>();
  for (const row of rows) {
    const key = `${row.source}/${row.library}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { source: row.source, library: row.library, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return [...groups]
    .map(([key, group]) => ({ key, source: group.source, library: group.library, rows: group.rows.sort((a, b) => collator.compare(a.name, b.name)) }))
    .sort((a, b) => Number(b.source === MINE) - Number(a.source === MINE) || collator.compare(a.library, b.library) || a.source.localeCompare(b.source));
}

/** A symbol or footprint as a component names it, `library:name`, split at the first colon; null for one without a library. */
export function splitRef(ref: string): { library: string; name: string } | null {
  const colon = ref.indexOf(':');
  return colon <= 0 || colon === ref.length - 1 ? null : { library: ref.slice(0, colon), name: ref.slice(colon + 1) };
}

/**
 * A built-in component as the user's own: `PcbComponent`'s values, for `dictToNestedPo`. `ids` gives the drawing id of the user's
 * copy of each symbol and footprint the component names (`library:name`).
 * - A package is named by its footprint; two of one name, from two libraries, take " (2)".
 * - A pin on several pads is a row per pad.
 * - `Upstream` names the part it copies: the server sets the source and licence from its own index (D8).
 */
export function componentValues(component: PackComponent, library: string, upstream: string, ids: ReadonlyMap<string, string>): Record<string, unknown> {
  const packages: { name: string; choice: PackComponent['footprints'][number] }[] = [];
  for (const choice of component.footprints) {
    const base = splitRef(choice.footprint)?.name ?? choice.footprint;
    let name = base;
    for (let n = 2; packages.some((p) => p.name === name); n++) name = `${base} (${n})`;
    packages.push({ name, choice });
  }
  return {
    Name: component.name,
    Prefix: component.prefix || 'U',
    Library: library,
    Description: component.description || null,
    Datasheet: component.datasheet || null,
    Gates: component.gates.map((gate) => ({ Name: gate.name, Symbol: ids.get(gate.symbol) ?? null })),
    Footprints: packages.map(({ name, choice }) => ({ Name: name, Footprint: ids.get(choice.footprint) ?? null })),
    PinPads: packages.flatMap(({ name, choice }) => choice.pinPads.flatMap((map) => map.pads.map((pad) => ({ Package: name, Gate: map.gate, Pin: map.pin, Pad: pad })))),
    Parameters: component.parameters.map((parameter) => ({ Name: parameter.name, Value: parameter.value })),
    Upstream: upstream,
  };
}

/** The pack file of a source's library, or undefined when the packs have none. */
export const fileOf = (files: readonly PackFile[], source: string, library: string): PackFile | undefined =>
  files.find((file) => file.source === source && file.library === library);

/** What a copy needs that the user has: an own part per built-in one it was copied from. */
export interface MyCopies {
  readonly symbols: ReadonlyMap<string, string>;
  readonly footprints: ReadonlyMap<string, string>;
  readonly components: ReadonlyMap<string, string>;
}

/** The user's copies by the built-in part each copies: drawing keys for the symbols and footprints, ids for the components. */
export function copiesOf(rows: readonly PartRow[]): MyCopies {
  const of = (kind: PartKind) => new Map(rows.filter((row) => row.kind === kind && row.upstream !== null && row.id !== null).map((row) => [row.upstream!, row.id!] as const));
  return { symbols: of('symbol'), footprints: of('footprint'), components: of('component') };
}

/** How many symbols, footprints and components the user has, and may have (`GET /api/mercator/library/pcb-usage`). */
export interface PcbUsage {
  readonly symbols: { readonly count: number; readonly max: number };
  readonly footprints: { readonly count: number; readonly max: number };
  readonly components: { readonly count: number; readonly max: number };
}

/** What a copy or an import makes. */
export interface PartsNeeded {
  readonly symbols: number;
  readonly footprints: number;
  readonly components: number;
}

/** The first kind that `needed` does not fit, with the room it has; null when it all fits (D24: refused before it starts). */
export function overQuota(usage: PcbUsage, needed: PartsNeeded): { kind: keyof PartsNeeded; room: number; needed: number } | null {
  for (const kind of ['symbols', 'footprints', 'components'] as const) {
    const room = Math.max(0, usage[kind].max - usage[kind].count);
    if (needed[kind] > room) return { kind, room, needed: needed[kind] };
  }
  return null;
}
