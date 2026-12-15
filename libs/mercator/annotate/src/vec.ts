import type { Pt, Pt3 } from './types';

export const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
export const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
export const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
export const dot = (a: Pt, b: Pt): number => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Pt, b: Pt): number => a[0] * b[1] - a[1] * b[0];
export const len = (a: Pt): number => Math.hypot(a[0], a[1]);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const angleOf = (a: Pt): number => Math.atan2(a[1], a[0]);
export const unit = (a: Pt, fallback: Pt = [1, 0]): Pt => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : fallback;
};
export const dir = (angle: number): Pt => [Math.cos(angle), Math.sin(angle)];
export const perp = (a: Pt): Pt => [-a[1], a[0]];
export const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const xy = (p: Pt3 | Pt): Pt => [p[0], p[1]];
export const norm2pi = (a: number): number => {
  const t = a % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
};

/** Lifts a point to the plane the dimension lies in. */
export const lift = (p: Pt, z: number): Pt3 => [p[0], p[1], z];

/** The point where two infinite lines meet; null when they are parallel. */
export function intersectLines(a: Pt, ad: Pt, b: Pt, bd: Pt): Pt | null {
  const d = cross(ad, bd);
  if (Math.abs(d) < 1e-12) return null;
  const t = cross(sub(b, a), bd) / d;
  return add(a, mul(ad, t));
}

export const round = (x: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(x * f) / f;
};
