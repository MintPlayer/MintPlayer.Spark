import type { Mat4 } from './math';

// Heights in colour (docs/mercator_3d_views_PRD.md D24): blue is low, red is high. What is far outside the range has a colour of its own, so a
// point that was left at 0 among others at 40 stands out, which is what a surveyor looks for.

/** In the scene, so the unit and the exaggeration of a part's place count. */
export interface HeightRange {
  readonly low: number;
  readonly high: number;
}

type Rgb = readonly [number, number, number];

/** From low to high, evenly spaced; 0..255. Light enough for a dark window and dark enough for a light one. */
export const HEIGHT_STOPS: readonly Rgb[] = [
  [66, 118, 255],
  [0, 184, 212],
  [64, 192, 87],
  [240, 180, 41],
  [240, 62, 62],
];

/** For what is more than half the range below or above it. */
export const HEIGHT_OUTSIDE: Rgb = [230, 60, 230];

const glsl = (c: Rgb): string => `vec3(${c.map((v) => (v / 255).toFixed(4)).join(', ')})`;

/** \`byHeight\` gives a corner its colour. It needs \`uRise\` and \`uRange\` (\`heightUniforms\`). */
export const HEIGHT_GLSL = `
uniform vec4 uRise;
uniform vec2 uRange;
vec3 byHeight(vec3 own, vec3 at) {
  if (uRange.y <= 0.0) return own;
  float t = (dot(uRise, vec4(at, 1.0)) - uRange.x) / uRange.y;
  if (t < -0.5 || t > 1.5) return ${glsl(HEIGHT_OUTSIDE)};
  vec3 stops[${HEIGHT_STOPS.length}] = vec3[${HEIGHT_STOPS.length}](${HEIGHT_STOPS.map(glsl).join(', ')});
  float s = clamp(t, 0.0, 1.0) * ${(HEIGHT_STOPS.length - 1).toFixed(1)};
  int i = min(int(s), ${HEIGHT_STOPS.length - 2});
  return mix(stops[i], stops[i + 1], s - float(i));
}`;

/**
 * How a part's own numbers become a height: \`rise\` is the row of its place that gives z, and \`range\` the lowest height and how much there is
 * above it, 0 when nothing is coloured. The lowest height is taken off here, in 64-bit.
 */
export function heightUniforms(heights: HeightRange | null, place: Mat4): { rise: Float32Array; range: Float32Array } {
  if (heights === null) return { rise: new Float32Array(4), range: new Float32Array(2) };
  return {
    rise: Float32Array.of(place[2], place[6], place[10], place[14] - heights.low),
    // A range of nothing still has a colour: everything at one height is in the middle.
    range: heights.high > heights.low ? Float32Array.of(0, heights.high - heights.low) : Float32Array.of(-0.5, 1),
  };
}

/** The same colour as the shader's, for a scale beside the picture. */
export function heightColor(height: number, { low, high }: HeightRange): Rgb {
  const t = high > low ? (height - low) / (high - low) : 0.5 + (height - low);
  if (t < -0.5 || t > 1.5) return HEIGHT_OUTSIDE;
  const s = Math.min(1, Math.max(0, t)) * (HEIGHT_STOPS.length - 1);
  const i = Math.min(Math.floor(s), HEIGHT_STOPS.length - 2);
  const [a, b] = [HEIGHT_STOPS[i], HEIGHT_STOPS[i + 1]];
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * (s - i))) as unknown as Rgb;
}

/**
 * The range that most heights are in. Drawings have strays: a height typed wrong, or 0 where nobody gave one. So it goes from the 2nd to the
 * 98th percent, which half of them on one height can't pull away. Null when there are none.
 */
export function heightRange(heights: Iterable<number>): HeightRange | null {
  const sorted = Float64Array.from(heights).sort();
  if (sorted.length === 0) return null;
  const at = (q: number): number => sorted[Math.round(q * (sorted.length - 1))];
  return { low: at(0.02), high: at(0.98) };
}
