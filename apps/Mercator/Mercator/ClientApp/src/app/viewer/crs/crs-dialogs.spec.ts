import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, type Type } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingImportService, type ConvertOptions, type ImportOutcome } from '../../import/drawing-import.service';
import type { ConversionReport } from '../../import/import.protocol';
import { ConvertCrsDialogComponent } from './convert-crs-dialog.component';
import { SetCrsDialogComponent } from './set-crs-dialog.component';

// Setting a drawing's system and converting it are two windows (docs/mercator_surveying_PRD.md D25, D26).

const L72 = 'EPSG:31370';
const L08 = 'EPSG:3812';

let http: HttpTestingController;
let saved: boolean;
let converts: ConvertOptions[];
let report: ConversionReport;

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
  }
  fixture.detectChanges();
}

async function opened<T>(type: Type<T>, inputs: Record<string, unknown>): Promise<ComponentFixture<T>> {
  const fixture = TestBed.createComponent(type);
  for (const [name, value] of Object.entries({ key: 'drawings/1', crs: L72, saved: async () => saved, open: true, ...inputs })) fixture.componentRef.setInput(name, value);
  await settle(fixture);
  return fixture;
}

// A modal renders at the end of the body.
const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-${mark}]`);

beforeEach(() => {
  // jsdom has neither of them.
  HTMLDialogElement.prototype.showModal ??= vi.fn();
  HTMLDialogElement.prototype.close ??= vi.fn();
  saved = true;
  converts = [];
  report = { converted: 12, outside: 0, model: 12, largest: { deviation: 0.0004, typeName: 'Arc' }, refused: [] };
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string, fallback?: string) => fallback ?? `${key} {0}|{1}` } },
      {
        provide: DrawingImportService,
        useValue: {
          convert: async (_key: string, options: ConvertOptions): Promise<ImportOutcome> => {
            converts.push(options);
            await options.review(report);
            return {} as ImportOutcome;
          },
        },
      },
    ],
  });
  http = TestBed.inject(HttpTestingController);
});

describe('SetCrsDialogComponent', () => {
  const choose = async (fixture: ComponentFixture<unknown>, code: string): Promise<void> => {
    const radio = document.querySelector<HTMLInputElement>(`[data-crs-choice="${code}"] input, input[data-crs-choice="${code}"]`)!;
    radio.click();
    await settle(fixture);
  };
  const apply = async (fixture: ComponentFixture<unknown>): Promise<void> => {
    find<HTMLButtonElement>('crs-apply')!.click();
    await settle(fixture);
  };

  it('sets the chosen system', async () => {
    const fixture = await opened(SetCrsDialogComponent, {});
    const changed = vi.fn();
    fixture.componentInstance.changed.subscribe(changed);
    await choose(fixture, L08);
    await apply(fixture);
    const request = http.expectOne('/api/mercator/drawings/drawings%2F1/meta');
    expect([request.request.method, request.request.body]).toEqual(['PUT', { crs: L08 }]);
    request.flush({});
    await settle(fixture);
    expect(changed).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('asks nothing of the server for the system it already has', async () => {
    const fixture = await opened(SetCrsDialogComponent, {});
    await apply(fixture);
    http.verify();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('warns while the shapes lie where another system has its coordinates', async () => {
    const fixture = await opened(SetCrsDialogComponent, { liesIn: L72 });
    expect(find('crs-doubt')).toBeNull();
    await choose(fixture, L08);
    expect(find('crs-doubt')!.textContent).toContain('app.crsLiesElsewhere');
    fixture.componentRef.setInput('liesIn', null);
    await settle(fixture);
    expect(find('crs-doubt')!.textContent).toContain('app.crsLiesNowhere');
  });

  it('keeps the drawing as it is when the last change cannot be saved, and says so', async () => {
    saved = false;
    const fixture = await opened(SetCrsDialogComponent, {});
    await choose(fixture, L08);
    await apply(fixture);
    http.verify();
    expect(find('crs-error')!.textContent).toContain('app.convertUnsaved');
    expect(fixture.componentInstance.open()).toBe(true);
  });
});

describe('ConvertCrsDialogComponent', () => {
  const SNAPSHOTS = '/api/mercator/drawings/drawings%2F1/snapshots';
  const open = (inputs: Record<string, unknown> = {}) => opened(ConvertCrsDialogComponent, { origin: 'tab', store: async () => 3, ...inputs });
  const press = async (fixture: ComponentFixture<unknown>, mark: string): Promise<void> => {
    find<HTMLButtonElement>(mark)!.click();
    await settle(fixture);
  };
  const step = () => find('convert-crs')?.dataset['convertStep'];

  it('shows what it did, and replaces the drawing only after the user says so and a snapshot is taken', async () => {
    const fixture = await open({ metresPerUnit: 1 });
    const converted = vi.fn();
    fixture.componentInstance.converted.subscribe(converted);
    await press(fixture, 'convert-start');
    expect(converts[0].job).toEqual({ from: L72, to: L08, metresPerUnit: 1 });
    expect(step()).toBe('review');
    const lines = [...document.querySelectorAll('[data-convert-report] .report')].map((line) => line.textContent);
    expect(lines).toEqual(['app.convertDone 12|{1}', 'app.convertLargest 0.4|Arc']);
    expect(converted).not.toHaveBeenCalled();

    await press(fixture, 'convert-replace');
    // It can't be stopped halfway.
    expect(step()).toBe('replacing');
    expect(find<HTMLButtonElement>('convert-cancel')!.disabled).toBe(true);
    const snapshot = http.expectOne(SNAPSHOTS);
    expect(snapshot.request.body).toEqual({ name: expect.stringContaining('app.convertSnapshot'), origin: 'tab' });
    expect(converted).not.toHaveBeenCalled();
    snapshot.flush({});
    await settle(fixture);
    expect(converted).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('leaves the drawing alone when the snapshot cannot be taken', async () => {
    const fixture = await open();
    await press(fixture, 'convert-start');
    await press(fixture, 'convert-replace');
    http.expectOne(SNAPSHOTS).flush({ code: 'quota.snapshots' }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    expect(find('convert-error')!.textContent).toContain('app.snapshotsErrorCap');
    expect(step()).toBe('ask');
  });

  it('refuses a drawing that lies in none of the systems, before any question', async () => {
    report = { ...report, outside: 12 };
    const fixture = await open();
    await press(fixture, 'convert-start');
    expect(find('convert-error')!.textContent).toContain('app.convertNowhere');
    expect(step()).toBe('ask');
    http.verify();
  });

  it('names what lay outside and what cannot go along', async () => {
    report = { ...report, outside: 1, largest: null, refused: [{ typeName: '3DSOLID', count: 2 }, { typeName: 'PROXY', count: 1 }] };
    const fixture = await open();
    await press(fixture, 'convert-start');
    expect(find('convert-outside')!.textContent).toContain('app.convertOutsideOne 1');
    expect(find('convert-refused')!.textContent).toContain('2 × 3DSOLID, 1 × PROXY');
  });

  it('warns before it starts when the shapes lie elsewhere', async () => {
    await open({ liesIn: L08 });
    expect(find('convert-doubt')!.textContent).toContain('app.crsLiesElsewhere');
  });

  it('converts nothing from a system it does not know', async () => {
    await open({ crs: 'EPSG:28992' });
    expect(find<HTMLButtonElement>('convert-start')!.disabled).toBe(true);
  });

  it('stops when the window is closed while it asks, and says nothing the next time', async () => {
    const fixture = await open();
    await press(fixture, 'convert-start');
    expect(step()).toBe('review');
    await press(fixture, 'convert-cancel');
    expect(fixture.componentInstance.open()).toBe(false);
    http.verify();
    fixture.componentInstance.open.set(true);
    await settle(fixture);
    expect(step()).toBe('ask');
    expect(find('convert-error')).toBeNull();
  });
});
