import type { SimulationSource } from '@mintplayer/mercator-snap';
import { dictToNestedPo, type EntityType, type EntityTypeResolver, type PersistentObject, type PersistentObjectAttribute } from '@mintplayer/ng-spark/models';

// A PcbComponent's lists as the "Pins and pads" panel reads and writes them (docs/mercator_pcb_PRD.md §5.4 L7). Spark sends an AsDetail
// list as nested objects (`attribute.objects`), one attribute per column; a reference column carries the drawing's name as its
// breadcrumb.

/** A gate: its name, and the symbol drawing it is shown as, by id and name. */
export interface ComponentGate {
  readonly name: string;
  readonly symbol: string | null;
  readonly symbolName: string | null;
}

/** A package: its name, and its footprint drawing, by id and name. The first is the default (D19). */
export interface ComponentPackage {
  readonly name: string;
  readonly footprint: string | null;
  readonly footprintName: string | null;
}

/** One row of the pin-to-pad map: in a package, a gate's pin on a pad. */
export interface PackageRow {
  readonly package: string;
  readonly gate: string;
  readonly pin: string;
  readonly pad: string;
}

/** The row type of the map, as the model names it. */
export const PIN_PAD_TYPE = 'Mercator.Entities.PcbComponentPinPad';

/**
 * Finds a row type by its CLR name as Spark's own edit page does: the parent's `detailTypes` first, the catalogue second. A row type
 * has no Query right of its own, so `/spark/types` leaves it out and only its parent carries it (#385). Found by hand (2026-12-17):
 * with the catalogue alone, every list of a new component was stored empty.
 */
export function rowTypeResolver(parent: EntityType, catalogue: readonly EntityType[]): EntityTypeResolver {
  return (clrType) => parent.detailTypes?.find((type) => type.clrType === clrType) ?? catalogue.find((type) => type.clrType === clrType);
}

const text = (value: unknown): string => (typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value));

/** A nested object's column: its value as text, and its breadcrumb (a reference's target, by name). */
function column(row: PersistentObject, name: string): { value: string; breadcrumb: string | null } {
  const attribute = row.attributes?.find((candidate) => candidate.name === name);
  return { value: text(attribute?.value), breadcrumb: attribute?.breadcrumb ?? null };
}

const rows = (item: PersistentObject, name: string): readonly PersistentObject[] => item.attributes.find((attribute) => attribute.name === name)?.objects ?? [];

/** The component's gates, in order. */
export function gatesOf(item: PersistentObject): ComponentGate[] {
  return rows(item, 'Gates').map((row) => {
    const symbol = column(row, 'Symbol');
    return { name: column(row, 'Name').value, symbol: symbol.value === '' ? null : symbol.value, symbolName: symbol.breadcrumb };
  });
}

/** The component's packages, in order: the first is the default. */
export function packagesOf(item: PersistentObject): ComponentPackage[] {
  return rows(item, 'Footprints').map((row) => {
    const footprint = column(row, 'Footprint');
    return { name: column(row, 'Name').value, footprint: footprint.value === '' ? null : footprint.value, footprintName: footprint.breadcrumb };
  });
}

/** The component's parameters (the value, the part number), in order. */
export function parametersOf(item: PersistentObject): { name: string; value: string }[] {
  return rows(item, 'Parameters').map((row) => ({ name: column(row, 'Name').value, value: column(row, 'Value').value }));
}

/** The component's pin-to-pad map, every package's. */
export function pinPadsOf(item: PersistentObject): PackageRow[] {
  return rows(item, 'PinPads').map((row) => ({
    package: column(row, 'Package').value,
    gate: column(row, 'Gate').value,
    pin: column(row, 'Pin').value,
    pad: column(row, 'Pad').value,
  }));
}

/**
 * The PinPads attribute to save, holding `map`: the loaded attribute with its rows replaced. Every row goes as a new one, since a
 * row's place in the map is all it is; Spark replaces the list with what it is sent. An update sends only this attribute, so the
 * others keep what they have (the mapper leaves an attribute it is not sent alone).
 */
export function pinPadsAttribute(item: PersistentObject, map: readonly PackageRow[], rowType: EntityType, resolve: EntityTypeResolver): PersistentObjectAttribute {
  const loaded = item.attributes.find((attribute) => attribute.name === 'PinPads');
  if (loaded === undefined) throw new Error('The component has no PinPads attribute.');
  return {
    ...loaded,
    value: null,
    object: null,
    objects: map.map((row) => dictToNestedPo({ Package: row.package, Gate: row.gate, Pin: row.pin, Pad: row.pad }, rowType, resolve)),
    asDetailType: loaded.asDetailType ?? PIN_PAD_TYPE,
    isValueChanged: true,
  };
}

/** A row as one text, to compare maps by. */
const rowText = (row: PackageRow): string => [row.package, row.gate, row.pin, row.pad].join('\u0000');

/** Whether two maps hold the same rows, in whatever order: a row's place says nothing. */
export function sameMap(a: readonly PackageRow[], b: readonly PackageRow[]): boolean {
  if (a.length !== b.length) return false;
  const left = a.map(rowText).sort();
  const right = b.map(rowText).sort();
  return left.every((text, i) => text === right[i]);
}

/** The map with one package's rows replaced by `rows`, the other packages' kept as they are. */
export function withPackage(map: readonly PackageRow[], name: string, rows: readonly { gate: string; pin: string; pad: string }[]): PackageRow[] {
  return [...map.filter((row) => row.package !== name), ...rows.map((row) => ({ package: name, gate: row.gate, pin: row.pin, pad: row.pad }))];
}

/** The pads a text names: numbers separated by commas or spaces, each once, in the order typed. */
export function padsTyped(typed: string): string[] {
  const pads: string[] = [];
  for (const pad of typed.split(/[\s,;]+/u)) if (pad !== '' && !pads.includes(pad)) pads.push(pad);
  return pads;
}

const SIMULATION = 'Simulation';

/** The component's own simulation model (docs/mercator_simulation_PRD.md D20); undefined when it has none, and for a text that no window of ours wrote. */
export function simulationOfItem(item: PersistentObject): SimulationSource | undefined {
  const stored = item.attributes.find((attribute) => attribute.name === SIMULATION)?.value;
  if (typeof stored !== 'string' || stored === '') return undefined;
  try {
    const { kind, part, settings, pins, text } = JSON.parse(stored) as Omit<SimulationSource, 'pins'> & { pins: { unit: number; node: string; gate: string; number: string }[] };
    return { kind, part, settings, pins: pins.map(({ unit, node, gate, number }) => ({ unit, node, gate, pin: number })), text: text ? { ...text, libraryId: item.id } : null };
  } catch {
    return undefined;
  }
}

/** The attribute with a model in it, as the server checks it (PcbSimulationText); null when the component has that model already. */
export function simulationAttribute(item: PersistentObject, source: SimulationSource): PersistentObjectAttribute | null {
  const loaded = item.attributes.find((attribute) => attribute.name === SIMULATION);
  if (loaded === undefined) throw new Error('The component has no Simulation attribute.');
  const value = simulationValue(source);
  return loaded.value === value ? null : { ...loaded, value, isValueChanged: true };
}

/** A model as the component's Simulation attribute holds it. */
export function simulationValue({ kind, part, settings, pins, text }: SimulationSource): string {
  return JSON.stringify({
    kind,
    part,
    settings: settings.map(({ name, value: set }) => ({ name, value: set })),
    pins: pins.map(({ unit, node, gate, pin }) => ({ unit, node, gate, number: pin })),
    text: text ? { name: text.name, entry: text.entry, text: text.text } : null,
  });
}
