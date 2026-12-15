import {
  arrowBlockEntities,
  arrowBlockName,
  arrowKindOf,
  defaultDimStyle,
  overrideRecordsOf,
  overridesFromCad,
  rebuildDimension,
  overridesToCad,
  type DimensionData,
  type DimStyle,
  type DimStyleNames,
} from '@mintplayer/mercator-annotate';
import { Color, DimensionOverrides, dimensionOverridesOf, referenceKey, setDimensionOverrides, type Command, type Dimension, type RecordObject } from '@mintplayer/mercator-cad';
import {
  currentDimStyleCommand,
  dimStyleChangeCommand,
  dimStyleCreateCommand,
  dimStyleRemovePlan,
  dimStyleRenameCommand,
  rebuildAfterChange,
  withMeasurement,
  type DimensionChange,
  type DimStyleOp,
} from '@mintplayer/mercator-snap';
import { placedCopies } from '../../styles/placed-copies';
import { HEAD_PLACE, hexOf, type StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { ensureBlocks } from './anonymous-blocks';
import { Work } from './apply-annotate';
import { dimStyleOfDocument, rewrite, type DimensionContext } from './apply-dimensions';
import { scanDimensions, type FoundDimension } from './dimension-scan';

// The dimension styles of the drawing as one command (annotation PRD D1, D4, D28, M10): the DIMSTYLE records made, changed, renamed and
// removed, the current style ($DIMSTYLE), and the dimensions of a changed style built again in the same undo step. Sizes are the style's
// own, in drawing units as the file has them (the form shows them in mm on paper by the unit: `toPaperMm`); the text style, the arrow
// blocks and the units go along in the record. The planners are in snap's `dim-style-records.ts`; this reads what they need over the cells.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

const capital = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** The handle of the style a dimension's records name (the current style for a dimension that names none). */
const styleHandleOf = (found: FoundDimension, current: string | undefined): string | undefined => referenceKey(found.copy.records[0][1]['style']) ?? current;

/** How many dimensions and leaders use each style, by style handle, over every cell. */
export async function dimStyleUses(host: StylesHost): Promise<Map<string, number>> {
  const uses = new Map<string, number>();
  const kinds = ['DimensionLinear', 'DimensionAligned', 'DimensionAngular2Line', 'DimensionAngular3Pt', 'DimensionRadius', 'DimensionDiameter', 'DimensionOrdinate', 'DimensionArc', 'Leader'];
  const copies = await placedCopies(
    host,
    kinds.map((kind) => `"${kind}"`),
    (record) => kinds.includes(String(record.$t)),
  );
  for (const { records } of copies) {
    const handle = referenceKey(records[0][1]['style']);
    if (handle !== undefined) uses.set(handle, (uses.get(handle) ?? 0) + 1);
  }
  return uses;
}

interface Entry {
  handle: string;
  record: RecordObject;
  style: DimStyle;
}

/** Applies the ops of the styles' form as one command. The dimensions of a changed style are built again in it. */
export async function applyDimStyles(host: StylesHost, request: ModifyRequest, ops: readonly DimStyleOp[], context: DimensionContext): Promise<boolean> {
  const { view } = host;
  const work = new Work(host, request, context);
  const document = work.document;
  const name = request.name;
  const tableHandle = hexOf(document.dimensionStyles.handle);
  const tableRecord = view.builder.record(tableHandle);
  if (tableRecord === undefined) return false;
  // The table and its entries as the ops before this one left them.
  const local = new Map<string, RecordObject>([[tableHandle, tableRecord]]);
  const entries = new Map<string, Entry>();
  for (const style of document.dimensionStyles.entries()) {
    const handle = hexOf(style.handle);
    const record = view.builder.record(handle);
    if (record === undefined) continue;
    local.set(handle, record);
    entries.set(style.name.toUpperCase(), { handle, record, style: dimStyleOfDocument(document, style.name) });
  }
  const names: DimStyleNames = {
    textStyle: (text) => {
      const found = work.document.textStyles.get(text);
      return found === null ? null : hexOf(found.handle);
    },
    block: (block) => {
      const found = work.document.blockRecords.get(block);
      return found === null ? null : hexOf(found.handle);
    },
  };
  /** The header record as the edits so far leave it (read from the builder, which the host shares with the session). */
  const headerOf = (): RecordObject | undefined => view.builder.currentRecords().head.document['header'] as RecordObject | undefined;
  const table = (): [string, RecordObject] => [tableHandle, local.get(tableHandle) as RecordObject];
  let current = document.header.currentDimensionStyleName;
  const changed = new Set<string>();
  const take = (made: Command): void => {
    for (const operation of made.operations) {
      if (operation.op === 'put') local.set(operation.handle, operation.record);
      else if (operation.op === 'remove') local.delete(operation.handle);
      if (operation.op !== 'header') view.saves.loaded(operation.handle, HEAD_PLACE);
    }
    work.join(made);
  };
  const refuse = (reason: string): void => {
    work.said.push(`dimStyle${capital(reason)}`);
  };
  /** The arrow blocks a style names that the drawing lacks, made as the builder defines them. */
  const arrows = (style: DimStyle): void => {
    for (const block of [style.dimblk, style.dimblk1, style.dimblk2, style.dimldrblk]) {
      if (block === '' || work.document.blockRecords.get(block) !== null) continue;
      const kind = arrowKindOf(block);
      if (kind === 'user') continue;
      const shapes = arrowBlockEntities(kind);
      if (shapes !== null) ensureBlocks(work, new Map([[arrowBlockName(kind), shapes]]));
    }
  };
  const uses = await dimStyleUses(host);

  for (const op of ops) {
    if (op.op === 'create') {
      const base = (op.from === null ? undefined : entries.get(op.from.toUpperCase())) ?? entries.get('STANDARD') ?? [...entries.values()][0];
      const style: DimStyle = { ...(base?.style ?? defaultDimStyle), ...op.changes, name: op.name };
      arrows(style);
      const handle = view.seed.take();
      const made = dimStyleCreateCommand(name, table(), op.name, base?.record ?? null, base?.style ?? null, style, handle, names);
      if ('refused' in made) {
        refuse(`name${capital(made.refused)}`);
        continue;
      }
      take(made);
      view.saves.placed(hexOf(handle), HEAD_PLACE);
      entries.set(op.name.toUpperCase(), { handle: hexOf(handle), record: local.get(hexOf(handle)) as RecordObject, style });
    } else if (op.op === 'change') {
      const entry = entries.get(op.name.toUpperCase());
      if (entry === undefined) {
        refuse('unknown');
        continue;
      }
      const style: DimStyle = { ...entry.style, ...op.changes, name: entry.style.name };
      arrows(style);
      take(dimStyleChangeCommand(name, [entry.handle, entry.record], entry.style, style, names));
      entries.set(op.name.toUpperCase(), { handle: entry.handle, record: local.get(entry.handle) as RecordObject, style });
      changed.add(entry.handle);
    } else if (op.op === 'rename') {
      const entry = entries.get(op.name.toUpperCase());
      if (entry === undefined) {
        refuse('unknown');
        continue;
      }
      const made = dimStyleRenameCommand(name, table(), [entry.handle, entry.record], op.to);
      if ('refused' in made) {
        refuse(made.refused === 'standard' ? 'standard' : `name${capital(made.refused)}`);
        continue;
      }
      take(made);
      entries.delete(op.name.toUpperCase());
      entries.set(op.to.toUpperCase(), { handle: entry.handle, record: local.get(entry.handle) as RecordObject, style: { ...entry.style, name: op.to } });
      // The header names the current style: it follows the rename.
      if (current.toUpperCase() === op.name.toUpperCase()) {
        current = op.to;
        take(currentDimStyleCommand(name, headerOf(), op.to));
      }
    } else if (op.op === 'remove') {
      const entry = entries.get(op.name.toUpperCase());
      if (entry === undefined) {
        refuse('unknown');
        continue;
      }
      // A dimension, a leader or another style that names it keeps it.
      const byStyles = [...local].filter(([handle, record]) => handle !== entry.handle && record.$t === 'DimensionStyle' && JSON.stringify(record).includes(`"$h":"${entry.handle}"`)).length;
      const made = dimStyleRemovePlan(name, table(), [entry.handle, entry.record], current, (uses.get(entry.handle) ?? 0) + byStyles);
      if ('refused' in made) refuse(made.refused);
      else {
        take(made);
        entries.delete(op.name.toUpperCase());
      }
    } else {
      const entry = entries.get(op.name.toUpperCase());
      if (entry === undefined) {
        refuse('unknown');
        continue;
      }
      take(currentDimStyleCommand(name, headerOf(), entry.style.name));
      current = entry.style.name;
    }
  }

  // The dimensions of a changed style are built again by our rules from the new style, in the same step (D28): the notice is said once.
  if (changed.size > 0) {
    for (const found of await scanDimensions(host)) {
      const handle = styleHandleOf(found, entries.get(current.toUpperCase())?.handle);
      const entry = [...entries.values()].find((candidate) => candidate.handle === handle);
      if (handle === undefined || entry === undefined || !changed.has(handle)) continue;
      const next = { ...found.data, style: entry.style };
      const result = rebuildAfterChange(next, next, { kind: 'style', name: entry.style.name }, undefined, context.annot);
      if (looksDifferentAfter(found, context)) context.onLooksDifferent?.();
      await rewrite(work, found, withMeasurement(next), result.result);
    }
  }
  if (work.command.operations.length === 0) {
    await host.applyEdit([], [], performance.now(), [], work.said);
    return true;
  }
  await work.finish();
  return true;
}

/**
 * Whether building the dimension again by our rules changes how it looks (D28): the old block, read back against the dimension as it is,
 * is not what our rules make of it. A style change builds the block from the new style (the user asks for that), but the notice is for
 * the drawing's old blocks that our rules do not reproduce, said once per drawing by the worker.
 */
const looksDifferentAfter = (found: FoundDimension, context: DimensionContext): boolean => {
  const stored = found.data.storedBlock;
  return stored !== undefined && stored.length > 0 && rebuildDimension(found.data, stored, context.annot).looksDifferent;
};

const OVERRIDE_NAMES = { dimtxsty: 'style', dimblk: 'arrowBlock', dimblk1: 'dimArrow1', dimblk2: 'dimArrow2', dimldrblk: 'leaderArrow' } as const;

/**
 * Gives a dimension its own overrides: `merged` is the whole set it keeps (the DSTYLE xdata). Returns the records the builder reads them from,
 * or undefined for none. A dimension on a sheet is made this way (paper sizes, DIMLFAC), so a rebuild reads the same and AutoCAD shows the same.
 */
export function writeOverrides(work: Work, entity: Dimension, merged: Partial<DimStyle>): DimensionData['styleOverrides'] {
  const { document } = work;
  const { codes, values } = overridesToCad(merged);
  const overrides = new DimensionOverrides();
  for (const code of codes) overrides.mark(code);
  for (const [field, value] of Object.entries(values)) {
    const target = overrides.values as unknown as Record<string, unknown>;
    target[field] = field.endsWith('Color') ? Color.fromIndex(Number(value)) : value;
  }
  for (const [key, field] of Object.entries(OVERRIDE_NAMES)) {
    const wanted = merged[key as keyof DimStyle];
    if (typeof wanted !== 'string' || wanted === '') continue;
    (overrides.values as unknown as Record<string, unknown>)[field] = field === 'style' ? document.textStyles.get(wanted) : document.blockRecords.get(wanted);
  }
  work.register();
  setDimensionOverrides(entity, document, overrides);
  return codes.length === 0 ? undefined : overrideRecordsOf(merged);
}

/**
 * DIMSTYLE's "apply" and a dimension's own overrides: the dimension names another style, or has its overrides (the DSTYLE xdata) set;
 * its block is built again from the style (the user asks for our rules, so the old block is not read).
 */
export async function restyle(work: Work, context: DimensionContext, found: FoundDimension, change: Extract<DimensionChange, { kind: 'style' | 'overrides' }>): Promise<void> {
  const { document } = work;
  const entity = found.copy.entity as Dimension;
  let style = found.data.style;
  let overridesAfter: DimensionData['styleOverrides'];
  if (change.kind === 'style') {
    const named = document.dimensionStyles.get(change.name);
    if (named === null) {
      work.said.push('dimStyleUnknown');
      return;
    }
    entity.style = named;
    style = dimStyleOfDocument(document, change.name);
  } else {
    const kept = overridesFromCad(dimensionOverridesOf(entity, document));
    const merged: Partial<DimStyle> = change.overrides === null ? {} : { ...kept, ...change.overrides };
    overridesAfter = writeOverrides(work, entity, merged);
  }
  const next = { ...found.data, style, ...(change.kind === 'overrides' ? { styleOverrides: overridesAfter } : {}) };
  const result = rebuildAfterChange(next, next, change, undefined, context.annot);
  if (looksDifferentAfter(found, context)) context.onLooksDifferent?.();
  await rewrite(work, found, withMeasurement(next), result.result);
}
