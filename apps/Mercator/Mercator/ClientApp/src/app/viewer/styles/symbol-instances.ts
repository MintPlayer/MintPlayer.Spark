import { Arc, Circle, Color, Ellipse, Hatch, Insert, Line, LwPolyline, LwPolylineFlags, readKeyValues, Solid, STYLE_APP, type BlockRecord, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext, hatchLoops, isPrintSymbol, triangulateFill, type SymbolGeometry, type SymbolStyle } from '@mintplayer/mercator-render';
import type { SymbolBlockInfo, SymbolInstanceData } from './styles-protocol';

// Print-size symbols as GPU instances (styles PRD D4, D31): the INSERTs of print-size symbol blocks are not in the tiles
// (`DrawOptions.instanceSymbols`); each is an instance of its block's geometry, which the renderer sizes by the display
// mode. This file turns blocks into geometry in millimetres and INSERTs into instances. Pure functions on the library's
// entities, so they are tested without a worker.

/** A full circle is this many chords; a partial arc the same per turn. */
const CHORDS_PER_TURN = 48;

type Collector = { lines: number[]; triangles: number[] };

function chain(out: Collector, points: readonly (readonly [number, number])[], closed: boolean): void {
  for (let i = 0; i + 1 < points.length; i++) out.lines.push(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
  if (closed && points.length > 2) out.lines.push(points[points.length - 1][0], points[points.length - 1][1], points[0][0], points[0][1]);
}

function arcPoints(cx: number, cy: number, rx: number, ry: number, rotation: number, from: number, sweep: number): [number, number][] {
  const n = Math.max(2, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * CHORDS_PER_TURN));
  const [c, s] = [Math.cos(rotation), Math.sin(rotation)];
  const points: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = from + (sweep * i) / n;
    const [x, y] = [rx * Math.cos(t), ry * Math.sin(t)];
    points.push([cx + x * c - y * s, cy + x * s + y * c]);
  }
  return points;
}

const ccwSweep = (start: number, end: number): number => {
  const sweep = end - start;
  return sweep > 0 ? sweep : sweep + 2 * Math.PI;
};

/** A polyline's vertices with the arcs of its bulges as chords. */
function polylinePoints(vertices: readonly { location: { x: number; y: number }; bulge: number }[], closed: boolean): [number, number][] {
  const points: [number, number][] = [];
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i++) {
    const [a, b] = [vertices[i], vertices[(i + 1) % vertices.length]];
    points.push([a.location.x, a.location.y]);
    if (a.bulge !== 0) {
      const sweep = 4 * Math.atan(a.bulge);
      const chord = Math.hypot(b.location.x - a.location.x, b.location.y - a.location.y);
      if (chord > 0) {
        const radius = chord / (2 * Math.abs(Math.sin(sweep / 2)));
        const towards = (chord / 2 / Math.tan(sweep / 2)) / chord;
        const cx = (a.location.x + b.location.x) / 2 - towards * (b.location.y - a.location.y);
        const cy = (a.location.y + b.location.y) / 2 + towards * (b.location.x - a.location.x);
        const start = Math.atan2(a.location.y - cy, a.location.x - cx);
        points.push(...arcPoints(cx, cy, radius, radius, 0, start, sweep).slice(1, -1));
      }
    }
  }
  if (!closed && vertices.length > 0) points.push([vertices[vertices.length - 1].location.x, vertices[vertices.length - 1].location.y]);
  return points;
}

/**
 * A symbol block's geometry in millimetres around its hotspot: the block's lines, arcs, circles, polylines and ellipses as
 * line segments, its SOLIDs and solid hatches as triangles. A snap point or hotspot is no geometry. Text, pattern hatches
 * and nested INSERTs are left out: an instance is lines and triangles in one colour (D31).
 */
export function symbolGeometryOf(block: BlockRecord): SymbolGeometry {
  const out: Collector = { lines: [], triangles: [] };
  const base = block.begin.basePoint;
  for (const entity of block.entities) {
    if (entity instanceof Line) chain(out, [[entity.startPoint.x, entity.startPoint.y], [entity.endPoint.x, entity.endPoint.y]], false);
    // An Arc is a Circle too, so it goes first.
    else if (entity instanceof Arc) chain(out, arcPoints(entity.center.x, entity.center.y, entity.radius, entity.radius, 0, entity.startAngle, ccwSweep(entity.startAngle, entity.endAngle)), false);
    else if (entity instanceof Circle) chain(out, arcPoints(entity.center.x, entity.center.y, entity.radius, entity.radius, 0, 0, 2 * Math.PI), false);
    else if (entity instanceof LwPolyline) {
      const closed = (entity.flags & LwPolylineFlags.Closed) !== 0;
      chain(out, polylinePoints(entity.vertices, closed), closed);
    } else if (entity instanceof Ellipse) {
      const major = Math.hypot(entity.majorAxisEndPoint.x, entity.majorAxisEndPoint.y);
      const rotation = Math.atan2(entity.majorAxisEndPoint.y, entity.majorAxisEndPoint.x);
      chain(out, arcPoints(entity.center.x, entity.center.y, major, major * entity.radiusRatio, rotation, entity.startParameter, entity.endParameter - entity.startParameter), false);
    } else if (entity instanceof Solid) {
      const [a, b, c, d] = [entity.firstCorner, entity.secondCorner, entity.thirdCorner, entity.fourthCorner];
      // The corners go 1, 2, 4, 3 around it: two triangles (1, 2, 3) and (2, 3, 4); a triangle's 4 is its 3.
      out.triangles.push(a.x, a.y, b.x, b.y, c.x, c.y);
      if (d.x !== c.x || d.y !== c.y) out.triangles.push(b.x, b.y, c.x, c.y, d.x, d.y);
    } else if (entity instanceof Hatch && entity.isSolid) {
      const { coords, triangles } = triangulateFill(hatchLoops(entity), [0, 0]);
      for (const corner of triangles) out.triangles.push(coords[corner * 2], coords[corner * 2 + 1]);
    }
  }
  // About the hotspot, which is the block's base point.
  const shift = (list: number[]): number[] => list.map((v, i) => v - (i % 2 === 0 ? base.x : base.y));
  return { lines: shift(out.lines), triangles: shift(out.triangles) };
}

/** What a symbol says of itself (D4, D5), from its block's STYLE_APP data. */
export function symbolStyleOf(block: BlockRecord): SymbolStyle {
  const item = readKeyValues(block, STYLE_APP);
  const display = item.get('display');
  return {
    display: display === 'fixed' || display === 'printedMin' ? display : 'printed',
    rotatable: item.get('rotatable') === true,
    north: item.get('north') === true,
  };
}

/** The block as the page needs it (`setSymbol`). */
export const blockInfoOf = (block: BlockRecord): SymbolBlockInfo => ({ id: block.handle.toString(16).toUpperCase(), geometry: symbolGeometryOf(block), style: symbolStyleOf(block) });

/** A signature of what the page was told of a block: the same signature needs no new `setSymbol`. */
export const blockSignature = (info: SymbolBlockInfo): string => JSON.stringify([info.geometry.lines, info.geometry.triangles, info.style]);

/**
 * The instance an INSERT is, or null when it is not an INSERT of a print-size symbol. `scale` is the drawing's n of 1:n:
 * the instance's own factor is the INSERT's scale over the n/1000 a print-size symbol is written at (D4, D29).
 */
export function instanceOf(entity: Entity, scale: number, context: DrawContext): SymbolInstanceData | null {
  if (!(entity instanceof Insert) || entity.block === null || !isPrintSymbol(entity.block)) return null;
  const byLayer = entity.color.isByLayer || entity.color.isByBlock;
  const color = byLayer ? (entity.layer?.color ?? Color.fromIndex(7)) : entity.color;
  const rgb = context.rgbOf(color) ?? context.rgbOf(Color.fromIndex(7)) ?? [255, 255, 255];
  return {
    handle: entity.handle.toString(16).toUpperCase(),
    block: entity.block.handle.toString(16).toUpperCase(),
    x: entity.insertPoint.x,
    y: entity.insertPoint.y,
    rotation: entity.rotation,
    scale: (entity.xScale * 1000) / scale,
    rgb: [rgb[0], rgb[1], rgb[2]],
    byLayer,
    layer: context.indexOf(entity.layer),
  };
}
