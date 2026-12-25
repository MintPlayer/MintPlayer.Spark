import { randomOf } from './find';
import type { Place } from './fit';

// Only for tests: a made-up floor plan whose truth is known, as a scanner would see it.

export type Truth = { readonly kind: 'line'; readonly a: Place; readonly b: Place } | { readonly kind: 'arc'; readonly c: Place; readonly r: number; readonly from: number; readonly to: number };

const line = (ax: number, ay: number, bx: number, by: number): Truth => ({ kind: 'line', a: [ax, ay], b: [bx, by] });
const arc = (x: number, y: number, r: number, from: number, to: number): Truth => ({ kind: 'arc', c: [x, y], r, from, to });

/** A room of 6 by 4 m: both faces of its walls, a door, a round bay and a column. */
export const PLAN: readonly Truth[] = [
  line(0, 0, 2.5, 0),
  line(3.4, 0, 6, 0),
  line(2.5, 0, 2.5, -0.3),
  line(3.4, 0, 3.4, -0.3),
  line(-0.3, -0.3, 2.5, -0.3),
  line(3.4, -0.3, 6.3, -0.3),
  line(6, 0, 6, 4),
  line(6.3, -0.3, 6.3, 4.3),
  line(0, 4, 1.8, 4),
  line(4.2, 4, 6, 4),
  line(0, 0, 0, 4),
  line(-0.3, -0.3, -0.3, 4.3),
  line(-0.3, 4.3, 1.5, 4.3),
  line(4.5, 4.3, 6.3, 4.3),
  arc(3, 4, 1.2, 0, Math.PI),
  arc(4.4, 1.6, 0.15, 0, 2 * Math.PI),
];

export interface ScanOptions {
  /** How rough the points are, in metres. */
  readonly noise: number;
  /** Stray points for each real one: half of them loose, half in heaps, as furniture and plants are. */
  readonly stray?: number;
  readonly spacing?: number;
  readonly seed?: number;
}

export function scanned(plan: readonly Truth[], { noise, stray = 0, spacing = 0.004, seed = 1 }: ScanOptions): Place[] {
  const random = randomOf(seed);
  const gauss = (): number => Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
  const points: Place[] = [];
  for (const s of plan) {
    const long = s.kind === 'line' ? Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) : s.r * (s.to - s.from);
    for (let i = 0; i < long / spacing; i++) {
      const t = random();
      const turn = s.kind === 'arc' ? s.from + (s.to - s.from) * t : 0;
      const [x, y] = s.kind === 'line' ? [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t] : [s.c[0] + s.r * Math.cos(turn), s.c[1] + s.r * Math.sin(turn)];
      points.push([x + gauss() * noise, y + gauss() * noise]);
    }
  }
  const many = Math.round(points.length * stray);
  for (let i = 0; i < many / 2; i++) points.push([random() * 6.6 - 0.3, random() * 5.6 - 0.3]);
  for (let heap = 0; heap < 5; heap++) {
    const [x, y] = [0.4 + random() * 5, 0.4 + random() * 3];
    for (let i = 0; i < many / 10; i++) points.push([x + gauss() * 0.12, y + gauss() * 0.12]);
  }
  // As a strip's points are: one for each cell of 5 mm.
  const cells = new Map(points.map((p) => [`${Math.floor(p[0] / 0.005)} ${Math.floor(p[1] / 0.005)}`, p]));
  return [...cells.values()];
}

export const columnsOf = (points: readonly Place[]): { x: Float64Array; y: Float64Array } => ({ x: Float64Array.from(points, ([x]) => x), y: Float64Array.from(points, ([, y]) => y) });
