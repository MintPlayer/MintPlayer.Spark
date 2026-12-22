import type { Box2 } from '@mintplayer/mercator-enclosure';
import { mat4Multiply, type Bend, type Mat4 } from '@mintplayer/mercator-view3d';
import { inMillimetres } from '../viewer/space/drawing-in-space';
import { besideRow, placeOf, type Stand } from './project-3d';
import { originIn, placeByCoordinates, type Conversion, type ProjectOrigin } from './project-coordinates';
import type { ProjectPlace } from './project-page';

// Where the drawings (docs/mercator_3d_views_PRD.md D27) and the point clouds of a project stand in its 3D. One with coordinates stands at them, converted
// when they are in another system than the project's (docs/mercator_field_scans_PRD.md D41); one without stands beside the rest.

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
  /** How far left of the project's point at 0 it begins, in millimetres; the point in its own system. */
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
  /** Its coordinates are in another system than the project's, and this converts them into it; null for one in the project's, or in none. */
  readonly conversion: Conversion | null;
}

/** Where a member stands, and how its own coordinates go into the project's system first, where they are in another one. */
export interface Placed {
  readonly place: Mat4;
  readonly bend: Bend | null;
}

/** A member's conversion from its system into the project's, for its unit, of so many millimetres. */
export type Convert = (from: string, to: string, unit: number) => Conversion;

/** `stretch`: how many times larger heights are shown than they are. */
export function standing(all: readonly Lying[], origin: ProjectOrigin | null, places: readonly ProjectPlace[], stretch: number, convert: Convert): readonly Standing[] {
  const conversionOf = ({ placed, crs, unit }: Lying): Conversion | null => (placed && origin !== null && crs !== null && crs !== origin.crs ? convert(crs, origin.crs, unit) : null);
  // The row of those without coordinates begins left of all that stand at theirs, whatever their system: near enough with the point at 0 in theirs.
  const leftOf = (one: Lying, at: ProjectOrigin): number => one.leftOf(one.crs === null || one.crs === at.crs ? at : originIn(one.crs, at));
  const from = origin === null ? 0 : Math.min(0, ...all.filter((one) => one.placed).map((one) => leftOf(one, origin)));
  const beside = besideRow(
    all.filter((one) => !one.placed).map((one) => ({ key: one.key, box: one.box, z: 0 })),
    places,
    from,
  );
  return all.map((one) => {
    const stand = beside.get(one.key) ?? null;
    const own = origin === null ? null : placeByCoordinates(origin, one.unit, stretch);
    return { ...one, stand, conversion: conversionOf(one), place: stand === null ? own : mat4Multiply(placeOf(stand, one.box, stretch), inMillimetres(one.unit, stretch)) };
  });
}
