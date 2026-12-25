import { PcbRules } from '@mintplayer/mercator-cad';
import { makerOf } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EAGLE_HEAD, EAGLE_TAIL, LADDER, OpenDesign } from './pcb-design-test-kit';
import { pcbFab, pcbFabFacts } from './pcb-fab';
import { pcbKicadProject } from './pcb-kicad';

// What a fab gets to know of a design's parts (docs/mercator_pcb_quality_PRD.md §4.7): the numbers to buy them by, which are mostly fields of their
// component, the turn of its own parts, and the board as a KiCad project for who reads nothing else.

const REQUEST = { fab: 'jlcpcb' as const, name: 'Test', date: '2026-12-19T10:00:00Z', version: '1', job: false, bom: true, cpl: true, ipcD356: false, gerberX3: false, ipc2581: false, rotationOffsets: {}, bottomParts: '' as const };

/** Two resistors with the numbers of their component, the second with a number of its own. */
const BOUGHT = LADDER.replace('<technology name=""/>', '<technology name=""><attribute name="MPN" value="RC0603"/><attribute name="LCSC" value="C98220"/></technology>').replace(
  '<part name="R2" library="rcl" deviceset="R" device="0603"/>',
  '<part name="R2" library="rcl" deviceset="R" device="0603"><attribute name="LCSC" value="C1"/></part>',
);

/** Its board: both parts, and a mounting hole. */
const BOARD = `${EAGLE_HEAD}<board><plain>
<wire x1="0" y1="0" x2="40" y2="0" width="0" layer="20"/><wire x1="40" y1="0" x2="40" y2="30" width="0" layer="20"/>
<wire x1="40" y1="30" x2="0" y2="30" width="0" layer="20"/><wire x1="0" y1="30" x2="0" y2="0" width="0" layer="20"/>
<hole x="35" y="5" drill="3.2"/></plain>
${/<libraries>[\s\S]*<\/libraries>/.exec(BOUGHT)![0]}
<elements><element name="R1" library="rcl" package="R0603" value="10k" x="10" y="10"/><element name="R2" library="rcl" package="R0603" value="10k" x="10" y="20"/></elements>
<signals></signals></board>${EAGLE_TAIL}`;

afterEach(() => vi.unstubAllGlobals());

describe('the files a fab gets', () => {
  it('have the numbers of a part\'s component, and its own in their place', async () => {
    const open = new OpenDesign(BOUGHT, BOARD);
    const files = await pcbFab(open.host, open.document, open.design, open.board(''), REQUEST);
    const lines = files.find(({ name }) => name.endsWith('-BOM.csv'))!.text.trim().split(/\r?\n/).slice(1);
    // Comment, Designator, Footprint, LCSC Part #.
    expect(lines.map((line) => [line.split(',')[1], line.split(',')[3]])).toEqual([['R1', 'C98220'], ['R2', 'C1']]);
  });

  it('are asked for with the turn of the fab\'s own parts beside each footprint', async () => {
    const open = new OpenDesign(BOUGHT, BOARD);
    const { footprints, turns } = await pcbFabFacts(open.host, open.document, open.design, open.board(''));
    expect(footprints).toHaveLength(1);
    expect(turns).toEqual({ [footprints[0]]: { jlcpcb: 0, eurocircuits: 0 } });
  });

  it('keep the turns somebody gave for each fab apart, 0 too, as one step', async () => {
    const open = new OpenDesign(BOUGHT, BOARD);
    const boards = [open.board('').id];
    const kept = () => open.design.rotationOffsets.map(({ fab, footprint, degrees }) => [fab, footprint, degrees]);
    const give = (fab: string, degrees: number) => open.change({ op: 'fab', fab, boards, rotationOffsets: [{ footprint: 'R0603', degrees }], bottomParts: '' });
    await give('jlcpcb', 0);
    await give('eurocircuits', -90);
    expect(kept()).toEqual([['jlcpcb', 'R0603', 0], ['eurocircuits', 'R0603', 270]]);
    await give('jlcpcb', 180);
    expect(kept()).toEqual([['eurocircuits', 'R0603', 270], ['jlcpcb', 'R0603', 180]]);
    await open.undo();
    expect(kept()).toEqual([['jlcpcb', 'R0603', 0], ['eurocircuits', 'R0603', 270]]);
  });

  it('hold the board to the maker they were made for, whoever is chosen above it (docs/mercator_pcb_capabilities_PRD.md C-D3)', async () => {
    const open = new OpenDesign(BOUGHT, BOARD);
    const { id } = open.board('');
    const maker = (name: string) => ({ ...makerOf(new PcbRules()), id: `pcbmakers/${name}`, name });
    const chosen = (name: string) => ({ level: 'implementation', implementation: open.design.implementations[0].id, maker: maker(name) }) as const;
    await open.change({ op: 'maker', choice: chosen('one'), boards: [{ board: id, maker: maker('one') }] });
    await open.change({ op: 'fab', fab: 'jlcpcb', boards: [id], rotationOffsets: [], bottomParts: '' });
    expect(open.board('').pinned).toMatch(/^\d{4}-\d\d-\d\d$/);
    await open.change({ op: 'maker', choice: chosen('two'), boards: [{ board: id, maker: maker('two') }] });
    expect([open.design.implementations[0].makerName, open.board('').rules.makerName]).toEqual(['two', 'one']);
    await open.change({ op: 'maker', choice: { level: 'board', board: id, own: false }, boards: [{ board: id, maker: maker('two') }] });
    expect([open.board('').pinned, open.board('').rules.makerName]).toEqual(['', 'two']);
  });
});

describe('the KiCad project of a board', () => {
  it('has the numbers of each part on the board too, and a mounting hole that is no part', async () => {
    const open = new OpenDesign(BOUGHT, BOARD);
    const files = await pcbKicadProject(open.host, open.document, open.design, open.board(''), 'Test');
    const board = files.find(({ name }) => name === 'Test.kicad_pcb')!.text;
    expect([...board.matchAll(/\(property "(MPN|LCSC)" "([^"]*)"/g)].map(([, name, value]) => [name, value])).toEqual([['MPN', 'RC0603'], ['LCSC', 'C98220'], ['LCSC', 'C1'], ['MPN', 'RC0603']]);
    expect(board.match(/\(attr board_only exclude_from_pos_files exclude_from_bom\)/g)).toHaveLength(1);
  });
});
