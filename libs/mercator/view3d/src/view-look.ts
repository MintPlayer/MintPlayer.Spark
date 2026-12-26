import { lookAt, type Look } from './look';
import { type Bounds3, type Vec3, boundsCenter, boundsRadius, vec3Dot, vec3Normalize, vec3Scale, vec3Sub } from './math';

// A view as a picture (docs/mercator_3d_views_PRD.md D38): a direction and no place. It is drawn without perspective, so it can have a scale.

export interface ViewDirection {
  /** From the eye into the scene. */
  readonly direction: Vec3;
  readonly up: Vec3;
}

/** The room round what is fitted, in parts of it. */
const MARGIN = 1.02;

/**
 * The look of a picture of so many pixels at the middle of `bounds`. `scale`: so many pixels for one of the scene's units; null: as large as it fits.
 * `room` is a part of the picture on every side that is left free.
 */
export function lookOfView({ direction, up }: ViewDirection, bounds: Bounds3, { width, height }: { readonly width: number; readonly height: number }, scale: number | null = null, room = 0): Look {
  const middle = boundsCenter(bounds);
  const eye = vec3Sub(middle, vec3Scale(vec3Normalize(direction), 2 * boundsRadius(bounds) + 1e-6));
  const look = lookAt(eye, middle, up, { kind: 'parallel', halfHeight: 1 });
  // How far the box reaches from its middle, the same way both sides.
  const reach = (axis: Vec3): number => vec3Dot(axis.map(Math.abs) as unknown as Vec3, vec3Scale(vec3Sub(bounds.max, bounds.min), 0.5));
  const fitted = (Math.max(reach(look.up), (reach(look.right) * height) / width) * MARGIN) / (1 - 2 * room);
  return { ...look, lens: { kind: 'parallel', halfHeight: Math.max(1e-9, scale === null ? fitted : height / (2 * scale)) } };
}
