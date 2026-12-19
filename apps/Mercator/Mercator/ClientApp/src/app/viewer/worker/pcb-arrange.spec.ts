import { Insert, readDxf, rotationAbout, TextMirrorFlag, type CadDocument, type RecordObject } from '@mintplayer/mercator-cad';
import { importedDesignToDrawing, readEagleDesign } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import { newDrawingBytes } from '../../repo-files-test-kit';
import { reopened, surveyHostOver, type SurveyHost } from '../points/survey-host.testing';
import { arrangeCommand, arrangeFacts, standsOf } from './pcb-arrange';
import { readBoard } from './pcb-board-items';

// Place all's reading and change of the drawing (docs/mercator_command_ui_PRD.md D45, D49), on two invented designs: a schematic of two resistors
// and a connector that nothing of is on the board yet, and a board of two LEDs with a track between them.

const head = `<?xml version="1.0" encoding="utf-8"?>
<eagle version="9.6.2"><drawing>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
</layers>`;
const tail = `</drawing></eagle>`;

const SCHEMATIC = `${head}<schematic><libraries><library name="rcl">
<packages><package name="R0603">
<smd name="1" x="-0.8" y="0" dx="0.9" dy="0.95" layer="1"/><smd name="2" x="0.8" y="0" dx="0.9" dy="0.95" layer="1"/>
<wire x1="-2" y1="1" x2="2" y2="1" width="0.1" layer="21"/><wire x1="-2" y1="-1" x2="2" y2="-1" width="0.1" layer="21"/>
<text x="0" y="1.5" size="1" layer="25" align="bottom-center">&gt;NAME</text>
</package></packages>
<symbols><symbol name="R">
<pin name="1" x="-5.08" y="0" length="short" direction="pas"/><pin name="2" x="5.08" y="0" length="short" direction="pas" rot="R180"/>
</symbol></symbols>
<devicesets><deviceset name="R" prefix="R"><gates><gate name="G$1" symbol="R" x="0" y="0"/></gates><devices>
<device name="0603" package="R0603"><connects><connect gate="G$1" pin="1" pad="1"/><connect gate="G$1" pin="2" pad="2"/></connects><technologies><technology name=""/></technologies></device>
</devices></deviceset></devicesets>
</library></libraries>
<parts><part name="R1" library="rcl" deviceset="R" device="0603"/><part name="R2" library="rcl" deviceset="R" device="0603"/><part name="J1" library="rcl" deviceset="R" device="0603"/></parts>
<sheets><sheet><plain></plain>
<instances><instance part="R1" gate="G$1" x="50.8" y="25.4"/><instance part="R2" gate="G$1" x="76.2" y="25.4"/><instance part="J1" gate="G$1" x="50.8" y="50.8"/></instances>
<busses></busses>
<nets><net name="MID" class="0"><segment><pinref part="R1" gate="G$1" pin="2"/><pinref part="R2" gate="G$1" pin="1"/><wire x1="55.88" y1="25.4" x2="71.12" y2="25.4" width="0.1524" layer="91"/><label x="60" y="25.4" size="1.778" layer="95"/></segment></net></nets>
</sheet></sheets></schematic>${tail}`;

const BOARD = `${head}<board><plain>
<wire x1="0" y1="0" x2="50" y2="0" width="0.1" layer="20"/><wire x1="50" y1="0" x2="50" y2="30" width="0.1" layer="20"/>
<wire x1="50" y1="30" x2="0" y2="30" width="0.1" layer="20"/><wire x1="0" y1="30" x2="0" y2="0" width="0.1" layer="20"/>
</plain>
<libraries><library name="led"><packages><package name="LED5">
<circle x="0" y="0" radius="3" width="0.2" layer="21"/>
<pad name="1" x="-1.27" y="0" drill="0.9" diameter="1.8"/><pad name="2" x="1.27" y="0" drill="0.9" diameter="1.8"/>
</package></packages></library></libraries>
<elements><element name="D1" library="led" package="LED5" value="" x="10" y="10"/><element name="D2" library="led" package="LED5" value="" x="30" y="10"/></elements>
<signals><signal name="A"><contactref element="D1" pad="2"/><contactref element="D2" pad="1"/><wire x1="11.27" y1="10" x2="28.73" y2="10" width="0.25" layer="1"/></signal></signals>
</board>${tail}`;

const documentOf = (host: SurveyHost): CadDocument => host.view.builder.entities([]).document;
const designOf = (host: SurveyHost) => documentOf(host).header.pcb!;
const headerOf = (host: SurveyHost) => host.view.contentHead.document['header'] as RecordObject | undefined;
const boardOf = (host: SurveyHost) => designOf(host).boards[0];
const facts = (host: SurveyHost, selected: readonly string[] = []) => arrangeFacts(host, documentOf(host), designOf(host), boardOf(host), selected);
const arrange = (host: SurveyHost, op: Partial<Parameters<typeof arrangeCommand>[6]>) => arrangeCommand(host, documentOf(host), designOf(host), boardOf(host), headerOf(host), 'Place all', { place: [], move: [], ...op });
const board = (host: SurveyHost) => readBoard(host, documentOf(host), boardOf(host));
const rounded = (values: readonly number[]): number[] => values.map((value) => Math.round(value * 100) / 100);

function opened(schematic: string, layout: string): SurveyHost {
  const { design, error } = readEagleDesign(schematic, layout, 'Test');
  expect(error).toBe('');
  return reopened(surveyHostOver(importedDesignToDrawing(readDxf(newDrawingBytes()).document, design)).host);
}

describe('what Place all arranges', () => {
  it('is the parts that wait, with their nets, where they are drawn, and a connector for the edge', async () => {
    const { parts, fixed, outline, beside } = await facts(opened(SCHEMATIC, ''));
    expect(parts).toHaveLength(3);
    expect([fixed, outline, beside]).toEqual([[], null, null]);
    // In the order of their designators.
    const [j1, r1, r2] = parts;
    expect(parts.map(({ stands }) => stands)).toEqual(['edge', undefined, undefined]);
    expect(r1.pads.map(({ x }) => x)).toEqual([-0.8, 0.8]);
    expect(r1.pads[1].net).toBeGreaterThan(0);
    expect(r1.pads[1].net).toBe(r2.pads[0].net);
    expect(r1.pads[1].net).not.toBe(j1.pads[0].net);
    expect(r2.drawn!.x - r1.drawn!.x).toBeCloseTo(25.4);
    for (const { box, outline: drawn, on } of parts) {
      expect(box[0]).toBeLessThan(-1.9);
      expect(box[3]).toBeGreaterThan(0.9);
      expect(drawn.length).toBeGreaterThan(2);
      expect(on).toBeUndefined();
    }
  });

  it('is the selected parts when there are any, as they lie; what stays is in the way, and the board\'s edge is round it', async () => {
    const host = opened('', BOARD);
    const { footprints } = await board(host);
    const { parts, fixed, outline, beside } = await facts(host, [footprints[0].handle]);
    expect(parts).toHaveLength(1);
    expect(parts[0].on).toEqual({ handle: footprints[0].handle, at: [10, 10] });
    expect(rounded(parts[0].pads.map(({ x }) => x))).toEqual([-1.27, 1.27]);
    // The other LED alone: the track between the two goes with the one that moves.
    expect(fixed).toHaveLength(1);
    expect(rounded(fixed[0].pads.map(({ x }) => x))).toEqual([28.73, 31.27]);
    expect(Math.max(...outline!)).toBe(50);
    expect(rounded(beside!)).toEqual([0, 0, 50, 30]);
    // With nothing selected and nothing waiting there is nothing to arrange, and the track is in the way too.
    const idle = await facts(host);
    expect([idle.parts.length, idle.fixed.length]).toEqual([0, 3]);
  });

  it('knows a connector and a mounting hole by their designators', () => {
    const pads = (count: number) => Array.from({ length: count }, () => ({ x: 0, y: 0, net: 1 }));
    expect(['J1', 'CON3', 'X1', 'H2', 'R1', 'U5'].map((designator) => standsOf(designator, pads(6)))).toEqual(['edge', 'edge', 'edge', 'corner', undefined, undefined]);
    // A crystal.
    expect(standsOf('X1', pads(2))).toBeUndefined();
  });
});

describe('Place all', () => {
  it('puts the parts on the board with their nets as one step', async () => {
    const host = opened(SCHEMATIC, '');
    const { parts } = await facts(host);
    const { command, said } = await arrange(host, { place: parts.map(({ id }, at) => ({ part: id, at: [10 * at, 5], rotation: at === 1 ? Math.PI / 2 : 0, bottom: false })) });
    await host.applyEdit(command.operations, [], 0);
    expect(said).toEqual([]);
    const { footprints, pads } = await board(host);
    expect(footprints.map(({ x, y, rotation }) => rounded([x, y, rotation]))).toEqual([[0, 5, 0], [10, 5, 90], [20, 5, 0]]);
    // Two pads each of J1, R1 and R2: R1's second and R2's first are MID.
    const nets = pads.map(({ net }) => net);
    expect(nets[3]).toBeGreaterThan(0);
    expect(nets[3]).toBe(nets[4]);
    expect((await facts(host)).parts).toEqual([]);
    expect((await arrange(host, { place: [{ part: parts[0].id, at: [0, 0], rotation: 0, bottom: false }] })).said).toEqual(['pcbPartPlaced']);

    await host.applyEdit(command.inverses, [], 0);
    expect((await board(host)).footprints).toEqual([]);
  });

  it('keeps a part\'s name readable however it is turned, and backward on the bottom, which is read from below', async () => {
    const host = opened(SCHEMATIC, '');
    const { parts } = await facts(host);
    const turned = [
      { rotation: Math.PI, bottom: false },
      { rotation: -Math.PI / 2, bottom: false },
      { rotation: Math.PI, bottom: true },
    ];
    const { command } = await arrange(host, { place: parts.map(({ id }, i) => ({ part: id, at: [20 * i, 0] as const, ...turned[i] })) });
    await host.applyEdit(command.operations, [], 0);
    const { footprints, cellOf } = await board(host);
    const inserts = await host.readShapes(footprints.map(({ handle }) => ({ handle, cell: cellOf.get(handle) ?? null })), false);
    const names = inserts.map(({ entity }) => (entity as Insert).attributes.find(({ tagName }) => tagName === 'DESIGNATOR')!);
    const degrees = names.map(({ rotation }) => Math.round(((((rotation * 180) / Math.PI) % 360) + 360) % 360));
    expect(degrees).toEqual([0, 90, 0]);
    expect(names.map(({ mirror }) => mirror & TextMirrorFlag.Backward)).toEqual([0, 0, TextMirrorFlag.Backward]);
    // Where the turn put it: below the part that is turned half round, beside the one on its side.
    const [half, quarter] = names.map(({ alignmentPoint }) => alignmentPoint);
    expect(half.y).toBeLessThan(-1);
    expect(quarter.x).toBeGreaterThan(21);
  });

  it('moves the selected parts, each its own way, and takes their tracks off', async () => {
    const host = opened('', BOARD);
    const [d1, d2] = (await board(host)).footprints;
    const { command, said } = await arrange(host, { move: [{ handle: d1.handle, matrix: [1, 0, 0, 1, 5, 5] }, { handle: d2.handle, matrix: rotationAbout([30, 10], Math.PI / 2) }] });
    await host.applyEdit(command.operations, [], 0);
    expect(said).toEqual(['pcbMoveUnrouted:1']);
    const after = await board(host);
    expect(after.tracks).toEqual([]);
    expect(after.pads.map(({ x, y }) => rounded([x, y]))).toEqual([[13.73, 15], [16.27, 15], [30, 8.73], [30, 11.27]]);

    await host.applyEdit(command.inverses, [], 0);
    expect((await board(host)).tracks).toHaveLength(1);
  });
});
