import type { Entity, PolylineVertex, Vec2 } from './model';

/** A small, fast, seeded PRNG (mulberry32), so a benchmark draws the same drawing every run. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SyntheticOptions {
  /** The south-west corner of the area, in Lambert 72 metres by default. */
  origin?: Vec2;
  /** The side of the square area in metres. */
  size?: number;
  seed?: number;
}

const LAYERS = ['0', 'GEBOUW', 'PERCEEL', 'WEG', 'BOORDSTEEN', 'AFWATERING', 'PUNTEN', 'TEKST'];
const CODES = ['GEB', 'PER', 'BS', 'RI', 'BOOM', 'PAAL', 'KST', 'PT'];

/**
 * A survey-like drawing of `count` entities for the spikes (S1, S2, S7): lines, bulge polylines, arcs, circles,
 * numbered points and short labels, in clusters of blocks the size of a street, at Lambert 72 magnitudes (D10).
 * The ids are the entity's ordinal in 16 hex digits, so the same seed always gives the same ids.
 */
export function syntheticSurvey(count: number, options: SyntheticOptions = {}): Map<string, Entity> {
  const random = seededRandom(options.seed ?? 1972);
  const [ox, oy] = options.origin ?? [150_000, 170_000];
  const size = options.size ?? 5_000;
  const entities = new Map<string, Entity>();
  const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
  let bx = 0;
  let by = 0;
  for (let i = 0; i < count; i++) {
    // A new block of 100 m every 200 entities: the entities of a block lie close together, as a survey's do.
    if (i % 200 === 0) {
      bx = ox + random() * (size - 100);
      by = oy + random() * (size - 100);
    }
    const x = bx + random() * 100;
    const y = by + random() * 100;
    const layer = pick(LAYERS);
    const r = random();
    let entity: Entity;
    if (r < 0.35) {
      const angle = random() * Math.PI * 2;
      const length = 1 + random() * 25;
      entity = { type: 'line', layer, a: [x, y], b: [x + length * Math.cos(angle), y + length * Math.sin(angle)] };
    } else if (r < 0.55) {
      const vertices: PolylineVertex[] = [];
      let px = x;
      let py = y;
      const n = 4 + Math.floor(random() * 5);
      for (let v = 0; v < n; v++) {
        vertices.push([px, py, random() < 0.15 ? (random() - 0.5) * 0.8 : 0]);
        px += (random() - 0.5) * 20;
        py += (random() - 0.5) * 20;
      }
      entity = { type: 'polyline', layer, vertices, closed: random() < 0.4 };
    } else if (r < 0.65) {
      const start = random() * Math.PI * 2;
      entity = { type: 'arc', layer, center: [x, y], radius: 0.5 + random() * 15, start, end: start + 0.2 + random() * 3 };
    } else if (r < 0.7) {
      entity = { type: 'circle', layer, center: [x, y], radius: 0.1 + random() * 3 };
    } else if (r < 0.9) {
      entity = { type: 'point', layer: 'PUNTEN', at: [x, y, 10 + random() * 20], number: String(i), code: pick(CODES) };
    } else {
      entity = { type: 'text', layer: 'TEKST', at: [x, y], value: `${pick(CODES)} ${(random() * 100).toFixed(2)}`, height: 0.25 + random() * 1.5, rotation: random() < 0.3 ? random() * Math.PI : 0 };
    }
    entities.set(i.toString(16).padStart(16, '0'), entity);
  }
  return entities;
}
