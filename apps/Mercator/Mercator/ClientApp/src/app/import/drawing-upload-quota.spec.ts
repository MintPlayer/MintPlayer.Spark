import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingImportService } from './drawing-import.service';
import { DrawingUploadService, type LibraryGroup, type UploadOptions } from './drawing-upload.service';

/** The drawing quota and a library upload (docs/mercator_leftovers_PRD.md D18, D19), over a stubbed API and import. */
describe('DrawingUploadService and the drawing quota', () => {
  let http: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  let service: DrawingUploadService;
  let made: number;
  const texts: Record<string, string> = {
    'app.uploadLibraryNoRoom': 'This file needs {0} drawings, and you have room for {1}.',
    'app.refusalQuotaDrawings': 'You have {0} drawings, the most allowed is {1}.',
    'app.uploadLibraryPartial': '{0} Done: {1}.',
  };

  const options = (makeFolder = vi.fn(async () => 'folders/new')): UploadOptions => ({
    signal: new AbortController().signal,
    progress: vi.fn(),
    makeFolder,
  });
  const group = (name: string): LibraryGroup => ({ name, seeds: [], build: () => ({ blob: new Blob([name]), added: 1, unnamed: [] }) });
  const listed = (drawingCount: number, maxDrawings = 100) => of({ drawings: [], drawingCount, maxDrawings, starter: { name: 'Mercator' } });
  const madeDrawings = (): unknown[] => http.post.mock.calls.filter((call) => call[0] === '/api/mercator/drawings');

  beforeEach(() => {
    TestBed.resetTestingModule();
    made = 0;
    http = {
      get: vi.fn(),
      post: vi.fn((url: string) => (url === '/api/mercator/drawings' ? of({ key: `k${++made}`, version: 1 }) : of({}))),
      delete: vi.fn(() => of(null)),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: DrawingImportService, useValue: { import: vi.fn(async () => ({})) } },
        { provide: SparkLanguageService, useValue: { t: (key: string, fallback?: string) => texts[key] ?? fallback ?? key } },
      ],
    });
    service = TestBed.inject(DrawingUploadService);
  });

  it('refuses a library that does not fit before anything is made, and says how many drawings it needs and how many are free', async () => {
    http.get.mockReturnValue(listed(98));
    vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [group('Bomen'), group('Putten'), group('Palen')], refused: [] });
    const makeFolder = vi.fn(async () => 'folders/new');

    await expect(service.upload(new File(['0'], 'PYTHAGOR.LIB'), null, options(makeFolder))).rejects.toThrow('This file needs 3 drawings, and you have room for 2.');

    expect(madeDrawings()).toEqual([]);
    expect(makeFolder).not.toHaveBeenCalled();
  });

  it('counts the drawings of every kind, not only the style drawings it lists', async () => {
    // Two style drawings are listed, but the account holds 99 drawings of all kinds.
    http.get.mockReturnValue(of({ drawings: [{ name: 'a' }, { name: 'b' }], drawingCount: 99, maxDrawings: 100, starter: null }));
    vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [group('Bomen'), group('Putten')], refused: [] });

    await expect(service.upload(new File(['0'], 'PYTHAGOR.LIB'), null, options())).rejects.toThrow('you have room for 1');
    expect(madeDrawings()).toEqual([]);
  });

  it('makes every group when they all fit, also the last one that does', async () => {
    http.get.mockReturnValue(listed(97));
    vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [group('Bomen'), group('Putten'), group('Palen')], refused: [] });

    const outcome = await service.upload(new File(['0'], 'PYTHAGOR.LIB'), null, options());

    expect(madeDrawings()).toHaveLength(3);
    expect(outcome.keys).toEqual(['k1', 'k2', 'k3']);
  });

  it('tells a quota refusal of the API in the language of the user, with the numbers the server sent', async () => {
    http.post.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'quota.drawings', message: 'English only.', args: [100, 100] } })));

    await expect(service.upload(new File(['0'], 'Gent 1.dxf'), null, options())).rejects.toThrow('You have 100 drawings, the most allowed is 100.');
  });

  it('keeps the translated refusal inside the "already done" wrapper of a library that stops half way', async () => {
    http.get.mockReturnValue(listed(0));
    vi.spyOn(service, 'readLibrary').mockResolvedValue({ groups: [group('Bomen'), group('Putten')], refused: [] });
    http.post
      .mockReturnValueOnce(of({ key: 'k1', version: 1 }))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { code: 'quota.drawings', message: 'English only.', args: [100, 100] } })));

    await expect(service.upload(new File(['0'], 'PYTHAGOR.LIB'), null, options())).rejects.toThrow('You have 100 drawings, the most allowed is 100. Done: Bomen.');
  });
});
