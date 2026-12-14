import { planFactsOf, staleTables, TABLE_OPTIONS_KEY, tableOptionsFromXData, type PlanData, type PlanParcel, type StoredTable, type TableSources } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../../styles/styles-host';
import type { ParcelRead } from '../../parcels/parcels.protocol';
import { carrying, LABEL_KEY, TABLE_ID } from './apply-annotate';
import { typedNumberPanel } from './dimension-scan';
import { planSources } from './plot-sources';

// The data of the check before plotting (D12, F3), from what the drawing holds. Only what the drawing says is read: whether a parcel
// is new, what it is called, the area it shows and the source of its boundary are not stored anywhere yet, so they stay "not known"
// (a new parcel is then not assumed) and the check lists them for a person to look at.

/** What a parcel's corners and sides have as labels (the keys `<line>:corner:<i>` and `<line>:seg:<i>` of D7), for `labelled`. */
export async function labelKeys(host: StylesHost): Promise<ReadonlySet<string>> {
  const found = await carrying(host, LABEL_KEY);
  return new Set(found.map(({ values }) => String(values.get(LABEL_KEY))));
}

/** The parcels as the plan shows them. `isNew` says which parcels are new (the surveyor's decision; none when it is not given). */
export function planParcelsOf(reads: readonly ParcelRead[], labels: ReadonlySet<string>, isNew: (handle: string) => boolean = () => false): PlanParcel[] {
  return reads.map((read) => ({
    id: read.handle,
    isNew: isNew(read.handle),
    name: null,
    shownArea: null,
    closed: true,
    corners: read.corners.map((corner, i) => ({
      at: [corner.x, corner.y] as const,
      name: corner.name === '' ? null : corner.name,
      labelled: labels.has(`${read.handle}:corner:${i}`),
      bulge: corner.bulge,
      sideLabelled: labels.has(`${read.handle}:seg:${i}`),
    })),
    sourceNamed: null,
    existing: !isNew(read.handle),
  }));
}

/** The whole `PlanData`: the facts of the title block and Mercator's objects, the parcels, the table of coordinates and the typed numbers. */
export async function planDataOf(
  host: StylesHost,
  input: { readonly parcels: readonly ParcelRead[]; readonly coordinateSystem: string | null; readonly isNew?: (handle: string) => boolean; readonly sources: TableSources | null; readonly drawingUnitMeters: number },
): Promise<PlanData> {
  const facts = planFactsOf(await planSources(host, input.coordinateSystem));
  const stored = await storedTables(host);
  const coordinates = stored.find((table) => table.kind === 'coordinates');
  const stale = input.sources === null || coordinates === undefined ? [] : staleTables([coordinates], input.sources);
  const panel = await typedNumberPanel(host, input.drawingUnitMeters);
  return {
    facts,
    parcels: planParcelsOf(input.parcels, await labelKeys(host), input.isNew),
    coordinateTable: coordinates === undefined ? null : { id: coordinates.id, matches: stale.length === 0 },
    unsettledTyped: panel.rows.filter((row) => row.marked).map((row) => row.id),
  };
}

async function storedTables(host: StylesHost): Promise<StoredTable[]> {
  const found = await carrying(host, TABLE_ID);
  return found.flatMap(({ values }) => {
    const text = values.get(TABLE_OPTIONS_KEY);
    const kept = tableOptionsFromXData(typeof text === 'string' ? text : undefined);
    return kept?.kind === 'coordinates' ? [{ kind: 'coordinates' as const, id: String(values.get(TABLE_ID)), key: String(values.get('tableKey') ?? ''), options: kept.options, rows: [] }] : [];
  });
}
