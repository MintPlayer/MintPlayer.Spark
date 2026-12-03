import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import type { MeasureContext } from './measure-tool';
import { ORGANISE_COMMANDS } from './organise-commands';
import { EntityGeometry } from './primitives';
import { SelectionSet, type SelectedEntity } from './selection';

// DRAWORDER, TEXTTOFRONT, the group commands and the hide commands (PRD §5.41), driven as the page drives them.

const X = 150_000;
const Y = 170_000;

// Three lines in cell 4, as the modify tests have them: '1' along x, '2' along y, '3' the hypotenuse.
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
const handles = (entities: readonly SelectedEntity[]) => entities.map((e) => e.handle).sort();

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
  const command = ORGANISE_COMMANDS.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  const prompts: string[] = [];
  for (const step of steps) {
    await settle();
    if (session.request !== null) prompts.push(session.request.prompt);
    step(session);
  }
  await session.ended;
  return { modified, selection, prompts };
}

const type = (text: string) => (s: CommandSession) => expect(s.type(text, () => null)).toBe(true);
const all = (where: MeasureContext) => (s: CommandSession) => s.drag([X - 1, Y - 1], [X + 5, Y + 4], where);

describe('the organising commands (PRD §5.41)', () => {
  const where = context();
  const selected = () => {
    const selection = new SelectionSet();
    selection.drag([X - 1, Y - 1], [X + 5, Y + 4], where);
    return selection;
  };

  it('has the commands, with AutoCAD\'s aliases', () => {
    const commands = ORGANISE_COMMANDS.map((c) => [c.id, c.group, c.aliases]);
    expect(commands).toContainEqual(['draworder', 'modify', ['DR']]);
    expect(commands).toContainEqual(['texttofront', 'modify', []]);
    expect(commands).toContainEqual(['group', 'modify', ['G']]);
    expect(commands).toContainEqual(['ungroup', 'modify', []]);
    expect(commands).toContainEqual(['groupedit', 'modify', []]);
    expect(commands).toContainEqual(['hideobjects', 'view', []]);
    expect(commands).toContainEqual(['isolateobjects', 'view', []]);
    expect(commands).toContainEqual(['unisolateobjects', 'view', []]);
  });

  it('DRAWORDER: the selection to the front, or to the back by default', async () => {
    const front = await drive('draworder', [type('F')], selected());
    expect(front.modified.map(([name, entities, change]) => [name, handles(entities), change])).toEqual([['draworder', ['1', '2', '3'], { kind: 'order', mode: 'front' }]]);
    const back = await drive('draworder', [(s) => s.enter()], selected());
    expect(back.modified[0][2]).toEqual({ kind: 'order', mode: 'back' });
  });

  it('DRAWORDER above: a reference is asked for, and is not among what moves', async () => {
    const { modified } = await drive('draworder', [type('A'), (s) => s.pick([X, Y + 1], where), (s) => s.enter()], selected());
    expect(modified).toHaveLength(1);
    const [name, entities, change] = modified[0];
    expect(name).toBe('draworder');
    expect(change).toEqual({ kind: 'order', mode: 'above', reference: { handle: '2', cell: 4 } });
    expect(handles(entities)).toEqual(['1', '3']);
  });

  it('DRAWORDER: picks its objects at the prompt when nothing is selected, and Under asks for the reference', async () => {
    const { modified, prompts } = await drive('draworder', [(s) => s.pick([X + 2, Y], where), (s) => s.enter(), type('U'), (s) => s.pick([X, Y + 1], where), (s) => s.enter()]);
    expect(prompts).toContain('selectObjects');
    expect(modified.map(([, entities, change]) => [handles(entities), change])).toEqual([[['1'], { kind: 'order', mode: 'under', reference: { handle: '2', cell: 4 } }]]);
  });

  it('TEXTTOFRONT: text, dimensions, leaders or all (the default)', async () => {
    const text = await drive('texttofront', [type('T')]);
    expect(text.modified).toEqual([['texttofront', [], { kind: 'textToFront', annotations: ['text'] }]]);
    const dimensions = await drive('texttofront', [type('D')]);
    expect(dimensions.modified[0][2]).toEqual({ kind: 'textToFront', annotations: ['dimension'] });
    const everything = await drive('texttofront', [(s) => s.enter()]);
    expect(everything.modified[0][2]).toEqual({ kind: 'textToFront', annotations: ['text', 'dimension', 'leader'] });
  });

  it('GROUP: a name and a description typed, selectable', async () => {
    const { modified } = await drive('group', [type('Boundary'), type('The lot')], selected());
    expect(modified.map(([name, entities, change]) => [name, handles(entities), change])).toEqual([
      ['group', ['1', '2', '3'], { kind: 'group', name: 'Boundary', description: 'The lot', selectable: true }],
    ]);
  });

  it('GROUP: Enter at the name makes an unnamed group, with no description', async () => {
    const { modified } = await drive('group', [all(where), (s) => s.enter(), (s) => s.enter(), (s) => s.enter()]);
    expect(modified[0][2]).toEqual({ kind: 'group', name: '', description: '', selectable: true });
  });

  it('GROUP: Escape at the name makes no group', async () => {
    const { modified } = await drive('group', [(s) => s.escape()], selected());
    expect(modified).toEqual([]);
  });

  it('UNGROUP: the groups of the entities picked', async () => {
    const { modified } = await drive('ungroup', [(s) => s.pick([X, Y + 1], where), (s) => s.enter()]);
    expect(modified.map(([name, entities, change]) => [name, handles(entities), change])).toEqual([['ungroup', ['2'], { kind: 'ungroup' }]]);
  });

  it('GROUPEDIT: Add takes the objects picked, Remove too', async () => {
    const add = await drive('groupedit', [(s) => s.pick([X, Y + 1], where), (s) => s.enter(), type('A'), (s) => s.pick([X + 2, Y], where), (s) => s.enter()]);
    expect(add.modified.map(([name, entities, change]) => [name, handles(entities), change])).toEqual([
      ['groupedit', ['2'], { kind: 'groupEdit', add: [{ handle: '1', cell: 4 }] }],
    ]);
    const remove = await drive('groupedit', [(s) => s.pick([X, Y + 1], where), (s) => s.enter(), type('R'), (s) => s.pick([X + 2, Y], where), (s) => s.enter()]);
    expect(remove.modified[0][2]).toEqual({ kind: 'groupEdit', remove: [{ handle: '1', cell: 4 }] });
  });

  it('GROUPEDIT: Rename and Description take a line of text; Selectable takes Yes or No', async () => {
    const pick = [(s: CommandSession) => s.pick([X, Y + 1], where), (s: CommandSession) => s.enter()];
    const rename = await drive('groupedit', [...pick, type('Rename'), type('Fence')]);
    expect(rename.modified[0][2]).toEqual({ kind: 'groupEdit', name: 'Fence' });
    const describe_ = await drive('groupedit', [...pick, type('Description'), type('Old fence')]);
    expect(describe_.modified[0][2]).toEqual({ kind: 'groupEdit', description: 'Old fence' });
    const selectable = await drive('groupedit', [...pick, type('S'), type('N')]);
    expect(selectable.modified[0][2]).toEqual({ kind: 'groupEdit', selectable: false });
  });

  it('HIDEOBJECTS and ISOLATEOBJECTS take the selection; UNISOLATEOBJECTS needs none', async () => {
    const hide = await drive('hideobjects', [], selected());
    expect(hide.modified.map(([name, entities, change]) => [name, handles(entities), change])).toEqual([['hideobjects', ['1', '2', '3'], { kind: 'hide' }]]);
    const isolate = await drive('isolateobjects', [], selected());
    expect(isolate.modified[0][2]).toEqual({ kind: 'isolate' });
    const unisolate = await drive('unisolateobjects', []);
    expect(unisolate.modified).toEqual([['unisolateobjects', [], { kind: 'unisolate' }]]);
  });
});
