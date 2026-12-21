import type { Box2 } from '@mintplayer/mercator-enclosure';
import { mat4Multiply, type Mat4 } from '@mintplayer/mercator-view3d';
import { inMillimetres } from '../viewer/space/drawing-in-space';
import { besideRow, placeOf, type Stand } from './project-3d';
import { placeByCoordinates, type ProjectOrigin } from './project-coordinates';
import type { ProjectPlace } from './project-page';

// Where the drawings (docs/mercator_3d_views_PRD.md D27) and the point clouds of a project stand in its 3D.

/** A drawing or a point cloud, and what its own coordinates say. */
export interface Lying {
  readonly key: string;
  readonly name: string;
  /** What this is about: it is another one once it was read anew. */
  readonly of: object;
  /** Null when it isn't known. */
  readonly crs: string | null;
  /** How many millimetres its unit is. */
  readonly unit: number;
  /** Round all of it by its own coordinates, in millimetres. */
  readonly box: Box2;
  /** Its coordinates say where on the ground it lies. */
  readonly placed: boolean;
  /** How far left of the project's point at 0 it begins, in millimetres. */
  leftOf(origin: ProjectOrigin): number;
  /** The point at 0 of a project that gets it from this one. */
  origin(): Promise<ProjectOrigin>;
  /** Its own page, as the router takes it. */
  readonly page: readonly string[];
}

export interface Standing extends Lying {
  /** Null for one with coordinates while the project's point at 0 isn't known. */
  readonly place: Mat4 | null;
  /** Where it stands beside the rest; null for one at its own coordinates. */
  readonly stand: Stand | null;
  /** It has coordinates, and not in the project's system. */
  readonly elsewhere: boolean;
}

/** `stretch`: how many times larger heights are shown than they are. */
export function standing(all: readonly Lying[], origin: ProjectOrigin | null, places: readonly ProjectPlace[], stretch: number): readonly Standing[] {
  const elsewhere = ({ placed, crs }: Lying): boolean => placed && origin !== null && crs !== origin.crs;
  const from = origin === null ? 0 : Math.min(0, ...all.filter((one) => one.placed && !elsewhere(one)).map((one) => one.leftOf(origin)));
  const beside = besideRow(
    // Heights are above the sea in every system, so one from another system stands as high as it is.
    all.filter((one) => !one.placed || elsewhere(one)).map((one) => ({ key: one.key, box: one.box, z: elsewhere(one) ? -origin!.z * 1000 : 0 })),
    places,
    from,
  );
  return all.map((one) => {
    const stand = beside.get(one.key) ?? null;
    const own = origin === null ? null : placeByCoordinates(origin, one.unit, stretch);
    return { ...one, stand, elsewhere: elsewhere(one), place: stand === null ? own : mat4Multiply(placeOf(stand, one.box, stretch), inMillimetres(one.unit, stretch)) };
  });
}
