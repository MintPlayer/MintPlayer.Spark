import { BlockRecord, blockModelSpaceName, CadDocument, Circle, Layer, Line, XYZ, type Draft, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { expect } from 'vitest';
import { angleFromBearing, parseBearing, type Ucs } from '@mintplayer/mercator-core';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type CommandOp, type Modification } from './command-session';
import type { CommandRun } from './command-session';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry } from './primitives';
import { SelectionSet, type SelectedEntity } from './selection';
import { DEFAULT_INPUT, type InputSettings } from './tracking';

// Shared by the tests of the coordinate systems, the held lines and the text commands (styles PRD D37 to D41): a cell of
// lines and circles, and a command driven as the page drives it.

/** A cell with the lines `[x0, y0, x1, y1]` (ids '1', '2', …) and the circles `[x, y, r]` (ids 'c1', …); aids on when given. */
export function cell(lines: readonly (readonly [number, number, number, number])[], circles: readonly (readonly [number, number, number])[] = [], aids?: Partial<InputSettings>): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const pairs: [string, Entity][] = [];
  lines.forEach(([x0, y0, x1, y1], i) => {
    const line = new Line();
    line.startPoint = new XYZ(x0, y0, 0);
    line.endPoint = new XYZ(x1, y1, 0);
    line.layer = layer;
    line.owner = model;
    model.entities.push(line);
    pairs.push([String(i + 1), line]);
  });
  circles.forEach(([x, y, r], i) => {
    const circle = new Circle();
    circle.center = new XYZ(x, y, 0);
    circle.radius = r;
    circle.layer = layer;
    circle.owner = model;
    model.entities.push(circle);
    pairs.push([`c${i + 1}`, circle]);
  });
  return cellOf(document, pairs, aids);
}

/** A cell of any entities, by id, already in `document`'s model space (point-on-shape tests: arcs, polylines, ellipses). */
export function cellOf(document: CadDocument, pairs: readonly (readonly [string, Entity])[], aids?: Partial<InputSettings>): MeasureContext {
  const snaps = new SnapCellSet();
  snaps.add(0, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), pairs));
  return {
    radius: 0.1,
    snaps,
    drawn: [0],
    ...(aids === undefined ? {} : { input: { settings: { ...DEFAULT_INPUT, ...aids }, acquired: [], pixels: 1 } }),
  };
}

export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The page's reader of typed angles (§5.34): a bearing in degrees, clockwise from north, as radians from +x. */
export const degrees = (text: string): number | null => {
  const bearing = parseBearing(text, 'deg');
  return bearing === null ? null : angleFromBearing(bearing);
};

export interface Driven {
  readonly drawn: Draft[][];
  readonly ops: CommandOp[];
  readonly modified: { readonly name: string; readonly entities: readonly SelectedEntity[]; readonly change: Modification }[];
  readonly said: string[];
  readonly session: CommandSession;
}

/** Runs a command, its steps each after it has asked; what it drew, applied and said. */
export async function drive(run: CommandRun, steps: ((session: CommandSession) => unknown)[], ucs?: Ucs): Promise<Driven> {
  const drawn: Draft[][] = [];
  const ops: CommandOp[] = [];
  const modified: Driven['modified'] = [];
  const said: string[] = [];
  const host: CommandHost = {
    draw: (_, drafts) => drawn.push([...drafts]),
    modify: (name, entities, change) => modified.push({ name, entities, change }),
    undo: () => drawn.pop(),
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    say: (message) => said.push(message),
    apply: (op) => ops.push(op),
  };
  const session = new CommandSession('test', run, host);
  if (ucs !== undefined) session.ucs = ucs;
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { drawn, ops, modified, said, session };
}

export const typed = (text: string) => (s: CommandSession) => expect(s.type(text, degrees), text).toBe(true);

export function near(actual: readonly number[], expected: readonly number[], digits = 9): void {
  expect(actual.length).toBe(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], digits));
}
