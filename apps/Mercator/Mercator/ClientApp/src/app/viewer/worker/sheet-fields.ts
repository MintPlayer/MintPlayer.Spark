import { Insert, replaceCommand, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { attributeDefinitionsOf, fieldOf, fieldValues, fillValues, sheetsOf } from '@mintplayer/mercator-snap';
import { emptyCommand, type StylesHost } from '../styles/styles-host';
import { allInserts, numberInsert, placeAdded } from './annotation-modify';

// The fields of the sheets (annotation PRD D9, D11): a sheet's number, name and the count of sheets are in title blocks as attributes
// that fill themselves in. A sheet made, renamed, moved or deleted changes them, and they change in the same undo step.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * What a sheet is: its place among the sheets from 1, its name, and how many there are. A sheet just made from a template also knows the scale
 * of its view and the drawing's coordinate system, so the title block's fields for them fill in too (annotation PRD D11, D24).
 */
export interface SheetPlace {
  readonly number: number;
  readonly name: string;
  readonly count: number;
  readonly scale?: number | null;
  readonly coordinateSystem?: string | null;
}

/** What each sheet is after a plan, by its paper block's handle key. */
export function sheetPlaces(document: CadDocument): Map<string, SheetPlace> {
  const sheets = sheetsOf(document);
  const places = new Map<string, SheetPlace>();
  sheets.forEach((layout, i) => {
    if (layout.associatedBlock !== null) places.set(hex(layout.associatedBlock.handle), { number: i + 1, name: layout.name, count: sheets.length });
  });
  return places;
}

/**
 * The command that gives the inserts on the sheets the fields they now have: only the sheet fields (number, name, count); the other
 * fields keep their text, as the context says nothing of them. Empty when no insert has such a field or nothing changes.
 */
export async function sheetFieldsCommand(host: StylesHost, name: string, places: ReadonlyMap<string, SheetPlace>): Promise<Command> {
  const copies = await allInserts(host);
  const changed = [];
  for (const copy of copies) {
    const insert = copy.entity as Insert;
    const place = places.get(hex((insert.owner?.handle ?? 0) as number));
    if (place === undefined || insert.block === null) continue;
    const fields = attributeDefinitionsOf(insert.block).map((definition) => ({ tag: definition.tagName, field: fieldOf(definition) }));
    const values = fieldValues(fields, { scale: place.scale ?? null, date: new Date(), coordinateSystem: place.coordinateSystem ?? null, drawingName: null, sheetNumber: place.number, sheetName: place.name, sheetCount: place.count });
    // Only what is a sheet field: a scale, a date or a coordinate system has no value in this context, so it is left out above.
    const same = [...values].every(([tag, value]) => insert.attributes.find((attribute) => attribute.tagName.toUpperCase() === tag.toUpperCase())?.value === value);
    if (values.size === 0 || same) continue;
    fillValues(insert, values);
    numberInsert(insert, () => host.view.seed.take());
    changed.push(copy);
  }
  if (changed.length === 0) return emptyCommand(name);
  const command = replaceCommand(name, changed);
  placeAdded(host, changed, command);
  return command;
}
