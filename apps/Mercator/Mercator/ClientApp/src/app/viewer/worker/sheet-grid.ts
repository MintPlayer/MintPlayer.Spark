import { Insert, Line, transformEntity, translation, XYZ, type Entity, type RecordObject } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { isPcbDesign, settleOnGrid, type SheetItem } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';
import { connectionPoints, isBus, isSchematicItem, isWire, samePoint, sheetItems } from './pcb-sheet';

// The worker's side of the sheet's grid (docs/mercator_pcb_followups_PRD.md D32): what MOVE, COPY, a turn, a grip, a stretch, the
// Properties window and a paste leave on a design's sheet goes to the grid before its command is made, so one undo takes back both.

/** A shape as an edit leaves it, with the records it had before; none for one that is new. */
export interface EditedShape {
  readonly records: readonly (readonly [string, RecordObject])[];
  readonly entity: Entity;
}

const isLine = (entity: Entity): entity is Line => isWire(entity) || isBus(entity);

/** A sheet's shape as the grid sees it. */
function itemOf(entity: Entity): SheetItem {
  if (isLine(entity)) return { kind: 'line', points: [[entity.startPoint.x, entity.startPoint.y], [entity.endPoint.x, entity.endPoint.y]], anchor: [entity.startPoint.x, entity.startPoint.y] };
  const at = entity instanceof Insert ? entity.insertPoint : (entity as unknown as { readonly location: XYZ }).location;
  return { kind: 'whole', points: connectionPoints(entity), anchor: [at.x, at.y] };
}

function stayed(before: SheetItem, now: SheetItem): boolean {
  return samePoint(before.anchor, now.anchor) && before.points.length === now.points.length && before.points.every((point, i) => samePoint(point, now.points[i]));
}

/**
 * Puts the schematic shapes among `edited` that moved on the grid of the sheet `owner`, in the shapes themselves. Nothing on a board, in a
 * drawing that is no design, or for a shape that stayed where it was: a value typed on a part does not move it. `copies`: they are all new,
 * and what they were copied from stands.
 */
export async function settleOnSheet(host: StylesHost, owner: string, edited: readonly EditedShape[], copies: boolean): Promise<void> {
  const { view } = host;
  if (!view.sheetOwners.has(owner) || !isPcbDesign(view.builder.entities([]).document)) return;

  // Where the whole items of the edit joined before it: the wires that end there follow them, and hold nothing in its place.
  const left: Vec2[] = [];
  const moved: { entity: Entity; item: SheetItem }[] = [];
  for (const { records, entity } of edited) {
    if (!isSchematicItem(entity)) continue;
    const item = itemOf(entity);
    if (!copies) {
      const before = itemOf(view.builder.detached(records)[0] as Entity);
      if (stayed(before, item)) continue;
      if (before.kind === 'whole') left.push(...before.points);
    }
    moved.push({ entity, item });
  }
  if (moved.length === 0) return;

  const inEdit = new Set(copies ? [] : edited.map(({ records }) => records[0]?.[0]));
  const standing = [...(await sheetItems(host, owner))].filter(([handle]) => !inEdit.has(handle)).map(([, { entity }]) => entity);
  const follows = (point: Vec2): boolean => left.some((other) => samePoint(other, point));
  const wires = standing.filter(isWire).map((wire): [Vec2, Vec2] => [[wire.startPoint.x, wire.startPoint.y], [wire.endPoint.x, wire.endPoint.y]]).filter((ends) => !ends.some(follows));
  const points = [...standing.filter((entity) => !isWire(entity)).flatMap(connectionPoints), ...wires.flat()];

  settleOnGrid(moved.map(({ item }) => item), { points, wires }).forEach((to, i) => {
    const { entity } = moved[i];
    if (to.kind === 'line') {
      const line = entity as Line;
      const [[x0, y0], [x1, y1]] = to.ends;
      line.startPoint = new XYZ(x0, y0, line.startPoint.z);
      line.endPoint = new XYZ(x1, y1, line.endPoint.z);
    } else if (to.by[0] !== 0 || to.by[1] !== 0) transformEntity(entity, translation(to.by[0], to.by[1]));
  });
}
