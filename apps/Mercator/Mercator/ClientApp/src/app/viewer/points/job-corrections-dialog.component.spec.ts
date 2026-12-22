import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { ImportedPoint } from '@mintplayer/mercator-cad';
import type { ReadoutAngleUnit } from '@mintplayer/mercator-core';
import type { FilePoint } from '@mintplayer/mercator-formats';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobCorrectionsDialogComponent, type KeptJob } from './job-corrections-dialog.component';
import type { JobPointMove, JobSwitchCheck, KeptJobs } from './job-switch.protocol';
import { totalStationJob } from './survey-file.testing';

// The corrections of a job kept with the drawing (docs/mercator_field_scans_PRD.md D33 to D36), on a made-up job: the station S1 on its
// nail, the shot back to B1, and P1 50 m east, measured with a target 1.5 m high from an instrument 1.6 m high.

interface Switched {
  readonly name: string;
  readonly moves: readonly JobPointMove[];
  readonly handMoved: boolean;
  readonly jobs: KeptJobs;
}

describe('JobCorrectionsDialogComponent', () => {
  let fixture: ComponentFixture<JobCorrectionsDialogComponent>;
  let jobs: readonly KeptJob[];
  let bytes: Uint8Array;
  let unit: ReadoutAngleUnit;
  let kept: WritableSignal<KeptJobs>;
  let switched: Switched[];
  let check: (moves: readonly JobPointMove[]) => JobSwitchCheck;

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
  const box = (mark: string, at = 0): HTMLInputElement => document.querySelectorAll<HTMLInputElement>(`[data-job-corrections-${mark}] input`)[at];
  const button = (mark: string): HTMLButtonElement => find<HTMLButtonElement>(mark)!;
  const type = async (mark: string, value: string): Promise<void> => {
    const input = field(mark);
    input.value = value;
    input.dispatchEvent(new Event('change'));
    await settle();
  };
  const click = async (element: HTMLElement): Promise<void> => {
    element.click();
    await settle();
  };
  const rows = (mark: string): string[][] =>
    [...document.querySelectorAll(`[data-job-corrections-${mark}]`)].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent?.trim() ?? ''));
  const moves = (): string[][] => rows('move');
  const open = async (): Promise<void> => {
    fixture = TestBed.createComponent(JobCorrectionsDialogComponent);
    fixture.componentRef.setInput('page', {
      jobs: async () => jobs,
      bytes: async () => bytes,
      grids: async () => true,
      angleUnit: () => unit,
      say: (error: unknown) => String(error),
      kept: () => kept(),
      // The drawing is in metres, and in the job's own system.
      place: async (points: readonly FilePoint[]) => points.map(({ number, code, x, y, z }): ImportedPoint => ({ number, code, x, y, height: z })),
      check: async (asked: readonly JobPointMove[]) => check(asked),
      switch: async (name: string, asked: readonly JobPointMove[], handMoved: boolean, next: KeptJobs) => {
        switched.push({ name, moves: asked, handMoved, jobs: next });
        // The worker tells the page what the drawing keeps now.
        kept.set(next);
        return { type: 'jobSwitched', seq: switched.length, refused: null, moved: asked.length };
      },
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
    kept = signal<KeptJobs>([]);
    switched = [];
    check = (asked) => ({ here: asked.length, handMoved: [], locked: [], absent: 0 });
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
    expect(find('list-none')).not.toBeNull();
    expect(button('discard').disabled).toBe(true);
    expect(button('apply').disabled).toBe(true);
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
    expect(button('discard').disabled).toBe(true);
    await type('instrument-height', '1.65');
    await type('instrument-height', 'high');
    expect(field('instrument-height').classList).toContain('is-invalid');
    expect(moves()).toEqual([['P1', 'app.jobCorrectionsMoved {0}', '0.000', '+0.050']]);
    await click(button('discard'));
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

  it('lists each correction with a checkbox, and switches all of them with the one above them (D36)', async () => {
    await open();
    await type('instrument-height', '1.7');
    await type('prism-height', '1.4');
    expect(rows('entry').map(([, what, value]) => [what, value])).toEqual([
      ['app.jobCorrectionsEntryInstrumentHeight S1', '1.700'],
      [expect.stringMatching(/^app\.jobCorrectionsEntryTargetHeight /u), '1.400'],
    ]);
    expect([box('all').checked, box('all').indeterminate]).toEqual([true, false]);
    // A correction that is off stays in the list, and its field keeps the value typed.
    await click(box('on', 1));
    expect([box('all').checked, box('all').indeterminate]).toEqual([false, true]);
    expect(moves()).toEqual([['P1', 'app.jobCorrectionsMoved {0}', '0.000', '+0.100']]);
    expect(field('prism-height').value).toBe('1.400');
    await click(box('all'));
    expect([box('on', 0).checked, box('on', 1).checked]).toEqual([true, true]);
    await click(box('all'));
    expect(text('moves')).toBe('app.jobCorrectionsNoMove {0}');
    // Taken off the list, a field shows the job's own value again.
    await click(document.querySelectorAll<HTMLButtonElement>('[data-job-corrections-remove]')[0]);
    expect(field('instrument-height').value).toBe('1.600');
    expect(rows('entry')).toHaveLength(1);
  });

  it('applies the list in one step: the points that move, and what the drawing keeps, its stations’ shifts with it (D34)', async () => {
    await open();
    await type('instrument-height', '1.7');
    expect(button('apply').disabled).toBe(false);
    await click(button('apply'));
    expect(switched).toHaveLength(1);
    const [{ name, moves: moved, handMoved, jobs: keptNow }] = switched;
    expect([name, handMoved]).toEqual(['jobCorrections', false]);
    expect(moved.map(({ number, from, to }) => [number, from.x, to.x, (to.height ?? 0) - (from.height ?? 0)])).toEqual([['P1', expect.any(Number), expect.any(Number), expect.closeTo(0.1, 9)]]);
    expect(keptNow).toEqual([
      {
        job: 'survey.job',
        corrections: [{ correction: { kind: 'instrumentHeight', station: expect.any(Number), height: 1.7 }, on: true }],
        stations: [{ record: expect.any(Number), x: 150000, y: 170000, dx: 0, dy: 0, dz: expect.closeTo(0.1, 12), turn: 0 }],
      },
    ]);
    // The drawing keeps them now: nothing is left to apply, and the list is what it keeps.
    expect(text('applied')).toBe('app.jobCorrectionsAppliedOne 1');
    expect(button('apply').disabled).toBe(true);
    expect(text('moves')).toBe('app.jobCorrectionsNoMove {0}');
    expect(box('on').checked).toBe(true);

    // Switched off, the points move from where the corrections put them back to where the job itself does.
    await click(box('on'));
    await click(button('apply'));
    expect(switched[1].moves.map(({ from, to }) => [from.height, to.height])).toEqual([[moved[0].to.height, moved[0].from.height]]);
    expect(switched[1].jobs).toEqual([{ ...keptNow[0], corrections: [{ ...keptNow[0].corrections[0], on: false }], stations: [] }]);
  });

  it('names the points moved by hand since, and takes them along only when the user says so', async () => {
    check = () => ({ here: 0, handMoved: ['P1'], locked: [], absent: 2 });
    await open();
    await type('instrument-height', '1.7');
    expect(text('hand-moved')).toContain('app.jobCorrectionsHandMoved 1');
    expect(text('absent')).toBe('app.jobCorrectionsAbsent 2');
    await click(box('hand-moved-along'));
    await click(button('apply'));
    expect(switched[0].handMoved).toBe(true);
  });

  it('starts from what the drawing keeps, and follows an undo', async () => {
    kept.set([{ job: 'survey.job', corrections: [{ correction: { kind: 'targetHeight', readings: [], height: 1.4 }, on: false }], stations: [] }]);
    await open();
    expect(rows('entry')).toHaveLength(1);
    expect(box('on').checked).toBe(false);
    kept.set([]);
    await settle();
    expect(find('list-none')).not.toBeNull();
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
