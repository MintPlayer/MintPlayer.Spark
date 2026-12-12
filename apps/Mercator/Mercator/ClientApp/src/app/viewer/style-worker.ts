import { recordKeyValues, STYLE_APP, type Draft, type RecordObject, type RecordValue } from '@mintplayer/mercator-cad';
import { itemReasonKey, type StyleItem, type StyleLayerData, type StyleLayerSettings } from '@mintplayer/mercator-snap';
import type { StyleRow } from './style-protocol';

// The worker's pure side of style drawings (docs/mercator_styles_symbols_PRD.md D23, M3): what its layer records say, and
// the Styles panel's rows. The reading of the cells and the commands' application stay in view.worker.ts, which owns the
// drawing's state.

/** The handles of an APPID table's records with their names, from the table's own record (`byName` and `items`). */
export function appIdHandlesOf(table: RecordObject | undefined): Map<string, string> {
  const names = new Map<string, string>();
  if (table === undefined) return names;
  const byName = table['byName'];
  const items = Array.isArray(table['items']) ? (table['items'] as RecordValue[]) : [];
  const pairs = byName !== null && typeof byName === 'object' && !Array.isArray(byName) && Array.isArray(byName['$m']) ? (byName['$m'] as [RecordValue, RecordValue][]) : [];
  for (const [name, index] of pairs) {
    const item = typeof index === 'number' ? items[index] : undefined;
    if (typeof name === 'string' && item !== null && typeof item === 'object' && !Array.isArray(item) && typeof item['$h'] === 'string') names.set(item['$h'], name);
  }
  return names;
}

/** The layers of the head as the items' source (`StyleLayerData`): each with its MERCATOR_STYLE pairs. */
export function styleLayersOf(layerRecords: ReadonlyMap<string, RecordObject>, appIds: ReadonlyMap<string, string>): StyleLayerData[] {
  const layers: StyleLayerData[] = [];
  for (const [handle, record] of layerRecords) {
    if (record.$t !== 'Layer' || typeof record['name'] !== 'string') continue;
    layers.push({ handle, name: record['name'], settings: recordKeyValues(record, STYLE_APP, appIds) });
  }
  return layers;
}

/** A layer's item settings as the dialog edits them; null for a layer that is no item. */
export function settingsOf(record: RecordObject, appIds: ReadonlyMap<string, string>): StyleLayerSettings | null {
  const values = recordKeyValues(record, STYLE_APP, appIds);
  const kind = values.get('kind');
  if (kind !== 'symbol' && kind !== 'lineStyle' && kind !== 'pattern') return null;
  const size = values.get('size') === 'print' ? 'print' : 'world';
  const display = values.get('display');
  return {
    kind,
    size,
    display: display === 'fixed' || display === 'printedMin' ? display : 'printed',
    rotatable: values.get('rotatable') === true,
    north: values.get('north') === true,
  };
}

/** Grows a box [minX, minY, maxX, maxY] by a point. */
function grow(box: [number, number, number, number] | null, x: number, y: number): [number, number, number, number] {
  return box === null ? [x, y, x, y] : [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
}

/** The extent of a shape (an arc and an ellipse by their whole circle, which only widens the box to zoom to). */
function boxOf(draft: Draft, box: [number, number, number, number] | null): [number, number, number, number] | null {
  switch (draft.kind) {
    case 'point':
      return grow(box, draft.at[0], draft.at[1]);
    case 'line':
      return grow(grow(box, draft.from[0], draft.from[1]), draft.to[0], draft.to[1]);
    case 'circle':
    case 'arc':
      return grow(grow(box, draft.center[0] - draft.radius, draft.center[1] - draft.radius), draft.center[0] + draft.radius, draft.center[1] + draft.radius);
    case 'polyline':
      return draft.vertices.reduce((acc, v) => grow(acc, v[0], v[1]), box);
    case 'ellipse': {
      const reach = Math.hypot(draft.major[0], draft.major[1]);
      return grow(grow(box, draft.center[0] - reach, draft.center[1] - reach), draft.center[0] + reach, draft.center[1] + reach);
    }
    case 'spline':
      return draft.fit.reduce((acc, p) => grow(acc, p[0], p[1]), box);
    default:
      return box;
  }
}

/** The Styles panel's row of an item: its state, the reason it is not offered when it fails, and where it is. */
export function styleRowOf(item: StyleItem): StyleRow {
  let box: [number, number, number, number] | null = null;
  for (const [x, y] of [...item.hotspots, ...item.snapPoints]) box = grow(box, x, y);
  for (const shape of item.shapes) box = boxOf(shape.draft, box);
  return {
    key: item.key,
    name: item.name,
    layer: item.layer,
    kind: item.kind,
    size: item.size,
    display: item.display,
    rotatable: item.rotatable,
    north: item.north,
    hotspots: item.hotspots.length,
    snapPoints: item.snapPoints.length,
    shapes: item.shapes.length,
    invalid: item.invalid === null ? null : itemReasonKey(item.invalid),
    box,
  };
}
