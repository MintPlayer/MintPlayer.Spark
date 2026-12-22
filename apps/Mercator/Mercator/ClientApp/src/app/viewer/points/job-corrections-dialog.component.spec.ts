import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { ReadoutAngleUnit } from '@mintplayer/mercator-core';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobCorrectionsDialogComponent, type KeptJob } from './job-corrections-dialog.component';
import { totalStationJob } from './survey-file.testing';

// The corrections of a job kept with the drawing (docs/mercator_field_scans_PRD.md D33, D35), on a made-up job: the station S1 on its
// nail, the shot back to B1, and P1 50 m east, measured with a target 1.5 m high from an instrument 1.6 m high.

describe('JobCorrectionsDialogComponent', () => {
  let fixture: ComponentFixture<JobCorrectionsDialogComponent>;
  let jobs: readonly KeptJob[];
  let bytes: Uint8Array;
  let unit: ReadoutAngleUnit;

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      // The page's answers are promises that nothing reports as pending.
      await new Promise((resolve) => setTimeout(resolve));
    }
    fixture.detectChanges();
  };
  // The modal renders at the end of the body.
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-job-corrections-${mark}]`);
  const text = (mark: string): string => find(mark)?.textContent?.trim() ?? '';
  const field = (mark: string): HTMLInputElement => find<HTMLInputElement>(mark)!;
  const type = async (mark: string, value: string): Promise<void> => {
    const input = field(mark);
    input.value = value;
    input.dispatchEvent(new Event('change'));
    await settle();
  };
  const moves = (): string[][] =>
    [...document.querySelectorAll('[data-job-corrections-move]')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent?.trim() ?? ''));
  const open = async (): Promise<void> => {
    fixture = TestBed.createComponent(JobCorrectionsDialogComponent);
    fixture.componentRef.setInput('page', {
      jobs: async () => jobs,
      bytes: async () => bytes,
      grids: async () => true,
      angleUnit: () => unit,
      say: (error: unknown) => String(error),
    });
    fixture.componentRef.setInput('open', true);
    await settle();
  };

  beforeEach(() => {
    // jsdom has neither of them.
    HTMLDialogElement.prototype.showModal ??= vi.fn();
    HTMLDialogElement.prototype.close ??= vi.fn();
    jobs = [{ id: 'f1', name: 'survey.job' }];
    bytes = totalStationJob();
    unit = 'deg';
    TestBed.configureTestingModule({
      providers: [{ provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => `${key} {0}` } }],
    });
  });

  it('lists the stations and targets of the kept job, as it was measured, and moves nothing', async () => {
    await open();
    expect(document.querySelectorAll('[data-job-corrections-station]')).toHaveLength(1);
    expect(field('instrument-height').value).toBe('1.600');
    expect(field('nail').value).toBe('S1');
    expect([field('nail-east').value, field('nail-north').value, field('nail-height').value]).toEqual(['150000.000', '170000.000', '20.000']);
    expect(field('bearing-back').value).toBe('45.0000°');
    expect(field('prism-height').value).toBe('1.500');
    expect(text('moves')).toBe('app.jobCorrectionsNoMove {0}');
    expect(find<HTMLButtonElement>('clear')!.disabled).toBe(true);
  });

  it('shows beforehand which points an instrument height moves, and how far', async () => {
    await open();
    await type('instrument-height', '1.7');
    expect(text('moves')).toBe('app.jobCorrectionsMovesOne 1');
    expect(moves()).toEqual([['P1', 'app.jobCorrectionsMoved {0}', '0.000', '+0.100']]);
    // A lower target raises it further: a comma is a decimal point too.
    await type('prism-height', '1,4');
    expect(moves()).toEqual([['P1', 'app.jobCorrectionsMoved {0}', '0.000', '+0.200']]);
  });

  it("takes a value typed as the job's own for no correction, and keeps the last one for text that is no number", async () => {
    await open();
    await type('instrument-height', '1.600');
    expect(find<HTMLButtonElement>('clear')!.disabled).toBe(true);
    await type('instrument-height', '1.65');
    await type('instrument-height', 'high');
    expect(field('instrument-height').classList).toContain('is-invalid');
    expect(moves()).toEqual([['P1', 'app.jobCorrectionsMoved {0}', '0.000', '+0.050']]);
    find<HTMLButtonElement>('clear')!.click();
    await settle();
    expect(text('moves')).toBe('app.jobCorrectionsNoMove {0}');
    expect(field('instrument-height').value).toBe('1.600');
  });

  it("moves a nail typed in, and names the points that lose their place because the shot back no longer fits", async () => {
    await open();
    await type('nail-east', '150001');
    expect(moves()).toEqual([
      ['P1', 'app.jobCorrectionsUnplaced {0}', '', ''],
      ['S1', 'app.jobCorrectionsMoved {0}', '1.000', '0.000'],
    ]);
  });

  it('turns a station by the bearing back typed in: a shot back 1.4 m off fits again, and its points get their place', async () => {
    bytes = totalStationJob(0.01);
    await open();
    expect(field('bearing-back').value).toBe('45.5730°');
    await type('bearing-back', '45');
    expect(moves()).toEqual([['P1', 'app.jobCorrectionsPlaced {0}', '', '']]);
  });

  it('says that the drawing keeps no job, and which job it cannot read', async () => {
    jobs = [];
    await open();
    expect(text('none')).toBe('app.jobCorrectionsNone {0}');
    fixture.componentRef.setInput('open', false);
    await settle();
    jobs = [{ id: 'f2', name: 'other.job' }];
    bytes = new Uint8Array(60);
    fixture.componentRef.setInput('open', true);
    await settle();
    expect(text('refused')).toContain('app.importPointsJobFile');
  });
});
