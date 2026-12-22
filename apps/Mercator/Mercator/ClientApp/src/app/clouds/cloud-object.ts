import { crsName, PROJECTED_CRS } from '@mintplayer/mercator-core';
import type { FolderJob } from '@mintplayer/mercator-formats';
import { localFilesOf, type SparkLocalFile } from '@mintplayer/ng-spark/files';
import { attributeOf, attributeValue, scaffoldPersistentObject, type PersistentObject, type SparkClientActions, type TranslatedString } from '@mintplayer/ng-spark/models';
import { fillTexts, notSaved, show, suggest, valuesOf } from '../local-form';
import type { SeenCloud } from './cloud.protocol';
import type { NewCloud } from './point-clouds.service';

// The form of "Open a point cloud…" (docs/mercator_point_clouds_PRD.md D1, D9; docs/mercator_field_scans_PRD.md D27, D28, D40): the type MercatorCloud
// lives in the browser.

/** A cloud that has a document already, whose points aren't in this browser. */
export interface KnownCloud {
  readonly name: string;
  readonly fingerprint: string;
}

/** The units a cloud's files can be in, in metres. */
export const CLOUD_UNITS: readonly { readonly metres: number; readonly label: string }[] = [
  { metres: 1, label: 'app.cloudUnitMetre' },
  { metres: 0.001, label: 'app.cloudUnitMillimetre' },
  { metres: 0.3048, label: 'app.cloudUnitFoot' },
  { metres: 1200 / 3937, label: 'app.cloudUnitSurveyFoot' },
];

/** The choice of the System field for a system of the cloud's own. */
export const OWN_SYSTEM = 'own';

const baseOf = (name: string): string => name.replace(/(?:\.copc)?\.[^.]*$/iu, '');

/** The file's name, or what the names of several begin with. */
export function cloudNameOf(names: readonly string[]): string {
  const all = names.map(baseOf);
  if (all.length === 0) return '';
  let same = all[0];
  for (const name of all) while (!name.startsWith(same)) same = same.slice(0, -1);
  // Without what stands between the name and a number.
  if (all.length > 1) same = same.replace(/[\s\-_.(\d]+$/u, '');
  return same.length > 2 ? same : all[0];
}

/** What the files given hold: the jobs among them, the one whose scans were looked into, and what was seen; null before anything was seen. */
export interface CloudLook {
  readonly jobs: readonly FolderJob<SparkLocalFile>[];
  readonly job: FolderJob<SparkLocalFile> | null;
  readonly seen: SeenCloud | null;
  /** The system of the job's drawing, which its scans are placed in (docs/mercator_field_scans_PRD.md D22); null without a job. */
  readonly system: string | null;
}

/** What the form is loaded from: the window. */
export interface CloudForm {
  /** Whose files are asked for again; null to open a new one. Then only the files are asked. */
  readonly known: KnownCloud | null;
  /** Looks into the files, with the scans of `job` when the files hold several jobs. */
  look(files: readonly SparkLocalFile[], job: string | null): Promise<CloudLook>;
  /** Makes the tiles of what was seen; false when that failed, which the window says. */
  open(cloud: NewCloud): Promise<boolean>;
  texts(key: string): TranslatedString | undefined;
}

/** The unit of the list the files' own is closest to. */
const unitKeyOf = (metres: number): string =>
  String(CLOUD_UNITS.reduce((best, one) => (Math.abs(one.metres - metres) < Math.abs(best.metres - metres) ? one : best)).metres);

/** What the files are: the choice of a job when there are several, then the name, the system and the unit, filled in from what was seen. */
async function shape(object: PersistentObject, form: CloudForm): Promise<PersistentObject> {
  const look = await form.look(localFilesOf(attributeValue(object, 'Files')), attributeValue<string>(object, 'Job'));
  const job = attributeOf(object, 'Job');
  job.options = look.jobs.map(({ file, scanFiles }) => ({ key: file.path, label: fillTexts(form.texts('app.projectNewSurveyScans'), file.path, scanFiles) }));
  job.value = look.job?.file.path ?? null;
  show(object, 'Job', look.jobs.length > 1);

  const seen = look.seen;
  const asked = form.known === null && seen !== null && seen.files.length > 0;
  for (const field of ['Name', 'System', 'Unit']) show(object, field, asked);
  const said = look.system ?? seen?.system.crs ?? null;
  attributeOf(object, 'System').options = [
    { key: OWN_SYSTEM, label: form.texts('app.cloudSystemOwn') },
    ...[...new Set([...Object.keys(PROJECTED_CRS), ...(said === null ? [] : [said])])].map((code) => ({ key: code, label: { en: crsName(code) } })),
  ];
  attributeOf(object, 'Unit').options = CLOUD_UNITS.map(({ metres, label }) => ({ key: String(metres), label: form.texts(label) }));
  if (asked) {
    suggest(form, object, 'Name', look.job?.name ?? cloudNameOf(seen.files.map(({ name }) => name)));
    suggest(form, object, 'System', said ?? OWN_SYSTEM);
    suggest(form, object, 'Unit', unitKeyOf(seen.system.unit));
  }
  return object;
}

export const mercatorCloudActions: SparkClientActions<CloudForm> = {
  onLoad: ({ entityType, context }) => shape(scaffoldPersistentObject(entityType), context),
  onRefresh: ({ entityType, object, context }) => shape(scaffoldPersistentObject(entityType, valuesOf(object)), context),
  onSave: async ({ object, context }) => {
    // A known cloud opens as soon as its own files are given.
    if (context.known !== null) return notSaved;
    const system = attributeValue<string>(object, 'System');
    const cloud = {
      name: (attributeValue<string>(object, 'Name') ?? '').trim(),
      crs: system === null || system === OWN_SYSTEM ? null : system,
      unit: Number(attributeValue<string>(object, 'Unit') ?? 1),
    };
    return (await context.open(cloud)) ? undefined : notSaved;
  },
};
