import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { BlockRecord, blockModelSpaceName, CadDictionary, CadDocument, isSurveyPoint, Layer, LwPolyline, readCadFile, surveyPointOf, writeDxf } from '@mintplayer/mercator-cad';
import { addStyleItems, type StyleItemSeed } from '@mintplayer/mercator-snap';
import type { CodeLibrary } from '../codes/code-rows';
import type { SparkProgress } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingFilesService } from '../viewer/files/drawing-files.service';
import { DrawingImportService } from './drawing-import.service';
import { drawingNameOf, DrawingUploadService, freeName, type LibraryGroup, type UploadOptions } from './drawing-upload.service';
import { codeLibrary } from '../viewer/points/survey-codes.testing';
import { SURVEY_DRAWER, type SurveyDrawer } from './survey-drawer';
import { drawSurvey, type SurveyDrawingRequest } from './survey-drawing';
import { emptyJob, jobXml, totalStationJob, withCodeFile } from '../viewer/points/survey-file.testing';
import { newDrawingBytes } from '../repo-files-test-kit';

/** What the new-drawing template has that a style drawing needs: the tables, layer 0 and the model space. */
function emptyDocument(): CadDocument {
  const document = new CadDocument();
  document.header.handleSeed = 0x1000;
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  document.rootDictionary = Object.assign(new CadDictionary(), { handle: 0x50 });
  document.layers.add(Object.assign(new Layer('0'), { handle: 0x10 }));
  document.blockRecords.add(Object.assign(new BlockRecord(blockModelSpaceName), { handle: 0x11 }));
  return document;
}

/** Upload on My drawings (docs/mercator_drawing_folders_PRD.md D16, D7), over a stubbed API and import. */
describe('DrawingUploadService', () => {
  let http: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; patch: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  let imports: { import: ReturnType<typeof vi.fn> };
  let service: DrawingUploadService;
  let made: number;
  /** How a survey is drawn: here on the spot. */
  let drawer: SurveyDrawer;
  /** The code libraries the server lists. */
  let codes: CodeLibrary[];
  /** A drawing's files: a job is kept with its drawing (docs/mercator_field_scans_PRD.md D32). */
  let files: { list: ReturnType<typeof vi.fn>; upload: ReturnType<typeof vi.fn> };

  const options = (overrides: Partial<UploadOptions> = {}): UploadOptions => ({
    signal: new AbortController().signal,
    progress: vi.fn(),
    makeFolder: vi.fn(async () => 'folders/new'),
    ...overrides,
  });
  const group = (name: string): LibraryGroup => ({ name, seeds: [], build: () => ({ blob: new Blob([name]), added: 1, unnamed: [] }) });
  /** The bodies of the drawings made: the lease and snapshot calls of a replacement are not among them. */
  const bodies = (): unknown[] => http.post.mock.calls.filter((call) => call[0] === '/api/mercator/drawings').map((call) => call[1]);
  /** The server's answer to a lease call: the drawing is this upload's, or another tab's. */
  const lease = (held = true) => of({ held: held ? [''] : [], elsewhere: held ? [] : [{ part: '', expires: '' }] });
  const posted = (part: string): unknown[][] => http.post.mock.calls.filter((call) => String(call[0]).endsWith(part));

  beforeEach(() => {
    TestBed.resetTestingModule();
    made = 0;
    drawer = drawSurvey;
    codes = [];
    http = {
      get: vi.fn((url: string) => of(url === '/api/mercator/code-libraries' ? { libraries: codes } : { drawings: [{ name: 'office' }], starter: { name: 'Mercator' } })),
      post: vi.fn((url: string) => (url === '/api/mercator/drawings' ? of({ key: `k${++made}`, version: 1 }) : lease())),
      patch: vi.fn(() => of({ version: 2 })),
      delete: vi.fn(() => of(null)),
    };
    imports = { import: vi.fn(async () => ({})) };
    files = { list: vi.fn(async () => ({ files: [], storageBytes: 0, maxStorageBytes: 1 })), upload: vi.fn(async () => ({})) };
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: DrawingImportService, useValue: imports },
        { provide: DrawingFilesService, useValue: files },
        { provide: SparkLanguageService, useValue: { t: (key: string) => key } },
        // jsdom has no worker: the survey is drawn on the spot.
        { provide: SURVEY_DRAWER, useValue: (request: SurveyDrawingRequest, signal?: AbortSignal) => drawer(request, signal) },
      ],
    });
    service = TestBed.inject(DrawingUploadService);
  });

  it('makes a drawing named after the file in the folder, and imports the file into it', async () => {
    const file = new File(['0'], 'Gent 1.dwg');
    const progress = vi.fn();

    const outcome = await service.upload(file, 'folders/f1', options({ progress }));

    expect(bodies()).toEqual([{ name: 'Gent 1', folderId: 'folders/f1' }]);
    expect(imports.import).toHaveBeenCalledWith('k1', 1, file, expect.objectContaining({ progress }));
    expect(outcome).toEqual({ keys: ['k1'], folderId: null });
  });

  it('files every group of a library into a new folder named after the file, made in the target', async () => {
    vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [group('Bomen'), group('Putten'), group('Palen')], refused: [] });
    const makeFolder = vi.fn(async () => 'folders/new');

    const outcome = await service.upload(new File(['0'], 'PYTHAGOR.LIB'), 'folders/f1', options({ makeFolder }));

    expect(makeFolder).toHaveBeenCalledWith('PYTHAGOR', 'folders/f1');
    expect(bodies()).toEqual(['Bomen', 'Putten', 'Palen'].map((name) => ({ name, kind: 'StyleDrawing', folderId: 'folders/new' })));
    expect(outcome).toMatchObject({ keys: ['k1', 'k2', 'k3'], folderId: 'folders/new', library: { added: 3 } });
  });

  it('files a library of one group into the target itself', async () => {
    vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [group('Bomen')], refused: [] });
    const makeFolder = vi.fn(async () => 'folders/new');

    const outcome = await service.upload(new File(['0'], 'BOMEN.LIB'), 'folders/f1', options({ makeFolder }));

    expect(makeFolder).not.toHaveBeenCalled();
    expect(bodies()).toEqual([{ name: 'Bomen', kind: 'StyleDrawing', folderId: 'folders/f1' }]);
    expect(outcome).toMatchObject({ keys: ['k1'], folderId: null });
  });

  it('deletes the drawing whose import failed, keeps the ones made before it, and fails with the reason', async () => {
    vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [group('Bomen'), group('Putten'), group('Palen')], refused: [] });
    imports.import.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('The worker stopped.'));
    (TestBed.inject(SparkLanguageService) as unknown as { t: (key: string) => string }).t = (key) => (key === 'app.uploadLibraryPartial' ? '{0} Done: {1}.' : key);

    await expect(service.upload(new File(['0'], 'PYTHAGOR.LIB'), null, options())).rejects.toThrow('The worker stopped. Done: Bomen.');

    expect(http.delete.mock.calls.map((call) => call[0])).toEqual(['/api/mercator/drawings/k2']);
    expect(bodies()).toHaveLength(2);
  });

  it("fails with the server's reason when the create is refused", async () => {
    const refusal = new HttpErrorResponse({ status: 404, error: { code: 'folder.missing', message: 'That folder does not exist.' } });
    http.post.mockReturnValue(throwError(() => refusal));

    await expect(service.upload(new File(['0'], 'Gent 1.dxf'), 'folders/gone', options())).rejects.toThrow('That folder does not exist.');
    expect(imports.import).not.toHaveBeenCalled();
  });

  // docs/mercator_survey_upload_PRD.md: a file is told by its content, and a survey becomes a drawing with its points.
  describe('a survey', () => {
    const texts: Record<string, string> = {
      'app.uploadSurveyAdded': '{0}: {1} points',
      'app.surveyStations_near': 'near {0}: {1}',
      'app.surveyStations_far': 'far {0}: {1}',
      'app.surveyDoubts_station': 'check {0}: {1}',
      'app.importPointsWithout': 'without {0}: {1}',
      'app.importPointsJobRefused_version': 'version {0}',
      'app.uploadSurveyWithout': 'no position {0}: {1}',
      'app.uploadSurveyLines': '{1} lines of {0}',
      'app.uploadSurveyLinesOne': '1 line of {0}',
      'app.uploadSurveyProblems': '{0} open',
      'app.uploadSurveyProblemsOne': '1 open',
      'app.uploadSurveyNoCodesNamed': 'needs {0}',
      'app.uploadSurveyOtherCodes': 'nothing of {0}',
      'app.uploadListBadOne': 'line {1}',
      'app.uploadListZero': 'zero {0}: {1}',
      'app.uploadListLong': 'over {0}',
      'app.uploadSurveyJobNotKept': 'not kept: {0}',
    };
    const survey = (content: Uint8Array | string, name: string): File => new File([content as BlobPart], name);
    /** The points of the drawing that was imported: number, east, north, height. */
    const imported = async () => {
      const { document } = readCadFile(new Uint8Array(await (imports.import.mock.calls[0][2] as Blob).arrayBuffer()));
      return document
        .modelSpace()!
        .entities.filter(isSurveyPoint)
        .map((insert) => [surveyPointOf(insert)?.number, Math.round(insert.insertPoint.x * 1000) / 1000, Math.round(insert.insertPoint.y * 1000) / 1000]);
    };

    beforeEach(() => {
      const template = newDrawingBytes();
      vi.stubGlobal('fetch', vi.fn(async () => new Response(template as BodyInit)));
      (TestBed.inject(SparkLanguageService) as unknown as { t: (key: string) => string }).t = (key) => texts[key] ?? key;
    });
    afterEach(() => vi.unstubAllGlobals());

    it('becomes a drawing of its points in the system they are in, with nothing to tell when all is well', async () => {
      codes = [codeLibrary('Office', '.cp .tp')];
      const progress = vi.fn();
      const outcome = await service.upload(survey(totalStationJob(), 'Street 1.job'), 'folders/f1', options({ progress }));

      expect(bodies()).toEqual([{ name: 'Street 1', crs: 'EPSG:31370', folderId: 'folders/f1' }]);
      expect(outcome).toEqual({ keys: ['k1'], folderId: null, notes: [], codes: codes[0], survey: expect.objectContaining({ scans: [] }) });
      // The row says what takes the time before the upload: the drawing is made first.
      expect((progress.mock.calls[0][0] as SparkProgress).phases()).toMatchObject([{ key: 'drawing', label: 'app.uploadSurveyDrawing', state: 'done' }]);
      expect(await imported()).toEqual([
        ['S1', 150000, 170000],
        ['B1', 150100, 170100],
        ['P1', 150050, 170000],
      ]);
    });

    it("says that a job's scans go into a project, unless they go with it into one (docs/mercator_field_scans_PRD.md D28)", async () => {
      codes = [codeLibrary('Office', '.cp .tp')];
      const job = (): File => survey(totalStationJob(0, undefined, ['SdeDatabase.rwi/A.rwcx', 'SdeDatabase.rwi/B.rwcx']), 'a.job');
      const uploaded = await service.upload(job(), null, options());
      expect([uploaded.notes?.[0], uploaded.notes?.at(-1)]).toEqual(['a.job: 3 points', 'app.uploadSurveyScansElsewhere']);
      const taken = await service.upload(job(), null, options({ withScans: true }));
      expect([taken.notes, taken.survey?.scans.map(({ file }) => file)]).toEqual([[], ['SdeDatabase.rwi/A.rwcx', 'SdeDatabase.rwi/B.rwcx']]);
    });

    it('keeps a job with its drawing, once the drawing stands, and says so only when that fails (docs/mercator_field_scans_PRD.md D32)', async () => {
      codes = [codeLibrary('Office', '.cp .tp')];
      const job = survey(totalStationJob(), 'Street 1.job');
      const outcome = await service.upload(job, null, options());
      expect(files.upload).toHaveBeenCalledWith('k1', job, 'Street 1.job');
      expect(outcome.notes).toEqual([]);

      // The drawing has that job already: it is not sent again.
      files.list.mockResolvedValueOnce({ files: [{ kind: 'job', name: 'Street 1.job', bytes: job.size }], storageBytes: 0, maxStorageBytes: 1 });
      await service.upload(job, null, options());
      expect(files.upload).toHaveBeenCalledTimes(1);

      files.upload.mockRejectedValueOnce(new Error('full'));
      const refused = await service.upload(job, null, options());
      expect([refused.keys, refused.notes]).toEqual([['k3'], ['not kept: full']]);
      expect(http.delete).not.toHaveBeenCalled();

      // A JobXML is what Trimble Business Center made of a job, not the job: nothing is kept.
      files.upload.mockClear();
      await service.upload(survey(jobXml(['1', 650000, 670000], ['2', 650010, 670000]), 'survey'), null, options());
      expect(files.upload).not.toHaveBeenCalled();
    });

    it('says what the surveyor has to check, with the number of points first', async () => {
      const outcome = await service.upload(survey(totalStationJob(0.0001), 'a.job'), null, options());
      expect(outcome.notes).toEqual(['a.job: 3 points', 'near 1: S1 → B1 (14 mm)', 'app.uploadSurveyNoCodes']);
    });

    it('reads a JobXML without an extension, as Trimble Business Center keeps it', async () => {
      const outcome = await service.upload(survey(jobXml(['1', 650000, 670000], ['2', 650010, 670000]), 'survey'), null, options());
      expect(bodies()).toEqual([{ name: 'survey', crs: 'EPSG:3812', folderId: null }]);
      expect(outcome.notes).toEqual([]);
      expect(await imported()).toEqual([
        ['1', 650000, 670000],
        ['2', 650010, 670000],
      ]);
    });

    it("keeps a survey's own coordinates, and says that they are in no Belgian system (Q2)", async () => {
      const outcome = await service.upload(survey(totalStationJob(0, [1000, 5000]), 'a.job'), null, options());
      expect(bodies()).toEqual([{ name: 'a', crs: 'EPSG:31370', folderId: null }]);
      expect(outcome.notes).toEqual(['a.job: 3 points', 'app.uploadSurveyOwnSystem', 'app.uploadSurveyNoCodes']);
      expect((await imported())[0]).toEqual(['S1', 1000, 5000]);
    });

    it.each([
      ['a version nobody checked', () => { const job = totalStationJob(); job.set([4, 0, 21, 0, 7], 43); return survey(job, 'a.job'); }, 'version 4.21.7'],
      ['a job without points', () => survey(emptyJob(), 'a.job'), 'app.uploadSurveyEmpty'],
      ['a text that is no list', () => survey('Dear all,\nthe survey is on Monday.\nSee you there!', 'a.txt'), 'app.uploadIsList'],
      ['a list with more points than a survey has', () => survey(Array.from({ length: 50_001 }, (_, i) => `${i},150000,170000`).join('\n'), 'a.csv'), 'over 50000'],
      ['a photo', () => survey(new Uint8Array([0xff, 0xd8, 0, 0, 0, 0x10, 0, 0]), 'a.jpg'), 'app.uploadUnknown'],
      ['a .job that is something else', () => survey(new Uint8Array([1, 2, 0, 0, 0, 0x10, 0, 0]), 'a.job'), 'app.importPointsJobOther'],
      ['a .job of Trimble Survey Controller', () => survey(Uint8Array.from([...[...'Trimble Survey Controller Journal'].map((c) => c.charCodeAt(0)), 0, 1, 2]), 'a.job'), 'app.importPointsJobController'],
      ['an empty file', () => survey('', 'a.job'), 'app.importPointsNothing'],
    ])('refuses %s before it makes a drawing', async (_what, file, reason) => {
      await expect(service.upload(file(), null, options())).rejects.toThrow(reason);
      expect(bodies()).toEqual([]);
      expect(imports.import).not.toHaveBeenCalled();
    });

    // docs/mercator_field_data_PRD.md D2 to D5: the lines of the codes come with the points.
    describe('with codes', () => {
      const WALL = jobXml(['1', 150000, 170000, 'gbs'], ['2', 150010, 170000, 'gb'], ['3', 150010, 170010, 'gbe']);
      const office = codeLibrary('Office', 'gb ml');
      /** The lines of the drawing that was imported, by their corners. */
      const lines = async (): Promise<number[][][]> => {
        const { document } = readCadFile(new Uint8Array(await (imports.import.mock.calls[0][2] as Blob).arrayBuffer()));
        return document.modelSpace()!.entities.filter((shape) => shape instanceof LwPolyline).map(({ vertices }) => vertices.map(({ location }) => [location.x, location.y]));
      };
      const CORNERS = [[150000, 170000], [150010, 170000], [150010, 170010]];

      it('draws the lines with the code file that came along, and has nothing to tell', async () => {
        const outcome = await service.upload(survey(WALL, 'Street 1.jxl'), null, options({ libraries: [office] }));
        expect(outcome).toMatchObject({ notes: [], codes: { name: 'Office' } });
        expect(await lines()).toEqual([CORNERS]);
        expect((await imported()).map(([number]) => number)).toEqual(['1', '2', '3']);
      });

      it('draws them with the library the job names without one, and else with the one that fits', async () => {
        codes = [codeLibrary('Other', 'gb ml hg'), codeLibrary('Ours', 'gb', { sourceName: 'Office.fxl' })];
        expect((await service.upload(survey(withCodeFile(WALL, 'Office.fxl'), 'a.jxl'), null, options())).codes?.name).toBe('Ours');
        expect((await service.upload(survey(WALL, 'b.jxl'), null, options())).codes?.name).toBe('Other');
      });

      it('says how many questions the codes leave open, and with which library the rest was drawn', async () => {
        const open = jobXml(['1', 150000, 170000, 'gbs'], ['2', 150010, 170000, 'gbe'], ['3', 150020, 170000, 'xx']);
        const { notes } = await service.upload(survey(open, 'a.jxl'), null, options({ libraries: [office] }));
        expect(notes).toEqual(['a.jxl: 3 points', '1 line of Office', '1 open']);
      });

      it('names the code file that is missing, and one that was given in vain', async () => {
        expect((await service.upload(survey(withCodeFile(WALL, 'Office.fxl'), 'a.jxl'), null, options())).notes).toEqual(['a.jxl: 3 points', 'needs Office.fxl']);
        const strange = codeLibrary('Strange', 'zz');
        expect((await service.upload(survey(WALL, 'a.jxl'), null, options({ libraries: [strange] }))).notes).toEqual(['a.jxl: 3 points', 'nothing of Strange', 'app.uploadSurveyNoCodes']);
      });
    });

    // docs/mercator_field_data_PRD.md D2: a list that says itself what its columns are needs no window.
    describe('that is a list of points', () => {
      it('becomes a drawing as well, with the lines of its codes', async () => {
        const outcome = await service.upload(survey('Nr;X;Y;Z;Code\n1;150000,5;170000;12,5;gbs\n2;150010,5;170000;12,5;gbe\n', 'a.csv'), null, options({ libraries: [codeLibrary('Office', 'gb')] }));
        expect(outcome).toMatchObject({ notes: [], codes: { name: 'Office' } });
        expect(await imported()).toEqual([['1', 150000.5, 170000], ['2', 150010.5, 170000]]);
      });

      it('says what it left out, that a height of 0 is none, and that X and Y stood the other way round', async () => {
        // Only one of the two ways lies in Belgium.
        const rows = ['1 150000.1 260000.2 0', '2 15000O.1 260001.2 5', '3 150002.1 260002.2 5', '4 150003.1 260003.2 5'];
        const { notes } = await service.upload(survey(rows.join('\n'), 'a.txt'), null, options());
        expect(notes).toEqual(['a.txt: 3 points', 'line 2', 'zero 1: 1', 'app.uploadListExchanged']);
        expect((await imported())[1]).toEqual(['3', 260002.2, 150002.1]);
      });
    });

    it('fails with its own words when the drawing fails, and makes no drawing', async () => {
      drawer = async () => Promise.reject(new Error('Out of memory.'));
      await expect(service.upload(survey(totalStationJob(), 'a.job'), null, options())).rejects.toThrow('app.uploadSurveyFailed');
      expect(bodies()).toEqual([]);
    });

    it('ends the drawing when the upload is cancelled, and makes no drawing', async () => {
      const controller = new AbortController();
      let given: AbortSignal | undefined;
      drawer = (_, signal) => {
        given = signal;
        return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)));
      };
      const uploading = service.upload(survey(totalStationJob(), 'a.job'), null, options({ signal: controller.signal }));
      await vi.waitFor(() => expect(given).toBe(controller.signal));
      controller.abort(new Error('Cancelled.'));
      await expect(uploading).rejects.toThrow('Cancelled.');
      expect(bodies()).toEqual([]);
    });

    it('makes no drawing of a survey that was cancelled while it was read', async () => {
      const controller = new AbortController();
      const uploading = service.upload(survey(totalStationJob(), 'a.job'), null, options({ signal: controller.signal }));
      controller.abort();
      await expect(uploading).rejects.toThrow();
      expect(bodies()).toEqual([]);
    });

    it('is a drawing when its first bytes say so, whatever its name', async () => {
      const file = survey('  0\r\nSECTION\r\n  2\r\nHEADER', 'plan.txt');
      await service.upload(file, null, options());
      expect(bodies()).toEqual([{ name: 'plan', folderId: null }]);
      expect(imports.import.mock.calls[0][2]).toBe(file);
    });
  });

  describe('a style drawing of items', () => {
    const seed = (name: string): StyleItemSeed => ({
      name,
      kind: 'symbol',
      size: 'world',
      display: 'printed',
      rotatable: true,
      north: false,
      shapes: [
        { draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' },
        { draft: { kind: 'circle', center: [0, 0], radius: 0.5 }, role: null, color: 0xff0000 },
      ],
    });

    beforeEach(() => {
      const template = writeDxf(emptyDocument()).data;
      vi.stubGlobal('fetch', vi.fn(async () => new Response(template as BodyInit)));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('gets a name none of the others has, at the top level, and answers the name of each item', async () => {
      const made = await service.makeStyleDrawing('Office', [seed('Well'), seed('Tree/big'), seed('Well')], {});

      expect(bodies()).toEqual([{ name: 'Office (2)', kind: 'StyleDrawing', folderId: null }]);
      expect(made).toEqual({ key: 'k1', name: 'Office (2)', itemNames: ['Well', 'Tree_big', 'Well_2'] });
      const { document } = readCadFile(new Uint8Array(await (imports.import.mock.calls[0][2] as Blob).arrayBuffer()));
      expect(document.layers.entries().map((layer) => layer.name)).toEqual(expect.arrayContaining(['Well', 'Tree_big', 'Well_2']));
    });

    it('is deleted again when its import fails', async () => {
      imports.import.mockRejectedValueOnce(new Error('The worker stopped.'));

      await expect(service.makeStyleDrawing('Yard', [seed('Well')], {})).rejects.toThrow('The worker stopped.');
      expect(http.delete.mock.calls.map((call) => call[0])).toEqual(['/api/mercator/drawings/k1']);
    });

    it('counts on from the names that are taken, whatever their case', () => {
      expect(freeName('Office', ['Yard'])).toBe('Office');
      expect(freeName('Office', ['OFFICE', 'Office (2)'])).toBe('Office (3)');
    });
  });

  // Library update PRD D8: a group named like a style drawing the user has asks once per file; Replace renews it in place.
  describe('a library whose name a style drawing has', () => {
    const seed = (name: string, radius = 1): StyleItemSeed => ({
      name,
      group: 'Bomen',
      kind: 'symbol',
      size: 'world',
      display: 'printed',
      rotatable: true,
      north: false,
      shapes: [
        { draft: { kind: 'point', at: [0, 0] }, role: 'hotspot' },
        { draft: { kind: 'circle', center: [0, 0], radius }, role: null },
      ],
    });
    const named = (name: string, seeds: StyleItemSeed[]): LibraryGroup => ({ name, seeds, build: () => ({ blob: new Blob([name]), added: seeds.length, unnamed: [] }) });
    const file = (): File => new File(['0'], 'trees.lib');
    const texts = (map: Record<string, string>): void => {
      (TestBed.inject(SparkLanguageService) as unknown as { t: (key: string) => string }).t = (key) => map[key] ?? key;
    };
    /** The items the import was given, read back from the DXF it was handed. */
    const imported = async (call: number): Promise<string[]> => {
      const { document } = readCadFile(new Uint8Array(await (imports.import.mock.calls[call][2] as Blob).arrayBuffer()));
      return document.layers.entries().map((layer: Layer) => layer.name);
    };
    const refusal = (code: string) => throwError(() => new HttpErrorResponse({ status: 409, error: { code } }));
    let base: CadDocument;

    beforeEach(() => {
      base = emptyDocument();
      addStyleItems(base, [seed('Oak'), seed('Elm')]);
      // The drawing as the server holds it now: read again at each call, as a fetch is.
      vi.spyOn(service as unknown as { stored(): Promise<unknown> }, 'stored').mockImplementation(async () => ({
        document: readCadFile(writeDxf(base).data).document,
        version: 7,
      }));
      http.get.mockReturnValue(
        of({
          drawings: [
            { key: 'kold', name: 'Bomen', modifiedAt: '2026-01-01' },
            { key: 'knew', name: 'bomen', modifiedAt: '2026-02-01' },
            { key: 'kputten', name: 'Putten', modifiedAt: '2026-01-01' },
          ],
          starter: { name: 'Mercator' },
        }),
      );
    });

    it('asks once for the whole file, naming the newest library of that name and the items the file lacks', async () => {
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak', 2)]), named('Putten', [seed('Oak')]), named('Palen', [seed('Pole')])], refused: [] });
      const ask = vi.fn(async () => ({ action: 'cancel' as const }));

      await expect(service.upload(file(), null, options({ ask }))).rejects.toMatchObject({ name: 'AbortError' });

      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask).toHaveBeenCalledWith({
        file: 'trees.lib',
        libraries: [
          { key: 'knew', name: 'bomen', absent: ['Elm'], duplicates: true },
          { key: 'kputten', name: 'Putten', absent: ['Elm'], duplicates: false },
        ],
      });
      // Cancel: nothing happens.
      expect(http.post).not.toHaveBeenCalled();
      expect(imports.import).not.toHaveBeenCalled();
    });

    it('replaces the library in place at its current version, after a snapshot, and says what it did', async () => {
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak', 2), seed('Pine')]), named('Palen', [seed('Pole')])], refused: ['Bomen/Bad'] });
      const makeFolder = vi.fn(async () => 'folders/new');

      const outcome = await service.upload(file(), 'folders/f1', options({ ask: async () => ({ action: 'replace', remove: false }), makeFolder }));

      expect(posted('/snapshots')).toEqual([['/api/mercator/drawings/knew/snapshots', { name: 'app.uploadLibrarySnapshot', origin: expect.stringMatching(/^upload-/) }]]);
      // The replacement, then the import of the new group.
      expect(imports.import).toHaveBeenCalledTimes(2);
      expect(imports.import).toHaveBeenNthCalledWith(1, 'knew', 7, expect.any(Blob), expect.anything());
      expect(await imported(0)).toEqual(['0', 'Oak', 'Elm', 'Pine']);
      // The group without a match is made, as today, in the open folder; the old drawing is not deleted.
      expect(bodies()).toEqual([{ name: 'Palen', kind: 'StyleDrawing', folderId: 'folders/f1' }]);
      expect(makeFolder).not.toHaveBeenCalled();
      expect(http.delete).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ keys: ['knew', 'k1'], library: { renewed: 1, added: 2, kept: 1, removed: 0, refused: ['Bomen/Bad'] } });
      // The lease that kept other tabs out is let go again.
      expect(posted('/lease').map((call) => call[0])).toEqual(['/api/mercator/drawings/knew/lease']);
      expect(posted('/lease/release').map((call) => call[0])).toEqual(['/api/mercator/drawings/knew/lease/release']);
    });

    it('also removes the items the file lacks when the tick is on', async () => {
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak')])], refused: [] });

      const outcome = await service.upload(file(), null, options({ ask: async () => ({ action: 'replace', remove: true }) }));

      expect(await imported(0)).toEqual(['0', 'Oak']);
      expect(outcome.library).toMatchObject({ renewed: 1, added: 0, kept: 0, removed: 1 });
    });

    it('keeps both: every clashing group gets the first free name, the others keep theirs', async () => {
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak')]), named('Putten', [seed('Oak')]), named('Palen', [seed('Pole')])], refused: [] });

      await service.upload(file(), null, options({ ask: async () => ({ action: 'both' }) }));

      expect(bodies()).toEqual([
        { name: 'Bomen (2)', kind: 'StyleDrawing', folderId: 'folders/new' },
        { name: 'Putten (2)', kind: 'StyleDrawing', folderId: 'folders/new' },
        { name: 'Palen', kind: 'StyleDrawing', folderId: 'folders/new' },
      ]);
      expect(posted('/snapshots')).toEqual([]);
    });

    it('stops before anything of a drawing changes when no snapshot can be made', async () => {
      texts({ 'app.uploadLibraryNoSnapshot': 'No snapshot of {0}: {1}', 'app.snapshotsErrorStorage': 'No room.' });
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak')])], refused: [] });
      http.post.mockImplementation((url: string) => (url.endsWith('/snapshots') ? refusal('quota.storage') : lease()));

      await expect(service.upload(file(), null, options({ ask: async () => ({ action: 'replace', remove: false }) }))).rejects.toThrow('No snapshot of bomen: No room.');

      expect(imports.import).not.toHaveBeenCalled();
      expect(posted('/lease/release')).toHaveLength(1);
    });

    it('refuses while the drawing is open for editing elsewhere, before a snapshot or anything else', async () => {
      texts({ 'app.uploadLibraryOpen': '{0} is open for editing.' });
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak')]), named('Putten', [seed('Oak')])], refused: [] });
      http.post.mockImplementation((url: string) => (url.endsWith('/drawings/kputten/lease') ? lease(false) : lease()));

      await expect(service.upload(file(), null, options({ ask: async () => ({ action: 'replace', remove: false }) }))).rejects.toThrow('Putten is open for editing.');

      expect(posted('/snapshots')).toEqual([]);
      expect(imports.import).not.toHaveBeenCalled();
      // The one it did take is let go again.
      expect(posted('/lease/release').map((call) => call[0])).toEqual(['/api/mercator/drawings/knew/lease/release']);
    });

    it('leaves the groups finished as they are and says which, when one fails half way', async () => {
      texts({ 'app.uploadLibraryPartial': '{0} Done: {1}.' });
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak')]), named('Putten', [seed('Oak')])], refused: [] });
      imports.import.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('The worker stopped.'));

      await expect(service.upload(file(), null, options({ ask: async () => ({ action: 'replace', remove: false }) }))).rejects.toThrow('The worker stopped. Done: bomen.');

      expect(imports.import).toHaveBeenCalledTimes(2);
      expect(http.delete).not.toHaveBeenCalled();
    });

    it('asks nothing of a caller that cannot ask, and keeps both', async () => {
      vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [named('Bomen', [seed('Oak')])], refused: [] });

      await service.upload(file(), 'folders/f1', options());

      expect(bodies()).toEqual([{ name: 'Bomen (2)', kind: 'StyleDrawing', folderId: 'folders/f1' }]);
    });
  });

  // docs/mercator_multi_board_PRD.md D29: what "New project with boards…" and a project's "New enclosure" make.
  describe('a design and its enclosure', () => {
    const made = async () => readCadFile(new Uint8Array(await (imports.import.mock.calls[0][2] as Blob).arrayBuffer())).document;

    beforeEach(() => {
      const template = writeDxf(emptyDocument()).data;
      vi.stubGlobal('fetch', vi.fn(async () => new Response(template as BodyInit)));
      imports.import.mockResolvedValue({ version: 2 });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('makes a design with as many boards as asked, each with a frame of its own', async () => {
      const answer = await service.makeNewDesign('office', 3);
      expect(bodies()).toEqual([{ name: 'office (2)', kind: 'PcbDesign', folderId: null }]);
      const { boards, implementations } = (await made()).header.pcb!;
      expect(boards.map(({ name }) => name)).toEqual(['', 'app.pcbBoardNumber', 'app.pcbBoardNumber']);
      expect(implementations.map((one) => one.boards)).toEqual([boards.map(({ id }) => id)]);
      expect(new Set(boards.map(({ layout }) => layout)).size).toBe(3);
      expect(answer).toEqual({ key: 'k1', name: 'office (2)', boards: boards.map(({ id }) => id) });
      // The project's page shows them before an editor opened the design.
      const nothing = { implementation: implementations[0].id, implementationName: '', width: 0, height: 0, parts: 0, unplaced: 0, frozen: false, waiting: 0 };
      expect(http.patch).toHaveBeenCalledExactlyOnceWith('/api/mercator/drawings/k1/content', {
        version: 2,
        design: { boards: boards.map(({ id, name }) => ({ id, name, ...nothing })), connections: [] },
      });
    });

    it('makes an enclosure that says at once which boards it is for, beside the design', async () => {
      expect(await service.makeEnclosure('Case', { id: 'drawings/amp', boards: [1, 8] })).toEqual({ key: 'k1' });
      expect(bodies()).toEqual([{ name: 'Case', folderId: null }]);
      expect((await made()).header.pcb).toBeNull();
      const link = { sourceId: 'drawings/amp', kind: 'reference', sourceModified: '1970-01-01T00:00:00.000Z', frozen: false, conflicts: 0 };
      expect(http.patch).toHaveBeenCalledExactlyOnceWith('/api/mercator/drawings/k1/content', { version: 2, links: [{ ...link, board: 1 }, { ...link, board: 8 }] });
      expect(posted('/projects/beside')).toEqual([['/api/mercator/projects/beside', { drawing: 'drawings/k1', beside: 'drawings/amp' }]]);

      // No boards are those of the first implementation: the link names the design alone.
      await service.makeEnclosure('Case', { id: 'drawings/amp', boards: [] });
      expect(http.patch).toHaveBeenLastCalledWith('/api/mercator/drawings/k2/content', { version: 2, links: [link] });
    });

    it('leaves no enclosure behind that does not know its boards', async () => {
      http.patch.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 400, error: { code: 'links.source', message: 'Not your drawing.' } })));
      await expect(service.makeEnclosure('Case', { id: 'drawings/amp', boards: [1] })).rejects.toThrow('Not your drawing.');
      expect(http.delete).toHaveBeenCalledExactlyOnceWith('/api/mercator/drawings/k1');
      expect(posted('/projects/beside')).toEqual([]);
    });
  });

  it("names a drawing after its file, without the extension, or the whole name when that leaves nothing", () => {
    expect(drawingNameOf('Gent 1.dwg')).toBe('Gent 1');
    expect(drawingNameOf('plan.v2.dxf')).toBe('plan.v2');
    expect(drawingNameOf('.dxf')).toBe('.dxf');
    expect(drawingNameOf('PYTHAGOR')).toBe('PYTHAGOR');
  });
});
