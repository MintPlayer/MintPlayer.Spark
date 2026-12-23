import { Component, input, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { CloudFileError } from '@mintplayer/mercator-cloud';
import type { JobPoints, JobScan, StationPlace } from '@mintplayer/mercator-formats';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import type { SparkLocalFile } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SurveyUploadService } from '../import/survey-upload';
import type { CloudForm } from './cloud-object';
import { FakeCloudWorker, seenOf } from './cloud-test-kit';
import type { CloudFile, CloudRequest, CloudResponse, SeenCloud } from './cloud.protocol';
import { OpenCloudDialogComponent } from './open-cloud-dialog.component';
import { CloudFiles, CloudRoomError, PointCloudsService } from './point-clouds.service';

// Opening the files of a point cloud (docs/mercator_point_clouds_PRD.md D1, D2, D8, D9), and a job's scans with it (docs/mercator_field_scans_PRD.md D28,
// D40). Made-up names.

const TEXTS: Readonly<Record<string, string>> = { 'app.cloudFound': '{0} files, {1} points', 'app.cloudNoRoom': '{0} of {1}', 'app.cloudOtherFiles': 'not of {0}', 'app.cloudRefusedMore': '{0} more' };

/** In the place of Spark's form, whose own tests are in ng-spark: what the window does with what the form hands it. */
@Component({ selector: 'spark-client-object-form', template: '' })
class FormStub {
  readonly type = input<string>();
  readonly context = input<unknown>();
  readonly actions = input<unknown>();
  readonly saveOn = input<string>();
  readonly layout = input<string>();
}

const local = (path: string): SparkLocalFile => ({ file: new File(['x'], path.slice(path.lastIndexOf('/') + 1)), path });
const scan = (record: number, file: string): JobScan =>
  ({ record, station: 1, kind: 'dome', file, id: `{${record}}`, points: 1000, spacing: { horizontal: 0.05, vertical: 0.05 }, ppm: 0, isDeleted: false, photographs: [] }) as JobScan;
const station = { record: 1, name: 'S1', kind: 'nail', place: { x: 150000, y: 170000, z: 20 }, state: 'confirmed', isDoubtful: false, miss: null, instrumentHeight: 1.5, refraction: 0.13, ppm: 0, onlyScans: false, bearingBack: null, aim: null, turn: 0 } as StationPlace;

describe('OpenCloudDialogComponent', () => {
  let fixture: ComponentFixture<OpenCloudDialogComponent>;
  let seen: SeenCloud;
  let workers: FakeCloudWorker[];
  let create: ReturnType<typeof vi.fn>;
  let restore: ReturnType<typeof vi.fn>;
  let surveyOf: ReturnType<typeof vi.fn>;
  let opened: unknown[];
  let restored: number;

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  /** The window renders at the end of the page. */
  const find = <T extends HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-open-cloud${mark === '' ? '' : `-${mark}`}]`);
  const text = (mark: string): string | null => find(mark)?.textContent?.trim() ?? null;
  const form = (): CloudForm => (fixture.componentInstance as unknown as { context: () => CloudForm }).context();
  const look = async (paths: readonly string[], job: string | null = null) => {
    const answer = await form().look(paths.map(local), job);
    await settle();
    return answer;
  };
  const asked = (): Extract<CloudRequest, { type: 'look' }> => workers.at(-1)!.asked[0] as Extract<CloudRequest, { type: 'look' }>;
  const looked = (): readonly CloudFile[] => asked().files;

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal ??= vi.fn();
    HTMLDialogElement.prototype.close ??= vi.fn();
    seen = seenOf({ files: [{ name: 'Scan 1.las', points: 60, parts: 1 }, { name: 'Scan 2.las', points: null, parts: 1 }], points: 12_345_678 });
    workers = [];
    [create, restore, opened, restored] = [vi.fn(async () => ({ id: 'pointclouds/1', key: '1' })), vi.fn(async () => undefined), [], 0];
    surveyOf = vi.fn();
    const files = (): CloudFiles =>
      new CloudFiles(() => {
        const worker = new FakeCloudWorker((): readonly CloudResponse[] => [{ type: 'seen', cloud: seen }]);
        workers.push(worker);
        return worker;
      });
    TestBed.configureTestingModule({
      providers: [
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => TEXTS[key] ?? key, texts: () => undefined } },
        { provide: PointCloudsService, useValue: { possible: true, files, create, restore } },
        { provide: SurveyUploadService, useValue: { surveyOf } },
      ],
    });
    TestBed.overrideComponent(OpenCloudDialogComponent, { remove: { imports: [SparkClientObjectFormComponent] }, add: { imports: [FormStub] } });
    fixture = TestBed.createComponent(OpenCloudDialogComponent);
    fixture.componentInstance.opened.subscribe((one) => opened.push(one));
    fixture.componentInstance.restored.subscribe(() => restored++);
    fixture.componentRef.setInput('open', true);
    await settle();
  });
  afterEach(() => fixture.destroy());

  it('says what is in the files, and opens them as the form says', async () => {
    expect([find<HTMLButtonElement>('start')!.disabled, find('')!.getAttribute('data-open-cloud-step')]).toEqual([true, 'choose']);
    seen = { ...seen, refused: Array.from({ length: 7 }, (_, i) => ({ name: `photo ${i}.jpg`, problem: 'kind' as const })) };
    const answer = await look(['Scan 1.las', 'Scan 2.las', 'photo 0.jpg']);
    expect([answer.seen, answer.jobs, text('found'), text('system-from')]).toEqual([seen, [], '2 files, 12.3M points', 'app.cloudSystemFile']);
    expect([...find('refused')!.querySelectorAll('li')].map((one) => one.textContent)).toEqual([...[0, 1, 2, 3, 4].map((i) => `photo ${i}.jpg: app.cloudProblemKind`), '2 more']);
    expect(find<HTMLButtonElement>('start')!.disabled).toBe(false);

    expect(await form().open({ name: 'Town hall', crs: 'EPSG:31370', unit: 1 })).toBe(true);
    await settle();
    expect(create.mock.calls[0].slice(1, 3)).toEqual([seen, { name: 'Town hall', crs: 'EPSG:31370', unit: 1 }]);
    expect([opened, fixture.componentInstance.open()]).toEqual([[{ id: 'pointclouds/1', key: '1' }], false]);
    // What had the files open is stopped.
    expect(workers.map(({ stopped }) => stopped)).toEqual([true]);
  });

  it("takes a job's scans, each placed by its station, and the files given beside it; not the rest of its folder", async () => {
    const points = [{ line: 1, number: 'S1', x: 150000, y: 170000, z: 20 }];
    surveyOf.mockResolvedValue({ scans: [scan(10, 'SdeDatabase.rwi/A.rwcx'), scan(11, 'SdeDatabase.rwi/B.rwcx')], stationPlaces: [station], points, projection: {} } as unknown as JobPoints);
    const answer = await look(['p/street.job', 'p/street Files/SdeDatabase.rwi/A.rwcx', 'p/street Files/photo.jpg', 'p/other Files/SdeDatabase.rwi/C.rwcx', 'beside.las']);
    expect([answer.job?.name, surveyOf.mock.calls[0][0].name]).toEqual(['street', 'street.job']);
    // The system is the job's, which its drawing has too (D22).
    expect([answer.system, text('system-from')]).toEqual(['EPSG:31370', 'app.cloudSystemJob']);
    expect(looked().map(({ file, station: from }) => [file.name, from !== undefined])).toEqual([
      ['A.rwcx', true],
      ['beside.las', false],
    ]);
    // B's file wasn't given.
    expect([...find('left')!.querySelectorAll('p')].map((line) => line.textContent)).toEqual(['app.scansMissing']);
    // No drawing keeps the job: the cloud names a source of its own (field notes PRD D42).
    expect(asked().source).toMatch(/^[0-9a-f]{32}$/u);
  });

  it("names the source of the job that a drawing of the project keeps, which the drawing's corrections move the scans by (field notes PRD D42)", async () => {
    const sourceOf = vi.fn<(name: string) => Promise<string>>(async () => 'd'.repeat(32));
    fixture.componentRef.setInput('sourceOf', sourceOf);
    const points = [{ line: 1, number: 'S1', x: 150000, y: 170000, z: 20 }];
    surveyOf.mockResolvedValue({ scans: [scan(10, 'SdeDatabase.rwi/A.rwcx')], stationPlaces: [station], points, projection: {} } as unknown as JobPoints);
    await look(['p/street.job', 'p/street Files/SdeDatabase.rwi/A.rwcx']);
    expect(sourceOf.mock.calls.map(([name]) => name)).toEqual(['street.job']);
    expect(asked().source).toBe('d'.repeat(32));
  });

  it("gives a job's scan the files of its photographs, which colour it (D31)", async () => {
    const points = [{ line: 1, number: 'S1', x: 150000, y: 170000, z: 20 }];
    const photograph = (file: string) => ({ record: 1, file, width: 2592, height: 1944, upsideDown: false, turn: [0, 0, 0], camera: {} });
    const scanned = { ...scan(10, 'SdeDatabase.rwi/A.rwcx'), photographs: [photograph('Photo.JPG'), photograph('gone.JPG')] };
    surveyOf.mockResolvedValue({ scans: [scanned], stationPlaces: [station], points, projection: {} } as unknown as JobPoints);
    await look(['p/street.job', 'p/street Files/SdeDatabase.rwi/A.rwcx', 'p/street Files/photo.jpg']);
    expect(looked().map(({ photographs = [] }) => photographs.map(({ photograph: { file: name }, file }) => [name, file.name]))).toEqual([[['Photo.JPG', 'photo.jpg']]]);
  });

  it('asks which job first when the files hold several, and reads only the files of points of a folder without one', async () => {
    const answer = await look(['p/east.job', 'p/west.job']);
    expect([answer.jobs.length, answer.job, answer.seen, workers.length]).toEqual([2, null, null, 0]);
    await look(['scans/a.laz', 'scans/readme.pdf', 'note.pdf']);
    expect(looked().map(({ file }) => file.name)).toEqual(['a.laz', 'note.pdf']);
  });

  it('stays open while it works, says how far it is, and stops at Cancel', async () => {
    let progress = (_part: number): void => undefined;
    create.mockImplementation((files: CloudFiles, _seen: unknown, _cloud: unknown, tell: (part: number) => void) => {
      progress = tell;
      return files.make('f00d', tell);
    });
    await look(['Scan 1.las']);
    seen = seenOf();
    void form().open({ name: 'Site', crs: null, unit: 1 });
    await settle();
    progress(0.42);
    await settle();
    expect([find('')!.getAttribute('data-open-cloud-step'), find('')!.textContent!.includes('42 %')]).toEqual(['making', true]);
    find('cancel')!.click();
    await settle();
    expect([workers[0].stopped, opened, fixture.componentInstance.open()]).toEqual([true, [], false]);
  });

  it("says why it can't, and lets the user give the files again", async () => {
    create.mockRejectedValueOnce(new CloudRoomError(28e9, 1.5e9));
    await look(['Scan 1.las']);
    expect(await form().open({ name: 'Site', crs: null, unit: 1 })).toBe(false);
    await settle();
    expect([text('error'), find('')!.getAttribute('data-open-cloud-step')]).toEqual(['28 of 1.5', 'choose']);
    create.mockRejectedValueOnce(new CloudFileError('full', 'The storage is full.'));
    await look(['Scan 1.las']);
    expect(find('error')).toBeNull();
    await form().open({ name: 'Site', crs: null, unit: 1 });
    await settle();
    expect(text('error')).toBe('app.cloudProblemFull');
    seen = seenOf({ files: [], fingerprint: '', points: 0, refused: [{ name: 'a.jpg', problem: 'kind' }] });
    await look(['a.jpg']);
    expect([text('error'), find<HTMLButtonElement>('start')!.disabled]).toEqual(['app.cloudNoFiles', true]);
  });

  it('takes only the same files for a cloud that is known already, and asks nothing more', async () => {
    fixture.componentRef.setInput('known', { name: 'Site', fingerprint: 'other' });
    await settle();
    await look(['Scan 1.las']);
    expect([text('error'), restore.mock.calls.length]).toEqual(['not of Site', 0]);
    fixture.componentRef.setInput('known', { name: 'Site', fingerprint: 'f00d' });
    await settle();
    await look(['Scan 1.las']);
    expect([restore.mock.calls.length, create.mock.calls.length, restored, fixture.componentInstance.open()]).toEqual([1, 0, 1, false]);
  });
});
