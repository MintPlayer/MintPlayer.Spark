import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { BlockRecord, blockModelSpaceName, CadDictionary, CadDocument, Layer, readCadFile, writeDxf } from '@mintplayer/mercator-cad';
import type { StyleItemSeed } from '@mintplayer/mercator-snap';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingImportService } from './drawing-import.service';
import { drawingNameOf, DrawingUploadService, freeName, type LibraryGroup, type UploadOptions } from './drawing-upload.service';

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
  let http: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  let imports: { import: ReturnType<typeof vi.fn> };
  let service: DrawingUploadService;
  let made: number;

  const options = (overrides: Partial<UploadOptions> = {}): UploadOptions => ({
    signal: new AbortController().signal,
    progress: vi.fn(),
    makeFolder: vi.fn(async () => 'folders/new'),
    ...overrides,
  });
  const group = (name: string): LibraryGroup => ({ name, dxf: () => new Blob([name]) });
  const bodies = (): unknown[] => http.post.mock.calls.map((call) => call[1]);

  beforeEach(() => {
    TestBed.resetTestingModule();
    made = 0;
    http = {
      get: vi.fn(() => of({ drawings: [{ name: 'office' }], starter: { name: 'Mercator' } })),
      post: vi.fn(() => of({ key: `k${++made}`, version: 1 })),
      delete: vi.fn(() => of(null)),
    };
    imports = { import: vi.fn(async () => ({})) };
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: http },
        { provide: DrawingImportService, useValue: imports },
        { provide: SparkLanguageService, useValue: { t: (key: string) => key } },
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
    vi.spyOn(service, 'libraryGroups').mockResolvedValue([group('Bomen'), group('Putten'), group('Palen')]);
    const makeFolder = vi.fn(async () => 'folders/new');

    const outcome = await service.upload(new File(['0'], 'PYTHAGOR.LIB'), 'folders/f1', options({ makeFolder }));

    expect(makeFolder).toHaveBeenCalledWith('PYTHAGOR', 'folders/f1');
    expect(bodies()).toEqual(['Bomen', 'Putten', 'Palen'].map((name) => ({ name, kind: 'StyleDrawing', folderId: 'folders/new' })));
    expect(outcome).toEqual({ keys: ['k1', 'k2', 'k3'], folderId: 'folders/new' });
  });

  it('files a library of one group into the target itself', async () => {
    vi.spyOn(service, 'libraryGroups').mockResolvedValue([group('Bomen')]);
    const makeFolder = vi.fn(async () => 'folders/new');

    const outcome = await service.upload(new File(['0'], 'BOMEN.LIB'), 'folders/f1', options({ makeFolder }));

    expect(makeFolder).not.toHaveBeenCalled();
    expect(bodies()).toEqual([{ name: 'Bomen', kind: 'StyleDrawing', folderId: 'folders/f1' }]);
    expect(outcome).toEqual({ keys: ['k1'], folderId: null });
  });

  it('deletes the drawing whose import failed, keeps the ones made before it, and fails with the reason', async () => {
    vi.spyOn(service, 'libraryGroups').mockResolvedValue([group('Bomen'), group('Putten'), group('Palen')]);
    imports.import.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('The worker stopped.'));

    await expect(service.upload(new File(['0'], 'PYTHAGOR.LIB'), null, options())).rejects.toThrow('The worker stopped.');

    expect(http.delete.mock.calls.map((call) => call[0])).toEqual(['/api/mercator/drawings/k2']);
    expect(bodies()).toHaveLength(2);
  });

  it("fails with the server's reason when the create is refused", async () => {
    const refusal = new HttpErrorResponse({ status: 404, error: { code: 'folder.missing', message: 'That folder does not exist.' } });
    http.post.mockReturnValue(throwError(() => refusal));

    await expect(service.upload(new File(['0'], 'Gent 1.dxf'), 'folders/gone', options())).rejects.toThrow('That folder does not exist.');
    expect(imports.import).not.toHaveBeenCalled();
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

  it("names a drawing after its file, without the extension, or the whole name when that leaves nothing", () => {
    expect(drawingNameOf('Gent 1.dwg')).toBe('Gent 1');
    expect(drawingNameOf('plan.v2.dxf')).toBe('plan.v2');
    expect(drawingNameOf('.dxf')).toBe('.dxf');
    expect(drawingNameOf('PYTHAGOR')).toBe('PYTHAGOR');
  });
});
