import { BlockRecord, blockModelSpaceName } from './generated/blocks/blockrecord';
import { Color } from './generated/color';
import { CadDocument } from './generated/document';
import type { Entity } from './generated/entities/entity';
import { Arc, Circle, Line, Point } from './generated/entities/line';
import { LwPolyline, LwPolylineVertex } from './generated/entities/lwpolyline';
import { TextEntity } from './generated/entities/text';
import { LwPolylineFlags } from './generated/entities/entityenums';
import { XY, XYZ } from './generated/math/points';
import { Layer } from './generated/tables/layer';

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
  origin?: readonly [number, number];
  /** The side of the square area in metres. */
  size?: number;
  seed?: number;
}

const LAYERS = ['0', 'GEBOUW', 'PERCEEL', 'WEG', 'BOORDSTEEN', 'AFWATERING', 'PUNTEN', 'TEKST'];
const CODES = ['GEB', 'PER', 'BS', 'RI', 'BOOM', 'PAAL', 'KST', 'PT'];

/**
 * A survey-like drawing of `count` entities for the benchmarks and tests (S1, S2, S7): lines, bulge polylines, arcs,
 * circles, points and short labels, in clusters the size of a street, at Lambert 72 magnitudes (D10), in the library's
 * own classes. Handles count up from 0x100 in the order the entities are made, so a seed always gives the same drawing.
 */
export function syntheticSurvey(count: number, options: SyntheticOptions = {}): CadDocument {
  const random = seededRandom(options.seed ?? 1972);
  const [ox, oy] = options.origin ?? [150_000, 170_000];
  const size = options.size ?? 5_000;
  const document = new CadDocument();
  let handle = 0x100;
  const layers = LAYERS.map((name, i) => {
    const layer = new Layer(name);
    layer.color = Color.fromIndex(i + 1);
    layer.handle = handle++;
    document.layers.add(layer);
    return layer;
  });
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = handle++;
  document.blockRecords.add(model);
  const points = layers[LAYERS.indexOf('PUNTEN')];
  const labels = layers[LAYERS.indexOf('TEKST')];
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  let bx = 0;
  let by = 0;
  for (let i = 0; i < count; i++) {
    // A new cluster of 100 m every 200 entities: the entities of a survey lie close together.
    if (i % 200 === 0) {
      bx = ox + random() * (size - 100);
      by = oy + random() * (size - 100);
    }
    const x = bx + random() * 100;
    const y = by + random() * 100;
    const layer = pick(layers);
    const r = random();
    let entity: Entity;
    if (r < 0.35) {
      const angle = random() * Math.PI * 2;
      const length = 1 + random() * 25;
      const line = new Line();
      line.startPoint = new XYZ(x, y, 0);
      line.endPoint = new XYZ(x + length * Math.cos(angle), y + length * Math.sin(angle), 0);
      entity = line;
    } else if (r < 0.55) {
      const polyline = new LwPolyline();
      let px = x;
      let py = y;
      const n = 4 + Math.floor(random() * 5);
      for (let v = 0; v < n; v++) {
        const vertex = new LwPolylineVertex(new XY(px, py));
        vertex.bulge = random() < 0.15 ? (random() - 0.5) * 0.8 : 0;
        polyline.vertices.push(vertex);
        px += (random() - 0.5) * 20;
        py += (random() - 0.5) * 20;
      }
      if (random() < 0.4) polyline.flags = LwPolylineFlags.Closed;
      entity = polyline;
    } else if (r < 0.65) {
      const arc = new Arc();
      arc.center = new XYZ(x, y, 0);
      arc.radius = 0.5 + random() * 15;
      arc.startAngle = random() * Math.PI * 2;
      arc.endAngle = (arc.startAngle + 0.2 + random() * 3) % (Math.PI * 2);
      entity = arc;
    } else if (r < 0.7) {
      const circle = new Circle();
      circle.center = new XYZ(x, y, 0);
      circle.radius = 0.1 + random() * 3;
      entity = circle;
    } else if (r < 0.9) {
      const point = new Point();
      point.location = new XYZ(x, y, 10 + random() * 20);
      entity = point;
    } else {
      const text = new TextEntity();
      text.insertPoint = new XYZ(x, y, 0);
      text.value = `${pick(CODES)} ${(random() * 100).toFixed(2)}`;
      text.height = 0.25 + random() * 1.5;
      text.rotation = random() < 0.3 ? random() * Math.PI : 0;
      entity = text;
    }
    entity.layer = entity instanceof Point ? points : entity instanceof TextEntity ? labels : layer;
    entity.handle = handle++;
    entity.owner = model;
    model.entities.push(entity);
  }
  return document;
}
