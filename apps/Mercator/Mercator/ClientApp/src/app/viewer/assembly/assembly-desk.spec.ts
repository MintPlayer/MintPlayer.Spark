import { CaseBoard, CaseModel, CaseOutline, CaseSide, Circle, EnclosureCase, PcbConnectionKind, toRecords, XYZ } from '@mintplayer/mercator-cad';
import { BOARD_PRESET } from '@mintplayer/mercator-pcb';
import { box, mat4Translate, SceneNode, type Model3D } from '@mintplayer/mercator-view3d';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { caseModify } from '../worker/case-modify';
import { BOX, DESIGN, design, documentOf, enclosure, recordsOf, rounded } from '../worker/enclosure-test-kit';
import { CHAIN, OpenDesign } from '../worker/pcb-design-test-kit';
import { historyStep } from '../worker/work-together';
import { AssemblyDesk } from './assembly-desk';
import { AssemblyScene, nameOfBoard } from './assembly-scene';
import type { Assembly, AssemblyAsk } from './assembly.protocol';

// What stands in an enclosure (docs/mercator_multi_board_PRD.md D20-D25, D36, D45, §8.4), from the drawings as they are stored: a board of 40 by 20 mm
// whose connector J1 is at its left edge, in the enclosure a user has drawn for it.

const ask = (over: Partial<AssemblyAsk> = {}): AssemblyAsk => ({ enclosures: ['box'], designs: ['design'], others: ['design'], implementations: {}, lit: {}, have: [], ...over });

/** `count`: how many of the board the design has. */
async function boxed(count = 1) {
  const desk = new AssemblyDesk();
  const made = design(2, 10);
  made.header.pcb!.boards[0].count = count;
  const source = toRecords(made);
  const drawing = enclosure();
  await drawing.link({ op: 'attach', source: { id: DESIGN, name: 'Design', modified: '2026-12-18T10:00:00.000Z' }, layers: [], preset: BOARD_PRESET, boards: [], records: source });
  desk.take({ key: 'design', id: DESIGN, name: 'Design', version: '1', records: source });
  let version = 0;
  const assemble = async (over: Partial<AssemblyAsk> = {}): Promise<Assembly> => {
    desk.take({ key: 'box', id: BOX, name: 'Box', version: `${++version}`, records: recordsOf(drawing.host) });
    return (await desk.assemble(ask(over)))!;
  };
  return { ...drawing, desk, assemble };
}

describe('an enclosure with a board in it', () => {
  it('is a case round the board, with an opening for the connector at its edge', async () => {
    const { assemble, reference, host } = await boxed();
    const { units, cables, looks } = await assemble();
    expect(units.map(({ key, name }) => [key, name])).toEqual([['box', 'Box']]);
    const [{ enclosure: made, boards, problems }] = units;
    expect(made!.made!.defects).toEqual({ case: 0, lid: 0 });
    expect(problems).toEqual([]);
    // Half a millimetre of air and two of wall, on the left and on the right; the board stands clear of the floor by the leads of its connector.
    expect(rounded(made!.made!.outside)[0]).toBe(45);
    expect(made!.made!.openings.map(({ connector, side, found }) => [connector, side, found])).toEqual([['J1', CaseSide.Left, true]]);
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ design: DESIGN, designKey: 'design', height: 2, level: 0, upsideDown: false, inStack: false, plate: null, empty: false, connectors: [{ designator: 'J1', inside: false }] });
    // The copy in the drawing, which "Upside down" mirrors.
    const inserts = documentOf(host).modelSpace()!.entities.map((entity) => entity.handle.toString(16).toUpperCase());
    expect(reference().link!.sourceId).toBe(DESIGN);
    expect(inserts).toContain(boards[0].copy);
    expect(cables).toEqual([]);
    expect([...looks.keys()]).toEqual([boards[0].look]);
  });

  it('takes the numbers that the user gives it, as one step, and none of them when that is undone', async () => {
    const { assemble, draw, host } = await boxed();
    const circle = await draw(Object.assign(new Circle(), { center: new XYZ(20, 10, 0), radius: 40 }));
    const [before] = (await assemble()).units;
    expect(before.enclosure!.shape).toBeNull();
    expect(before.enclosure!.shapes.map(({ handle, width }) => [handle, Math.round(width)])).toEqual([[circle, 80]]);

    const board = Object.assign(new CaseBoard(), { design: DESIGN, board: before.boards[0].board, copy: before.boards[0].copy, height: 9 });
    await caseModify(host, 'case', Object.assign(new EnclosureCase(), { outline: CaseOutline.Outside, boards: [board] }));
    const [after] = (await assemble()).units;
    expect(after.enclosure!.shape).toBe(circle);
    expect(rounded(after.enclosure!.made!.outside).slice(0, 2)).toEqual([80, 80]);
    expect(after.boards[0].height).toBe(9);
    expect(after.enclosure!.settings.boards).toHaveLength(1);

    const step = historyStep(host.view, 'undo')!;
    await host.applyEdit(step.operations, [], 0);
    expect(documentOf(host).header.enclosure).toBeNull();
    const [undone] = (await assemble()).units;
    expect(undone.box).toEqual(before.box);
  });

  it('holds a board twice when its drawing shows it twice, each with its own place and its own height', async () => {
    const { assemble, host, link } = await boxed();
    await link({ op: 'attach', source: { id: DESIGN, name: 'Design', modified: '2026-12-18T10:00:00.000Z' }, layers: [], preset: BOARD_PRESET, boards: [], records: toRecords(design(2, 10)) });
    const [{ boards, problems }] = (await assemble()).units;
    expect(new Set(boards.map(({ board }) => board)).size).toBe(1);
    expect(new Set(boards.map(({ copy }) => copy)).size).toBe(2);
    expect(new Set(boards.map(({ matrix }) => `${matrix[12]},${matrix[13]}`)).size).toBe(2);
    expect(new Set(boards.map(({ look }) => look)).size).toBe(1);
    expect(problems.filter(({ kind }) => kind === 'touches-board')).toEqual([]);

    const second = Object.assign(new CaseBoard(), { design: DESIGN, board: boards[1].board, copy: boards[1].copy, height: 12 });
    await caseModify(host, 'case', Object.assign(new EnclosureCase(), { boards: [second] }));
    expect((await assemble()).units[0].boards.map(({ height }) => height)).toEqual([2, 12]);
  });

  // D33: four equal sensor boards.
  it('holds as many of a board as the design has, beside each other', async () => {
    const [{ boards }] = (await (await boxed(3)).assemble()).units;
    expect(boards.map(({ matrix }) => matrix[12])).toEqual([0, 50, 100]);
    expect(new Set(boards.map(({ copy }) => copy)).size).toBe(3);
  });

  it('gives only the looks the page has not, and the copper of a net that is lit', async () => {
    const { assemble } = await boxed();
    const first = await assemble();
    const { looks, units } = await assemble({ have: [...first.looks.keys()], lit: { design: ['GND'] } });
    expect(looks.size).toBe(0);
    expect(units[0].boards[0].lit.length).toBeGreaterThan(0);
    expect(first.units[0].boards[0].lit).toEqual([]);
  });

  it('waits for the file of a bought case, and shows it round the boards with the part that is its lid', async () => {
    const { desk, assemble, host } = await boxed();
    const model = Object.assign(new CaseModel(), { drawing: 'box', file: 'case.glb', format: 'glb', floor: 3, lid: 'Top' });
    await caseModify(host, 'case', Object.assign(new EnclosureCase(), { model }));
    const [waiting] = (await assemble()).units;
    expect([waiting.enclosure!.model!.state, waiting.enclosure!.case, waiting.boards.length]).toEqual(['wanted', null, 1]);

    const body = (name: string, z0: number, z1: number): SceneNode => Object.assign(new SceneNode(), { name, mesh: box([-5, -5, z0], [45, 25, z1]) });
    const nodes = [body('Bottom', 0, 3), body('Top', 40, 42)].map(({ name, mesh, matrix }) => ({ name, mesh, matrix }));
    desk.takeModel('box/case.glb', { nodes } as unknown as Model3D);
    const [{ enclosure: shown, boards, problems }] = (await assemble()).units;
    expect([shown!.model!.state, shown!.model!.bodies, shown!.made]).toEqual(['read', ['Bottom', 'Top'], null]);
    expect([shown!.case, shown!.lid].map((mesh) => mesh!.indices.length)).toEqual([36, 36]);
    expect(problems).toEqual([]);
    expect(boards[0].height).toBeGreaterThan(0);
    desk.takeModel('box/case.glb', null);
    expect((await assemble()).units[0].enclosure!.model!.state).toBe('failed');
  });

  it('is not finished when nobody waits for it any more', async () => {
    const { desk, assemble } = await boxed();
    await assemble();
    expect(await desk.assemble(ask(), async () => false)).toBeNull();
  });

  it('lies loose, without its enclosure, when that is not asked for', async () => {
    const { assemble } = await boxed();
    const { units } = await assemble({ enclosures: [] });
    expect(units.map(({ key, name, enclosure: made, box: [x0, , x1] }) => [key, name, made, x0, x1])).toEqual([['design/1', 'Design', null, 0, 40]]);
    expect((await assemble({ enclosures: [], others: [] })).units).toEqual([]);
  });
});

describe('two boards of a design', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function divided(kind: PcbConnectionKind) {
    const open = new OpenDesign(CHAIN);
    await open.placeAll();
    await open.send(['R3', 'R4'], { name: 'Display', copperLayers: 2 });
    const [connection] = open.design.implementations[0].connections;
    if (connection.kind !== kind) await open.connection({ do: 'kind', connection: connection.id, kind });
    await open.placeAll();
    const desk = new AssemblyDesk();
    desk.take({ key: 'chain', id: 'drawings/chain', name: 'Chain', version: '1', records: await open.records() });
    const assembly = (await desk.assemble(ask({ enclosures: [], designs: ['chain'], others: ['chain'], lit: { chain: ['B'] } })))!;
    return { open, assembly };
  }

  it('that are plugged into each other are one thing, the second above the first', async () => {
    const { assembly } = await divided(PcbConnectionKind.Stacked);
    expect(assembly.cables).toEqual([]);
    expect(assembly.units).toHaveLength(1);
    const [main, display] = assembly.units[0].boards;
    expect([main, display].map(({ name, level, inStack }) => [name, level, inStack])).toEqual([['', 0, true], ['Display', 1, true]]);
    // The board's thickness and the height of two pin headers that are plugged together: they have no edge yet, and stand all the same.
    expect(display.height - main.height).toBeCloseTo(1.6 + 11, 6);
    // The picture has a plate for each, round its parts.
    for (const { plate } of [main, display]) expect(plate![2] - plate![0]).toBeGreaterThan(1);
    const scene = new AssemblyScene();
    scene.build(assembly, (look) => assembly.looks.get(look), () => new Map());
    expect(scene.root.children[0].children.map((board) => board.children.filter(({ name }) => name === 'plate').length)).toEqual([1, 1]);
  });

  it('without an outline and without parts have nothing to see, and no plate that stands in', async () => {
    const open = new OpenDesign(CHAIN);
    const desk = new AssemblyDesk();
    desk.take({ key: 'chain', id: 'drawings/chain', name: 'Chain', version: '1', records: await open.records() });
    const { units } = (await desk.assemble(ask({ enclosures: [], designs: ['chain'], others: ['chain'] })))!;
    expect(units.flatMap(({ boards }) => boards.map(({ empty, plate }) => [empty, plate]))).toEqual(open.design.boards.map(() => [true, null]));
  });

  it('that a cable joins are two things, with the cable between their connectors, lit with its net', async () => {
    const { open, assembly } = await divided(PcbConnectionKind.Ribbon);
    const ids = open.design.boards.map(({ id }) => id);
    expect(assembly.units.map(({ key }) => key)).toEqual(ids.map((id) => `chain/${id}`));
    expect(assembly.cables).toHaveLength(1);
    const [{ ends, lit, width }] = assembly.cables;
    expect(lit).toBe(true);
    expect(width).toBeGreaterThan(2.54);
    expect(ends.map(({ unit, board }) => [unit, board])).toEqual(ids.map((id) => [`chain/${id}`, `drawings/chain/${id}`]));
    for (const { at, up } of ends) expect([at.every(Number.isFinite), [...up]]).toEqual([true, [0, 0, 1]]);
  });

  it('that a flat cable joins: it leaves each connector along its board, at the side without pads', async () => {
    const { assembly } = await divided(PcbConnectionKind.Flat);
    const [{ ends, thickness, width }] = assembly.cables;
    expect(thickness).toBeLessThan(0.5);
    expect(width).toBeLessThan(10);
    expect(ends).toHaveLength(2);
    for (const { up, along } of ends) {
      expect(up[2]).toBeCloseTo(0, 9);
      expect(Math.abs(up[0] * along[0] + up[1] * along[1])).toBeCloseTo(0, 9);
    }
  });

  it('make a scene that is shown, hidden, moved and taken apart without being made again', async () => {
    const { assembly } = await divided(PcbConnectionKind.Ribbon);
    const scene = new AssemblyScene();
    scene.build(assembly, (look) => assembly.looks.get(look), () => new Map());
    const [one, two] = assembly.units;
    const nodes = [...scene.root.children];
    expect(nodes.slice(0, 2).map(({ tag }) => tag)).toEqual([one.key, two.key]);
    const cable = nodes[2];
    const boardNode = nodes[1].children[0];
    expect(scene.unitOf(boardNode.children[0])).toBe(two.key);
    expect(scene.unitOf(cable)).toBeNull();

    const before = boardNode.matrix[14];
    const band = cable.children[0];
    scene.place(new Map([[two.key, mat4Translate(100, 5, 7)]]));
    expect([...nodes[1].matrix].slice(12, 15)).toEqual([100, 5, 7]);
    // The cable went along: its band is another one, on the same node.
    expect(cable.children[0]).not.toBe(band);
    scene.show({ case: 'clear', lid: true, hidden: new Set(), apart: 1 });
    expect(boardNode.matrix[14]).toBeGreaterThan(before);
    expect(cable.visible).toBe(true);
    scene.show({ case: 'clear', lid: true, hidden: new Set([nameOfBoard(two.boards[0])]), apart: 0 });
    expect([boardNode.visible, cable.visible, boardNode.matrix[14]]).toEqual([false, false, before]);
    expect(scene.root.children).toEqual(nodes);
  });
});

describe('the scene of an enclosure', () => {
  it('shows the case as it is asked for, and lifts the lid over the boards', async () => {
    const { assemble } = await boxed();
    const assembly = await assemble();
    const scene = new AssemblyScene();
    scene.build(assembly, (look) => assembly.looks.get(look), () => new Map());
    const [body, lid, board] = scene.root.children[0].children;
    expect([body.name, lid.name, body.visible, lid.visible]).toEqual(['case', 'lid', true, true]);
    expect(body.color[3]).toBeLessThan(1);
    scene.show({ case: 'solid', lid: false, hidden: new Set(), apart: 0 });
    expect([body.color[3], body.visible, lid.visible]).toEqual([1, true, false]);
    scene.show({ case: 'off', lid: true, hidden: new Set(), apart: 1 });
    expect([body.visible, lid.visible, board.visible]).toEqual([false, false, true]);
    expect(lid.matrix[14]).toBeGreaterThan(board.matrix[14]);
  });

  it('marks where something is wrong, beside the scene, so that no file has the marks', async () => {
    const { assemble, host } = await boxed();
    await caseModify(host, 'case', Object.assign(new EnclosureCase(), { height: 6 }));
    const assembly = await assemble();
    const found = assembly.units[0].problems.filter(({ at }) => at !== undefined);
    expect(found.length).toBeGreaterThan(0);
    const scene = new AssemblyScene();
    scene.build(assembly, (look) => assembly.looks.get(look), () => new Map());
    expect(scene.marks.children[0].children).toHaveLength(found.length);
  });
});
