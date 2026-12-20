import { Arc, Color, fromRecords, Insert, Line, XYZ, type CadDocument, type CadRecords, type Entity, type Similarity } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { buildScene, DrawContext, drawEntity, invert, type DrawSink } from '@mintplayer/mercator-render';
import { isPcbDesign, referencePlacement, shownReferences, tiedPlaces, unitsPerMetreOfDocument, type ShownBoard } from '@mintplayer/mercator-snap';
import type { EnclosureFacts } from '../annotate/annotation.protocol';
import { textOptions } from '../fonts/drawing-fonts';
import type { StylesHost } from '../styles/styles-host';
import { boardParts, readBoard } from './pcb-board-items';
import { drawnBox } from './reference-ties';

// The enclosure of a design, read for its board (docs/mercator_command_ui_PRD.md D57, D58): another drawing of the user's, which the page reads
// and this worker only looks at. Its lines are drawn behind the copper and round the board in 3D, never stored in the design, and its ties
// say which connectors belong elsewhere now.

/** A line of the enclosure on the board: straight, from a to b, or an arc from `start`, turning by `sweep` (counter-clockwise when positive). */
export type EnclosureLine = { readonly a: Vec2; readonly b: Vec2 } | { readonly center: Vec2; readonly radius: number; readonly start: number; readonly sweep: number };

/**
 * What takes the enclosure's coordinates to the board's: the reverse of where it shows the board, or the same place for a board that has its
 * edge from it. Null when it does neither: the board doesn't stand in it.
 */
export function enclosurePlacement(enclosure: CadDocument, designId: string, board: ShownBoard, boardUnitsPerMetre: number, givesEdge: boolean): Similarity | null {
  const scale = boardUnitsPerMetre / unitsPerMetreOfDocument(enclosure);
  const [shown] = givesEdge ? [] : shownReferences(enclosure, designId, board);
  const back = givesEdge ? ([1, 0, 0, 1, 0, 0] as const) : shown === undefined ? null : invert(referencePlacement(shown.block, shown.inserts[0]));
  return back === null ? null : (back.map((value) => value * scale) as unknown as Similarity);
}

/**
 * The lines of the enclosure's drawing on the board, as that drawing shows them, those of its blocks too. The boards it shows
 * are left out, and so are texts, fills and pictures, and what is on a hidden layer.
 */
export function enclosureLines(enclosure: CadDocument, designId: string, m: Similarity): EnclosureLine[] {
  const lines: EnclosureLine[] = [];
  const to = ([x, y]: Vec2): Vec2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const size = Math.hypot(m[0], m[1]);
  const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
  const turn = Math.atan2(m[1], m[0]);
  let inText = false;
  const sink: DrawSink = {
    text: (begin) => void (inText = begin),
    segment: (a, b) => void (inText || lines.push({ a: to(a), b: to(b) })),
    arc: (center, radius, start, sweep) => void (inText || lines.push({ center: to(center), radius: radius * size, start: mirrored ? turn - start : turn + start, sweep: mirrored ? -sweep : sweep })),
    point: () => undefined,
    glyph: () => undefined,
    fill: () => undefined,
  };
  const context = new DrawContext(enclosure, textOptions());
  for (const entity of enclosure.modelSpace()?.entities ?? []) {
    if (entity instanceof Insert && entity.block?.link?.sourceId === designId) continue;
    drawEntity(entity, sink, context);
  }
  return lines;
}

/** How finely an arc is drawn as chords, in radians. */
const CHORD = Math.PI / 24;

/** The lines as runs of x0, y0, x1, y1, each arc as chords: for 3D. */
export function enclosureRuns(lines: readonly EnclosureLine[]): number[] {
  return lines.flatMap((line) => {
    if ('a' in line) return [...line.a, ...line.b];
    const steps = Math.max(1, Math.ceil(Math.abs(line.sweep) / CHORD));
    const at = (k: number): Vec2 => {
      const angle = line.start + (line.sweep * k) / steps;
      return [line.center[0] + line.radius * Math.cos(angle), line.center[1] + line.radius * Math.sin(angle)];
    };
    return Array.from({ length: steps }, (_, k) => [...at(k), ...at(k + 1)]).flat();
  });
}

/** The colour of the enclosure's lines behind the copper: a quiet one that none of the board's layers has. */
const ENCLOSURE_COLOR = [122, 132, 158] as const;

function entityOf(line: EnclosureLine): Entity {
  let entity: Entity;
  if ('a' in line) {
    entity = Object.assign(new Line(), { startPoint: new XYZ(line.a[0], line.a[1], 0), endPoint: new XYZ(line.b[0], line.b[1], 0) });
  } else {
    const [from, to] = line.sweep >= 0 ? [line.start, line.start + line.sweep] : [line.start + line.sweep, line.start];
    entity = Object.assign(new Arc(), { center: new XYZ(line.center[0], line.center[1], 0), radius: line.radius, startAngle: from, endAngle: to });
  }
  entity.color = Color.fromRgb(...ENCLOSURE_COLOR);
  return entity;
}

/**
 * What a design's boards need of one of its enclosures (multi-board PRD F2): for each board that stands in it its lines, as that board lies,
 * and where its ties put that board's connectors. Null for a drawing that is no design.
 */
export async function enclosureFacts(host: StylesHost, designId: string, enclosureId: string, records: CadRecords): Promise<EnclosureFacts[] | null> {
  const document = host.view.builder.entities([]).document;
  const design = isPcbDesign(document) ? document.header.pcb : null;
  if (design === null) return null;
  const enclosure = fromRecords(records);
  const unitsPerMetre = unitsPerMetreOfDocument(document);
  const found: EnclosureFacts[] = [];
  for (const board of design.boards) {
    const shown = { id: board.id, first: board === design.boards[0] };
    const placement = enclosurePlacement(enclosure, designId, shown, unitsPerMetre, board.links.some((link) => link.sourceId === enclosureId));
    if (placement === null) continue;
    const lines = enclosureLines(enclosure, designId, placement);
    const places = tiedPlaces(enclosure, designId, shown, unitsPerMetre, drawnBox(enclosure));
    const at = places.length === 0 ? new Map() : new Map(boardParts(document, await readBoard(host, document, board)).map((part) => [part.name, part]));
    found.push({
      board: board.id,
      tiles: lines.length === 0 ? [] : buildScene(document, { glyphs: host.view.atlas, text: host.view.fonts.engine, layers: 'all' }, lines.map(entityOf)).tiles,
      runs: enclosureRuns(lines),
      ties: places.map((place) => {
        const part = at.get(place.designator);
        return { place, part: part === undefined ? null : { handle: part.handle, at: [part.x, part.y] as const } };
      }),
    });
  }
  return found;
}
