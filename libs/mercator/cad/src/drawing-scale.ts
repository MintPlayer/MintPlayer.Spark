import { CadDictionary } from './generated/cadobject';
import type { CadDocument } from './generated/document';
import { DictionaryVariable, Scale } from './generated/objects/smallobjects';
import type { Command, Operation } from './edits';
import { entryOf, entryTarget, pairsOf, withPairs } from './groups';
import type { RecordObject, RecordValue } from './records';

// The drawing's scale, 1:n (docs/mercator_styles_symbols_PRD.md D29, S3). It is kept where AutoCAD keeps its annotation
// scale: CANNOSCALE is a DICTIONARYVAR (a record of the root dictionary's AcDbVariableDictionary) holding the scale's
// name, "1:500", and the scale itself is a SCALE object of that name in ACAD_SCALELIST. Our model holds both, and the DWG
// and DXF writers and readers round-trip both (drawing-scale.test.ts). The header has no $CANNOSCALE: AutoCAD keeps none
// there either. The scale is edited as records, so it is one undoable command like any other.

/** The scale a drawing has when it keeps none: Pythagoras' import default. */
export const DEFAULT_DRAWING_SCALE = 500;

/** The root dictionary's entry for the variable dictionary, and the variable's and the list's names. */
export const VARIABLE_DICTIONARY = 'AcDbVariableDictionary';
export const SCALE_VARIABLE = 'CANNOSCALE';
export const SCALE_LIST = 'ACAD_SCALELIST';

type Records = ReadonlyMap<string, RecordObject>;

const sameName = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** The name of the scale 1:n, as AutoCAD names it. */
export const scaleNameOf = (n: number): string => `1:${n}`;

/** The n of a scale named "1:n"; null for any other name. */
function scaleFromName(name: string): number | null {
  const match = /^\s*1\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(name);
  const n = match === null ? NaN : Number(match[1]);
  return n > 0 && Number.isFinite(n) ? n : null;
}

/** The record a dictionary holds under a name: its handle and record. */
function entryNamed(records: Records, dictionary: RecordObject, name: string): [string, RecordObject] | null {
  for (const [, entry] of pairsOf(dictionary)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || typeof entry['key'] !== 'string' || !sameName(entry['key'], name)) continue;
    const target = entryTarget(entry);
    const record = target === undefined ? undefined : records.get(target);
    if (target !== undefined && record !== undefined) return [target, record];
  }
  return null;
}

/**
 * Gives a drawing that is being made the scale 1:`scale`, as {@link drawingScaleCommand} does for one that is open. Its dimension styles
 * keep their sizes on paper, as they do when the app changes the scale; it has no other shapes of a size on paper yet.
 */
export function setDrawingScale(document: CadDocument, scale: number): void {
  const root = document.rootDictionary;
  if (root === null) throw new Error('The drawing has no root dictionary.');
  const dictionary = (name: string): CadDictionary => {
    const known = root.get(name);
    if (known instanceof CadDictionary) return known;
    const made = new CadDictionary();
    made.handle = document.header.handleSeed++;
    root.add(name, made);
    return made;
  };
  const name = scaleNameOf(scale);
  const variables = dictionary(VARIABLE_DICTIONARY);
  const known = variables.get(SCALE_VARIABLE);
  const old = (known instanceof DictionaryVariable ? scaleFromName(known.value) : null) ?? DEFAULT_DRAWING_SCALE;
  // 0 is "fit to the view", which is drawn as 1.
  for (const style of document.dimensionStyles.entries()) style.scaleFactor = ((style.scaleFactor > 0 ? style.scaleFactor : 1) * scale) / old;
  if (known instanceof DictionaryVariable) known.value = name;
  else {
    const variable = new DictionaryVariable();
    variable.handle = document.header.handleSeed++;
    variable.value = name;
    variables.add(SCALE_VARIABLE, variable);
  }
  const list = dictionary(SCALE_LIST);
  if (list.get(name) !== null) return;
  const entry = new Scale();
  entry.handle = document.header.handleSeed++;
  entry.paperUnits = 1;
  entry.drawingUnits = scale;
  list.add(name, entry);
}

/** The drawing's scale n (1:n): its CANNOSCALE when that is a 1:n name, else {@link DEFAULT_DRAWING_SCALE}. */
export function drawingScaleOf(records: Iterable<readonly [string, RecordObject]>, root: string): number {
  const all = new Map(records);
  const dictionary = all.get(root);
  const variables = dictionary === undefined ? null : entryNamed(all, dictionary, VARIABLE_DICTIONARY);
  const variable = variables === null ? null : entryNamed(all, variables[1], SCALE_VARIABLE);
  const value = variable?.[1]['value'];
  return (typeof value === 'string' ? scaleFromName(value) : null) ?? DEFAULT_DRAWING_SCALE;
}

/**
 * The command that sets the drawing's scale to 1:`scale`, or null when it is that already: CANNOSCALE changes (made, with
 * its variable dictionary, when the drawing has none), and the scale joins ACAD_SCALELIST when the list lacks it (the list
 * is made too when absent). `take` gives the handle of each new record, in the order they are made; call it only for
 * records the command makes. Throws for a scale that is not a positive number.
 */
export function drawingScaleCommand(
  name: string,
  records: Iterable<readonly [string, RecordObject]>,
  root: string,
  scale: number,
  take: () => number,
): Command | null {
  if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`A drawing scale is a positive number, not ${scale}.`);
  const all: Records = new Map(records);
  const rootRecord = all.get(root);
  if (rootRecord === undefined) throw new Error(`The drawing has no root dictionary ${root}.`);
  const scaleName = scaleNameOf(scale);
  const key = (handle: number): string => handle.toString(16).toUpperCase();

  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  // A record put by the command: its inverse removes it when it is new, and puts the old one back when it is not.
  const put = (handle: string, record: RecordObject, old: RecordObject | undefined): void => {
    operations.push({ op: 'put', handle, record });
    inverses.unshift(old === undefined ? { op: 'remove', handle } : { op: 'put', handle, record: old });
  };
  let currentRoot = rootRecord;
  const addEntry = (entryName: string, handle: string): void => {
    const changed = withPairs(currentRoot, [...pairsOf(currentRoot), entryOf(entryName, handle)]);
    put(root, changed, rootRecord);
    currentRoot = changed;
  };

  let variables = entryNamed(all, rootRecord, VARIABLE_DICTIONARY);
  if (variables === null) {
    const handle = key(take());
    const record: RecordObject = { $t: 'CadDictionary', owner: { $h: root }, name: VARIABLE_DICTIONARY };
    put(handle, record, undefined);
    addEntry(VARIABLE_DICTIONARY, handle);
    variables = [handle, record];
  }
  const variable = entryNamed(all, variables[1], SCALE_VARIABLE);
  if (variable === null) {
    const handle = key(take());
    put(handle, { $t: 'DictionaryVariable', owner: { $h: variables[0] }, name: SCALE_VARIABLE, value: scaleName }, undefined);
    const changed = withPairs(variables[1], [...pairsOf(variables[1]), entryOf(SCALE_VARIABLE, handle)]);
    put(variables[0], changed, all.get(variables[0]));
  } else if (variable[1]['value'] !== scaleName) {
    put(variable[0], { ...variable[1], value: scaleName }, variable[1]);
  }

  let list = entryNamed(all, currentRoot, SCALE_LIST);
  if (list === null) {
    const handle = key(take());
    const record: RecordObject = { $t: 'CadDictionary', owner: { $h: root }, name: SCALE_LIST };
    put(handle, record, undefined);
    addEntry(SCALE_LIST, handle);
    list = [handle, record];
  }
  if (entryNamed(all, list[1], scaleName) === null) {
    const handle = key(take());
    const entry: RecordValue = { $t: 'Scale', owner: { $h: list[0] }, name: scaleName, drawingUnits: scale, paperUnits: 1 };
    put(handle, entry as RecordObject, undefined);
    put(list[0], withPairs(list[1], [...pairsOf(list[1]), entryOf(scaleName, handle)]), all.get(list[0]));
  }
  return operations.length === 0 ? null : { name, operations, inverses };
}
