// Invented drawings for the tests: no real drawing ever enters the repository.

import {
  BlockRecord, CadDocument, Layer, Layout, Line, LwPolyline, LwPolylineFlags, LwPolylineVertex, PlotPaperUnits, PlotRotation, PlotType, TextEntity, Viewport, XY, XYZ,
  blockModelSpaceName, type Entity,
} from '@mintplayer/mercator-cad';
import { createFontSet, createTextEngine } from '@mintplayer/mercator-text';
import { diskLoader } from '../../../text/src/test-support';
import { documentSource } from '../sheet';
import type { PlotOptions } from '../types';

export interface Invented {
  document: CadDocument;
  layer0: Layer;
  model: BlockRecord;
  /** Adds an entity to a block (model space by default). */
  add<T extends Entity>(entity: T, block?: BlockRecord, layer?: Layer): T;
  layer(name: string): Layer;
}

export function invented(): Invented {
  const document = new CadDocument();
  const layer0 = new Layer('0');
  document.layers.add(layer0);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const made = new Map<string, Layer>([['0', layer0]]);
  return {
    document,
    layer0,
    model,
    add(entity, block = model, layer = layer0) {
      entity.layer = layer;
      entity.owner = block;
      block.entities.push(entity);
      return entity;
    },
    layer(name) {
      let layer = made.get(name);
      if (layer === undefined) {
        layer = new Layer(name);
        document.layers.add(layer);
        made.set(name, layer);
      }
      return layer;
    },
  };
}

export function line(x0: number, y0: number, x1: number, y1: number): Line {
  const l = new Line();
  l.startPoint = new XYZ(x0, y0, 0);
  l.endPoint = new XYZ(x1, y1, 0);
  return l;
}

export function polyline(points: readonly (readonly [number, number])[], closed = false): LwPolyline {
  const p = new LwPolyline();
  p.flags = closed ? LwPolylineFlags.Closed : 0;
  p.vertices = points.map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  return p;
}

export function text(value: string, x: number, y: number, height: number): TextEntity {
  const t = new TextEntity();
  t.value = value;
  t.insertPoint = new XYZ(x, y, 0);
  t.height = height;
  return t;
}

/** A paper layout of `width` by `height` mm with its block, no margins. */
export function paperLayout(d: Invented, name: string, width: number, height: number, rotation: PlotRotation = PlotRotation.NoRotation): { layout: Layout; block: BlockRecord } {
  const block = new BlockRecord(`*Paper_Space_${name}`);
  block.layoutHandle = 100 + d.document.blockRecords.entries().length;
  d.document.blockRecords.add(block);
  const layout = new Layout();
  layout.name = name;
  layout.associatedBlock = block;
  layout.paperWidth = width;
  layout.paperHeight = height;
  layout.paperUnits = PlotPaperUnits.Millimeters;
  layout.paperRotation = rotation;
  layout.tabOrder = 1;
  // A layout as AutoCAD makes it: plotted as "layout" at 1:1 (the class default is "extents, fit").
  layout.plotType = PlotType.LayoutInformation;
  layout.scaledFit = 16;
  return { layout, block };
}

/** A viewport on a layout: its window in paper mm and the model view it shows (`scale` = model units per paper mm). */
export function viewport(d: Invented, block: BlockRecord, box: [number, number, number, number], centre: [number, number], scale: number, change: (v: Viewport) => void = () => undefined): Viewport {
  const v = new Viewport();
  v.center = new XYZ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2, 0);
  v.width = box[2] - box[0];
  v.height = box[3] - box[1];
  v.viewCenter = new XY(centre[0], centre[1]);
  v.viewHeight = v.height * scale;
  change(v);
  d.add(v, block);
  return v;
}

/** The first viewport of a paper space shows the sheet itself. */
export function paperViewport(d: Invented, block: BlockRecord): Viewport {
  const v = new Viewport();
  d.add(v, block);
  return v;
}

/** Plot options with the shipped fonts. */
export async function plotOptionsWithFonts(extra: PlotOptions = {}): Promise<PlotOptions> {
  const fonts = createFontSet(diskLoader);
  return { fonts, draw: { text: createTextEngine(fonts) }, creationDate: new Date(Date.UTC(2026, 11, 14)), ...extra };
}

export const sourceOf = (d: Invented, scale = 1000): ReturnType<typeof documentSource> => documentSource(d.document, { drawingScale: scale });
