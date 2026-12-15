import { Dimension } from '@mintplayer/mercator-cad';
import { dimensionGripChange, findGrip, type DimensionChange, type Modification, type PropertyChange } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';

// A dimension changed by its grips or its rows in the properties panel (annotation PRD D5, D28): the change is the dimension's own
// op, so its block is built again with the look the old block had. The generic grip and property code would change the fields and
// leave the block as it was. Only when every selected shape is a dimension and every change is one of a dimension's (otherwise the
// generic path takes it).

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

/** The rows of a dimension that change its definition, by key. The value is what the panel wrote. */
function changeOfRow(change: PropertyChange, text: readonly [number, number]): DimensionChange | null {
  const value = change.value;
  switch (change.key) {
    case 'dimensionText':
      return typeof value === 'string' ? (value === '' || value === '<>' ? { kind: 'measured' } : { kind: 'text', text: value }) : null;
    case 'dimensionTextX':
      return typeof value === 'number' && Number.isFinite(value) ? { kind: 'moveText', at: [value, text[1]] } : null;
    case 'dimensionTextY':
      return typeof value === 'number' && Number.isFinite(value) ? { kind: 'moveText', at: [text[0], value] } : null;
    case 'dimensionTextMoved':
      return value === false ? { kind: 'resetText' } : null;
    case 'dimensionFlipFirst':
      return typeof value === 'boolean' ? { kind: 'flipArrows', which: 1 } : null;
    case 'dimensionFlipSecond':
      return typeof value === 'boolean' ? { kind: 'flipArrows', which: 2 } : null;
    default:
      return null;
  }
}

/** The changes per dimension of a grip or properties modification; null when this is not only a dimension's edit. */
export async function dimensionEditsOf(host: StylesHost, request: ModifyRequest, change: Modification): Promise<{ readonly handle: string; readonly changes: readonly DimensionChange[] }[] | null> {
  if (change.kind !== 'grip' && change.kind !== 'properties') return null;
  if (request.entities.length === 0) return null;
  const found = await host.readShapes(request.entities, false);
  if (found.length !== request.entities.length || !found.every(({ entity }) => entity instanceof Dimension)) return null;
  const edits: { handle: string; changes: DimensionChange[] }[] = [];
  for (const { entity, records } of found) {
    const dimension = entity as Dimension;
    const handle = records[0][0];
    if (change.kind === 'grip') {
      if (change.copy) return null;
      const changes: DimensionChange[] = [];
      for (const move of change.grips.filter((grip) => grip.handle === handle)) {
        const grip = findGrip(dimension, move.at);
        const one = grip === null ? null : dimensionGripChange(grip, move.to);
        if (one === null) return null;
        changes.push(one);
      }
      if (changes.length > 0) edits.push({ handle, changes });
    } else {
      const text: readonly [number, number] = [dimension.textMiddlePoint.x, dimension.textMiddlePoint.y];
      const changes: DimensionChange[] = [];
      for (const row of change.changes) {
        const one = changeOfRow(row, text);
        if (one === null) return null;
        changes.push(one);
      }
      edits.push({ handle, changes });
    }
  }
  return edits.length === 0 ? null : edits;
}
