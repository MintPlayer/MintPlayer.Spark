import type { LineType } from './generated/tables/linetype';
import { Entity } from './generated/entities/entity';
import { Arc, Circle, Line } from './generated/entities/line';
import { LwPolyline } from './generated/entities/lwpolyline';
import { Polyline3D } from './generated/entities/polyline';
import { readKeyValues, STYLE_APP } from './mercator-xdata';
import { PartEncoder, PartialDocument, storedClassName } from './records';
import { composeSimilarity, rotationAbout, scalingAbout, transformEntity, translation, TransformRefused } from './transform';

// A complex line style's off-line geometry on export (docs/mercator_styles_symbols_PRD.md D24, S2 (b)). A line style that
// has more than dashes (a fence's crosses) is an LTYPE with MERCATOR_STYLE `shape` naming a block, `<group>$<name>$LT`,
// which holds ONE period of the geometry from the origin along +X. A DWG or DXF has no such thing without a compiled .shx
// (AutoCAD's shape elements; our library writes none), so the export keeps the LTYPE's dashes, which every program draws,
// and writes the geometry as plain entities: one copy of the period per full period along the path, the first at the
// path's start, turned to the path's direction there. That is the renderer's own placement (D32).

type Piece =
  | { readonly kind: 'line'; readonly ax: number; readonly ay: number; readonly angle: number; readonly length: number }
  | { readonly kind: 'arc'; readonly cx: number; readonly cy: number; readonly r: number; readonly start: number; readonly sweep: number; readonly length: number };

/** A point on a piece, and the direction the path runs there. */
function at(piece: Piece, distance: number): { x: number; y: number; angle: number } {
  if (piece.kind === 'line') {
    return { x: piece.ax + Math.cos(piece.angle) * distance, y: piece.ay + Math.sin(piece.angle) * distance, angle: piece.angle };
  }
  const theta = piece.start + piece.sweep * (distance / piece.length);
  return {
    x: piece.cx + piece.r * Math.cos(theta),
    y: piece.cy + piece.r * Math.sin(theta),
    angle: theta + (piece.sweep > 0 ? Math.PI / 2 : -Math.PI / 2),
  };
}

const linePiece = (ax: number, ay: number, bx: number, by: number): Piece => ({ kind: 'line', ax, ay, angle: Math.atan2(by - ay, bx - ax), length: Math.hypot(bx - ax, by - ay) });

const arcPiece = (cx: number, cy: number, r: number, start: number, sweep: number): Piece => ({ kind: 'arc', cx, cy, r, start, sweep, length: r * Math.abs(sweep) });

/** The pieces a path entity runs along, in order; null for a type this walk does not follow. */
function piecesOf(entity: Entity): Piece[] | null {
  if (entity instanceof Line) return [linePiece(entity.startPoint.x, entity.startPoint.y, entity.endPoint.x, entity.endPoint.y)];
  if (entity instanceof Circle && !(entity instanceof Arc)) return [arcPiece(entity.center.x, entity.center.y, entity.radius, 0, Math.PI * 2)];
  if (entity instanceof Arc) {
    const turn = Math.PI * 2;
    const sweep = (((entity.endAngle - entity.startAngle) % turn) + turn) % turn;
    return [arcPiece(entity.center.x, entity.center.y, entity.radius, entity.startAngle, sweep === 0 ? turn : sweep)];
  }
  if (entity instanceof LwPolyline) {
    const vertices = entity.vertices;
    const pieces: Piece[] = [];
    const count = entity.isClosed ? vertices.length : vertices.length - 1;
    for (let i = 0; i < count; i++) {
      const p = vertices[i];
      const q = vertices[(i + 1) % vertices.length];
      const [px, py, qx, qy] = [p.location.x, p.location.y, q.location.x, q.location.y];
      const chord = Math.hypot(qx - px, qy - py);
      if (!(chord > 0)) continue;
      if (p.bulge === 0) {
        pieces.push(linePiece(px, py, qx, qy));
        continue;
      }
      // A bulge b is the tangent of a quarter of the arc's sweep, counter-clockwise when positive; the centre lies on the
      // chord's left at (chord / 2) / tan(sweep / 2), on its right when that is negative.
      const sweep = 4 * Math.atan(p.bulge);
      const offset = chord / 2 / Math.tan(sweep / 2);
      const cx = (px + qx) / 2 + (-(qy - py) / chord) * offset;
      const cy = (py + qy) / 2 + ((qx - px) / chord) * offset;
      pieces.push(arcPiece(cx, cy, Math.hypot(px - cx, py - cy), Math.atan2(py - cy, px - cx), sweep));
    }
    return pieces;
  }
  // A 3D polyline runs along its corners in the plan, with no arcs (docs/mercator_leftovers_PRD.md D32).
  if (entity instanceof Polyline3D) {
    const corners = entity.vertices.map((vertex) => vertex.location);
    const count = entity.isClosed() ? corners.length : corners.length - 1;
    const pieces: Piece[] = [];
    for (let i = 0; i < count; i++) {
      const [p, q] = [corners[i], corners[(i + 1) % corners.length]];
      if (Math.hypot(q.x - p.x, q.y - p.y) > 0) pieces.push(linePiece(p.x, p.y, q.x, q.y));
    }
    return pieces;
  }
  return null;
}

/** The linetype the entity is drawn with: its own, or its layer's when it is ByLayer; null for ByBlock or none. */
function lineTypeOf(entity: Entity): LineType | null {
  const own = entity.lineType;
  const name = own?.name.toUpperCase();
  if (own !== null && name !== 'BYLAYER') return name === 'BYBLOCK' ? null : own;
  const layerType = entity.layer?.lineType ?? null;
  return layerType !== null && !['BYLAYER', 'BYBLOCK'].includes(layerType.name.toUpperCase()) ? layerType : null;
}

/** The most entities an export adds, so one huge path with a tiny period cannot make a file of millions. */
export const EXPLODE_CAP = 1_000_000;

/**
 * The plain entities that stand for the complex line styles of `entities`: for each entity drawn with a linetype whose
 * MERCATOR_STYLE `shape` names a block of `partial`'s document, one copy of the block's entities per full period along its
 * path (a line, an arc, a circle or a polyline with bulges). The period is the linetype's pattern length times the
 * linetype scales of the header and the entity; the geometry is in the item's units, scaled by the same, and by n/1000 for a
 * print-size style (millimetres on paper, MERCATOR_STYLE `printScale` = n). A copy takes a handle from `take`, the path's
 * owner and layer, its colour, lineweight and transparency, and the continuous linetype, so it is not dashed again.
 *
 * `skipped` names the types of path entities that were not (fully) exploded: a type that is no walked path, a block entity
 * the transforms cannot move, or a path stopped at `cap`. Entities of no complex style add nothing and report nothing.
 */
export function explodeLineStyles(
  partial: PartialDocument,
  entities: readonly Entity[],
  take: () => number,
  cap: number = EXPLODE_CAP,
): { added: Entity[]; skipped: string[] } {
  const document = partial.document;
  const added: Entity[] = [];
  const skipped = new Set<string>();
  const encoder = new PartEncoder();
  const continuous = document.lineTypes.get('Continuous');
  for (const entity of entities) {
    const lineType = lineTypeOf(entity);
    if (lineType === null) continue;
    const style = readKeyValues(lineType, STYLE_APP);
    const shape = style.get('shape');
    const block = typeof shape === 'string' ? document.blockRecords.get(shape) : null;
    if (block === null || block === undefined || block.entities.length === 0) continue;
    const scales = entity.lineTypeScale * document.header.lineTypeScale;
    const period = lineType.patternLength * scales;
    if (!(period > 0)) continue;
    const print = style.get('printScale');
    const k = (typeof print === 'number' && print > 0 ? print / 1000 : 1) * scales;
    const pieces = piecesOf(entity);
    if (pieces === null) {
      skipped.add(storedClassName(entity));
      continue;
    }
    // The distance along the whole path of each piece's start, so a copy's place is found by its distance.
    const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
    let count = Math.floor(total / period + 1e-9);
    const room = Math.floor((cap - added.length) / block.entities.length);
    if (count > room) {
      count = Math.max(room, 0);
      skipped.add(storedClassName(entity));
    }
    let piece = 0;
    let start = 0;
    for (let n = 0; n < count; n++) {
      const distance = n * period;
      while (piece < pieces.length - 1 && distance >= start + pieces[piece].length - 1e-12) start += pieces[piece++].length;
      const where = at(pieces[piece], Math.min(distance - start, pieces[piece].length));
      const place = composeSimilarity(translation(where.x, where.y), composeSimilarity(rotationAbout([0, 0], where.angle), scalingAbout([0, 0], k)));
      for (const source of block.entities) {
        const handle = take();
        const copy = partial.detached(encoder.entity(source, 0), new Map([[source.handle.toString(16).toUpperCase(), handle]]))[0] as Entity;
        try {
          transformEntity(copy, place);
        } catch (error) {
          if (!(error instanceof TransformRefused)) throw error;
          skipped.add(error.typeName);
          continue;
        }
        copy.xDictionary = null;
        copy.reactors = null;
        copy.owner = entity.owner;
        copy.layer = entity.layer;
        copy.color = entity.color;
        copy.lineWeight = entity.lineWeight;
        copy.transparency = entity.transparency;
        copy.lineType = continuous;
        copy.lineTypeScale = 1;
        added.push(copy);
      }
    }
  }
  return { added, skipped: [...skipped] };
}
