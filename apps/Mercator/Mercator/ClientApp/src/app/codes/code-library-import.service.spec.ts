import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { SparkFileTaskDialogService } from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingUploadService } from '../import/drawing-upload.service';
import { CodeLibrariesService } from './code-libraries.service';
import { CodeLibraryImportService, isCodeFile } from './code-library-import.service';
import { IMPORT_CODE_LIBRARY_METHOD, importCodeLibraryMethod } from './import-code-library';

/** Import on Code libraries (docs/mercator_surveying_PRD.md D14), over a stubbed API and style drawing. */
describe('CodeLibraryImportService', () => {
  const TRIMBLE = `<FeatureCodingDefinitions>
    <SymbolDefinitions><SymbolDefinition Name="Well: big"><Component><Line Color="Empty"><Location X="0" Y="0" /><Location X="1" Y="0" /></Line></Component></SymbolDefinition></SymbolDefinitions>
    <ControlCodeDefinitions><ControlCodeDefinition Type="Start" Code="s" /></ControlCodeDefinitions>
    <FeatureDefinitions><PointFeatureDefinition Code="we" Name="Well"><Symbols><Symbol><SymbolName>Well: big</SymbolName><DimensionOneValue><FixedValue>1</FixedValue></DimensionOneValue></Symbol></Symbols></PointFeatureDefinition></FeatureDefinitions>
  </FeatureCodingDefinitions>`;
  const PYTHAGORAS = 'A = CDF(LENGTE(2))\nHE = POLYLIJN(LAAG("Green") STIJL("Office", "Hedge/low"))\n';

  let http: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  /** The user's libraries, as the server lists them. */
  let held: { id: string; name?: string; starter: boolean; sourceFingerprint?: string | null }[];
  let uploads: { makeStyleDrawing: ReturnType<typeof vi.fn>; discard: ReturnType<typeof vi.fn>; supported: ReturnType<typeof vi.fn> };
  let service: CodeLibraryImportService;
  let open: ReturnType<typeof vi.fn>;
  const body = (): { name: string; features: { code: string; symbol: string | null; lineStyle: string | null }[]; notes: string | null } => http.post.mock.calls[0][1];

  beforeEach(() => {
    TestBed.resetTestingModule();
    held = [];
    http = { get: vi.fn(() => of({ libraries: held })), post: vi.fn((_url: string, body: object) => of({ id: 'CodeLibraries/1', starter: false, ...body })) };
    uploads = {
      makeStyleDrawing: vi.fn(async () => ({ key: 'k1', name: 'Office (2)', itemNames: ['Well_ big'] })),
      discard: vi.fn(async () => undefined),
      supported: vi.fn(() => true),
    };
    open = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: DrawingUploadService, useValue: uploads },
        { provide: SparkLanguageService, useValue: { t: (key: string) => key } },
        { provide: SparkFileTaskDialogService, useValue: { open } },
      ],
    });
    service = TestBed.inject(CodeLibraryImportService);
  });

  it("puts a Trimble file's symbols in a style drawing, and names them as that drawing did", async () => {
    const options = { signal: new AbortController().signal, progress: vi.fn() };
    expect(await service.import(new File([TRIMBLE], 'Office.fxl'), options)).toMatchObject({ id: 'CodeLibraries/1', isNew: true, library: { name: 'Office' } });

    const [name, seeds, given] = uploads.makeStyleDrawing.mock.calls[0];
    expect([name, seeds.length, given]).toEqual(['Office', 1, options]);
    expect(http.post.mock.calls[0][0]).toBe('/api/mercator/code-libraries');
    expect(body()).toMatchObject({ name: 'Office', writing: 'Spaced', words: [{ word: 's', action: 'Start' }] });
    expect(body().features[0]).toMatchObject({ code: 'we', symbol: 'Office (2)$Well_ big' });
    expect(uploads.discard).not.toHaveBeenCalled();
  });

  it('makes no drawing for a Pythagoras file, whose styles are in a library of their own', async () => {
    await service.import(new File([PYTHAGORAS], 'Codes.CDF'), {});

    expect(uploads.makeStyleDrawing).not.toHaveBeenCalled();
    // Named as the import of that library names its items: a layer name holds no slash.
    expect(body().features[0]).toMatchObject({ code: 'HE', lineStyle: 'Office$Hedge_low' });
    expect(body().notes).toBe('app.codesNoteGroups Office');
  });

  it('finds the library a file became before, whatever it is called now, and makes nothing (field data PRD D3)', async () => {
    const { library } = await service.import(new File([TRIMBLE], 'Office.fxl'), {});
    expect(library).toMatchObject({ sourceName: 'Office.fxl', sourceFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/u) });
    // It is there without a new list, for whoever reads a survey next.
    expect(TestBed.inject(CodeLibrariesService).libraries()).toEqual([library]);

    // A system library can't be the user's own.
    held = [{ id: 'starter', starter: true, sourceFingerprint: library.sourceFingerprint! }, { ...library, id: 'CodeLibraries/7', name: 'Ours' }];
    const again = await service.import(new File([TRIMBLE.replaceAll('><', '>\n  <')], 'Copy of Office.fxl'), {});
    expect(again).toMatchObject({ id: 'CodeLibraries/7', isNew: false, library: { name: 'Ours' } });
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(uploads.makeStyleDrawing).toHaveBeenCalledTimes(1);

    expect((await service.import(new File([TRIMBLE.replace('Code="we"', 'Code="wx"')], 'Office.fxl'), {})).isNew).toBe(true);
  });

  it('asks a visitor to sign in', async () => {
    uploads.makeStyleDrawing.mockRejectedValue(new HttpErrorResponse({ status: 401 }));
    await expect(service.import(new File([TRIMBLE], 'Office.fxl'), {})).rejects.toThrow('app.codesSignIn');
  });

  it('knows a code file by its name', () => {
    expect(['a.fxl', 'B.CDF', 'a.job', 'fxl', 'a.fxl.txt'].map(isCodeFile)).toEqual([true, true, false, false, false]);
  });

  it('refuses another file, and one without codes', async () => {
    await expect(service.import(new File(['1,2,3,4,ml'], 'a.fxl'), {})).rejects.toThrow('app.codesUnreadable');
    await expect(service.import(new File(['A = CDF(LENGTE(2))'], 'a.cdf'), {})).rejects.toThrow('app.codesEmpty');
    expect(http.post).not.toHaveBeenCalled();
  });

  it('deletes the style drawing again when the library is refused, with the reason of the API', async () => {
    http.post.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'quota.codeLibraries', message: 'Too many.' } })));

    await expect(service.import(new File([TRIMBLE], 'Office.fxl'), {})).rejects.toThrow('Too many.');
    expect(uploads.discard).toHaveBeenCalledWith('k1');
  });

  it('is what the client method runs on the chosen file', async () => {
    const method = importCodeLibraryMethod()[IMPORT_CODE_LIBRARY_METHOD];
    expect(TestBed.runInInjectionContext(() => method.supported!())).toBe(true);

    open.mockImplementation((task: { accept: string; run(file: File, context: object): Promise<unknown> }) => {
      expect(task.accept).toBe('.fxl,.cdf');
      return task.run(new File([PYTHAGORAS], 'Codes.CDF'), { signal: new AbortController().signal, progress: vi.fn(), note: '' });
    });
    expect(await TestBed.runInInjectionContext(() => method.invoke(null))).toMatchObject({ id: 'CodeLibraries/1' });
  });
});
