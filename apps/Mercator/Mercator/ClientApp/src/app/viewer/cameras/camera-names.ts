import { boundsCenter, boundsRadius, onScreen, unionBounds, vec3Length, vec3Sub, type Bounds3, type Look, type Vec3 } from '@mintplayer/mercator-view3d';

// Cameras and sections seen from outside (docs/mercator_3d_views_PRD.md D7, D35): their names beside them, and how far the window steps back for them.

/** A name in the picture, in pixels from its left top: beside the camera, or under a name that is there already. */
export interface CameraName {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** What a name takes in the picture, in pixels: its line, and about as much for each letter. */
const LINE = 18;
const LETTER = 7;
const LONGEST = 200;
const widthOf = ({ name }: Pick<CameraName, 'name'>): number => Math.min(LONGEST, (name.length + 2) * LETTER);

/** The cameras' names, in their own order. `points` are those of `cameraPoints`. A camera that the window looks from, or that is behind it, has none. */
export function cameraNames(cameras: readonly { readonly id: string; readonly name: string; readonly points: readonly Vec3[] }[], look: Look, width: number, height: number): CameraName[] {
  const placed: CameraName[] = [];
  for (const { id, name, points } of cameras) {
    const [at, corner] = points;
    const on = onScreen(look, width, height, at);
    if (on === null || vec3Length(vec3Sub(at, look.eye)) < 1e-3 * vec3Length(vec3Sub(corner, at))) continue;
    const x = Math.round(on.x);
    let y = Math.round(on.y);
    const over = (): CameraName | undefined => placed.find((one) => Math.abs(one.y - y) < LINE && x < one.x + widthOf(one) && one.x < x + widthOf({ name }));
    for (let taken = over(); taken !== undefined; taken = over()) y = taken.y + LINE;
    placed.push({ id, name, x, y });
  }
  return placed;
}

/** So many names at once can still be read (D35). */
export const MOST_NAMES = 20;

/** The nearest of them, in the order that they had. Those that are `kept` are there whatever their distance. */
export function nearestNamed<T extends { readonly points: readonly Vec3[]; readonly kept?: boolean }>(all: readonly T[], look: Look): readonly T[] {
  if (all.length <= MOST_NAMES) return all;
  const far = (one: T): number => (one.kept === true ? -1 : vec3Length(vec3Sub(one.points[0], look.eye)));
  const near = new Set([...all].sort((a, b) => far(a) - far(b)).slice(0, MOST_NAMES));
  return all.filter((one) => near.has(one));
}

/**
 * How many times farther away than the scene is large something of a camera may be to count. A project keeps cameras of a whole survey beside
 * those of a case of 8 cm: with all of them in view, the case would be a dot.
 */
const REACH = 20;

/** The scene with its cameras round it: where they stand, and what they see. */
export function boundsWithCameras(scene: Bounds3 | null, cameras: readonly (readonly Vec3[])[]): Bounds3 | null {
  const near = scene === null ? () => true : (at: Vec3): boolean => vec3Length(vec3Sub(at, boundsCenter(scene))) <= 2 * boundsRadius(scene) * REACH;
  return cameras
    .flat()
    .filter(near)
    .reduce<Bounds3 | null>((all, at) => unionBounds(all, { min: at, max: at }), scene);
}
