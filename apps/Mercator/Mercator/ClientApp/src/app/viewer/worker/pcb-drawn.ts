import type { CadDocument, Entity, Layer } from '@mintplayer/mercator-cad';
import { solidPieces } from '@mintplayer/mercator-pcb';
import { DrawContext, drawEntity, type DrawSink, type DrawStyle, type Vec2 } from '@mintplayer/mercator-render';
import { textOptions } from '../fonts/drawing-fonts';

// What an entity puts on its layers, whatever kind it is (docs/mercator_command_ui_PRD.md D35, D36): the renderer draws it, so a line, an arc, a
// spline, a text and a fill are all read as the user sees them. The board's reader takes its copper and its edge from here. Coordinates in mm.

/** A line as it is drawn: its straight pieces, and its arcs as chords. */
export interface DrawnStroke {
  readonly layer: Layer;
  /** Its line weight in mm; 0 for the thinnest line. */
  readonly weight: number;
  /** x, y pairs; a closed line ends where it starts. */
  readonly points: number[];
}

/** A filled piece without holes. */
export interface DrawnArea {
  readonly layer: Layer;
  /** x, y pairs. */
  readonly points: number[];
}

/** How far a chord of an arc may lie inside it, in mm: a twentieth of what a board house cuts to. */
const ARC_TOLERANCE = 0.005;
/** Two pieces that meet this closely are one line, in mm. */
const JOINED = 1e-6;

/** An arc as chords, its first point included. */
export function arcPoints(center: Vec2, radius: number, start: number, sweep: number): Vec2[] {
  const step = radius > ARC_TOLERANCE ? 2 * Math.acos(1 - ARC_TOLERANCE / radius) : Math.PI / 2;
  const count = Math.max(2, Math.ceil(Math.abs(sweep) / step));
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = start + (sweep * i) / count;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)] as Vec2;
  });
}

/** Reads what entities of one document draw. Its context is made once, since it indexes every layer. */
export class DrawnShapes {
  private readonly context: DrawContext;

  constructor(document: CadDocument) {
    this.context = new DrawContext(document, textOptions());
  }

  read(entity: Entity): { strokes: DrawnStroke[]; areas: DrawnArea[] } {
    const strokes: DrawnStroke[] = [];
    const areas: DrawnArea[] = [];
    const { layers } = this.context;
    // A line style's symbols are decoration along a line, no copper of their own.
    let symbol = false;
    const add = (points: readonly Vec2[], style: DrawStyle): void => {
      const layer = layers[style.layer];
      if (symbol || layer === undefined) return;
      const last = strokes.at(-1);
      const joined =
        last !== undefined &&
        last.layer === layer &&
        last.weight === style.weight &&
        Math.hypot(last.points[last.points.length - 2] - points[0][0], last.points[last.points.length - 1] - points[0][1]) <= JOINED;
      const into = joined ? last : { layer, weight: style.weight, points: [...points[0]] };
      if (!joined) strokes.push(into);
      into.points.push(...points.slice(1).flat());
    };
    const sink: DrawSink = {
      textMode: 'outlines',
      hatchLines: true,
      segment: (a, b, _dist, style) => {
        if (a[0] !== b[0] || a[1] !== b[1]) add([a, b], style);
      },
      arc: (center, radius, start, sweep, _dist, style) => {
        if (radius > 0) add(arcPoints(center, radius, start, sweep), style);
      },
      point: () => undefined,
      glyph: () => undefined,
      fill: (loops, style, pattern) => {
        const layer = layers[style.layer];
        if (pattern === null && layer !== undefined) for (const points of solidPieces(loops)) areas.push({ layer, points });
      },
      shape: (inside) => (symbol = inside),
    };
    drawEntity(entity, sink, this.context, 'all');
    return { strokes, areas };
  }
}
