import { Insert, PcbLayerRole, PcbShape, readDxf, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { importedDesignToDrawing, readEagleDesign } from '@mintplayer/mercator-pcb';
import { fillEntity } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { reopened, surveyHostOver, type SurveyHost } from '../points/survey-host.testing';
import { addToBoard, movePartsCommand } from './pcb-board-edits';
import { boardParts, readBoard } from './pcb-board-items';

// MOVEPART's change of the drawing (docs/mercator_command_ui_PRD.md D43), on an invented board: an LED of two pins at (20, 10), a track to
// each, and a round silkscreen that is the widest thing it has.

const BOARD = `<?xml version="1.0" encoding="utf-8"?>
<eagle version="9.6.2"><drawing>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
</layers>
<board><plain></plain>
<libraries><library name="led"><packages><package name="LED5">
<circle x="0" y="0" radius="3" width="0.2" layer="21"/>
<pad name="1" x="-1.27" y="0" drill="0.9" diameter="1.8"/>
<pad name="2" x="1.27" y="0" drill="0.9" diameter="1.8"/>
</package></packages></library></libraries>
<elements><element name="D1" library="led" package="LED5" value="" x="20" y="10"/></elements>
<signals>
<signal name="A"><contactref element="D1" pad="1"/><wire x1="5" y1="10" x2="18.73" y2="10" width="0.25" layer="1"/></signal>
<signal name="B"><contactref element="D1" pad="2"/><wire x1="35" y1="10" x2="21.27" y2="10" width="0.25" layer="1"/></signal>
</signals>
</board></drawing></eagle>`;

const documentOf = (host: SurveyHost): CadDocument => host.view.builder.entities([]).document;
const firstBoard = (host: SurveyHost) => documentOf(host).header.pcb!.boards[0];
const boardOf = (host: SurveyHost) => readBoard(host, documentOf(host), firstBoard(host));
const rounded = (values: readonly number[]): number[] => values.map((value) => Math.round(value * 1000) / 1000);

async function opened() {
  const { design, error } = readEagleDesign('', BOARD, 'Test');
  expect(error).toBe('');
  const host = reopened(surveyHostOver(importedDesignToDrawing(readDxf(newDrawingBytes()).document, design)).host);
  const { footprints, tracks } = await boardOf(host);
  return { host, part: footprints[0].handle, a: tracks.find(({ points }) => points[0] === 5)!.handle, b: tracks.find(({ points }) => points[0] === 35)!.handle };
}

const pads = async (host: SurveyHost) => (await boardOf(host)).pads.map(({ number, x, y }) => [number, ...rounded([x, y])]);
const apply = (host: SurveyHost, command: Command) => host.applyEdit(command.operations, [], 0);

describe('a part that moves', () => {
  it('is taken at everything it draws, a round silkscreen too', async () => {
    const { host } = await opened();
    const [{ name, box }] = boardParts(documentOf(host), await boardOf(host));
    expect(name).toBe('D1');
    for (const [at, edge] of [17, 7, 23, 13].entries()) expect(Math.abs(box[at] - edge)).toBeLessThan(0.2);
  });

  it('turns and shifts, with its tracks where they were led, and one undo takes it all back', async () => {
    const { host, part, a, b } = await opened();
    // A quarter turn, from (20, 10) to (30, 10).
    const { command, moved } = await movePartsCommand(host, documentOf(host), firstBoard(host), 'Move part', { op: 'moveParts', parts: [part], matrix: [0, 1, -1, 0, 40, -10], tracks: [{ handle: a, points: [5, 10, 28, 10, 30, 8.73] }], lost: [b] });
    await apply(host, command);
    expect(moved).toBe(1);
    expect(await pads(host)).toEqual([['1', 30, 8.73], ['2', 30, 11.27]]);
    const after = await boardOf(host);
    expect(after.tracks.map(({ handle, points, width }) => [handle, rounded(points), width])).toEqual([[a, [5, 10, 28, 10, 30, 8.73], 0.25]]);
    expect(after.footprints[0].part.bottom).toBe(false);

    await host.applyEdit(command.inverses, [], 0);
    expect(await pads(host)).toEqual([['1', 18.73, 10], ['2', 21.27, 10]]);
    expect((await boardOf(host)).tracks.map(({ handle }) => handle).sort()).toEqual([a, b].sort());
  });

  it('goes to the other side when the move mirrors it, with its layer and its silkscreen', async () => {
    const { host, part } = await opened();
    // Mirrored about its own upright axis, and 5 mm to the right.
    const { command } = await movePartsCommand(host, documentOf(host), firstBoard(host), 'Move part', { op: 'moveParts', parts: [part], matrix: [-1, 0, 0, 1, 45, 0], tracks: [], lost: [] });
    await apply(host, command);
    expect(await pads(host)).toEqual([['1', 26.27, 10], ['2', 23.73, 10]]);
    const { footprints, cellOf } = await boardOf(host);
    expect(footprints[0].part.bottom).toBe(true);
    const [{ entity }] = await host.readShapes([{ handle: part, cell: cellOf.get(part) ?? null }], false);
    expect((entity as Insert).layer?.pcb?.role).toBe(PcbLayerRole.FabBottom);
  });

  it('leaves no teardrop behind at the pad it took away, and leaves the others', async () => {
    const { host, part, a } = await opened();
    const drop = (net: number, x: number) => Object.assign(fillEntity({ kind: 'fill', rings: [[[x, 9.5], [x + 0.6, 10], [x, 10.5]]] }), { pcb: Object.assign(new PcbShape(), { net, teardrop: true }) });
    const { tracks } = await boardOf(host);
    const net = tracks.find(({ handle }) => handle === a)!.net;
    const copper = documentOf(host).layers.entries().find((layer) => layer.pcb?.role === PcbLayerRole.Copper && layer.pcb.copper === 0)!;
    await apply(host, addToBoard(host, documentOf(host), firstBoard(host), 'Teardrops', [{ entity: drop(net, 18), layer: copper }, { entity: drop(net, 8), layer: copper }]));
    expect((await boardOf(host)).teardrops).toHaveLength(2);

    const { command } = await movePartsCommand(host, documentOf(host), firstBoard(host), 'Move part', { op: 'moveParts', parts: [part], matrix: [1, 0, 0, 1, 0, 8], tracks: [], lost: [] });
    await apply(host, command);
    expect((await boardOf(host)).teardrops.map(({ points }) => Math.min(...points.filter((_, i) => i % 2 === 0)))).toEqual([8]);
  });

  it('is nothing when what is named is no part', async () => {
    const { host, a } = await opened();
    const { command, moved } = await movePartsCommand(host, documentOf(host), firstBoard(host), 'Move part', { op: 'moveParts', parts: [a], matrix: [1, 0, 0, 1, 5, 0], tracks: [], lost: [] });
    expect([moved, command.operations]).toEqual([0, []]);
  });
});
