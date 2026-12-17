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
  /** A built-in footprint's package key (the package catalogue, D30), `''` for any other part. */
  readonly packageKey: string;
  /** A chip's land kind (resistor, capacitor, ...), `''` otherwise. */
  readonly landKind: string;
  /** The land pattern's variant (nominal, hand-solder, density-a, ...), `''` without a package. */
  readonly variant: string;
  /** An own part's drawing key or component id; null for a built-in part. */
  readonly id: string | null;
  /** The built-in part an own part was copied from (`source/library:name`), or null. */
  readonly upstream: string | null;
  /**
   * The version of a built-in part (the pack build's hash of it); null for an own part. #903, D28.
   */
  readonly hash: string | null;
  /**
   * The version of the origin an own copy stands at (the hash the pack had when it was copied or last updated), or null: a copy
   * made before the stamp existed, "version unknown". Always null for a built-in part.
   */
  readonly upstreamVersion: string | null;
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
    packageKey: entry.packageKey ?? '',
    landKind: entry.landKind ?? '',
    variant: entry.variant ?? '',
    id: null,
    upstream: null,
    hash: entry.hash || null,
    upstreamVersion: null,
    text: textOf(entry.name, entry.description, entry.keywords, entry.library),
  };
}

/** One of the user's own parts. */
export interface OwnPart {
  readonly id: string;
  readonly name: string;
  readonly library?: string | null;
  readonly upstream?: string | null;
  readonly upstreamVersion?: string | null;
  readonly description?: string | null;
}

/** An own part's row. */
export function ownRow(kind: PartKind, part: OwnPart): PartRow {
  const library = part.library ?? '';
  const description = part.description ?? '';
  return {
    kind,
    source: MINE,
    library,
    name: part.name,
    description,
    keywords: '',
    packageKey: '',
    landKind: '',
    variant: '',
    id: part.id,
    upstream: part.upstream ?? null,
    hash: null,
    upstreamVersion: part.upstreamVersion || null,
    text: textOf(part.name, description, library),
  };
}

/**
 * How a copy stands against its origin in the packs (#903, D28): `current` has the origin's version, `newer` means the packs
 * have a newer one, `unknown` is a copy made before versions were stamped (nothing to compare), `missing` is an origin the packs no
 * longer have, and `none` is a part that is no copy.
 */
export type OriginStatus = 'none' | 'current' | 'newer' | 'unknown' | 'missing';

/** A built-in part's version by kind and `source/library:name`: what a copy's stamp is compared with. */
export function packVersions(rows: readonly PartRow[]): ReadonlyMap<string, string> {
  return new Map(rows.filter((row) => row.source !== MINE && row.hash !== null).map((row) => [`${row.kind} ${upstreamOf(row.source, row.library, row.name)}`, row.hash!] as const));
}

/** Where an own part stands against its origin, given {@link packVersions}. */
export function originStatus(row: PartRow, versions: ReadonlyMap<string, string>): OriginStatus {
  if (row.source !== MINE || row.upstream === null) return 'none';
  const current = versions.get(`${row.kind} ${row.upstream}`);
  if (current === undefined) return 'missing';
  if (row.upstreamVersion === null) return 'unknown';
  return row.upstreamVersion === current ? 'current' : 'newer';
}

/** The user's copies that the packs have a newer version of, by the page's count: "LibrePCB has a newer version of 3 of your parts". */
export function newerCopies(rows: readonly PartRow[], versions: ReadonlyMap<string, string>): PartRow[] {
  return rows.filter((row) => originStatus(row, versions) === 'newer');
}

/** A built-in part's reference split, `source/library:name` (as `PcbKinds.TryUpstream`): the library has no colon, the name may. Null for another reference. */
export function splitUpstream(upstream: string): { source: string; library: string; name: string } | null {
  const slash = upstream.indexOf('/');
  const colon = upstream.indexOf(':', slash + 1);
  if (slash <= 0 || colon <= slash + 1 || colon === upstream.length - 1) return null;
  return { source: upstream.slice(0, slash), library: upstream.slice(slash + 1, colon), name: upstream.slice(colon + 1) };
}

/** The source of a copy's origin (`librepcb` of `librepcb/Lib:name`), or null for a part that is no copy. */
export function sourceOfUpstream(upstream: string | null): string | null {
  const slash = upstream?.indexOf('/') ?? -1;
  return upstream === null || slash <= 0 ? null : upstream.slice(0, slash);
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

/** A footprint choice of a component, as the variant the user picks (D14): the land pattern, and the LibrePCB device it is for. */
export interface ComponentVariant {
  /** Its place among the component's footprint choices. */
  readonly index: number;
  /** `library:name`. */
  readonly footprint: string;
  /** The device ("LED 5mm red, vertical"), '' for a KiCad component. */
  readonly device: string;
  /** What the picker shows: the device and the land pattern, or the land pattern alone. */
  readonly label: string;
  /**
   * Set on a footprint offered to a component that names none (D15, #901): true when its pad count is the symbols' pin count,
   * false for a footprint the filters match by name only, offered when none fits.
   */
  readonly fits?: boolean;
}

/**
 * The component with `footprint` (`library:name`) as its one choice, for a KiCad component that names none (D15, #901): each pin goes
 * to the pad of its number, as KiCad's reader maps them. `symbols` gives each gate's symbol (by the gate's `library:name`).
 */
export function withFootprint(component: PackComponent, footprint: string, symbols: ReadonlyMap<string, { readonly pins: readonly { readonly number: string }[] }>): PackComponent {
  const pinPads = component.gates.flatMap((gate) => {
    const numbers = [...new Set((symbols.get(gate.symbol)?.pins ?? []).map((pin) => pin.number).filter((number) => number !== ''))];
    return numbers.map((pin) => ({ gate: gate.name, pin, pads: [pin] }));
  });
  return { ...component, footprints: [{ footprint, pinPads, device: '' }] } as PackComponent;
}

/** A component's variants: one per footprint choice, the default (first) first. */
export function componentVariants(component: PackComponent): ComponentVariant[] {
  return component.footprints.map((choice, index) => {
    const device = choice.device ?? '';
    const name = splitRef(choice.footprint)?.name ?? choice.footprint;
    return { index, footprint: choice.footprint, device, label: device === '' ? name : `${device} · ${name}` };
  });
}

/** The component with the one footprint choice the user wants (D14): its copy brings that land pattern only, not every variant. */
export function withVariant(component: PackComponent, index: number): PackComponent {
  const choice = component.footprints[index];
  return choice === undefined ? component : ({ ...component, footprints: [choice] } as PackComponent);
}

/**
 * A built-in component as the user's own: `PcbComponent`'s values, for `dictToNestedPo`. `ids` gives the drawing id of the user's
 * copy of each symbol and footprint the component names (`library:name`).
 * - A package is named by its footprint; two of one name, from two libraries, take " (2)".
 * - A pin on several pads is a row per pad.
 * - `Upstream` names the part it copies: the server sets the source and licence from its own index (D8). `UpstreamVersion` is the
 *   pack's hash of it (#903, D28).
 */
export function componentValues(
  component: PackComponent,
  library: string,
  upstream: string,
  ids: ReadonlyMap<string, string>,
  upstreamVersion: string | null = null,
): Record<string, unknown> {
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
    UpstreamVersion: upstreamVersion,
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
