import type { SparkLocalFile } from '@mintplayer/ng-spark/files';
import { attributeOf, attributeValue, scaffoldPersistentObject, ShowedOn, type EntityAttributeDefinition, type EntityType, type PersistentObject } from '@mintplayer/ng-spark/models';
import { describe, expect, it, vi } from 'vitest';
import { cloudNameOf, mercatorCloudActions, OWN_SYSTEM, type CloudForm, type CloudLook } from './cloud-object';
import { seenOf } from './cloud-test-kit';

// The form of "Open a point cloud…" (docs/mercator_field_scans_PRD.md D40): the type MercatorCloud, which lives in the browser. Made-up names.

const field = (name: string, more: Partial<EntityAttributeDefinition> = {}): EntityAttributeDefinition =>
  ({ id: name, name, dataType: 'string', isRequired: true, isReadOnly: false, order: 1, isArray: false, showedOn: ShowedOn.PersistentObject, rules: [], ...more }) as EntityAttributeDefinition;

/** As App_Data/Model/MercatorCloud.json declares it. */
const cloudType = {
  id: 'mercator-cloud',
  name: 'MercatorCloud',
  attributes: [
    field('Files', { renderer: 'spark-local-files' }),
    field('Job', { lookupReferenceType: 'MercatorCloudJob' }),
    field('Name'),
    field('System', { lookupReferenceType: 'MercatorCloudSystem' }),
    field('Unit', { lookupReferenceType: 'MercatorCloudUnit' }),
  ],
  tabs: [],
  groups: [],
} as unknown as EntityType;

const local = (path: string): SparkLocalFile => ({ file: new File(['x'], path.slice(path.lastIndexOf('/') + 1)), path });
const shown = (object: PersistentObject): string[] => object.attributes.filter(({ showedOn }) => showedOn !== 'None').map(({ name }) => name);

function form(look: (files: readonly SparkLocalFile[], job: string | null) => CloudLook, known: CloudForm['known'] = null) {
  const open = vi.fn(async () => true);
  const context: CloudForm = { known, look: vi.fn(async (files, job) => look(files, job)), open, texts: (key) => ({ en: key }) };
  const refresh = async (values: Record<string, unknown>): Promise<PersistentObject> =>
    mercatorCloudActions.onRefresh!({ entityType: cloudType, context, object: scaffoldPersistentObject(cloudType, values), triggeredBy: 'Files' } as never);
  return { context, open, refresh };
}

describe('cloudNameOf', () => {
  it("is the file's name, or what the names of several begin with", () => {
    expect([cloudNameOf(['Station.e57']), cloudNameOf(['Field 1.0.copc.laz'])]).toEqual(['Station', 'Field 1.0']);
    expect(cloudNameOf(['Street 38 Scan 1.las', 'Street 38 Scan 12.las', 'Street 38 Scan 2.las'])).toBe('Street 38 Scan');
    expect(cloudNameOf(['north.las', 'south.las'])).toBe('north');
    expect(cloudNameOf([])).toBe('');
  });
});

describe('mercatorCloudActions', () => {
  it('asks only for the files until something was seen in them', async () => {
    const { context } = form(() => ({ jobs: [], job: null, seen: null, system: null }));
    const loaded = await mercatorCloudActions.onLoad({ entityType: cloudType, context });
    expect(shown(loaded)).toEqual(['Files']);
    // The lists are the form's own from the start: the server is never asked for them.
    expect(['Job', 'System', 'Unit'].every((name) => Array.isArray(attributeOf(loaded, name).options))).toBe(true);
  });

  it('fills in what was seen, and keeps a name the user typed', async () => {
    const files = [local('Scan 1.las'), local('Scan 2.las')];
    const seen = seenOf({ files: [{ name: 'Scan 1.las', points: 60, parts: 1 }, { name: 'Scan 2.las', points: 9, parts: 1 }], system: { crs: 'EPSG:2056', unit: 0.3048, from: 'note' } });
    const { refresh } = form(() => ({ jobs: [], job: null, seen, system: null }));
    const first = await refresh({ Files: files });
    expect(shown(first)).toEqual(['Files', 'Name', 'System', 'Unit']);
    expect(['Name', 'System', 'Unit'].map((name) => attributeValue(first, name))).toEqual(['Scan', 'EPSG:2056', '0.3048']);
    const systems = attributeOf(first, 'System').options!.map(({ key }) => key);
    expect([systems[0], systems.includes('EPSG:31370'), systems.includes('EPSG:2056')]).toEqual([OWN_SYSTEM, true, true]);

    // The suggestion follows the files; what the user gave stays.
    const typed = await refresh({ Files: files, Name: 'Town hall', System: 'EPSG:2056', Unit: '1' });
    expect(['Name', 'Unit'].map((name) => attributeValue(typed, name))).toEqual(['Town hall', '1']);
  });

  it("asks which job when the files hold several, and is named after the job and in its system, which its drawing has too", async () => {
    const files = [local('p/east.job'), local('p/west.job'), local('p/west Files/SdeDatabase.rwi/S1.rwcx')];
    const jobs = [
      { file: files[0], name: 'east', scanFiles: 0 },
      { file: files[1], name: 'west', scanFiles: 1 },
    ];
    const { context, refresh } = form((_, job) => ({ jobs, job: jobs.find(({ file }) => file.path === job) ?? null, seen: job === null ? null : seenOf(), system: job === null ? null : 'EPSG:3812' }));
    const asked = await refresh({ Files: files });
    expect([shown(asked), attributeValue(asked, 'Job'), attributeOf(asked, 'Job').options!.map(({ key }) => key)]).toEqual([['Files', 'Job'], null, ['p/east.job', 'p/west.job']]);
    const chosen = await refresh({ Files: files, Job: 'p/west.job' });
    expect([shown(chosen), attributeValue(chosen, 'Name'), attributeValue(chosen, 'System')]).toEqual([['Files', 'Job', 'Name', 'System', 'Unit'], 'west', 'EPSG:3812']);
    expect(vi.mocked(context.look).mock.calls.at(-1)![1]).toBe('p/west.job');
  });

  it('opens what was seen with what the user said, a system of its own as none', async () => {
    const { context, open } = form(() => ({ jobs: [], job: null, seen: seenOf(), system: null }));
    const object = scaffoldPersistentObject(cloudType, { Files: [local('a.las')], Name: ' Site ', System: OWN_SYSTEM, Unit: '0.001' });
    expect(await mercatorCloudActions.onSave!({ entityType: cloudType, context, object, changed: ['Files'], isNew: false })).toBeUndefined();
    expect(open).toHaveBeenCalledWith({ name: 'Site', crs: null, unit: 0.001 });
    open.mockResolvedValueOnce(false);
    expect(await mercatorCloudActions.onSave!({ entityType: cloudType, context, object, changed: ['Files'], isNew: false })).toEqual({ validationErrors: [] });
  });

  it('asks only for the files of a cloud that is known, and opens it by itself', async () => {
    const { context, open, refresh } = form(() => ({ jobs: [], job: null, seen: seenOf(), system: null }), { name: 'Site', fingerprint: 'f00d' });
    expect(shown(await refresh({ Files: [local('a.las')] }))).toEqual(['Files']);
    const object = scaffoldPersistentObject(cloudType, { Files: [local('a.las')] });
    expect(await mercatorCloudActions.onSave!({ entityType: cloudType, context, object, changed: ['Files'], isNew: false })).toEqual({ validationErrors: [] });
    expect(open).not.toHaveBeenCalled();
  });
});
