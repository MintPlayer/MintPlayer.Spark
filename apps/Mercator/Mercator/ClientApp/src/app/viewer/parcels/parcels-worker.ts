import { Circle, entityRecordHandles, isSurveyPoint, LwPolyline, newEntitiesCommand, numberParts, ownersOf, Polyline3D, replaceCommand, type Command, type Entity } from '@mintplayer/mercator-cad';
import { drawingUnitOf } from '@mintplayer/mercator-core';
import { layerModeOf } from '@mintplayer/mercator-render';
import { divideShape, type Modification, type ParcelShape, type SelectedEntity } from '@mintplayer/mercator-snap';
import { nameCorners, ringMeasure } from '@mintplayer/mercator-survey';
import { joined, type StylesHost } from '../styles/styles-host';

const handleOf = (entity: { readonly owner: { readonly handle: number } | null }): string => (entity.owner === null ? '' : entity.owner.handle.toString(16).toUpperCase());
import type { ParcelRead, ParcelsLeftOut, ParcelsViewRequest } from './parcels.protocol';

// The parcels in the worker (docs/mercator_surveying_PRD.md D23, D24): which of the shapes are parcels and what their corners are
// called, and the division of a parcel into closed shapes.

/** A corner is on a survey point within a millimetre (F5). */
const ON_POINT_METRES = 0.001;

const hexOf = (handle: number): string => handle.toString(16).toUpperCase();

/** Whether a flat or a 3D polyline is closed. */
const isClosedParcel = (entity: LwPolyline | Polyline3D): boolean => (entity instanceof Polyline3D ? entity.isClosed() : entity.isClosed);

/** The parcels among the shapes the user chose: closed polylines of some area. A circle is none, nor is anything else. */
export async function readParcels(host: StylesHost, request: Extract<ParcelsViewRequest, { type: 'readParcels' }>): Promise<void> {
  const { parcels, leftOut } = await parcelsOfShapes(host, request.entities);
  host.post({ type: 'parcelsRead', seq: request.seq, parcels, leftOut });
}

/** The same, for another reader than the parcels' form: the check before plotting reads the parcels of the plan (annotation PRD D12). */
export async function parcelsOfShapes(host: StylesHost, entities: readonly SelectedEntity[]): Promise<{ parcels: ParcelRead[]; leftOut: ParcelsLeftOut }> {
  const { view } = host;
  await view.points.read();
  const found = await host.readShapes(entities, false);
  const wanted = new Set(entities.map((entity) => entity.handle));
  let open = 0;
  let circles = 0;
  let other = Math.max(0, wanted.size - found.length);
  const shapes: { handle: string; owner: string; corners: { x: number; y: number; bulge: number }[] }[] = [];
  for (const { entity } of found) {
    // The points on the corners are selected along with their parcel, and give the corners their names: nothing is left out.
    if (isSurveyPoint(entity)) continue;
    if (entity instanceof Circle) circles++;
    else if (!(entity instanceof LwPolyline || entity instanceof Polyline3D)) other++;
    else if (!isClosedParcel(entity)) open++;
    else {
      // A 3D polyline's area is its plan area, as a flat one's (docs/mercator_leftovers_PRD.md D32).
      const corners =
        entity instanceof Polyline3D
          ? entity.vertices.map((vertex) => ({ x: vertex.location.x, y: vertex.location.y, bulge: 0 }))
          : entity.vertices.map((vertex) => ({ x: vertex.location.x, y: vertex.location.y, bulge: vertex.bulge }));
      if (corners.length < 2 || ringMeasure(corners).area <= 0) other++;
      else shapes.push({ handle: hexOf(entity.handle), owner: handleOf(entity), corners });
    }
  }
  // In the order they were drawn, whatever the order they were selected in: the same parcel is A each time.
  shapes.sort((a, b) => Number.parseInt(a.handle, 16) - Number.parseInt(b.handle, 16));
  const tolerance = ON_POINT_METRES / drawingUnitOf(view.styles.insUnits).metresPerUnit;
  const owner = shapes[0]?.owner ?? '';
  const points = view.points.index
    .all()
    .filter((point) => point.owner === owner)
    .map((point) => ({ number: point.number, x: point.x, y: point.y }));
  const names = nameCorners(
    shapes.map((shape) => shape.corners.map((c): [number, number] => [c.x, c.y])),
    points,
    tolerance,
  );
  const parcels: ParcelRead[] = shapes.map((shape, i) => ({ handle: shape.handle, corners: shape.corners.map((c, k) => ({ ...c, name: names[i][k] })) }));
  const leftOut: ParcelsLeftOut = { open, circles, other };
  return { parcels, leftOut };
}

/**
 * DIVIDEPARCEL's change: the one closed polyline becomes a closed polyline for every ring, as one undoable command. The first keeps
 * the handle, the layer, the style and the data; the others are copies under new handles that keep the layer and the style. A
 * plane (associative hatch) on the parcel follows by what the planes do whenever their boundary changes (`associated`): it is
 * made again, or stands alone when its boundary no longer closes round it.
 */
export async function divideParcel(
  host: StylesHost,
  request: { readonly name: string; readonly owner: string; readonly entities: readonly SelectedEntity[] },
  { rings }: Extract<Modification, { kind: 'divide' }>,
): Promise<void> {
  const started = performance.now();
  const { view } = host;
  const said: string[] = [];
  const done = (): Promise<void> => host.applyEdit([], [], started, [], said);
  const [found] = await host.readShapes(request.entities, true);
  if (found === undefined) return done();
  const original = found.entity as Entity;
  if (!(original instanceof LwPolyline || original instanceof Polyline3D) || !isClosedParcel(original)) {
    said.push('divideNotPolyline');
    return done();
  }
  // Only a shape on a layer in the Edit state changes (styles PRD D43).
  if (original.layer === null || layerModeOf(original.layer) !== 'edit') {
    said.push('divideLocked');
    return done();
  }
  const { records } = found;
  const shapes = divideShape(rings, (index) => view.builder.detached(records, index === 0 ? undefined : new Map(records.map(([key]) => [key, view.seed.take()])))[0] as ParcelShape);
  if (shapes.length === 0) return done();
  // A 3D polyline's new corners have no handle yet.
  for (const piece of shapes) numberParts(piece, view.seed);

  let command: Command = replaceCommand(request.name, [{ records, entity: shapes[0] }]);
  const added = shapes.slice(1);
  if (added.length > 0) {
    const adding = newEntitiesCommand(request.name, added);
    command = joined(command, adding);
    const { document } = view.builder.entities([]);
    for (const owner of new Set(added.map(handleOf))) {
      const own = added.filter((shape) => handleOf(shape) === owner);
      const handles = new Set(own.flatMap((shape) => entityRecordHandles(shape)));
      host.placeNew(owner, document, own, adding.operations.filter((operation) => handles.has(operation.handle ?? '')));
    }
  }
  const whole = host.recorded(await host.associated(request.owner, command));
  said.push(`divided:${shapes.length}`);
  await host.applyEdit(whole.operations, ownersOf(whole), started, [], said);
}
