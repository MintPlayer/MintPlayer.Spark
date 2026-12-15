import { Insert, replaceCommand, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { attributeDefinitionsOf, fieldOf, fieldValues, fillValues, sheetsOf, type FieldContext } from '@mintplayer/mercator-snap';
import { emptyCommand, type StylesHost } from '../styles/styles-host';
import { allInserts, numberInsert, placeAdded } from './annotation-modify';

// The fields of the sheets (annotation PRD D9, D11): a sheet's number, name and the count of sheets are in title blocks as attributes
// that fill themselves in. A sheet made, renamed, moved or deleted changes them, and they change in the same undo step.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * What a sheet is: its place among the sheets from 1, its name, and how many there are. A sheet just made from a template also knows the scale
 * of its view, the drawing's coordinate system and the day, so the title block's fields for them fill in too (annotation PRD D11, D24).
 */
export interface SheetPlace {
  readonly number: number;
  readonly name: string;
  readonly count: number;
  readonly scale?: number | null;
  readonly coordinateSystem?: string | null;
  /** The day of a sheet just made. Absent, the date fields keep their text: renaming a sheet changes no plan's date (D43). */
  readonly date?: Date;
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
 * The command that gives the inserts on the sheets the fields they now have: the sheet fields (number, name, count), and the scale,
 * coordinate system and date of a sheet just made. The other fields keep their text, as the context says nothing of them. Empty when no
 * insert has such a field or nothing changes.
 */
export async function sheetFieldsCommand(host: StylesHost, name: string, places: ReadonlyMap<string, SheetPlace>): Promise<Command> {
  return fieldsCommand(host, name, (sheet) => {
    const place = places.get(sheet);
    if (place === undefined) return null;
    return {
      scale: place.scale ?? null,
      date: place.date ?? null,
      coordinateSystem: place.coordinateSystem ?? null,
      drawingName: null,
      sheetNumber: place.number,
      sheetName: place.name,
      sheetCount: place.count,
    };
  });
}

/**
 * The command that gives the title blocks on the sheet `sheet` the scale 1:`scale` (annotation PRD D42): a change of the sheet's first view's
 * scale, which is the sheet's. Only their scale fields change.
 */
export async function sheetScaleCommand(host: StylesHost, name: string, sheet: string, scale: number): Promise<Command> {
  return fieldsCommand(host, name, (owner) =>
    owner === sheet ? { scale, date: null, coordinateSystem: null, drawingName: null, sheetNumber: null, sheetName: null, sheetCount: null } : null,
  );
}

/** The inserts whose fields `contextOf` (by the handle of the block they stand in; null: none) gives another text, with those texts. */
async function fieldsCommand(host: StylesHost, name: string, contextOf: (owner: string) => FieldContext | null): Promise<Command> {
  const copies = await allInserts(host);
  const changed = [];
  for (const copy of copies) {
    const insert = copy.entity as Insert;
    const context = contextOf(hex((insert.owner?.handle ?? 0) as number));
    if (context === null || insert.block === null) continue;
    const fields = attributeDefinitionsOf(insert.block).map((definition) => ({ tag: definition.tagName, field: fieldOf(definition) }));
    // A value the context lacks is left out, so its attribute keeps its text.
    const values = fieldValues(fields, context);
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
