import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { PointConflicts } from '@mintplayer/mercator-cad';
import { METRIC_SCALE, WORLD_UCS, type Ucs } from '@mintplayer/mercator-core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewRequest } from '../view.protocol';
import { ImportPointsDialogComponent } from './import-points-dialog.component';
import { ImportPointsHost, type PointsImported } from './import-points-host';
import { codeLibrary, codesHost } from './survey-codes.testing';
import { CodeLibraryImportService } from '../../codes/code-library-import.service';
import { jobXml, totalStationJob, withCodeFile } from './survey-file.testing';

// The import of survey points (docs/mercator_surveying_PRD.md D8 to D12), with a worker that answers at once.

const NONE: PointConflicts = { drawn: [], twice: [], same: [] };

describe('ImportPointsDialogComponent', () => {
  let fixture: ComponentFixture<ImportPointsDialogComponent>;
  let host: ImportPointsHost;
  let sent: ViewRequest[];
  let conflicts: PointConflicts;
  let crs: string;
  let ucs: WritableSignal<Ucs>;
  let grid: boolean;
  let done: PointsImported | null;
  let codes: ReturnType<typeof codesHost>;
  let codeFiles: { import: ReturnType<typeof vi.fn> };
  /** The jobs the page was asked to keep: name and size. */
  let kept: [string, number][];

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      // Reading the file and the worker's answers are promises that nothing reports as pending.
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  // The modal renders at the end of the body.
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-import-points-${mark}]`);
  const text = (mark: string): string => find(mark)?.textContent?.trim() ?? '';
  const start = (): HTMLButtonElement => find<HTMLButtonElement>('start')!;
  const drop = async (...files: [name: string, content: string | Uint8Array][]): Promise<void> => {
    fixture.componentRef.setInput('dropped', files.map(([name, content]) => new File([content as BlobPart], name)));
    await settle();
  };
  const give = (name: string, content: string | Uint8Array): Promise<void> => drop([name, content]);
  const choose = async (mark: string, value: string): Promise<void> => {
    const select = find(mark)!.querySelector('select')!;
    select.value = [...select.options].find((option) => option.textContent?.trim() === value || option.value.endsWith(value))!.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };
  const checked = (): Extract<ViewRequest, { type: 'checkPoints' }> => sent.filter((request) => request.type === 'checkPoints').at(-1)!;

  beforeEach(async () => {
    // jsdom has neither of them.
    HTMLDialogElement.prototype.showModal ??= vi.fn();
    HTMLDialogElement.prototype.close ??= vi.fn();
    sent = [];
    kept = [];
    conflicts = NONE;
    crs = 'EPSG:31370';
    ucs = signal<Ucs>(WORLD_UCS);
    grid = true;
    done = null;
    host = new ImportPointsHost({
      send: (request) => {
        sent.push(request);
        if (request.type === 'checkPoints') queueMicrotask(() => host.receive({ type: 'pointsChecked', seq: request.seq, conflicts }));
        if (request.type === 'importPoints')
          queueMicrotask(() => host.receive({ type: 'pointsImported', seq: request.seq, refused: null, added: request.points.length, moved: 0, renumbered: [], same: [], skipped: [], drawn: null, box: null }));
      },
      owner: () => '1F',
      crs: () => crs,
      ucs: () => ucs(),
      scale: () => METRIC_SCALE,
      drawn: () => null,
      currentStyle: () => [],
      pointLabels: () => ({ number: 'n', height: 'h', code: 'c' }),
      grid: async () => grid,
      heights: async () => true,
      sourceOf: async () => '9'.repeat(32),
      keepJob: (name, bytes) => kept.push([name, bytes.length]),
    });
    codeFiles = { import: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => `${key} {0}|{1}` } },
        { provide: CodeLibraryImportService, useValue: codeFiles },
      ],
    });
    fixture = TestBed.createComponent(ImportPointsDialogComponent);
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('host', host);
    codes = codesHost([codeLibrary('Office', 'gb ml .bo'), codeLibrary('Other', 'hg', { writing: 'Spaced' })]);
    fixture.componentRef.setInput('codes', codes.host);
    fixture.componentInstance.imported.subscribe((result) => (done = result));
    await settle();
  });

  it('reads a list by itself, and imports its points', async () => {
    expect(start().disabled).toBe(true);
    await give('points.csv', 'Nr;X;Y;Z;Code\n1;150000,10;170000,20;12,5;gb\n2;150001,10;170001,20;12,6;gb\n');
    expect(find('preview')!.querySelectorAll('tbody tr')).toHaveLength(2);
    expect([...find('preview')!.querySelectorAll('.heading')].map((heading) => heading.textContent)).toEqual(['Nr', 'X', 'Y', 'Z', 'Code']);
    expect(checked().points).toEqual([
      { number: '1', code: 'gb', height: 12.5, x: 150000.1, y: 170000.2 },
      { number: '2', code: 'gb', height: 12.6, x: 150001.1, y: 170001.2 },
    ]);
    expect(find('note')).toBeNull();
    expect(start().disabled).toBe(false);
    start().click();
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: 'importPoints', owner: '1F', existing: 'renumber' });
    expect(done?.added).toBe(2);
    expect(fixture.componentInstance.open()).toBe(false);
    // A list is no job: nothing to keep with the drawing.
    expect(kept).toEqual([]);
  });

  it('says what a .job is that it does not read, and offers nothing of it', async () => {
    // The header of a Trimble job of another version: D34 refuses what was not checked.
    const job = new Uint8Array(60);
    job.set([...'Trimble General Survey Journal'].map((letter) => letter.charCodeAt(0)));
    job.set([4, 0, 21, 0, 7], 43);
    await give('survey.job', job);
    expect(text('unreadable')).toBe('app.importPointsJobRefused_version 4.21.7|{1}');
    expect(find('preview')).toBeNull();
    expect(start().disabled).toBe(true);
  });

  describe('a Trimble .job with total station readings', () => {
    it('offers the points it computed, in the job\'s own coordinates, without asking for NGI\'s grid', async () => {
      grid = false;
      await give('survey.job', totalStationJob());
      expect(text('unreadable')).toBe('');
      expect(checked().points.map((point) => [point.number, point.x, point.y])).toEqual([
        ['S1', 150000, 170000],
        ['B1', 150100, 170100],
        ['P1', expect.closeTo(150050, 6), expect.closeTo(170000, 6)],
      ]);
      expect(start().disabled).toBe(false);
    });

    it('reads a job whose shot back misses its known point, and names the station with how far (survey upload PRD D10)', async () => {
      await give('survey.job', totalStationJob(0.0001));
      expect(text('notes')).toBe('app.surveyStations_near 1|S1 → B1 (14 mm)');
      expect(checked().points).toHaveLength(3);
      expect(start().disabled).toBe(false);
    });

    it('names the points of a station that stood somewhere else, which have no position', async () => {
      await give('survey.job', totalStationJob(0.01));
      expect([...find('notes')!.querySelectorAll('p')].map((note) => note.textContent)).toEqual([expect.stringMatching(/^app\.surveyStations_far 1\|S1 → B1 \(\d+ mm\)$/u), 'app.importPointsWithout 1|P1']);
      expect(checked().points.map((point) => point.number)).toEqual(['S1', 'B1']);
    });

    it('is the same job whatever the name of the file says', async () => {
      await give('survey', totalStationJob());
      expect(checked().points).toHaveLength(3);
    });

    it('asks the page to keep the job with the drawing once its points are in, and not before (field scans PRD D32)', async () => {
      const job = totalStationJob();
      await give('survey.job', job);
      expect(kept).toEqual([]);
      start().click();
      await settle();
      expect(done?.added).toBe(3);
      expect(kept).toEqual([['survey.job', job.length]]);
    });
  });

  it('shows a line it cannot read with its reason, and takes the correction', async () => {
    await give('points.txt', '1 150000.1 170000.2 5\n2 15O001.1 170001.2 5\n3 150002.1 170002.2 5\n');
    expect(checked().points.map((point) => point.number)).toEqual(['1', '3']);
    const line = find<HTMLInputElement>('line')!;
    expect(line.value).toBe('2 15O001.1 170001.2 5');
    expect(find('bad')!.textContent).toContain('app.importPointsBad_x 15O001.1');
    line.value = '2 150001.1 170001.2 5';
    line.dispatchEvent(new Event('change'));
    await settle();
    expect(find('bad')).toBeNull();
    expect(checked().points.map((point) => point.number)).toEqual(['1', '2', '3']);
  });

  it('lets a column go elsewhere: the height in Y draws a facade', async () => {
    await give('points.txt', '1 150000.1 170000.2 5\n2 150001.1 170001.2 6\n');
    const heights = find('preview')!.querySelectorAll('select')[3];
    heights.value = [...heights.options].find((option) => option.textContent?.includes('app.importPointsColumnY'))!.value;
    heights.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(checked().points).toEqual([
      { number: '1', code: '', height: null, x: 150000.1, y: 5 },
      { number: '2', code: '', height: null, x: 150001.1, y: 6 },
    ]);
  });

  it('converts a list of the other Lambert, and warns when it is left as it is', async () => {
    await give('points.txt', '1 650000.1 670000.2\n2 650001.1 670001.2\n');
    expect(find('note')!.getAttribute('data-import-points-note')).toBe('converted');
    expect(checked().points[0].x).toBeLessThan(200_000);
    await choose('placement', 'app.importPointsInDrawing Belgian Lambert 72|{1}');
    expect(find('note')!.getAttribute('data-import-points-note')).toBe('otherSystem');
    expect(checked().points[0].x).toBe(650000.1);
  });

  it("refuses to convert without NGI's grid", async () => {
    grid = false;
    await give('points.txt', '1 650000.1 670000.2\n2 650001.1 670001.2\n');
    expect(text('trouble')).toContain('app.importPointsNoGrid');
    expect(start().disabled).toBe(true);
    expect(sent).toEqual([]);
  });

  it('puts local coordinates in the active system', async () => {
    ucs.set({ name: 'Facade', origin: [100, 200], angle: 0 });
    await give('points.txt', '1 1.5 2.5\n2 3.5 4.5\n');
    expect(checked().points.map(({ x, y }) => [x, y])).toEqual([[101.5, 202.5], [103.5, 204.5]]);
  });

  it('names the numbers that exist already, and passes the choice on', async () => {
    conflicts = { drawn: ['2'], twice: [], same: ['1'] };
    await give('points.txt', '1 150000.1 170000.2\n2 150001.1 170001.2\n');
    expect(text('drawn')).toBe('app.importPointsDrawn 1|2');
    expect(text('same')).toBe('app.importPointsSame 1|1');
    find('conflicts')!.querySelector<HTMLInputElement>('[data-import-points-existing="move"] input')!.click();
    await settle();
    start().click();
    await settle();
    expect(sent.at(-1)).toMatchObject({ type: 'importPoints', existing: 'move' });
  });

  it('takes a height of 0 as none, unless it is said to be one (D2)', async () => {
    await give('points.txt', '1 150000.1 170000.2 0\n2 150001.1 170001.2 5\n');
    expect(checked().points.map((point) => point.height)).toEqual([null, 5]);
    find('zero')!.querySelector('input')!.click();
    await settle();
    expect(checked().points.map((point) => point.height)).toEqual([0, 5]);
  });

  it('says what is wrong with a file that holds no list', async () => {
    await give('survey.job', new Uint8Array([1, 2, 0, 0, 0, 3, 4, 0, 0, 9]));
    expect(text('unreadable')).toContain('app.importPointsJobOther');
    // A job of the older Trimble Survey Controller is named for what it is.
    await give('old.job', Uint8Array.from([...[...'Trimble Survey Controller Journal'].map((c) => c.charCodeAt(0)), 0, 1, 2]));
    expect(text('unreadable')).toContain('app.importPointsJobController');
    await give('empty.csv', '\n\n');
    expect(text('unreadable')).toContain('app.importPointsNothing');
    expect(start().disabled).toBe(true);
  });

  describe('the codes (D13, D15, D18)', () => {
    const LIST = '1 150000 170000 1 gbs\n2 150001 170000 1 gbe\n3 150002 170000 1 mk\n4 150003 170000 1 mls\n5 150004 170000 1 mle\n';
    const imported = (): Extract<ViewRequest, { type: 'importPoints' }> => sent.filter((request) => request.type === 'importPoints').at(-1)!;
    const inCodes = (mark: string): HTMLElement[] => [...(find('codes')?.querySelectorAll<HTMLElement>(`[data-${mark}]`) ?? [])];
    const click = async (element: HTMLElement): Promise<void> => {
      element.click();
      await settle();
    };

    it('draws with the library that fits the list best', async () => {
      await give('points.txt', LIST);
      expect(inCodes('codes-known')[0].textContent).toBe('app.codesKnown 4|5');
      expect(inCodes('codes-writing')[0].querySelector('select')!.selectedOptions[0].textContent).toContain('app.codesWritingGlued 2');
      await click(start());
      expect(imported().draw).toMatchObject({ codes: { library: 'codelibraries/Office', writing: 'Glued' } });
    });

    it('corrects a code of the import, and the file stays as it is', async () => {
      await give('points.txt', LIST);
      expect(inCodes('code-problem').map((element) => element.dataset['codeProblem'])).toEqual(['unknown mk']);
      await click(inCodes('code-fix')[0]);
      expect(inCodes('code-problem')).toEqual([]);
      expect(find('preview')!.textContent).toContain('mk');
      await click(start());
      expect(imported().points.map(({ code }) => code)).toEqual(['gbs', 'gbe', 'ml', 'mls', 'mle']);
    });

    it('passes on that a code is right as it is', async () => {
      await give('points.txt', LIST);
      await click(inCodes('code-right')[0]);
      expect(inCodes('code-problem')).toEqual([]);
      await click(start());
      expect(imported().points.map(({ checked }) => checked)).toEqual([undefined, undefined, true, undefined, undefined]);
    });

    it('leaves them points when no library is chosen', async () => {
      await give('points.txt', LIST);
      const select = inCodes('codes-library')[0].querySelector('select')!;
      select.value = [...select.options].find((option) => option.textContent?.includes('app.codesLibraryNone'))!.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      expect(inCodes('code-problem')).toEqual([]);
      await click(start());
      expect(imported().draw).toBeNull();
    });

    it('asks nothing of a list without codes, and waits for the libraries of one that has them', async () => {
      await give('points.txt', '1 150000 170000 1\n');
      expect(find('codes')).toBeNull();
      codes.source.state.set('loading');
      await settle();
      expect(start().disabled).toBe(false);
      await give('coded.txt', LIST);
      expect(start().disabled).toBe(true);
      codes.source.state.set('failed');
      await settle();
      expect(start().disabled).toBe(false);
      expect(inCodes('codes-failed')).toHaveLength(1);
    });
  });

  // docs/mercator_field_data_PRD.md D2 to D4.
  describe('with a code file', () => {
    const WALL = jobXml(['1', 150000, 170000, 'gbs'], ['2', 150010, 170000, 'gbe']);
    const field = codeLibrary('Field', 'gb');
    const chosen = (): string => find('codes')?.querySelector<HTMLSelectElement>('[data-codes-library] select')?.selectedOptions[0].textContent?.trim() ?? '';
    /** The code file becomes this library, as the service stores it. */
    const becomes = (library: typeof field): void => {
      codeFiles.import.mockImplementation(async () => {
        codes.source.libraries.update((all) => [...all, library]);
        return { id: library.id, library, isNew: true };
      });
    };

    it('reads the survey with the code file that was dropped with it, and not with the one that fits as well', async () => {
      becomes(field);
      await drop(['Field.fxl', '<x/>'], ['a.jxl', WALL]);
      expect(codeFiles.import.mock.calls.map(([file]) => (file as File).name)).toEqual(['Field.fxl']);
      expect(chosen()).toBe('Field');
      start().click();
      await settle();
      expect(sent.at(-1)).toMatchObject({ type: 'importPoints', draw: { codes: { library: field.id } } });
    });

    it('takes a code file after the survey, which stays, and waits for it', async () => {
      await give('a.jxl', WALL);
      expect(chosen()).toBe('Office');
      let store = (): void => undefined;
      codeFiles.import.mockImplementation(async () => {
        await new Promise<void>((resolve) => (store = resolve));
        codes.source.libraries.update((all) => [...all, field]);
        return { id: field.id, library: field, isNew: true };
      });
      await give('Field.fxl', '<x/>');
      expect(find('adding-codes')).not.toBeNull();
      expect(start().disabled).toBe(true);
      store();
      await settle();
      expect([chosen(), find('adding-codes'), start().disabled]).toEqual(['Field', null, false]);
      expect(checked().points).toHaveLength(2);
    });

    it('says why a code file was not taken, and imports the survey without it', async () => {
      codeFiles.import.mockRejectedValue(new Error('Sign in.'));
      await drop(['a.jxl', WALL], ['Field.fxl', '<x/>']);
      expect(text('codes-failed')).toBe('Sign in.');
      expect(start().disabled).toBe(false);
    });

    it('takes the library the job names, and asks for the file when no library knows the codes', async () => {
      codes.source.libraries.update((all) => [...all, codeLibrary('Named', 'gb', { sourceName: 'Field 2.fxl' })]);
      await give('a.jxl', withCodeFile(WALL, 'Field 2.fxl'));
      expect(chosen()).toBe('Named');
      expect(find('codes-hint')).toBeNull();
      await give('b.jxl', withCodeFile(jobXml(['1', 150000, 170000, 'zz']), 'Field 3.fxl'));
      expect(text('codes-hint')).toBe('app.importPointsCodeFile Field 3.fxl|{1}');
    });
  });

  it('keeps nothing of the file when it closes', async () => {
    await give('points.txt', '1 150000.1 170000.2\n');
    fixture.componentRef.setInput('open', false);
    await settle();
    fixture.componentRef.setInput('open', true);
    await settle();
    expect(find('preview')).toBeNull();
    expect(start().disabled).toBe(true);
  });
});
