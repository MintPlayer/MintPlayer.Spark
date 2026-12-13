import { cornersFrom, inNumberOrder, ownersOf, pointsOnCorners, renumber, replaceCommand, setSurveyPoint, type Entity, type IndexedPoint, type Insert } from '@mintplayer/mercator-cad';
import { layerModeOf } from '@mintplayer/mercator-render';
import { vertexSlots, type Modification, type SelectedEntity } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';

// RENUMBER in the worker (docs/mercator_surveying_PRD.md D5): which points, their new numbers, and the one command that gives
// them. The numbers of the whole drawing count, so its points are read first.

/** How far a point may stand from a corner and still be the corner's, in drawing units: a tenth of a millimetre for a drawing in metres. */
const ON_CORNER = 1e-4;

export async function renumberPoints(
  host: StylesHost,
  request: { readonly name: string; readonly entities: readonly SelectedEntity[] },
  { rule, order }: Extract<Modification, { kind: 'renumber' }>,
): Promise<void> {
  const started = performance.now();
  const { view } = host;
  await view.points.read();
  const { index } = view.points;
  const said: string[] = [];
  const done = (): Promise<void> => host.applyEdit([], [], started, [], said);

  let points: IndexedPoint[];
  if (typeof order === 'string') {
    const chosen = request.entities.flatMap(({ handle }) => index.get(handle) ?? []);
    points = order === 'number' ? inNumberOrder(chosen) : chosen.sort((a, b) => parseInt(a.handle, 16) - parseInt(b.handle, 16));
    if (points.length === 0) said.push('labelsNoPoints');
  } else {
    const [shape] = await host.readShapes(request.entities, false);
    const on = shape === undefined ? { points: [], empty: 0 } : onCorners(shape.entity, order, index.all());
    points = on.points;
    if (points.length === 0) said.push('renumberNoCorners');
    else if (on.empty > 0) said.push(`renumberEmpty:${on.empty}`);
  }
  if (points.length === 0) return done();

  // A point on a layer that is no Edit layer stays as it is (styles PRD D43), and so its number is another point's.
  const editable = editLayers(view);
  const changing = points.filter((point) => editable.has(point.layer));
  const chosen = new Set(changing.map((point) => point.handle));
  const { numbers, kept } = renumber(changing, rule, (number) => index.byNumber(number).some((point) => !chosen.has(point.handle)));
  const unchanged = kept + points.length - changing.length;
  said.push(numbers.size === 0 && unchanged === 0 ? 'renumberSame' : `renumbered:${numbers.size}`);
  if (unchanged > 0) said.push(`renumberKept:${unchanged}`);
  if (numbers.size === 0) return done();

  const found = await host.readShapes(
    changing.filter((point) => numbers.has(point.handle)).map(({ handle, cell }) => ({ handle, cell: cell === null ? null : (view.cellNumbers.get(cell) ?? null) })),
    true,
  );
  const changed = found.map(({ records }) => {
    const entity = view.builder.detached(records)[0] as Insert;
    setSurveyPoint(entity, { number: numbers.get(records[0][0])! });
    return { records, entity };
  });
  const command = host.recorded(replaceCommand(request.name, changed));
  await host.applyEdit(command.operations, ownersOf(command), started, [], said);
}

/** The survey points on a shape's corners, as `along` goes around it; only those in the shape's own sketch. */
function onCorners(shape: Entity, { along, clockwise }: { readonly along: readonly [number, number]; readonly clockwise: boolean }, points: readonly IndexedPoint[]): { points: IndexedPoint[]; empty: number } {
  const owner = shape.owner === null ? '' : shape.owner.handle.toString(16).toUpperCase();
  const corners = vertexSlots(shape).map(({ at }): [number, number] => [at[0], at[1]]);
  const closed = (shape as { isClosed?: unknown }).isClosed === true;
  return pointsOnCorners(cornersFrom(corners, closed, along, clockwise), points.filter((point) => point.owner === owner), ON_CORNER);
}

/** The Edit layers, by their handles as the records name them. */
const editLayers = (view: Opened): ReadonlySet<string> =>
  new Set(
    view.builder
      .entities([])
      .document.layers.entries()
      .filter((layer) => layerModeOf(layer) === 'edit')
      .map((layer) => layer.handle.toString(16).toUpperCase()),
  );
