import { dimStyleRecordPatch, type DimStyle, type DimStyleNames } from '@mintplayer/mercator-annotate';
import {
  entryCommand,
  entryDeleteCommand,
  headerCommand,
  layerNameRefusal,
  type Command,
  type LayerNameRefusal,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { entryRenameCommand } from './entry-rename';

// Dimension styles as records (annotation PRD D4, M10): making, changing, renaming and removing the DIMSTYLE records of the drawing and
// setting the current one ($DIMSTYLE), the way `text-styles.ts` does for text styles. A style's variables go through `DIM_STYLE_CAD`
// (the annotate library), the one table the reader of a record uses too, so what is written is read back as it was.

/** Why a style cannot be removed or made. */
export type DimStyleRefusal = LayerNameRefusal | 'unknown' | 'standard' | 'current' | 'inUse';

/** The record of a style: `base` (a style of the drawing, or its first) gives the members the style does not hold; the table is the owner. */
export function dimStyleRecord(table: string, name: string, base: RecordObject | null, baseStyle: DimStyle | null, style: DimStyle, names: DimStyleNames): RecordObject {
  const record: RecordObject = { ...(base ?? { $t: 'DimensionStyle' }) };
  delete record['xDictionary'];
  delete record['reactors'];
  record['name'] = name;
  record['owner'] = { $h: table };
  return withVariables(record, baseStyle, style, names);
}

/** The record with the members that differ between `before` and `after` set (all of them without `before`). */
export function withVariables(record: RecordObject, before: DimStyle | null, after: DimStyle, names: DimStyleNames): RecordObject {
  const changed: RecordObject = { ...record };
  for (const [member, value] of Object.entries(dimStyleRecordPatch(before, after, names))) {
    if (value === null) delete changed[member];
    else changed[member] = value;
  }
  return changed;
}

/** The command that makes a style. `baseStyle` is what `base` holds as a style (null: write every variable). */
export function dimStyleCreateCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  name: string,
  base: RecordObject | null,
  baseStyle: DimStyle | null,
  style: DimStyle,
  handle: number,
  names: DimStyleNames,
): Command | { readonly refused: LayerNameRefusal } {
  return entryCommand(commandName, table, dimStyleRecord(table[0], name, base, baseStyle, style, names), handle);
}

/** The command that changes a style's variables. Every dimension that uses the style has to be built again (the worker does it). */
export function dimStyleChangeCommand(commandName: string, current: readonly [string, RecordObject], before: DimStyle, after: DimStyle, names: DimStyleNames): Command {
  return {
    name: commandName,
    operations: [{ op: 'put', handle: current[0], record: withVariables(current[1], before, after, names) }],
    inverses: [{ op: 'put', handle: current[0], record: current[1] }],
  };
}

/** Renames a style; the dimensions that name it by its record keep it. `Standard` cannot be renamed, as in AutoCAD. */
export function dimStyleRenameCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  current: readonly [string, RecordObject],
  newName: string,
): Command | { readonly refused: LayerNameRefusal | 'standard' } {
  if (String(current[1]['name'] ?? '').toUpperCase() === 'STANDARD') return { refused: 'standard' };
  return entryRenameCommand(commandName, table, current, newName, layerNameRefusal);
}

/**
 * Removes a style when nothing uses it: not `Standard`, not the current one, and `uses` (the dimensions, leaders and other styles that
 * name it, counted over every cell) is 0.
 */
export function dimStyleRemovePlan(
  commandName: string,
  table: readonly [string, RecordObject],
  current: readonly [string, RecordObject],
  currentName: string,
  uses: number,
): Command | { readonly refused: DimStyleRefusal } {
  const name = String(current[1]['name'] ?? '').toUpperCase();
  if (name === 'STANDARD') return { refused: 'standard' };
  if (name === currentName.toUpperCase()) return { refused: 'current' };
  if (uses > 0) return { refused: 'inUse' };
  return entryDeleteCommand(commandName, table, current[0], current[1]);
}

/** Sets the current dimension style ($DIMSTYLE): a member of the header. */
export const currentDimStyleCommand = (commandName: string, header: RecordObject | undefined, name: string): Command => headerCommand(commandName, header, { currentDimensionStyleName: name }, []);
