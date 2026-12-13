import { describe, expect, it } from 'vitest';
import { cell, settle } from './command-drive.testing';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import { FIT_COMMANDS, FIT_DIALOG, type FitDialogData, type FitForm } from './fit-commands';
import { POINT_COMMANDS } from './point-commands';
import { SelectionSet, type SelectedEntity } from './selection';

// FITPOINTS (surveying PRD D21, M7): the shapes, the form, the pairs picked between two showings of the form, and one change.

const run = FIT_COMMANDS[0].run;
const form: FitForm = { way: 'helmert', scale: '1', tolerance: '0.02', unused: ['#7'] };

function start() {
  const modified: [string, SelectedEntity[], Modification][] = [];
  const said: string[] = [];
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, entities, change) => void modified.push([name, [...entities], change]),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    say: (message) => void said.push(message),
  };
  return { modified, said, session: new CommandSession('fitPoints', run, host) };
}

describe('FITPOINTS', () => {
  it('is one of the survey commands, so the Survey window shows it', () => {
    expect(POINT_COMMANDS.map((command) => command.id)).toContain('fitPoints');
  });

  it('asks for the shapes, then the form, which knows the shapes', async () => {
    const { session } = start();
    await settle();
    expect(session.request?.prompt).toBe('selectFitShapes');
    session.pick([0.5, 0], cell([[0, 0, 1, 0]]));
    session.enter();
    await settle();
    expect(session.request).toMatchObject({ kind: 'dialog', dialog: FIT_DIALOG });
    const data = session.request?.data as FitDialogData;
    expect(data.shapes).toHaveLength(1);
    expect(data.picked).toEqual([]);
    expect(data.form).toBeNull();
  });

  it('takes pairs between two showings of the form, and shows it again with what was filled in', async () => {
    const { session } = start();
    await settle();
    session.pick([0.5, 0], cell([[0, 0, 1, 0]]));
    session.enter();
    await settle();
    session.submit({ action: 'pick', form });
    await settle();
    expect(session.request?.prompt).toBe('fitFrom');
    session.pick([1, 1], cell([]));
    await settle();
    expect(session.request?.prompt).toBe('fitTo');
    session.pick([150000, 170000], cell([]));
    await settle();
    expect(session.request?.prompt).toBe('fitFrom');
    session.enter();
    await settle();
    const data = session.request?.data as FitDialogData;
    expect(data.picked).toEqual([{ from: [1, 1], to: [150000, 170000] }]);
    expect(data.form).toEqual(form);
  });

  it('moves the shapes by one change, and says how many pairs and how far the worst is left', async () => {
    const { session, modified, said } = start();
    await settle();
    session.pick([0.5, 0], cell([[0, 0, 1, 0]]));
    session.enter();
    await settle();
    session.submit({ action: 'apply', matrix: [1, 0, 0, 1, 5, 6], affine: false, pairs: 3, worst: '0.012' });
    await session.ended;
    expect(modified).toHaveLength(1);
    expect(modified[0][2]).toEqual({ kind: 'transform', matrix: [1, 0, 0, 1, 5, 6], copy: false });
    expect(said).toEqual(['fitDone:3:0.012']);
  });

  it('marks an affine change, which is no similarity', async () => {
    const { session, modified } = start();
    await settle();
    session.pick([0.5, 0], cell([[0, 0, 1, 0]]));
    session.enter();
    await settle();
    session.submit({ action: 'apply', matrix: [2, 0, 0.1, 1, 0, 0], affine: true, pairs: 4, worst: '0' });
    await session.ended;
    expect(modified[0][2]).toMatchObject({ kind: 'transform', affine: true });
  });

  it('changes nothing when the form is closed', async () => {
    const { session, modified } = start();
    await settle();
    session.pick([0.5, 0], cell([[0, 0, 1, 0]]));
    session.enter();
    await settle();
    session.submit(null);
    await session.ended;
    expect(modified).toEqual([]);
  });
});
