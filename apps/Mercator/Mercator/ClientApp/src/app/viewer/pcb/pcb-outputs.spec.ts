import { describe, expect, it } from 'vitest';
import type { PcbBomPart, PcbMarker } from '../annotate/annotation.protocol';
import { typedOffsets } from './pcb-fab-dialog.component';
import { bomColumns, bomGroups, bomParameters, fileStem, PcbOutputs, type OutputsHost } from './pcb-outputs';

// The board's outputs on the page (docs/mercator_pcb_PRD.md §5.7 F4, F5): the BOM's groups and columns, the zip's name, the turns typed
// in FAB's form, and FAB's run: the checks said without stopping the files, the fab and turns kept in the design.

const part = (id: number, designator: string, members: Partial<PcbBomPart> = {}): PcbBomPart => ({
  part: id,
  designator,
  component: 'R',
  footprint: 'R_0603',
  placed: true,
  parameters: {},
  defaults: { Value: '10k' },
  ...members,
});

describe('the BOM', () => {
  it('groups the parts with the same component, footprint and parameters, their designators in natural order', () => {
    const groups = bomGroups([
      part(1, 'R10'),
      part(2, 'R2'),
      part(3, 'R1', { parameters: { Value: '4k7' } }),
      part(4, 'C1', { component: 'C', footprint: 'C_0603', defaults: { Value: '100n' } }),
      part(5, 'R3', { footprint: 'R_0805' }),
    ]);
    expect(groups.map((group) => group.designators.join(','))).toEqual(['C1', 'R1', 'R2,R10', 'R3']);
    expect(groups.find((group) => group.designators[0] === 'R2')!.parts).toEqual([2, 1]);
    expect(groups.find((group) => group.designators[0] === 'R1')!.parameters).toEqual({ Value: '4k7' });
  });

  it('takes the component’s parameters, the part’s own over them, and the parameters in any order as the same', () => {
    expect(bomParameters(part(1, 'R1', { parameters: { LCSC: 'C25804' } }))).toEqual({ Value: '10k', LCSC: 'C25804' });
    const groups = bomGroups([part(1, 'R1', { parameters: { A: '1', B: '2' } }), part(2, 'R2', { parameters: { B: '2', A: '1' } })]);
    expect(groups).toHaveLength(1);
  });

  it('marks a group none of whose parts is on the board', () => {
    const groups = bomGroups([part(1, 'R1', { placed: false }), part(2, 'R2', { placed: false }), part(3, 'U1', { component: 'U', placed: false }), part(4, 'U2', { component: 'U' })]);
    expect(groups.map((group) => [group.designators.join(','), group.unplaced])).toEqual([
      ['R1,R2', true],
      ['U1,U2', false],
    ]);
  });

  it('shows Value first, then the other parameters in order', () => {
    const groups = bomGroups([part(1, 'R1', { parameters: { MPN: 'x', LCSC: 'C1' } }), part(2, 'C1', { defaults: { Voltage: '50V', Value: '1u' } })]);
    expect(bomColumns(groups)).toEqual(['Value', 'LCSC', 'MPN', 'Voltage']);
  });
});

describe('FAB’s form', () => {
  it('keeps the turns typed as a number other than a whole turn, a comma as a point', () => {
    expect(typedOffsets({ SOT23: '90', SOIC8: '-90', R_0603: '', QFN: '0', TO220: '360', SOD: '12,5', bad: 'x' })).toEqual({ SOT23: 90, SOIC8: -90, SOD: 12.5 });
  });

  it('names the files after the drawing, without what a file system refuses', () => {
    expect(fileStem('Amp board.dwg')).toBe('Amp board');
    expect(fileStem('a/b:c*?.dxf')).toBe('a_b_c_');
    expect(fileStem('  ')).toBe('board');
  });
});

describe('FAB’s run', () => {
  const marker = (severity: 'error' | 'warning', excluded: string | null = null): PcbMarker => ({
    code: 'clearance',
    severity,
    sheet: '',
    owner: null,
    x: 0,
    y: 0,
    args: [],
    handles: [],
    key: severity,
    excluded,
  });

  function host(editing: boolean, markers: PcbMarker[]) {
    const said: [string, ...(string | number)[]][] = [];
    const modified: unknown[] = [];
    const asked: unknown[] = [];
    const downloaded: string[] = [];
    const outputs: OutputsHost = {
      annotation: {
        ask: async (query: { kind: string }) => {
          asked.push(query);
          if (query.kind === 'pcbErc') return { kind: 'pcbErc', markers };
          return { kind: 'pcbFab', files: [{ name: 'Amp-F_Cu.gbr', text: 'G04*' }, { name: 'Amp-PTH.drl', text: 'M48' }] };
        },
      } as never,
      modify: (_name, _entities, change) => modified.push(change),
      editing: () => editing,
      say: (key, ...values) => said.push([key, ...values]),
      drawingName: () => 'Amp.dwg',
      download: (_file, name) => downloaded.push(name),
    };
    return { outputs: new PcbOutputs(outputs), said, modified, asked, downloaded };
  }

  it('says what the checks found, makes the files all the same, and keeps the fab and the turns in the design', async () => {
    const { outputs, said, modified, asked, downloaded } = host(true, [marker('error'), marker('warning'), marker('error', 'accepted')]);
    outputs.fabOpen.set(true);
    const files = await outputs.makeFab({ fab: 'jlcpcb', job: true, bom: true, cpl: true, ipcD356: true, gerberX3: false, ipc2581: true, rotationOffsets: { SOT23: 90 } }, new Date('2026-12-17T10:00:00.123Z'));
    expect(files!.map((file) => file.name)).toEqual(['Amp-F_Cu.gbr', 'Amp-PTH.drl']);
    expect(outputs.fabChecks()).toEqual({ errors: 1, warnings: 1 });
    expect(said).toEqual([
      ['pcbFabChecks', 1, 1],
      ['pcbFabMade', 2, 'Amp-jlcpcb.zip'],
    ]);
    expect(asked[1]).toMatchObject({ kind: 'pcbFab', request: { fab: 'jlcpcb', name: 'Amp', date: '2026-12-17T10:00:00Z', ipcD356: true, gerberX3: false, ipc2581: true, rotationOffsets: { SOT23: 90 } } });
    expect(modified).toEqual([{ kind: 'pcb', op: { op: 'fab', fab: 'jlcpcb', rotationOffsets: [{ footprint: 'SOT23', degrees: 90 }] } }]);
    expect(downloaded).toEqual(['Amp-jlcpcb.zip']);
    expect(outputs.fabOpen()).toBe(false);
  });

  it('changes nothing in a design this tab does not edit, and says nothing of clean checks', async () => {
    const { outputs, said, modified } = host(false, []);
    await outputs.makeFab({ fab: 'generic', job: false, bom: false, cpl: false, ipcD356: false, gerberX3: false, ipc2581: false, rotationOffsets: {} });
    expect(modified).toEqual([]);
    expect(said.map(([key]) => key)).toEqual(['pcbFabMade']);
  });
});

describe('KICADEXPORT’s run', () => {
  function host(files: { name: string; text: string }[]) {
    const said: [string, ...(string | number)[]][] = [];
    const asked: unknown[] = [];
    const downloaded: string[] = [];
    const outputs: OutputsHost = {
      annotation: {
        ask: async (query: { kind: string }) => {
          asked.push(query);
          return { kind: 'pcbKicad', files };
        },
      } as never,
      modify: () => undefined,
      editing: () => true,
      say: (key, ...values) => said.push([key, ...values]),
      drawingName: () => 'Amp.dwg',
      download: (_file, name) => downloaded.push(name),
    };
    return { outputs: new PcbOutputs(outputs), said, asked, downloaded };
  }

  it('asks for the project by the drawing’s stem and downloads it as one zip', async () => {
    const { outputs, said, asked, downloaded } = host([
      { name: 'Amp.kicad_pro', text: '{}' },
      { name: 'Amp.kicad_sch', text: '(kicad_sch)' },
    ]);
    const files = await outputs.exportKicad();
    expect(files!.length).toBe(2);
    expect(asked).toEqual([{ kind: 'pcbKicad', name: 'Amp' }]);
    expect(downloaded).toEqual(['Amp-kicad.zip']);
    expect(said).toEqual([['pcbKicadMade', 2, 'Amp-kicad.zip']]);
  });

  it('says the board is empty and downloads nothing when the drawing is no design', async () => {
    const { outputs, said, downloaded } = host([]);
    await outputs.exportKicad();
    expect(downloaded).toEqual([]);
    expect(said).toEqual([['pcbFabEmpty']]);
  });
});
