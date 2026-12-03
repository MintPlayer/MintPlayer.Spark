import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type Modification, type QuickSelectRequest } from './command-session';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry } from './primitives';
import { SelectionSet, type SelectedEntity } from './selection';
import { QUICK_SELECT_DIALOG, SELECTION_COMMANDS } from './selection-commands';

// QSELECT and MATCHPROP (PRD §5.38), driven as the page drives them.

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

async function drive(id: string, steps: ((session: CommandSession) => unknown)[], selection = new SelectionSet(), found = 3) {
  const modified: [string, SelectedEntity[], Modification][] = [];
  const asked: QuickSelectRequest[] = [];
  const said: string[] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push([name, [...entities], change]),
    quickSelect: async (request) => {
      asked.push(request);
      return found;
    },
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection,
    say: (message) => said.push(message),
  };
  const command = SELECTION_COMMANDS.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { modified, asked, said, selection };
}

describe('QSELECT (§5.38)', () => {
  const query = { type: 'LINE', property: 'layer', operator: 'equals' as const, value: '0' };

  it('shows its form, sends the answer as a query, and ends', async () => {
    const { asked, said } = await drive('quickSelect', [
      (s) => {
        expect(s.request).toMatchObject({ kind: 'dialog', dialog: QUICK_SELECT_DIALOG });
        expect(s.submit({ query, mode: 'add' })).toBe(true);
      },
    ]);
    expect(asked).toEqual([{ query, mode: 'add' }]);
    expect(said).toEqual([]);
  });

  it('says when nothing was found', async () => {
    const { said } = await drive('quickSelect', [(s) => s.submit({ query, mode: 'replace' })], new SelectionSet(), 0);
    expect(said).toEqual(['quickSelectNone']);
  });

  it('asks nothing when the form is dismissed', async () => {
    const { asked } = await drive('quickSelect', [(s) => s.submit(null)]);
    expect(asked).toEqual([]);
  });

  it('Enter on the command line does not answer the form, and a stray submit does nothing', async () => {
    await drive('quickSelect', [
      (s) => {
        expect(s.enter()).toBe(false);
        expect(s.type('LINE', () => null)).toBe(false);
        s.submit(null);
      },
    ]);
    const session = new CommandSession('x', async () => undefined, { draw: () => undefined, modify: () => undefined, undo: () => undefined, changed: () => undefined, last: null, selection: new SelectionSet() });
    expect(session.submit(1)).toBe(false);
  });
});

describe('a quick select result joins the selection (§5.38)', () => {
  const found = (...handles: string[]): SelectedEntity[] => handles.map((handle) => ({ handle, cell: 4 }));

  it('replaces it, adds to it, or is taken out of it', () => {
    const selection = new SelectionSet();
    let changes = 0;
    selection.changed = () => changes++;
    selection.apply(found('1', '2'), 'replace');
    expect([...selection.handles]).toEqual(['1', '2']);
    selection.apply(found('3'), 'add');
    expect([...selection.handles]).toEqual(['1', '2', '3']);
    selection.apply(found('2', '9'), 'exclude');
    expect([...selection.handles]).toEqual(['1', '3']);
    selection.apply(found('7'), 'replace');
    expect([...selection.handles]).toEqual(['7']);
    expect(selection.size).toBe(1);
    expect(changes).toBe(4);
  });
});

describe('MATCHPROP (§5.38)', () => {
  const where = context();

  it('picks the source, then gives each destination its general properties until Enter', async () => {
    const { modified } = await drive('matchProperties', [
      (s) => {
        expect(s.request).toMatchObject({ kind: 'select', prompt: 'selectSource', single: true });
        s.pick([X + 2, Y], where);
      },
      (s) => {
        expect(s.request).toMatchObject({ kind: 'select', prompt: 'selectDestination' });
        s.pick([X, Y + 1], where);
      },
      (s) => s.pick([X + 2, Y + 1.5], where),
      (s) => expect(s.enter()).toBe(true),
      // More destinations may follow; an empty Enter ends it.
      (s) => expect(s.request?.prompt).toBe('selectDestination'),
      (s) => expect(s.enter()).toBe(true),
    ]);
    expect(modified).toEqual([
      [
        'matchProperties',
        [
          { handle: '2', cell: 4 },
          { handle: '3', cell: 4 },
        ],
        { kind: 'match', source: { handle: '1', cell: 4 } },
      ],
    ]);
  });

  it('ignores what was selected before the command, and a window at the source prompt', async () => {
    const selection = new SelectionSet();
    selection.pick([X, Y + 1], where);
    const { modified } = await drive(
      'matchProperties',
      [
        (s) => {
          expect(selection.size).toBe(0);
          // A click on nothing opens no window; a drag does nothing: only a pick answers.
          s.pick([X + 50, Y + 50], where);
          expect(s.drag([X - 1, Y - 1], [X + 10, Y + 10], where)).toBe(true);
          expect(s.request?.prompt).toBe('selectSource');
          s.pick([X, Y + 1], where);
        },
        (s) => s.pick([X + 2, Y], where),
        (s) => s.enter(),
        (s) => s.enter(),
      ],
      selection,
    );
    expect(modified).toHaveLength(1);
    expect(modified[0][2]).toEqual({ kind: 'match', source: { handle: '2', cell: 4 } });
  });

  it('Enter at the source prompt ends it quietly', async () => {
    const { modified } = await drive('matchProperties', [(s) => expect(s.enter()).toBe(true)]);
    expect(modified).toEqual([]);
  });

  it('is in the registry with its alias MA, and QSELECT with its own', () => {
    expect(SELECTION_COMMANDS.map((c) => [c.id, c.group, c.aliases])).toEqual([
      ['quickSelect', 'edit', ['QSELECT']],
      ['matchProperties', 'modify', ['MA', 'MATCHPROP']],
    ]);
  });
});
