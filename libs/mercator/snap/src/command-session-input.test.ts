import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost } from './command-session';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry } from './primitives';
import { SelectionSet } from './selection';
import { DEFAULT_INPUT, type InputContext, type InputSettings } from './tracking';

// A cell with one line from (0, 0) to (100, 0).
function context(input?: InputContext): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const line = new Line();
  line.startPoint = new XYZ(0, 0, 0);
  line.endPoint = new XYZ(100, 0, 0);
  line.layer = layer;
  line.owner = model;
  model.entities.push(line);
  const snaps = new SnapCellSet();
  snaps.add(0, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), [['1', line]]));
  return { radius: 2, snaps, drawn: [0], ...(input === undefined ? {} : { input }) };
}

const input = (settings: Partial<InputSettings>): InputContext => ({ settings: { ...DEFAULT_INPUT, ...settings }, acquired: [], pixels: 1 });
const host = () => ({ draw: () => undefined, undo: () => undefined, changed: () => undefined, last: null }) as unknown as CommandHost;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const angle = () => null;

// A command that asks for two points and keeps them.
function twoPoints() {
  const got: Vec2[] = [];
  const session = new CommandSession(
    'test',
    async (io) => {
      const a = (await io.point({ prompt: 'first' })) as Vec2;
      got.push(a);
      const b = (await io.point({ prompt: 'next', from: a })) as Vec2;
      got.push(b);
    },
    host(),
  );
  return { session, got };
}

describe('ALL at a select prompt (PRD §5.45)', () => {
  it('asks the page to select everything drawn, and the prompt stays until Enter', async () => {
    let asked = 0;
    const selection = new SelectionSet();
    const h = { ...host(), selection, selectAll: () => (asked++, selection.apply([{ handle: '1', cell: 0 }], 'add'), 1) } as unknown as CommandHost;
    let got: unknown = null;
    const session = new CommandSession('test', async (io) => {
      got = await io.select({ prompt: 'selectObjects' });
    }, h);
    await settle();
    expect(session.type('all', angle)).toBe(true);
    expect(asked).toBe(1);
    expect(session.request?.kind).toBe('select');
    expect(session.enter()).toBe(true);
    await settle();
    expect(got).toEqual([{ handle: '1', cell: 0 }]);
  });

  it('is not taken at a source prompt, nor without a page that can', async () => {
    const selection = new SelectionSet();
    let asked = 0;
    const h = { ...host(), selection, selectAll: () => (asked++, 0) } as unknown as CommandHost;
    const single = new CommandSession('test', async (io) => void (await io.select({ prompt: 'source', single: true })), h);
    await settle();
    expect(single.type('ALL', angle)).toBe(false);
    expect(asked).toBe(0);
    const bare = new CommandSession('test', async (io) => void (await io.select({ prompt: 'selectObjects' })), { ...host(), selection } as unknown as CommandHost);
    await settle();
    expect(bare.type('ALL', angle)).toBe(false);
  });
});

describe('the session\'s drafting aids (PRD §5.39)', () => {
  it('runs ortho from the previous point', async () => {
    const { session } = twoPoints();
    await settle();
    session.pick([0, 50], context());
    await settle();
    session.hover([40, 53], context(input({ ortho: true })));
    expect(session.cursor!.point).toEqual([40, 50]);
    expect(session.cursor!.guide!.kind).toBe('ortho');
  });

  it('prefers the object snap to ortho', async () => {
    const { session } = twoPoints();
    await settle();
    session.pick([0, 50], context());
    await settle();
    session.hover([99, 1], context(input({ ortho: true })));
    expect(session.cursor!.snap!.kind).toBe('endpoint');
    expect(session.cursor!.point).toEqual([100, 0]);
  });

  it('snaps once to the kind a typed word names, and then forgets it', async () => {
    const { session, got } = twoPoints();
    await settle();
    // Near the middle of the line, with endpoints and midpoint both in reach? Only the midpoint is wanted.
    expect(session.type('mid', angle)).toBe(true);
    expect(session.once).toBe('midpoint');
    session.hover([51, 1], context());
    expect(session.cursor!.snap!.kind).toBe('midpoint');
    session.pick([51, 1], context());
    await settle();
    expect(got[0]).toEqual([50, 0]);
    expect(session.once).toBeNull();
  });

  it('snaps once with OSNAP off, and NON turns the running snaps off for one point', async () => {
    const { session } = twoPoints();
    await settle();
    session.snapping = false;
    session.setOnce('endpoint');
    session.hover([99, 1], context());
    expect(session.cursor!.snap!.kind).toBe('endpoint');
    session.snapping = true;
    session.setOnce('none');
    session.hover([99, 1], context());
    expect(session.cursor!.snap).toBeNull();
  });

  it('holds extension and parallel off while OSNAP is off', async () => {
    const { session } = twoPoints();
    await settle();
    session.pick([0, 50], context());
    await settle();
    const aids: InputContext = { ...input({}), acquired: [{ point: [100, 10], outward: [1, 0] }] };
    session.hover([150, 11], context(aids));
    expect(session.cursor!.guide!.kind).toBe('extension');
    session.snapping = false;
    session.hover([150, 11], context(aids));
    expect(session.cursor!.guide).toBeNull();
    session.setOnce('extension');
    session.hover([150, 11], context(aids));
    expect(session.cursor!.guide!.kind).toBe('extension');
  });

  it('leaves a typed number to the prompt', async () => {
    const { session } = twoPoints();
    await settle();
    expect(session.type('1,2', angle)).toBe(true);
    expect(session.once).toBeNull();
  });
});
