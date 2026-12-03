import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import type { MeasureContext } from './measure-tool';
import { MODIFY_COMMANDS } from './modify-commands';
import { EntityGeometry } from './primitives';
import { SelectionSet, type SelectedEntity } from './selection';

// The modify tools (PRD §5.37), driven as the page drives them: a selection made first, or picked at the prompt.

const X = 150_000;
const Y = 170_000;

// Three lines in cell 4: '1' along x, '2' along y, '3' the hypotenuse of the 4-3-5 triangle.
function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const pairs: [string, Line][] = [
    ['1', [X, Y, X + 4, Y]],
    ['2', [X, Y, X, Y + 3]],
    ['3', [X + 4, Y, X, Y + 3]],
  ].map(([id, [x0, y0, x1, y1]]) => {
    const line = new Line();
    line.startPoint = new XYZ(x0 as number, y0 as number, 0);
    line.endPoint = new XYZ(x1 as number, y1 as number, 0);
    line.layer = layer;
    line.owner = model;
    model.entities.push(line);
    return [id as string, line];
  });
  const snaps = new SnapCellSet();
  snaps.add(4, packSnaps(new EntityGeometry(new DrawContext(document), 'all'), pairs));
  return { radius: 0.1, snaps, drawn: [4] };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Runs a command through its steps, each after the command has asked; what it changed. */
async function drive(id: string, steps: ((session: CommandSession) => unknown)[], selection = new SelectionSet()) {
  const modified: [string, SelectedEntity[], Modification][] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push([name, [...entities], change]),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection,
  };
  const command = MODIFY_COMMANDS.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { modified, selection };
}

describe('the modify tools (PRD §5.37)', () => {
  const where = context();

  it('ERASE: picks at "Select objects", Shift takes one out, Enter erases the rest', async () => {
    const { modified, selection } = await drive('erase', [
      (s) => {
        expect(s.request?.kind).toBe('select');
        s.pick([X + 2, Y], where);
      },
      (s) => s.pick([X, Y + 1], where),
      (s) => s.pick([X + 2, Y + 1.5], where),
      (s) => s.pick([X, Y + 1], where, true),
      (s) => expect(s.enter()).toBe(true),
    ]);
    expect(modified).toEqual([
      [
        'erase',
        [
          { handle: '1', cell: 4 },
          { handle: '3', cell: 4 },
        ],
        { kind: 'erase' },
      ],
    ]);
    expect(selection.size).toBe(0);
  });

  it('ERASE: a selection made first is erased at once (noun-verb, D30)', async () => {
    const selection = new SelectionSet();
    selection.drag([X - 1, Y - 1], [X + 5, Y + 4], where);
    const { modified } = await drive('erase', [], selection);
    expect(modified.map(([, entities]) => entities.map((e) => e.handle).sort())).toEqual([['1', '2', '3']]);
    expect(selection.size).toBe(0);
  });

  it('ERASE: a crossing at the prompt, and Enter with nothing selected changes nothing', async () => {
    const crossing = await drive('erase', [(s) => s.drag([X + 0.5, Y + 0.5], [X - 0.5, Y - 0.5], where), (s) => s.enter()]);
    expect(crossing.modified.map(([, entities]) => entities.map((e) => e.handle).sort())).toEqual([['1', '2']]);
    const nothing = await drive('erase', [(s) => s.type('', () => null)]);
    expect(nothing.modified).toEqual([]);
  });

  it('ERASE: Escape at the prompt erases nothing and lets go of what it had picked', async () => {
    const { modified, selection } = await drive('erase', [(s) => s.pick([X + 2, Y], where), (s) => s.escape()]);
    expect(modified).toEqual([]);
    expect(selection.size).toBe(0);
  });

  it('has the modify group\'s commands, with AutoCAD\'s aliases', () => {
    expect(MODIFY_COMMANDS.map((c) => [c.id, c.group, c.aliases])).toContainEqual(['erase', 'modify', ['E']]);
  });
});
