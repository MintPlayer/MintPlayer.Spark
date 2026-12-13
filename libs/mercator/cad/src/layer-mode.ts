import type { Command } from './edits';
import { LAYER_APP } from './mercator-xdata';
import { recordKeyValues, withRecordKeyValues } from './record-xdata';
import type { RecordObject } from './records';

// A layer's four states (docs/mercator_styles_symbols_PRD.md D14, D43), as the layer's record holds them. They are
// "a trivial mapping" to what DWG and DXF have (the owner, Q13b):
//
//   Edit     no flag
//   Snap     Locked
//   Frozen   Locked, plus MERCATOR_LAYER xdata `noSnap` (AutoCAD has no layer that is shown but not snappable)
//   Hidden   Frozen; read from Off or Frozen (the two ways a file hides a layer)
//
// Drawn, snapped to, and picked/selected/edited, per state, are the renderer's and the snap library's business.

/** A layer's state: what a user may do with it. */
export type LayerMode = 'edit' | 'snap' | 'frozen' | 'hidden';

/** The layer record's `flags` bits (LayerFlags): frozen, and locked. */
const FROZEN = 1;
const LOCKED = 4;

/** The key of the LAYER_APP group that tells Frozen from Snap. */
export const NO_SNAP = 'noSnap';

/**
 * The state of a layer record. A layer that is off, or frozen, is Hidden; a locked one is Snap, or Frozen with `noSnap`; any
 * other is Edit. `appIds` maps the APPID table's handles to names, for xdata whose group refers to its application id.
 */
export function layerModeOf(record: RecordObject, appIds?: ReadonlyMap<string, string>): LayerMode {
  const flags = typeof record['flags'] === 'number' ? record['flags'] : 0;
  if (record['isOn'] === false || (flags & FROZEN) !== 0) return 'hidden';
  if ((flags & LOCKED) === 0) return 'edit';
  return recordKeyValues(record, LAYER_APP, appIds).get(NO_SNAP) === true ? 'frozen' : 'snap';
}

/**
 * The command that sets a layer's state, or null when the layer has it already (an untouched layer keeps its flags as they
 * were read, D32 of the main PRD). Only the frozen and locked bits change, the layer comes back on, and `noSnap` is written
 * for Frozen and taken away otherwise; every other flag and every other application's xdata stays. `handle` and `record`
 * are the layer's.
 */
export function layerModeCommand(name: string, handle: string, record: RecordObject, mode: LayerMode, appIds?: ReadonlyMap<string, string>): Command | null {
  if (layerModeOf(record, appIds) === mode) return null;
  const rest = (typeof record['flags'] === 'number' ? record['flags'] : 0) & ~(FROZEN | LOCKED);
  const flags = rest | (mode === 'hidden' ? FROZEN : 0) | (mode === 'snap' || mode === 'frozen' ? LOCKED : 0);
  // Only `noSnap`: the layer may hold a survey point's labels too, which its data say (`POINT_LABEL_KEY`).
  const values = new Map(recordKeyValues(record, LAYER_APP, appIds));
  if (mode === 'frozen') values.set(NO_SNAP, true);
  else values.delete(NO_SNAP);
  const changed = withRecordKeyValues(record, LAYER_APP, values, appIds);
  if (flags === 0) delete changed['flags'];
  else changed['flags'] = flags;
  delete changed['isOn'];
  return {
    name,
    operations: [{ op: 'put', handle, record: changed }],
    inverses: [{ op: 'put', handle, record }],
  };
}
