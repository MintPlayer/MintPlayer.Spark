import { Point, stripOfDrawing } from '@mintplayer/mercator-cad';
import type { StripPoints } from '@mintplayer/mercator-snap';
import type { StylesHost } from '../styles/styles-host';

/** The points of the strip of a point cloud that the drawing is of, as they are now (docs/mercator_3d_views_PRD.md D45); null for a drawing that has none. */
export async function stripPoints(host: StylesHost): Promise<StripPoints | null> {
  const strip = stripOfDrawing(host.view.builder.entities([]).document);
  if (strip === null) return null;
  const document = await host.freshDocument?.(host.view.layoutOwners[0], []);
  const layer = document?.layers.get(strip.layers.points);
  if (document === undefined || layer == null) return null;
  const points = (document.modelSpace()?.entities ?? []).filter((entity) => entity instanceof Point && entity.layer === layer) as Point[];
  const [x, y] = [Float64Array.from(points, ({ location }) => location.x), Float64Array.from(points, ({ location }) => location.y)];
  // Another program can have taken the depths away.
  const depth = Float64Array.from(points, ({ thickness }) => thickness);
  return depth.some((far) => far !== 0) ? { x, y, depth } : { x, y };
}
