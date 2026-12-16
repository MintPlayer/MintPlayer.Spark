import { Connectivity } from './generated/connectivity';

// S3's benchmark (docs/mercator_pcb_PRD.md §5): the connectivity engine on a synthetic board and a synthetic schematic of the sizes the
// spike names, one edit at a time. Shared by the node test (MERCATOR_BENCH=1) and, later, the browser's lab page.

export interface Percentiles {
  p50: number;
  p95: number;
  max: number;
}

export interface ConnectivityBenchResult {
  items: number;
  /** Adding every item to an empty engine, in milliseconds: the full rebuild a debounced fallback would pay. */
  buildMs: number;
  clusters: number;
  /** One edit (an item taken out and put back, as a drag step does), per kind, in milliseconds. */
  edits: Record<string, Percentiles>;
}

/** One item of a synthetic design: how to add it `dx` mm to the right, so an edit can take it out and put it back. */
export interface SyntheticItem {
  id: number;
  kind: string;
  add: (engine: Connectivity, dx: number) => void;
}

export function percentiles(values: readonly number[]): Percentiles {
  if (!values.length) return { p50: NaN, p95: NaN, max: NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const round = (value: number): number => Math.round(value * 1000) / 1000;
  return { p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted[sorted.length - 1]) };
}

/** A repeatable random number in [0, 1). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A rectangle's corners as x, y pairs, about its centre. */
export const rectangle = (x: number, y: number, w: number, h: number): number[] => [
  x - w / 2, y - h / 2,
  x + w / 2, y - h / 2,
  x + w / 2, y + h / 2,
  x - w / 2, y + h / 2,
];

/**
 * A board of `nets` nets on copper layers 1, 2 and 4, each a chain of ten 2 mm tracks along its own lane (0.5 mm apart, 0.25 mm wide),
 * with a pad at each end and a via (layers 1 to 4) after the second and the eighth track: 10 tracks, 2 vias and 2 pads a net. Layer 8
 * holds a ground pour beside the nets, with `groundVias` through vias in it. Nets are 1 and up; the ground is net `nets + 1`.
 */
export function syntheticBoard(nets = 1_000, groundVias = 200): SyntheticItem[] {
  const items: SyntheticItem[] = [];
  let next = 1;
  const lanes = 250;
  for (let n = 0; n < nets; n++) {
    const net = n + 1;
    const layer = 1 << (n % 3);
    const y = (n % lanes) * 0.5;
    const x0 = Math.floor(n / lanes) * 25;
    for (let t = 0; t < 10; t++) {
      const id = next++;
      const x = x0 + t * 2;
      items.push({ id, kind: 'track', add: (e, dx) => e.addCapsule(id, 0, layer, x + dx, y, x + 2 + dx, y, 0.25, net) });
    }
    for (const t of [2, 8]) {
      const id = next++;
      const x = x0 + t * 2;
      items.push({ id, kind: 'via', add: (e, dx) => e.addCapsule(id, 0, 7, x + dx, y, x + dx, y, 0.45, net) });
    }
    for (const x of [x0, x0 + 20]) {
      const id = next++;
      items.push({ id, kind: 'pad', add: (e, dx) => e.addPolygon(id, 0, layer, rectangle(x + dx, y, 0.4, 0.3), net) });
    }
  }
  const ground = nets + 1;
  const pourX = Math.ceil(nets / lanes) * 25 + 5;
  const pour = [pourX, 0, pourX + 60, 0, pourX + 60, 120, pourX, 120];
  const pourId = next++;
  items.push({ id: pourId, kind: 'pour', add: (e, dx) => e.addPolygon(pourId, 0, 8, pour.map((v, i) => (i % 2 === 0 ? v + dx : v)), ground) });
  const r = random(11);
  for (let v = 0; v < groundVias; v++) {
    const id = next++;
    const x = pourX + 1 + r() * 58;
    const y = 1 + r() * 118;
    items.push({ id, kind: 'groundVia', add: (e, dx) => e.addCapsule(id, 0, 15, x + dx, y, x + dx, y, 0.6, ground) });
  }
  return items;
}

/**
 * A schematic of `parts` two-pin parts on four sheets (spaces 1 to 4), in rows of 25 on the 2.54 mm grid. Each part's right pin is
 * wired to the next part's left pin in its row through a midpoint (two wires); every second gap also runs a wire up to a global VCC
 * label. That is two pin ends and about 2.5 wires a part.
 */
export function syntheticSchematic(parts = 2_000): SyntheticItem[] {
  const items: SyntheticItem[] = [];
  let next = 1;
  const perSheet = Math.ceil(parts / 4);
  const perRow = 25;
  for (let p = 0; p < parts; p++) {
    const sheet = 1 + Math.floor(p / perSheet);
    const index = p % perSheet;
    const x = (index % perRow) * 20.32;
    const y = Math.floor(index / perRow) * 10.16;
    for (const px of [x, x + 10.16]) {
      const id = next++;
      items.push({ id, kind: 'pin', add: (e, dx) => e.addPoint(id, sheet, px + dx, y, 0) });
    }
    const lastInRow = index === perSheet - 1 || index % perRow === perRow - 1 || p === parts - 1;
    if (lastInRow) continue;
    const mid = x + 15.24;
    const wire = (x0: number, y0: number, x1: number, y1: number): void => {
      const id = next++;
      items.push({ id, kind: 'wire', add: (e, dx) => e.addWire(id, sheet, x0 + dx, y0, x1 + dx, y1) });
    };
    wire(x + 10.16, y, mid, y);
    wire(mid, y, x + 20.32, y);
    if (p % 2 === 0) {
      wire(mid, y, mid, y + 5.08);
      const id = next++;
      items.push({ id, kind: 'label', add: (e, dx) => e.addLabel(id, sheet, mid + dx, y + 5.08, 'VCC', true) });
    }
  }
  return items;
}

/**
 * Builds the engine over `items`, then times `edits` edits per kind: an item is taken out and put back `shift` mm away, then taken out
 * and put back in place (two edits, as a drag's steps are). The engine must end with the clusters it started with.
 */
export function benchConnectivity(items: readonly SyntheticItem[], edits = 500, shift = 0.05, seed = 7): ConnectivityBenchResult {
  const engine = new Connectivity();
  const start = performance.now();
  for (const item of items) item.add(engine, 0);
  const buildMs = Math.round((performance.now() - start) * 1000) / 1000;
  const clusters = engine.clusterCount;
  const r = random(seed);
  const byKind = new Map<string, SyntheticItem[]>();
  for (const item of items) {
    const list = byKind.get(item.kind) ?? [];
    list.push(item);
    byKind.set(item.kind, list);
  }
  const result: Record<string, Percentiles> = {};
  for (const [kind, list] of byKind) {
    const times: number[] = [];
    for (let i = 0; i < edits; i++) {
      const item = list[Math.floor(r() * list.length)];
      for (const dx of [shift, 0]) {
        const t0 = performance.now();
        engine.remove(item.id);
        item.add(engine, dx);
        times.push(performance.now() - t0);
      }
    }
    result[kind] = percentiles(times);
  }
  if (engine.clusterCount !== clusters) throw new Error(`The edits left ${engine.clusterCount} clusters, not ${clusters}.`);
  return { items: items.length, buildMs, clusters, edits: result };
}
