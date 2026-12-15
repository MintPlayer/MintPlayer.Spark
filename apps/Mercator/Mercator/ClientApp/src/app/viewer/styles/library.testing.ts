import { AppId, BlockRecord, blockModelSpaceName, CadDocument, Circle, Layer, Line, Point, STYLE_APP, writeKeyValues, XYZ, type Entity, type XDataValue } from '@mintplayer/mercator-cad';
import { itemIdOf, styleItems, usableItems } from '@mintplayer/mercator-snap';
import type { LibraryDrawing, LibraryEntry } from './style-library.service';
import { readStyleDrawing } from './style-reading';
import type { LibraryUse } from './style-uses';

// Style drawings for the specs, made and read as real ones are.

/** An item of a style drawing: the settings of its layer, its hotspots and its shapes. */
export interface TestItem {
  readonly settings: Readonly<Record<string, XDataValue>>;
  readonly hotspots: readonly (readonly [number, number])[];
  readonly snaps?: readonly (readonly [number, number])[];
  readonly shapes: readonly Entity[];
}

export function line(x0: number, y0: number, x1: number, y1: number): Line {
  const own = new Line();
  own.startPoint = new XYZ(x0, y0, 0);
  own.endPoint = new XYZ(x1, y1, 0);
  return own;
}

export function circle(x: number, y: number, radius: number): Circle {
  const own = new Circle();
  own.center = new XYZ(x, y, 0);
  own.radius = radius;
  return own;
}

type Settings = TestItem['settings'];

export const symbol = (shapes: readonly Entity[], settings: Settings = {}, hotspot: readonly [number, number] = [0, 0]): TestItem => ({
  settings: { kind: 'symbol', ...settings },
  hotspots: [hotspot],
  shapes,
});

export const lineStyle = (shapes: readonly Entity[], settings: Settings = {}): TestItem => ({
  settings: { kind: 'lineStyle', ...settings },
  hotspots: [
    [0, 0],
    [10, 0],
  ],
  shapes,
});

/** A tile of `width` by 2: a line along its bottom, and half a line across it. */
export const pattern = (width: number, settings: Settings = {}): TestItem => ({
  settings: { kind: 'pattern', ...settings },
  hotspots: [
    [0, 0],
    [width, 2],
  ],
  shapes: [line(0, 0, width, 0), line(1, 0, 1, 1)],
});

/** A style drawing with these items. */
export function styleDocument(items: Readonly<Record<string, TestItem>>): CadDocument {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const app = new AppId(STYLE_APP);
  app.handle = 0x10;
  document.appIds.add(app);
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = 0x1f;
  document.blockRecords.add(model);
  let handle = 0x100;
  for (const [layerName, { settings, hotspots, snaps = [], shapes }] of Object.entries(items)) {
    const layer = new Layer(layerName);
    layer.handle = handle++;
    writeKeyValues(layer, STYLE_APP, { ...settings });
    document.layers.add(layer);
    const marks = [...hotspots.map((at) => ({ at, role: 'hotspot' })), ...snaps.map((at) => ({ at, role: 'snap' }))].map(({ at, role }) => {
      const point = new Point();
      point.location = new XYZ(at[0], at[1], 0);
      writeKeyValues(point, STYLE_APP, { role });
      return point;
    });
    for (const entity of [...marks, ...shapes]) {
      entity.handle = handle++;
      entity.layer = layer;
      entity.owner = model;
      model.entities.push(entity);
    }
    // Stored, the settings refer to the drawing's own application id.
    for (const object of [layer, ...marks]) for (const data of object.extendedData ?? []) data.appId = app;
  }
  return document;
}

/** A style drawing with these items, read as the page reads one from the server, with all of them in use. */
export function libraryOf(drawing: { id?: string; name?: string; version?: string }, items: Readonly<Record<string, TestItem>>): LibraryUse {
  const read = readStyleDrawing(drawing.id ?? 'styles/1', drawing.name ?? 'Survey', drawing.version ?? '2', styleDocument(items));
  return { drawing: read.data, records: read.records, items: usableItems(styleItems(read.data)).map((item) => itemIdOf(read.data, item)) };
}

/** The same as the page's library holds it. */
export const drawingOf = ({ drawing, records }: LibraryUse): LibraryDrawing => ({
  data: drawing,
  records: records as LibraryDrawing['records'],
  starter: false,
  folder: null,
  templates: [],
  items: usableItems(styleItems(drawing)),
});

export const entriesOf = (drawing: LibraryDrawing): LibraryEntry[] => drawing.items.map((item) => ({ id: itemIdOf(drawing.data, item), key: item.key, drawing, item }));
