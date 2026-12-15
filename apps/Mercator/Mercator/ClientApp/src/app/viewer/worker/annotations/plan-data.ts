import { Insert } from '@mintplayer/mercator-cad';
import { planFactsOf, staleTables, TABLE_OPTIONS_KEY, tableOptionsFromXData, type PlanArrow, type PlanData, type PlanParcel, type PlanPlace, type StoredTable, type TableSources } from '@mintplayer/mercator-snap';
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

/** The whole `PlanData`: the facts of the title block and Mercator's objects, the parcels, the table of coordinates, the arrows and bars of the views, and the typed numbers. */
export async function planDataOf(
  host: StylesHost,
  input: { readonly parcels: readonly ParcelRead[]; readonly coordinateSystem: string | null; readonly isNew?: (handle: string) => boolean; readonly sources: TableSources | null; readonly drawingUnitMeters: number },
): Promise<PlanData> {
  const facts = planFactsOf(await planSources(host, input.coordinateSystem));
  const stored = await storedTables(host);
  const coordinates = stored.find(({ table }) => table.kind === 'coordinates');
  const stale = input.sources === null || coordinates === undefined ? [] : staleTables([coordinates.table], input.sources);
  const panel = await typedNumberPanel(host, input.drawingUnitMeters);
  return {
    facts,
    parcels: planParcelsOf(input.parcels, await labelKeys(host), input.isNew),
    coordinateTable: coordinates === undefined ? null : { id: coordinates.table.id, matches: stale.length === 0, place: coordinates.place },
    arrows: arrowsOf(stored, input.sources),
    unsettledTyped: panel.rows.filter((row) => row.marked).map((row) => row.id),
  };
}

/**
 * The north arrows and scale bars that belong to a view (sheets round): one is stale when its view is gone, or when the view's scale or turn
 * is not what it was made with. Without the drawing's views to compare with (`sources` null) none is called stale, never guessed.
 */
function arrowsOf(stored: readonly StoredWithPlace[], sources: TableSources | null): PlanArrow[] {
  if (sources === null) return [];
  return stored.flatMap(({ table, place }): PlanArrow[] => {
    if (table.kind !== 'north' && table.kind !== 'scaleBar') return [];
    if (table.followView === null) return [];
    const gone = sources.view(table.followView) === null;
    return [{ kind: table.kind, ...place, stale: gone || staleTables([table], sources).length > 0 }];
  });
}

interface StoredWithPlace {
  readonly table: StoredTable;
  readonly place: PlanPlace;
}

/** Every table, legend, north arrow and scale bar the drawing holds, with where it stands (its insert, and the sheet it is on). */
async function storedTables(host: StylesHost): Promise<StoredWithPlace[]> {
  const found = await carrying(host, TABLE_ID);
  return found.flatMap(({ copy, values }): StoredWithPlace[] => {
    const text = values.get(TABLE_OPTIONS_KEY);
    const kept = tableOptionsFromXData(typeof text === 'string' ? text : undefined);
    if (kept === null) return [];
    const id = String(values.get(TABLE_ID));
    const handle = copy.records[0][0];
    const cell = host.view.saves.cellOf(handle);
    const insert = copy.entity instanceof Insert ? ([copy.entity.insertPoint.x, copy.entity.insertPoint.y] as const) : null;
    const place: PlanPlace = { handle, at: insert, sheet: typeof cell === 'string' ? cell.split(':')[0] : null };
    if (kept.kind === 'coordinates') return [{ table: { kind: 'coordinates', id, key: String(values.get('tableKey') ?? ''), options: kept.options, rows: [] }, place }];
    if (kept.kind === 'north' || kept.kind === 'scaleBar') return [{ table: { kind: kept.kind, id, options: kept.options, followView: kept.followView } as StoredTable, place }];
    return [];
  });
}
