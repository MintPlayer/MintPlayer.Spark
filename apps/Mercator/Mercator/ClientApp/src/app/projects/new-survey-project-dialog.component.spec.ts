import { Component, input, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import type { JobPoints, JobScan, StationPlace } from '@mintplayer/mercator-formats';
import { SparkClientObjectFormComponent } from '@mintplayer/ng-spark/client-objects';
import type { SparkLocalFile } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import { NewProjectService, type NewSurveyProject, type SurveyProjectMade } from './new-project.service';
import { NewSurveyProjectDialogComponent } from './new-survey-project-dialog.component';
import type { SurveyForm } from './survey-object';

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

const scan = (record: number, station: number, file: string, isDeleted = false): JobScan =>
  ({ record, station, kind: 'dome', file, id: `{${record}}`, points: 1000, spacing: { horizontal: 0.05, vertical: 0.05 }, ppm: 0, isDeleted, photographs: [] }) as JobScan;
const station = (record: number): StationPlace =>
  ({ record, name: `S${record}`, kind: 'nail', place: { x: 150000, y: 170000, z: 20 }, state: 'confirmed', isDoubtful: false, miss: null, instrumentHeight: 1.5, refraction: 0.13, ppm: 0, onlyScans: false, bearingBack: null, aim: null, turn: 0 }) as StationPlace;

/** The window of "New project from a survey…" (docs/mercator_field_data_PRD.md §5, docs/mercator_field_scans_PRD.md D28, D40), over stubbed services. Made-up names. */
describe('NewSurveyProjectDialogComponent', () => {
  let fixture: ComponentFixture<NewSurveyProjectDialogComponent>;
  let makeOfSurvey: ReturnType<typeof vi.fn<(project: NewSurveyProject) => Promise<SurveyProjectMade>>>;
  let addSurveyCloud: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;
  let closed: number;

  // The modal renders at the end of the body.
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-new-survey-project-${mark}]`);
  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const form = (): SurveyForm => (fixture.componentInstance as unknown as { context: SurveyForm }).context;
  const made = (more: Partial<SurveyProjectMade> = {}): SurveyProjectMade => ({ id: 'projects/p', key: 'p', notes: [], survey: null, source: 'c'.repeat(32), drawing: 'k1', ...more });
  let upload: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    // jsdom has neither of them.
    HTMLDialogElement.prototype.showModal ??= vi.fn();
    HTMLDialogElement.prototype.close ??= vi.fn();
    makeOfSurvey = vi.fn(async () => made());
    addSurveyCloud = vi.fn(async () => []);
    upload = vi.fn(async () => undefined);
    navigate = vi.fn(async () => true);
    closed = 0;
    TestBed.configureTestingModule({
      providers: [
        { provide: NewProjectService, useValue: { makeOfSurvey, addSurveyCloud } },
        { provide: DrawingFilesService, useValue: { list: async () => ({ files: [], storageBytes: 0, maxStorageBytes: 1 }), upload } },
        { provide: Router, useValue: { navigate } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParams: { lang: 'nl', page: '2' } } } },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => (key === 'app.projectNewFailed' ? 'failed: {0}' : key === 'app.projectNewSurveyCloudFailed' ? 'no cloud: {0}' : key), texts: () => undefined } },
      ],
    });
    TestBed.overrideComponent(NewSurveyProjectDialogComponent, { remove: { imports: [SparkClientObjectFormComponent] }, add: { imports: [FormStub] } });
    fixture = TestBed.createComponent(NewSurveyProjectDialogComponent);
    fixture.componentInstance.closed.subscribe(() => closed++);
    await settle();
  });

  it('makes the project of the survey and its code files, and opens it in the same language', async () => {
    const office = new File(['x'], 'Office.fxl');
    expect(await form().make({ name: 'Street 1', survey: local('Street 1.job'), codeFiles: [office], files: [] })).toBe(true);
    const [{ name, survey, codeFiles }] = makeOfSurvey.mock.calls[0];
    expect([name, survey.name, codeFiles]).toEqual(['Street 1', 'Street 1.job', [office]]);
    expect(addSurveyCloud).not.toHaveBeenCalled();
    expect(closed).toBe(1);
    expect(navigate).toHaveBeenCalledWith(['/projects', 'projects/p'], { queryParams: { lang: 'nl' } });
  });

  it('shows what there is to know of the survey before it opens the project', async () => {
    makeOfSurvey.mockResolvedValue(made({ notes: ['3 points', '1 open'] }));
    await form().make({ name: 'Street 1', survey: local('Street 1.job'), codeFiles: [], files: [] });
    await settle();
    expect([...find('notes')!.querySelectorAll('p')].map((note) => note.textContent)).toEqual(['3 points', '1 open']);
    expect(navigate).not.toHaveBeenCalled();
    find('go')!.click();
    await settle();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("makes the cloud of the job's scans in the project, each with its station and in its drawing's system, and names those it left out", async () => {
    // Points where Lambert 2008 is used: the drawing is in it, and so is the cloud (D22).
    // A's photograph colours it (D31).
    const colored = { ...scan(10, 1, 'SdeDatabase.rwi/A.rwcx'), photographs: [{ record: 1, file: 'PHOTO.jpg' }] } as unknown as JobScan;
    const scans = [colored, scan(11, 1, 'SdeDatabase.rwi/B.rwcx', true), scan(12, 2, 'SdeDatabase.rwi/C.rwcx'), scan(13, 1, 'SdeDatabase.rwi/D.rwcx')];
    const survey = { scans, stationPlaces: [station(1)], points: [{ line: 1, number: 'S1', x: 650000, y: 670000, z: 20 }], projection: {} };
    makeOfSurvey.mockResolvedValue(made({ survey: survey as unknown as JobPoints }));
    const files = ['p/street.job', 'p/street Files/SdeDatabase.rwi/A.rwcx', 'p/street Files/SdeDatabase.rwi/B.rwcx', 'p/street Files/photo.jpg'].map(local);
    await form().make({ name: 'Street', survey: files[0], codeFiles: [], files });
    const [[project, cloud]] = addSurveyCloud.mock.calls;
    expect([project, cloud.name, cloud.crs, cloud.scans.map(({ file, station: from }: { file: File; station: { instrumentHeight: number } }) => [file, from.instrumentHeight])]).toEqual(['p', 'Street', 'EPSG:3812', [[files[1].file, 1.5]]]);
    expect(cloud.scans.map(({ photographs = [] }: { photographs?: readonly { photograph: { file: string }; file: File }[] }) => photographs.map(({ photograph, file }) => [photograph.file, file]))).toEqual([
      [['PHOTO.jpg', files[3].file]],
    ]);
    // The drawing's corrections of the job move the scans (field scans PRD D34): the cloud knows the job by the source the drawing's points name (D42).
    expect(cloud.source).toBe('c'.repeat(32));
    await settle();
    // Deleted on the controller, a station without a place, a file that wasn't given.
    expect([...find('notes')!.querySelectorAll('p')].map((note) => note.textContent)).toEqual(['app.scansDeleted', 'app.scansNowhere', 'app.scansMissing']);
  });

  it('keeps every photograph of the job’s folder with its drawing, under the job’s source (field notes PRD D50)', async () => {
    const files = ['p/street.job', 'p/street Files/IMG_0001.jpg', 'p/street Files/SdeDatabase.rwi/A/photo.JPG', 'p/street Files/notes.txt', 'p/other Files/IMG_0002.jpg'].map(local);
    expect(await form().make({ name: 'Street', survey: files[0], codeFiles: [], files })).toBe(true);
    expect(upload.mock.calls.map(([key, file, name, options]) => [key, file, name, options])).toEqual([
      ['k1', files[1].file, 'IMG_0001.jpg', { source: 'c'.repeat(32) }],
      ['k1', files[2].file, 'photo.JPG', { source: 'c'.repeat(32) }],
    ]);
    // All went well: the project opens.
    expect(navigate).toHaveBeenCalled();
  });

  it('keeps the project when its cloud fails, and says so', async () => {
    const survey = { scans: [scan(10, 1, 'SdeDatabase.rwi/A.rwcx')], stationPlaces: [station(1)], points: [{ line: 1, number: 'S1', x: 1000, y: 5000, z: 20 }], projection: null };
    makeOfSurvey.mockResolvedValue(made({ survey: survey as unknown as JobPoints }));
    addSurveyCloud.mockRejectedValue(new Error('The storage is full.'));
    const files = ['p/street.job', 'p/street Files/SdeDatabase.rwi/A.rwcx'].map(local);
    expect(await form().make({ name: 'Street', survey: files[0], codeFiles: [], files })).toBe(true);
    // Coordinates of its own: its drawing keeps them in Lambert 72, and so does the cloud, so that the two stand together.
    expect(addSurveyCloud.mock.calls[0][1].crs).toBe('EPSG:31370');
    await settle();
    expect([...find('notes')!.querySelectorAll('p')].map((note) => note.textContent)).toEqual(['no cloud: The storage is full.']);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says why it failed, and stays', async () => {
    makeOfSurvey.mockRejectedValue(new Error('No points.'));
    expect(await form().make({ name: 'Street 1', survey: local('Street 1.job'), codeFiles: [], files: [] })).toBe(false);
    await settle();
    expect(find('failed')!.textContent).toBe('failed: No points.');
    expect(closed).toBe(0);
  });
});
