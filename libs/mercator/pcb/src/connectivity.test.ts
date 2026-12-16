import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Connectivity } from './generated/connectivity';
import { benchConnectivity, rectangle, syntheticBoard, syntheticSchematic, type SyntheticItem } from './bench';

// The connectivity engine (docs/mercator_pcb_PRD.md D11, spike S3).

const TOP = 1;
const BOTTOM = 2;

describe('the board', () => {
  it('joins tracks that touch on a shared layer, and not on different layers', () => {
    const c = new Connectivity();
    c.addCapsule(1, 0, TOP, 0, 0, 10, 0, 0.25, 0);
    c.addCapsule(2, 0, TOP, 10, 0, 10, 10, 0.25, 0);
    c.addCapsule(3, 0, BOTTOM, 5, -5, 5, 5, 0.25, 0);
    expect(c.connected(1, 2)).toBe(true);
    expect(c.connected(1, 3)).toBe(false);
    expect(c.clusterCount).toBe(2);
  });

  it('joins tracks whose edges meet, by their widths, and not ones a gap apart', () => {
    const c = new Connectivity();
    c.addCapsule(1, 0, TOP, 0, 0, 10, 0, 0.4, 0);
    c.addCapsule(2, 0, TOP, 0, 0.4, 10, 0.4, 0.4, 0);
    c.addCapsule(3, 0, TOP, 0, 1.0, 10, 1.0, 0.4, 0);
    expect(c.connected(1, 2)).toBe(true);
    expect(c.connected(2, 3)).toBe(false);
  });

  it('a via joins the layers it passes through', () => {
    const c = new Connectivity();
    c.addCapsule(1, 0, TOP, 0, 0, 10, 0, 0.25, 0);
    c.addCapsule(2, 0, BOTTOM, 10, 0, 20, 0, 0.25, 0);
    expect(c.connected(1, 2)).toBe(false);
    c.addCapsule(3, 0, TOP | BOTTOM, 10, 0, 10, 0, 0.6, 0);
    expect(c.connected(1, 2)).toBe(true);
  });

  it('a pad polygon joins a track that ends on it, and a pour joins a via inside it', () => {
    const c = new Connectivity();
    c.addPolygon(1, 0, TOP, rectangle(0, 0, 1.5, 1), 0);
    c.addCapsule(2, 0, TOP, 0, 0, 5, 0, 0.25, 0);
    expect(c.connected(1, 2)).toBe(true);
    c.addPolygon(3, 0, BOTTOM, [100, 0, 200, 0, 200, 100, 100, 100], 0);
    c.addCapsule(4, 0, TOP | BOTTOM, 150, 50, 150, 50, 0.6, 0);
    c.addCapsule(5, 0, TOP | BOTTOM, 120, 80, 120, 80, 0.6, 0);
    expect(c.connected(4, 5)).toBe(true);
    expect(c.connected(1, 4)).toBe(false);
  });

  it('two polygons join when they overlap or one holds the other', () => {
    const c = new Connectivity();
    c.addPolygon(1, 0, TOP, rectangle(0, 0, 2, 2), 0);
    c.addPolygon(2, 0, TOP, rectangle(1.5, 0, 2, 2), 0);
    c.addPolygon(3, 0, TOP, rectangle(10, 0, 4, 4), 0);
    c.addPolygon(4, 0, TOP, rectangle(10, 0, 1, 1), 0);
    expect(c.connected(1, 2)).toBe(true);
    expect(c.connected(3, 4)).toBe(true);
    expect(c.connected(1, 3)).toBe(false);
  });

  it('names a short: a cluster that joins two declared nets', () => {
    const c = new Connectivity();
    c.addCapsule(1, 0, TOP, 0, 0, 10, 0, 0.25, 5);
    c.addCapsule(2, 0, TOP, 20, 0, 30, 0, 0.25, 6);
    expect(c.shorts()).toEqual([]);
    c.addCapsule(3, 0, TOP, 10, 0, 20, 0, 0.25, 0);
    expect(c.shorts()).toEqual([c.clusterOf(1)]);
    expect([...c.netsOf(c.clusterOf(1))].sort()).toEqual([5, 6]);
  });

  it('draws the ratsnest of a net between its clusters, and none once they are joined', () => {
    const c = new Connectivity();
    c.addPolygon(1, 0, TOP, rectangle(0, 0, 1, 1), 9);
    c.addPolygon(2, 0, TOP, rectangle(10, 0, 1, 1), 9);
    c.addPolygon(3, 0, TOP, rectangle(30, 0, 1, 1), 9);
    c.addCapsule(4, 0, TOP, 0, 0, 10, 0, 0.25, 9);
    const lines = c.ratsnest(9);
    expect(lines).toHaveLength(1);
    expect([lines[0].fromId, lines[0].toId].sort()).toEqual([2, 3].sort());
    c.addCapsule(5, 0, TOP, 10, 0, 30, 0, 0.25, 9);
    expect(c.ratsnest(9)).toEqual([]);
  });

  it('a large item (a pour across many cells) still finds what touches it', () => {
    const c = new Connectivity(1.0);
    c.addPolygon(1, 0, TOP, [0, 0, 300, 0, 300, 300, 0, 300], 0);
    c.addCapsule(2, 0, TOP, 150, 150, 150, 150, 0.6, 0);
    c.addCapsule(3, 0, TOP, 299, 299, 299, 299, 0.6, 0);
    expect(c.connected(2, 3)).toBe(true);
    c.remove(1);
    expect(c.connected(2, 3)).toBe(false);
  });
});

describe('the schematic', () => {
  it('wires join at their ends and at a T, and not where they cross', () => {
    const c = new Connectivity();
    c.addWire(1, 1, 0, 0, 10, 0);
    c.addWire(2, 1, 10, 0, 10, 10);
    c.addWire(3, 1, 5, -5, 5, 5);
    c.addWire(4, 1, 2, 0, 2, -5);
    expect(c.connected(1, 2)).toBe(true);
    expect(c.connected(1, 3)).toBe(false);
    expect(c.connected(1, 4)).toBe(true);
  });

  it('a junction joins wires that cross', () => {
    const c = new Connectivity();
    c.addWire(1, 1, 0, 0, 10, 0);
    c.addWire(2, 1, 5, -5, 5, 5);
    c.addPoint(3, 1, 5, 0, 0);
    expect(c.connected(1, 2)).toBe(true);
  });

  it('a pin end on a wire joins it', () => {
    const c = new Connectivity();
    c.addWire(1, 1, 0, 0, 10, 0);
    c.addPoint(2, 1, 10, 0, 0);
    c.addPoint(3, 1, 12.54, 0, 0);
    expect(c.connected(1, 2)).toBe(true);
    expect(c.connected(1, 3)).toBe(false);
  });

  it('names the wires that end on a pin, for rubber-banding, and leaves the labels of a name out', () => {
    const c = new Connectivity();
    c.addPoint(1, 1, 10, 0, 0);
    c.addWire(2, 1, 0, 0, 10, 0);
    c.addWire(3, 1, 10, 0, 10, 10);
    c.addWire(4, 1, 20, 0, 30, 0);
    c.addLabel(5, 1, 10, 0, 'VCC', true);
    c.addLabel(6, 2, 0, 0, 'VCC', true);
    expect([...c.neighbours(1)].sort()).toEqual([2, 3, 5]);
    expect(c.neighbours(99)).toEqual([]);
  });

  it('local labels join on their own sheet only; global ones on every sheet', () => {
    const c = new Connectivity();
    c.addLabel(1, 1, 0, 0, 'SDA', false);
    c.addLabel(2, 1, 50, 50, 'SDA', false);
    c.addLabel(3, 2, 0, 0, 'SDA', false);
    expect(c.connected(1, 2)).toBe(true);
    expect(c.connected(1, 3)).toBe(false);
    c.addLabel(4, 1, 20, 0, 'VCC', true);
    c.addLabel(5, 3, 20, 0, 'VCC', true);
    expect(c.connected(4, 5)).toBe(true);
    expect(c.connected(1, 4)).toBe(false);
  });

  it('sheets are spaces: the same coordinates on two sheets do not touch', () => {
    const c = new Connectivity();
    c.addWire(1, 1, 0, 0, 10, 0);
    c.addWire(2, 2, 0, 0, 10, 0);
    expect(c.connected(1, 2)).toBe(false);
  });
});

describe('edits', () => {
  it('removing the middle of a chain splits it; removing an end does not', () => {
    const c = new Connectivity();
    for (let i = 0; i < 5; i++) c.addCapsule(i + 1, 0, TOP, i * 2, 0, i * 2 + 2, 0, 0.25, 0);
    expect(c.clusterCount).toBe(1);
    c.remove(5);
    expect(c.clusterCount).toBe(1);
    c.remove(3);
    expect(c.clusterCount).toBe(2);
    expect(c.connected(1, 2)).toBe(true);
    expect(c.connected(2, 4)).toBe(false);
    expect(c.clusterItems(c.clusterOf(4))).toEqual([4]);
  });

  it('removing one side of a ring keeps it whole', () => {
    const c = new Connectivity();
    const corners = [[0, 0], [10, 0], [10, 10], [0, 10]];
    corners.forEach(([x, y], i) => {
      const [nx, ny] = corners[(i + 1) % 4];
      c.addCapsule(i + 1, 0, TOP, x, y, nx, ny, 0.25, 0);
    });
    c.remove(2);
    expect(c.clusterCount).toBe(1);
    expect(c.connected(1, 3)).toBe(true);
  });

  it('adding an id again replaces the item, and removing an unknown id says so', () => {
    const c = new Connectivity();
    c.addCapsule(1, 0, TOP, 0, 0, 10, 0, 0.25, 0);
    c.addCapsule(2, 0, TOP, 10, 0, 20, 0, 0.25, 0);
    c.addCapsule(2, 0, TOP, 30, 0, 40, 0, 0.25, 0);
    expect(c.count).toBe(2);
    expect(c.connected(1, 2)).toBe(false);
    expect(c.remove(99)).toBe(false);
    expect(c.remove(2)).toBe(true);
    expect(c.remove(2)).toBe(false);
    expect(c.clusterOf(2)).toBe(-1);
  });

  it('after random edits, every pair is joined exactly as in an engine built afresh', () => {
    let seed = 3;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const live = new Map<number, (c: Connectivity) => void>();
    const randomItem = (id: number): ((c: Connectivity) => void) => {
      const x = next() * 30;
      const y = next() * 30;
      const layers = 1 + Math.floor(next() * 3);
      const shape = next();
      if (shape < 0.6) {
        const x1 = x + (next() - 0.5) * 8;
        const y1 = y + (next() - 0.5) * 8;
        return (c) => c.addCapsule(id, 0, layers, x, y, x1, y1, 0.3, 0);
      }
      if (shape < 0.8) return (c) => c.addCapsule(id, 0, 3, x, y, x, y, 0.8, 0);
      if (shape < 0.9) return (c) => c.addPolygon(id, 0, layers, rectangle(x, y, 2, 1.5), 0);
      const name = next() < 0.5 ? 'A' : 'B';
      return (c) => c.addLabel(id, 1, x, y, name, true);
    };
    const engine = new Connectivity(1.0);
    for (let step = 0; step < 600; step++) {
      const id = 1 + Math.floor(next() * 120);
      if (live.has(id) && next() < 0.5) {
        engine.remove(id);
        live.delete(id);
      } else {
        const add = randomItem(id);
        add(engine);
        live.set(id, add);
      }
      if (step % 50 === 49) {
        const fresh = new Connectivity(1.0);
        for (const add of live.values()) add(fresh);
        expect(engine.clusterCount).toBe(fresh.clusterCount);
        const ids = [...live.keys()];
        for (const a of ids) {
          for (const b of ids) {
            if (engine.connected(a, b) !== fresh.connected(a, b)) throw new Error(`Step ${step}: ${a} and ${b} differ from a fresh engine.`);
          }
        }
      }
    }
  });
});

describe('S3 benchmark', () => {
  it('runs on a small board and a small schematic, and ends with the clusters it began with', () => {
    const board = benchConnectivity(syntheticBoard(50, 20), 20);
    // Each net is one cluster, and the ground with its vias one more.
    expect(board.clusters).toBe(51);
    const schematic = benchConnectivity(syntheticSchematic(100), 20);
    expect(schematic.clusters).toBeGreaterThan(1);
  });

  it('a synthetic board joins each net in one cluster, with no short', () => {
    const c = new Connectivity();
    const items: SyntheticItem[] = syntheticBoard(100, 10);
    for (const item of items) item.add(c, 0);
    expect(c.clusterCount).toBe(101);
    expect(c.shorts()).toEqual([]);
    expect(c.ratsnest(1)).toEqual([]);
  });

  // MERCATOR_BENCH=1 measures S3's sizes for the PRD's §5.1, and writes the numbers to the file MERCATOR_BENCH_OUT names (the
  // runner keeps a passing test's console to itself).
  it.runIf(process.env['MERCATOR_BENCH'] === '1')('measures S3: a board of 10,000 tracks and 2,000 vias, a schematic of 2,000 parts', () => {
    const board = benchConnectivity(syntheticBoard(1_000, 200), 1_000);
    const schematic = benchConnectivity(syntheticSchematic(2_000), 1_000);
    const out = process.env['MERCATOR_BENCH_OUT'];
    if (out) writeFileSync(out, JSON.stringify({ board, schematic }, null, 2));
  }, 600_000);
});
