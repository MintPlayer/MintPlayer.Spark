import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type Modification, type QuickSelectRequest } from './command-session';
import type { MeasureContext } from './measure-tool';
import { NODE_COMMANDS } from './node-commands';
import { STALE_NODES_PROPERTY } from './nodes';
import { EntityGeometry } from './primitives';
import { SelectionSet, type SelectedEntity } from './selection';

// DETACH, CONNECT, DETACHALL and CHECKNODES (PRD §5.42), driven as the page drives them.

const X = 150_000;
const Y = 170_000;

function context(): MeasureContext {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const pairs: [string, Line][] = [
    ['1', [X, Y, X + 4, Y]],
    ['2', [X + 4, Y, X + 4, Y + 3]],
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
const where = context();

async function drive(id: string, steps: ((session: CommandSession) => unknown)[], found = 2) {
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
    selection: new SelectionSet(),
    say: (message) => said.push(message),
  };
  const command = NODE_COMMANDS.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  for (const step of steps) {
    await settle();
    step(session);
  }
  await session.ended;
  return { modified, asked, said };
}

const selectBoth = [(s: CommandSession) => s.pick([X + 2, Y], where), (s: CommandSession) => s.pick([X + 4, Y + 1.5], where), (s: CommandSession) => s.enter()];

describe('the node commands (§5.42)', () => {
  it('are in the Modify menu with their aliases', () => {
    expect(NODE_COMMANDS.map((c) => [c.id, c.group])).toEqual([
      ['detach', 'modify'],
      ['linkVertices', 'modify'],
      ['detachAll', 'modify'],
      ['checkNodes', 'edit'],
    ]);
  });

  it('DETACH with Enter at the vertex prompt frees every vertex of the selection', async () => {
    const { modified } = await drive('detach', [...selectBoth, (s) => expect(s.enter()).toBe(true)]);
    expect(modified).toEqual([
      [
        'detach',
        [
          { handle: '1', cell: 4 },
          { handle: '2', cell: 4 },
        ],
        { kind: 'node', op: { op: 'detach', points: null } },
      ],
    ]);
  });

  it('DETACH with vertices picked frees those', async () => {
    const { modified } = await drive('detach', [
      ...selectBoth,
      (s) => {
        expect(s.request).toMatchObject({ kind: 'point', prompt: 'detachVertex' });
        expect(s.type('1,2', () => null)).toBe(true);
      },
      (s) => expect(s.enter()).toBe(true),
    ]);
    expect(modified[0][2]).toEqual({ kind: 'node', op: { op: 'detach', points: [[1, 2]] } });
  });

  it('CONNECT joins coincident vertices of the selection within the tolerance', async () => {
    const { modified } = await drive('linkVertices', selectBoth);
    expect(modified).toHaveLength(1);
    expect(modified[0][2]).toMatchObject({ kind: 'node', op: { op: 'linkVertices' } });
    expect((modified[0][2] as { op: { tolerance: number } }).op.tolerance).toBeGreaterThan(0);
  });

  it('DETACHALL frees the whole selection', async () => {
    const { modified } = await drive('detachAll', selectBoth);
    expect(modified[0][2]).toEqual({ kind: 'node', op: { op: 'detachAll' } });
  });

  it('DETACHALL with nothing selected asks whether to free the whole drawing, and does on Yes', async () => {
    const { modified } = await drive('detachAll', [
      (s) => expect(s.enter()).toBe(true),
      (s) => {
        expect(s.request).toMatchObject({ kind: 'choice', prompt: 'detachAllDrawing', default: 'no' });
        expect(s.type('Y', () => null)).toBe(true);
      },
    ]);
    expect(modified).toEqual([['detachAll', [], { kind: 'node', op: { op: 'detachAll', drawing: true } }]]);
  });

  it('DETACHALL with nothing selected does nothing on No, or on Enter (the default)', async () => {
    const no = await drive('detachAll', [(s) => s.enter(), (s) => s.type('N', () => null)]);
    expect(no.modified).toEqual([]);
    const enter = await drive('detachAll', [(s) => s.enter(), (s) => expect(s.enter()).toBe(true)]);
    expect(enter.modified).toEqual([]);
  });

  it('CHECKNODES selects the entities with a stale link, and says when there are none', async () => {
    const found = await drive('checkNodes', [], 2);
    expect(found.asked).toHaveLength(1);
    expect(found.asked[0].query.property).toBe(STALE_NODES_PROPERTY);
    expect(found.asked[0].mode).toBe('replace');
    expect(found.said).toEqual(['nodesStale']);
    const none = await drive('checkNodes', [], 0);
    expect(none.said).toEqual(['nodesSettled']);
  });
});
