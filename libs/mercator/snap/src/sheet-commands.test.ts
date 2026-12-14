import { describe, expect, it } from 'vitest';
import { cell, settle, typed } from './command-drive.testing';
import { IMAGE_COMMANDS, UNDERLAY_COMMANDS } from './image-commands';
import { CommandSession, type CommandHost, type CommandRun, type Modification } from './command-session';
import { SelectionSet } from './selection';
import { SHEET_COMMANDS } from './sheet-commands';
import { pageSetup } from './sheet-plans';

// The commands of sheets, views, images and PDF underlays (annotation PRD D9, D10, D17, D26): their prompts, and the ops they hand the worker.

const where = cell([[0, 0, 10, 0], [0, 5, 10, 5]]);
const selection = new SelectionSet();

async function run(list: readonly { id: string; run: CommandRun }[], id: string, steps: ((s: CommandSession) => unknown)[], selected: string[] = []) {
  const modified: { name: string; entities: readonly { handle: string }[]; change: Modification }[] = [];
  const said: string[] = [];
  const asked: string[] = [];
  selection.clear();
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => modified.push({ name, entities: [...entities], change }),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection,
    say: (message) => said.push(message),
    apply: () => undefined,
  };
  const command = list.find((c) => c.id === id);
  expect(command, id).toBeDefined();
  const session = new CommandSession(id, command!.run, host);
  for (const step of steps) {
    await settle();
    asked.push(`${session.request?.prompt ?? ''}`);
    step(session);
  }
  await session.ended;
  void selected;
  return { modified, said, asked };
}

const sheets = (id: string, steps: ((s: CommandSession) => unknown)[]) => run(SHEET_COMMANDS, id, steps);

/** Answers a select prompt with the entities by their handles (they are selected, then Enter ends the prompt). */
const many = (...handles: string[]) => (s: CommandSession) => {
  selection.apply(handles.map((handle) => ({ handle, cell: null })), 'add');
  s.enter();
};
/** Answers a prompt for one entity with a click on line 1 or line 2 of the cell. */
const one = (n: 1 | 2) => (s: CommandSession) => s.pick([5, n === 1 ? 0 : 5], where);

describe('sheet forms (D9, D24)', () => {
  it('NEWSHEET hands over the form\'s name and page setup', async () => {
    const answer = { name: 'Plan 1', setup: pageSetup() };
    const { modified, asked } = await sheets('sheetNew', [(s) => s.submit(answer)]);
    expect(asked).toEqual(['sheetNew']);
    expect(modified[0].change).toEqual({ kind: 'sheet', op: { op: 'new', name: 'Plan 1', setup: answer.setup } });
  });

  it('rename, copy, move, delete, setup and save-as-template are one form and one op each', async () => {
    expect((await sheets('sheetRename', [(s) => s.submit({ name: 'A', to: 'B' })])).modified[0].change).toEqual({ kind: 'sheet', op: { op: 'rename', name: 'A', to: 'B' } });
    expect((await sheets('sheetCopy', [(s) => s.submit({ name: 'A', to: 'B' })])).modified[0].change).toEqual({ kind: 'sheet', op: { op: 'copy', name: 'A', to: 'B' } });
    expect((await sheets('sheetMove', [(s) => s.submit({ name: 'A', index: 0 })])).modified[0].change).toEqual({ kind: 'sheet', op: { op: 'move', name: 'A', index: 0 } });
    expect((await sheets('sheetDelete', [(s) => s.submit({ name: 'A' })])).modified[0].change).toEqual({ kind: 'sheet', op: { op: 'delete', name: 'A' } });
    expect((await sheets('sheetSetup', [(s) => s.submit({ name: 'A', changes: { plotStyleTable: 'x.ctb' } })])).modified[0].change).toEqual({ kind: 'sheet', op: { op: 'setup', name: 'A', changes: { plotStyleTable: 'x.ctb' } } });
    expect((await sheets('sheetSaveTemplate', [(s) => s.submit({ name: 'A' })])).modified[0].change).toEqual({ kind: 'sheet', op: { op: 'saveTemplate', name: 'A' } });
  });

  it('a dismissed form does nothing', async () => {
    const { modified } = await sheets('sheetNew', [(s) => s.escape()]);
    expect(modified).toEqual([]);
  });
});

describe('MVIEW (D9, D10)', () => {
  it('takes two corners, a window picked in the model, a scale to fit, and north up', async () => {
    const { modified, asked } = await sheets('viewAdd', [typed('10,10'), typed('110,60'), typed(''), typed('0,0'), typed('100,50'), typed(''), typed('')]);
    expect(asked).toEqual(['viewFirst', 'viewSecond', 'viewShows', 'viewWindowFirst', 'viewWindowSecond', 'viewScaleChoice', 'viewTurn']);
    expect(modified[0].change).toEqual({
      kind: 'view',
      op: { op: 'add', sheet: null, place: { kind: 'corners', a: [10, 10], b: [110, 60] }, shows: { kind: 'window', min: [0, 0], max: [100, 50], scale: null }, turn: { kind: 'north' } },
    });
  });

  it('takes [Sheet] for the whole sheet, a typed scale, and a turn along a picked line', async () => {
    const { modified } = await sheets('viewAdd', [typed('S'), typed(''), typed('0,0'), typed('10,10'), typed('T'), typed('250'), typed('L'), typed('0,0'), typed('1,1')]);
    expect(modified[0].change).toMatchObject({ op: { place: { kind: 'sheet' }, shows: { scale: 250 }, turn: { kind: 'line', from: [0, 0], to: [1, 1] } } });
  });

  it('asks the page for the extents', async () => {
    const { modified, asked } = await sheets('viewAdd', [typed('S'), typed('A'), (s) => s.submit({ min: [0, 0], max: [1000, 500] }), typed(''), typed('')]);
    expect(asked).toEqual(['viewFirst', 'viewShows', 'viewModelBox', 'viewScaleChoice', 'viewTurn']);
    expect(modified[0].change).toMatchObject({ op: { shows: { kind: 'all', min: [0, 0], max: [1000, 500] } } });
  });
});

describe('the commands on views (D9, D22)', () => {
  it('VPSCALE gives the selected views a scale', async () => {
    const { modified } = await sheets('viewScale', [many('4A', '4B'), typed('1000')]);
    expect(modified[0].entities.map((e) => e.handle)).toEqual(['4A', '4B']);
    expect(modified[0].change).toEqual({ kind: 'view', op: { op: 'change', change: { kind: 'scale', scale: 1000 } } });
  });

  it('lock, on/off and freeze take their options', async () => {
    expect((await sheets('viewLock', [many('4A'), typed('U')])).modified[0].change).toMatchObject({ op: { change: { kind: 'lock', locked: false } } });
    expect((await sheets('viewOnOff', [many('4A'), typed('F')])).modified[0].change).toMatchObject({ op: { change: { kind: 'on', on: false } } });
    expect((await sheets('viewFreeze', [many('4A'), typed('Kadaster, Water'), typed('')])).modified[0].change).toMatchObject({ op: { change: { kind: 'freeze', layers: ['Kadaster', 'Water'], frozen: true } } });
  });

  it('VPCLIP takes a closed shape of the sheet, a polygon, or deletes the boundary', async () => {
    const shape = await sheets('viewClip', [one(1), typed(''), one(2)]);
    expect(shape.modified[0].change).toMatchObject({ op: { change: { kind: 'boundary', boundary: { handle: '2' } } } });
    const polygon = await sheets('viewClip', [one(1), typed('P'), typed('0,0'), typed('10,0'), typed('5,5'), typed('C')]);
    expect(polygon.modified[0].change).toMatchObject({ op: { change: { kind: 'boundary', boundary: { points: [[0, 0], [10, 0], [5, 5]] } } } });
    const none = await sheets('viewClip', [one(1), typed('D')]);
    expect(none.modified[0].change).toMatchObject({ op: { change: { kind: 'boundary', boundary: null } } });
  });

  it('the correction of 1 takes the factor away', async () => {
    expect((await sheets('viewCorrection', [many('4A'), typed('1')])).modified[0].change).toMatchObject({ op: { change: { kind: 'correction', factor: null } } });
    expect((await sheets('viewCorrection', [many('4A'), typed('2')])).modified[0].change).toMatchObject({ op: { change: { kind: 'correction', factor: 2 } } });
  });
});

describe('images and underlays (D17, D26)', () => {
  const file = { id: 'f1', name: 'invented.png', pixelsWide: 400, pixelsHigh: 200 };
  const images = (id: string, steps: ((s: CommandSession) => unknown)[]) => run(IMAGE_COMMANDS, id, steps);

  it('IMAGEATTACH by the world file the page found', async () => {
    const answer = { file, worldFile: '0.5\n0\n0\n-0.5\n10\n20\n', geoTiff: null };
    const { modified, asked } = await images('imagePlace', [(s) => s.submit(answer), typed('')]);
    expect(asked).toEqual(['imageFile', 'imagePlaceHow']);
    expect(modified[0].change).toMatchObject({ kind: 'image', op: { op: 'place', file } });
  });

  it('IMAGEATTACH by insertion: the point, the width and the turn', async () => {
    const { modified } = await images('imagePlace', [(s) => s.submit({ file, worldFile: null, geoTiff: null }), typed(''), typed('100,200'), typed('200'), typed('0')]);
    expect((modified[0].change as unknown as { op: { place: { matrix: number[] } } }).op.place.matrix).toEqual([0.5, 0, -0, 0.5, 100, 200]);
  });

  it('IMAGEATTACH by points shows the residuals and takes the fit when accepted', async () => {
    const steps = [
      (s: CommandSession) => s.submit({ file, worldFile: null, geoTiff: null }),
      typed('P'),
      typed('0,0'), typed('0,0'),
      typed('100,0'), typed('50,0'),
      typed('100,100'), typed('50,50'),
      typed(''),
      (s: CommandSession) => s.submit('accept'),
    ];
    const accepted = await images('imagePlace', steps);
    expect(accepted.asked.slice(-2)).toEqual(['imagePickPixel', 'imageResiduals']);
    expect(accepted.modified).toHaveLength(1);
    const dropped = await images('imagePlace', [...steps.slice(0, -1), (s) => s.submit('drop')]);
    expect(dropped.modified).toEqual([]);
  });

  it('IMAGECLIP takes a rectangle, a polygon or [Off]; IMAGEFRAME and the order are one op each', async () => {
    const rectangle = await images('imageClip', [one(1), typed(''), typed('10,10'), typed('0,20')]);
    expect(rectangle.modified[0].change).toMatchObject({ op: { change: { kind: 'clipRectangle', min: [0, 10], max: [10, 20] } } });
    expect((await images('imageClip', [one(1), typed('O')])).modified[0].change).toMatchObject({ op: { change: { kind: 'clipOff' } } });
    expect((await images('imageFrame', [typed('F')])).modified[0].change).toEqual({ kind: 'image', op: { op: 'frame', shown: false } });
    expect((await images('imageToBack', [many('7', '8')])).modified[0].change).toEqual({ kind: 'image', op: { op: 'toBack' } });
  });

  it('PDFATTACH takes the page, the point, the plan scale and the turn', async () => {
    const pdf = { id: 'f2', name: 'plan.pdf', page: 1, pageWidth: 842, pageHeight: 595 };
    const { modified } = await run(UNDERLAY_COMMANDS, 'pdfPlace', [(s) => s.submit(pdf), typed('10,20'), typed('500'), typed('0')]);
    expect(modified[0].change).toEqual({ kind: 'underlay', op: { op: 'place', pdf, place: { kind: 'scale', denominator: 500, at: [10, 20], rotation: 0 } } });
  });

  it('PDFATTACH uses the scale the form asked, and does not ask it again; the layers it switched off go with the page', async () => {
    const pdf = { id: 'f2', name: 'plan.pdf', page: 1, pageWidth: 842, pageHeight: 595, scale: 250, layersOff: ['Water'] };
    const { modified, asked } = await run(UNDERLAY_COMMANDS, 'pdfPlace', [(s) => s.submit(pdf), typed('10,20'), typed('0')]);
    expect(asked).toEqual(['pdfFile', 'pdfInsertPoint', 'pdfRotation']);
    expect(modified[0].change).toMatchObject({ op: { place: { kind: 'scale', denominator: 250 }, pdf: { layersOff: ['Water'] } } });
  });

  it('the layers switched off are chosen in the form of the layers; none switches them on', async () => {
    const off = await run(UNDERLAY_COMMANDS, 'pdfLayers', [many('9'), (s) => s.submit(['Water', 'Gas'])]);
    expect(off.asked).toEqual(['selectUnderlays', 'pdfLayers']);
    expect(off.modified[0].change).toMatchObject({ op: { change: { kind: 'layersOff', layers: ['Water', 'Gas'] } } });
    const on = await run(UNDERLAY_COMMANDS, 'pdfLayers', [many('9'), (s) => s.submit([])]);
    expect(on.modified[0].change).toMatchObject({ op: { change: { kind: 'layersOff', layers: [] } } });
    const given = await run(UNDERLAY_COMMANDS, 'pdfLayers', [many('9'), (s) => s.submit(null)]);
    expect(given.modified).toEqual([]);
  });
});
