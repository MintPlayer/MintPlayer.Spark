import { PartEncoder, readKeyValues, STYLE_APP, type CadDocument, type RecordObject } from '@mintplayer/mercator-cad';
import { styleShapeOf, type StyleDrawingData, type StyleShapeData } from '@mintplayer/mercator-snap';

// A style drawing read as the plain data the library works on (styles PRD D23): its layers with their STYLE_APP pairs,
// its shapes as drafts with their roles, and the original records of the shapes, which a symbol's block is built from so
// that a SOLID or a colour survives (a `Draft` has no solid). The shapes are the open style drawing's own reader's
// (`styleShapeOf`), so the Styles panel and the library agree on which items are valid.

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** A style drawing's data, and the records of its shapes by shape handle. */
export interface ReadStyleDrawing {
  readonly data: StyleDrawingData;
  readonly records: Record<string, [string, RecordObject][]>;
}

/** Reads a whole style drawing: `id` is its key, `version` what a copy of its items compares against (D25). */
export function readStyleDrawing(id: string, name: string, version: string, document: CadDocument): ReadStyleDrawing {
  const layers = document.layers.entries().map((layer) => ({ handle: hex(layer.handle), name: layer.name, settings: readKeyValues(layer, STYLE_APP) }));
  const shapes: StyleShapeData[] = [];
  const records: Record<string, [string, RecordObject][]> = {};
  const encoder = new PartEncoder();
  const model = document.modelSpace();
  for (const entity of model === null ? [] : model.entities) {
    const shape = styleShapeOf(entity);
    if (shape === null) continue;
    shapes.push(shape);
    records[shape.handle] = encoder.entity(entity, 0);
  }
  return { data: { id, name, version, layers, shapes }, records };
}
