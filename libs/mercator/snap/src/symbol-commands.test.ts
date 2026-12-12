import type { Draft } from '@mintplayer/mercator-cad';
import { angleFromBearing, parseBearing } from '@mintplayer/mercator-core';
import { DrawContext } from '@mintplayer/mercator-render';
import { BlockRecord, blockModelSpaceName, CadDocument } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import { DRAFTING_COMMANDS } from './drafting-commands';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry } from './primitives';
import { SelectionSet } from './selection';
import { insertScale, type SymbolChoice, type SymbolOp } from './styles-library';

// The symbol commands (styles PRD D23, D27): Hotspot, Snap point and Insert symbol, driven as the page drives them.

const empty = (): MeasureContext => {
  const document = new CadDocument();
  document.blockRecords.add(new BlockRecord(blockModelSpaceName));
  const snaps = new SnapCellSet();
  snaps.add(0, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), []));
  return { radius: 0.1, snaps, drawn: [0] };
};

const angle = (text: string) => {
  const bearing = parseBearing(text, 'gon');
  return bearing === null ? null : angleFromBearing(bearing);
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const choice = (over: Partial<SymbolChoice> = {}): SymbolChoice => ({
  item: 'Survey$Pole',
  size: 'world',
  rotatable: false,
  north: false,
  base: [1, 0],
  snapPoints: [],
  outline: [{ kind: 'line', from: [0, 0], to: [2, 0] }],
  drawingScale: 500,
  ...over,
});

async function drive(id: string, steps: ((session: CommandSession) => unknown)[], symbol: SymbolChoice | null = null) {
  const ops: SymbolOp[] = [];
  const said: string[] = [];
  const asked: { prompt: string; preview: Draft[] }[] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (_name: string, _entities, change: Modification) => {
      if (change.kind === 'symbol') ops.push(change.op);
    },
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    say: (message) => said.push(message),
    symbol,
  };
  const command = DRAFTING_COMMANDS.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  const context = empty();
  for (const step of steps) {
    await settle();
    asked.push({ prompt: session.request?.prompt ?? '', preview: [...((session.request?.preview?.([5, 5]) ?? []) as Draft[])] });
    step(session);
  }
  await settle();
  if (!session.done) session.escape();
  await session.ended;
  return { ops, said, asked, context };
}

const click = (x: number, y: number) => (s: CommandSession) => s.pick([x, y], empty());
const type = (text: string) => (s: CommandSession) => expect(s.type(text, angle), text).toBe(true);
const enter = () => (s: CommandSession) => expect(s.enter()).toBe(true);

describe('Hotspot and Snap point (D23)', () => {
  it.each([
    ['hotspot', 'hotspot'],
    ['snapPoint', 'snap'],
  ] as const)('%s places a POINT with the role at each point until Enter', async (id, role) => {
    const { ops } = await drive(id, [click(10, 20), click(11, 21), enter()]);
    expect(ops).toEqual([
      { op: 'mark', role, at: [10, 20] },
      { op: 'mark', role, at: [11, 21] },
    ]);
  });
});

describe('Insert symbol (D27)', () => {
  it('says so when no symbol was chosen', async () => {
    const { ops, said } = await drive('insertSymbol', [], null);
    expect(ops).toEqual([]);
    expect(said).toEqual(['noSymbolChosen']);
  });

  it('inserts a print-size, upright symbol at the point, at n/1000, and repeats until Escape', async () => {
    const { ops } = await drive('insertSymbol', [click(10, 20), click(12, 20)], choice({ size: 'print' }));
    expect(ops).toEqual([
      { op: 'insert', item: 'Survey$Pole', at: [10, 20], rotation: 0, scale: 0.5 },
      { op: 'insert', item: 'Survey$Pole', at: [12, 20], rotation: 0, scale: 0.5 },
    ]);
  });

  it('asks a rotation of a rotatable symbol, and a scale of a real-world one', async () => {
    const { ops, asked } = await drive(
      'insertSymbol',
      [click(10, 20), type('100'), type('2')],
      choice({ rotatable: true }),
    );
    expect(asked.map((a) => a.prompt).slice(0, 3)).toEqual(['symbolInsertion', 'symbolRotation', 'symbolScale']);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'insert', at: [10, 20], scale: 2 });
    // A rotation typed is a turn, as AutoCAD's INSERT takes it: 100 gon counter-clockwise from +x.
    expect(ops[0].op === 'insert' && ops[0].rotation).toBeCloseTo(Math.PI / 2);
  });

  it('Enter takes the default scale 1 and rotation 0', async () => {
    const { ops } = await drive('insertSymbol', [click(10, 20), enter(), enter()], choice({ rotatable: true }));
    expect(ops).toEqual([{ op: 'insert', item: 'Survey$Pole', at: [10, 20], rotation: 0, scale: 1 }]);
  });

  it('shows the symbol at the cursor while it asks, its hotspot on the cursor', async () => {
    const { asked } = await drive('insertSymbol', [click(10, 20)], choice());
    const [line] = asked[0].preview;
    // The block's line runs from 1 before the hotspot to 1 after it.
    expect(line).toMatchObject({ kind: 'line', from: [4, 5], to: [6, 5] });
  });

  it('Ctrl cycles the insertion point through the hotspot and the snap points', async () => {
    // At 1:1000 a print-size symbol's INSERT has scale 1, so the offsets are the block's own.
    const withSnaps = choice({ size: 'print', drawingScale: 1000, snapPoints: [[3, 0], [1, 2]] });
    const cycle = (s: CommandSession) => expect(s.cycle()).toBe(true);
    const { ops, asked } = await drive('insertSymbol', [cycle, click(10, 20), cycle, click(10, 20), cycle, click(10, 20)], withSnaps);
    // The first pick was with the first snap point (2 along +X of the hotspot) on the cursor: the INSERT is 2 behind it.
    expect(ops[0]).toMatchObject({ at: [8, 20] });
    // The choice stays for the next one; one more Ctrl gives the second snap point, (0, 2) above the hotspot.
    expect(ops[1]).toMatchObject({ at: [10, 18] });
    // And once more round to the hotspot.
    expect(ops[2]).toMatchObject({ at: [10, 20] });
    expect(asked[0].prompt).toBe('symbolInsertion');
  });

  it('keeps the picked point still while the rotation is chosen', async () => {
    const withSnap = choice({ rotatable: true, snapPoints: [[3, 0]] });
    const { ops } = await drive(
      'insertSymbol',
      [(s) => s.cycle(), click(10, 20), type('100'), enter()],
      withSnap,
    );
    // Turned a quarter, the snap point's offset (2, 0) becomes (0, 2).
    expect(ops[0]).toMatchObject({ op: 'insert' });
    const op = ops[0];
    if (op.op === 'insert') {
      expect(op.rotation).toBeCloseTo(Math.PI / 2);
      expect(op.at[0]).toBeCloseTo(10);
      expect(op.at[1]).toBeCloseTo(18);
    }
  });

  it('cycles only at the insertion prompt', async () => {
    let cycled: boolean | null = null;
    await drive('insertSymbol', [click(10, 20), (s) => (cycled = s.cycle())], choice({ rotatable: true, snapPoints: [[3, 0]] }));
    expect(cycled).toBe(false);
  });
});

describe('the scale of an INSERT', () => {
  it('is the user’s factor for a real-world symbol and n/1000 times it for a print-size one', () => {
    expect(insertScale(choice(), 2)).toBe(2);
    expect(insertScale(choice({ size: 'print', drawingScale: 250 }), 2)).toBe(0.5);
  });
});
